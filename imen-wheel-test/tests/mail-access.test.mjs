import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './fixtures/winter-runtime.mjs';
import {fault,mailContact} from '../worker/shopify.mjs';

function mailbox(t) {
  const f=fixture(t,{production:true});
  Object.assign(f.env,{MAIL_PROVIDER:'gmail',FLOW_ENABLED:'false',GMAIL_CLIENT_ID:'mock',
    GMAIL_CLIENT_SECRET:'mock',GMAIL_REFRESH_TOKEN:'mock'});
  const sent=[];
  t.mock.method(crypto,'getRandomValues',a=>a.fill(0xffffffff));
  globalThis.fetch.mock.mockImplementation(async (url,init)=>{
    if (url.includes('telegram.org')) return Response.json({ok:true,result:{message_id:1}});
    if (url.includes('/token')) return Response.json({access_token:'token'});
    if (url.includes('userinfo')) return Response.json({email:f.env.MAIL_FROM,email_verified:true});
    assert.equal(url,'https://gmail.googleapis.com/gmail/v1/users/me/messages/send');
    const raw=Buffer.from(JSON.parse(init.body).raw,'base64url').toString();
    sent.push(Buffer.from(raw.split('Content-Type: text/html;')[1].split('\r\n\r\n')[1].split('\r\n--')[0],'base64').toString());
    return Response.json({id:'message'});
  });
  return {f,sent};
}

test('account links require matching shop and order IDs and never use checkout credentials',async()=>{
  const env={ENVIRONMENT:'production',SHOP_DOMAIN:'test-shop.myshopify.com'};
  const shop={id:'gid://shopify/Shop/12345',myshopifyDomain:env.SHOP_DOMAIN};
  const id='gid://shopify/Order/7001';
  const read=(replace={},key=id)=>mailContact(async()=>({shop:{...shop,...replace},order:{id:key}}),env,id,false);
  await assert.rejects(read({myshopifyDomain:'other.myshopify.com'}),/SHOP_MISMATCH/);
  await assert.rejects(read({id:'gid://shopify/Shop/1?token=test'}),/INVALID_ORDER_LINK/);
  await assert.rejects(read({},id+'2'),/ORDER_MISMATCH/);
});

test('retry rechecks payment, email match, subscription and remaining time',async t=>{
  const {f,sent}=mailbox(t);
  const orders=Array.from({length:4},()=>f.create(60));
  for (const order of orders) await f.event(order);
  f.advance(1800000);
  const admin=f.app.runner.admin;
  f.app.runner.admin=async (q,v)=>{
    if (q.includes('marketingState')) throw fault('SHOPIFY_ACCESS');
    return admin(q,v);
  };
  await f.drain();
  f.app.runner.admin=admin;
  orders[0].customer.defaultEmailAddress.marketingState='UNSUBSCRIBED';
  orders[1].email='changed@example.test';
  orders[2].cancelledAt=new Date(f.time()).toISOString();
  for (const [i,order] of orders.entries()) {
    if (i===3) f.advance(9000000);
    const key='reminder/'+order.id;
    f.app.jobs.retry(key);
    await f.app.runner.run(key);
    assert.equal(f.app.jobs.get(key).status,'skipped');
  }
  assert.equal(sent.length,0);
});

test('a denied subscription field cannot block a manual code or auto summary',async t=>{
  const {f,sent}=mailbox(t);
  const order=f.create(120);
  const admin=f.app.runner.admin;
  f.app.runner.admin=async (query,variables)=>{
    if (query.includes('marketingState')) throw fault('SHOPIFY_ACCESS');
    return admin(query,variables);
  };
  await f.event(order);
  await f.play(order,1);
  await f.drain();
  assert.equal(sent.length,1);
  assert.ok(sent[0].includes(f.status(order.id).history[0].code));
  f.advance(1800000);
  await f.drain();
  assert.equal(sent.length,1);
  assert.equal(f.app.jobs.get('reminder/'+order.id).status,'failed');
  f.advance(9000000);
  await f.drain();
  assert.equal(sent.length,2);
  for (const award of f.status(order.id).history) assert.ok(sent[1].includes(award.code));
  for (const html of sent) assert.ok(html.includes('https://shopify.com/12345/account/orders/1'));
});

test('PROD: a denied status URL never blocks Gmail or causes a duplicate on retry',async t=>{
  const {f,sent}=mailbox(t);
  const order=f.create(180,'DE',7001);
  const admin=f.app.runner.admin;
  let failed=true;
  const queries=[];
  f.app.runner.admin=async (query,variables)=>{
    if (query.includes('statusPageUrl')) throw fault('SHOPIFY_ACCESS');
    if (query.includes('email')) {
      queries.push(query);
      if (failed) throw fault('SHOPIFY_ACCESS');
    }
    return admin(query,variables);
  };
  await f.event(order);
  f.advance(1800000);
  await f.drain();
  const id='reminder/'+order.id;
  assert.equal(f.app.jobs.get(id).status,'failed');
  failed=false;
  f.app.jobs.retry(id);
  await f.drain();
  await f.app.runner.run(id);
  assert.equal(sent.length,1);
  await f.play(order,1);
  await f.drain();
  assert.equal(sent.length,2);
  f.advance(9000000);
  await f.drain();
  assert.equal(sent.length,3);
  assert.deepEqual(queries.map(q=>q.includes('marketingState')),[true,true,false,false]);
  for (const html of sent) {
    assert.ok(html.includes('href="https://shopify.com/12345/account/orders/7001"'));
    assert.doesNotMatch(html,/checkout7001/);
  }
});
