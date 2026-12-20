import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {fixture,worker} from './fixtures/winter-runtime.mjs';
import {listPrizes} from '../worker/campaign.mjs';

const paidAt = Date.parse('2026-12-31T23:50:00+01:00');
const threeHours = 3 * 3_600_000;

// Exercise normal payment, queue and Gmail paths. No dashboard calls or live APIs.
async function campaign(t,amount,{attempts=1,loseGmail=false,failFirstAuth=false}={}) {
  const f = fixture(t,{production:true,now:paidAt});
  const {env} = f;
  Object.assign(env,{
    RELEASE_AT:'2026-12-18T00:00:00+01:00',SHOP_TIMEZONE:'Europe/Madrid',
    FLOW_ENABLED:'false',MAIL_PROVIDER:'gmail',
    GMAIL_CLIENT_ID:'test',GMAIL_CLIENT_SECRET:'test',GMAIL_REFRESH_TOKEN:'test',
  });
  const sent = [];
  globalThis.fetch.mock.mockImplementation(async (url,options)=>{
    if (url==='https://api.telegram.org/botfake/sendMessage') {
      f.notices.push(JSON.parse(options.body).text);
      return Response.json({ok:true});
    }
    if (url==='https://oauth2.googleapis.com/token') {
      if (failFirstAuth) {
        failFirstAuth=false;
        return new Response(null,{status:503});
      }
      return Response.json({access_token:'test'});
    }
    if (url==='https://www.googleapis.com/oauth2/v3/userinfo') {
      return Response.json({email:env.MAIL_FROM,email_verified:true});
    }
    assert.equal(url,'https://gmail.googleapis.com/gmail/v1/users/me/messages/send');
    sent.push(Buffer.from(JSON.parse(options.body).raw,'base64url').toString());
    if (loseGmail) throw Error('No reply after send');
    return Response.json({id:'sent-'+sent.length});
  });
  // Duplicate each queue message. The second should be acknowledged without another send.
  let queued=0,acks=0;
  env.TASKS = {async send(body) {
    queued++;
    const message={body,ack(){acks++;},retry(){assert.fail('Queue consumer threw');}};
    await worker.queue({messages:[message,message]},env);
  }};
  t.after(()=>{
    assert.ok(queued>=2);
    assert.equal(acks,2*queued);
  });
  f.restart();
  const order=f.create(60*attempts);
  const {data}=f.shops.get(order.id);
  data.shop.ianaTimezone=env.SHOP_TIMEZONE;
  order.customer.defaultEmailAddress.marketingState='UNSUBSCRIBED';
  const prizes=listPrizes();
  const index=prizes.findIndex(p=>p.amount===amount);
  assert.ok(index>=0);
  const midpoint=prizes.slice(0,index).reduce((sum,p)=>sum+p.chance,0)+prizes[index].chance/2;
  t.mock.method(crypto,'getRandomValues',a=>a.fill(Math.floor(midpoint/100*2**32)));

  const body=JSON.stringify({test:false,admin_graphql_api_id:order.id});
  const headers={
    'X-Shopify-Topic':'orders/paid','X-Shopify-Shop-Domain':env.SHOP_DOMAIN,
    'X-Shopify-Event-Id':'payment','X-Shopify-Triggered-At':new Date(paidAt).toISOString(),
    'X-Shopify-Hmac-Sha256':createHmac('sha256',env.SHOPIFY_API_SECRET).update(body).digest('base64'),
  };
  const request=new Request('https://worker.test/webhooks/orders-paid',{method:'POST',body,headers});
  assert.equal((await worker.fetch(request,env)).status,200);
  await f.drain();
  assert.equal(f.status(order.id).remaining,attempts);
  return {f,order,data,sent};
}

function bodiesOf(raw) {
  return ['plain','html'].map(type=>{
    const encoded=raw.split('Content-Type: text/'+type+';')[1].split('\r\n\r\n')[1].split('\r\n--')[0];
    return Buffer.from(encoded,'base64').toString();
  });
}

function verifyDelivery({f,order,data,sent},mode,amount,count) {
  const {history,remaining}=f.status(order.id);
  assert.equal(remaining,0);
  assert.equal(history.length,count);
  assert.equal(data.discounts.size,count);
  assert.equal(data.notes.size,count);
  assert.equal(data.mutations.filter(m=>m==='issue').length,count);
  assert.equal(Object.hasOwn(data.input.customerGets,'appliesOnSubscription'),false);
  assert.equal(Object.hasOwn(data.input.customerGets,'appliesOnOneTimePurchase'),false);
  assert.equal(sent.length,1);
  assert.equal(f.mail.length+f.reminders.size,0);
  assert.ok(sent[0].includes('To: '+order.email+'\r\n'));
  const bodies=bodiesOf(sent[0]);
  const jobs=f.app.jobs.report();
  const messages=jobs.filter(j=>j.type==='receipt'||j.type==='summary');
  assert.deepEqual(messages.map(j=>[j.type,j.status]),[[mode==='manual'?'receipt':'summary','sent']]);
  assert.equal(jobs.filter(j=>j.type==='delivery'&&j.status==='done').length,count);
  for (const win of history) {
    assert.equal(win.status,'issued');
    assert.equal(win.mode,mode);
    assert.equal(win.amount,amount);
    assert.equal(win.expiresAt-win.createdAt,90*86_400_000);
    const discount=data.discounts.get(win.code).codeDiscount;
    assert.equal(discount.usageLimit,1);
    assert.equal(discount.customerGets.value.amount.amount,amount.toFixed(2));
    for (const body of bodies) {
      assert.equal(body.split(win.code).length,2);
      assert.ok(body.includes(amount+' €'));
      assert.ok(body.includes(order.statusPageUrl));
    }
  }
}

for (const amount of [25,50,75,100,200]) {
  test('manual card '+amount+' EUR issues and emails without a marketing subscription',async t=>{
    const c=await campaign(t,amount);
    await c.f.play(c.order,1);
    await c.f.play(c.order,1);
    await c.f.drain();
    verifyDelivery(c,'manual',amount,1);
  });

  test('automatic card '+amount+' EUR after Madrid midnight bundles both codes in one summary',async t=>{
    const c=await campaign(t,amount,{attempts:2});
    const {f,order,sent}=c;
    f.advance(30*60_000);
    await f.drain();
    assert.equal(sent.length,0);
    f.advance(threeHours-30*60_000-1);
    await f.drain();
    assert.equal(f.status(order.id).remaining,2);
    f.restart();
    f.advance(1);
    const pending=[];
    await worker.scheduled({},f.env,{waitUntil:p=>pending.push(p)});
    await Promise.all(pending);
    assert.equal(f.status(order.id).remaining,0);
    await f.drain();
    verifyDelivery(c,'auto',amount,2);
  });
}

test('mixed play sends a receipt first and one summary covering both wins',async t=>{
  const {f,order,sent}=await campaign(t,25,{attempts:2});
  await f.play(order,1);
  await f.drain();
  assert.equal(sent.length,1);
  f.advance(threeHours);
  await f.drain();
  const [manual,automatic]=f.status(order.id).history;
  assert.deepEqual([manual.mode,automatic.mode],['manual','auto']);
  assert.notEqual(manual.code,automatic.code);
  assert.equal(sent.length,2);
  for (const body of bodiesOf(sent[0])) {
    assert.ok(body.includes(manual.code));
    assert.ok(!body.includes(automatic.code));
  }
  for (const body of bodiesOf(sent[1])) {
    assert.ok(body.includes(manual.code));
    assert.ok(body.includes(automatic.code));
  }
});

test('lost Shopify creation response recovers on schedule after restart without another discount',async t=>{
  const c=await campaign(t,75);
  c.data.lose='issue';
  await c.f.play(c.order,1);
  await c.f.drain();
  assert.equal(c.data.discounts.size,1);
  assert.equal(c.sent.length,0);
  c.f.restart();
  c.f.advance(2000);
  await c.f.drain();
  verifyDelivery(c,'manual',75,1);
});

test('temporary Gmail authentication outage retries only the outstanding email',async t=>{
  const c=await campaign(t,100,{failFirstAuth:true});
  await c.f.play(c.order,1);
  await c.f.drain();
  assert.equal(c.sent.length,0);
  assert.equal(c.f.app.jobs.report().find(j=>j.type==='receipt').status,'queued');
  c.f.advance(2000);
  await c.f.drain();
  verifyDelivery(c,'manual',100,1);
});

test('ambiguous Gmail result requests review without resending an issued card',async t=>{
  const {f,order,sent}=await campaign(t,25,{loseGmail:true});
  await f.play(order,1);
  await f.drain();
  f.restart();
  f.advance(threeHours);
  await f.drain();
  assert.equal(sent.length,1);
  assert.equal(f.app.jobs.report().find(j=>j.type==='receipt').status,'uncertain');
  assert.ok(f.notices.some(text=>text.includes('DELIVERY_UNCONFIRMED')));
  assert.equal(f.status(order.id).history[0].status,'issued');
});

test('missing order email skips the receipt but the buyer can still see the card',async t=>{
  const {f,order,sent}=await campaign(t,50);
  order.email=null;
  await f.play(order,1);
  await f.drain();
  assert.equal(sent.length,0);
  assert.equal(f.app.jobs.report().find(j=>j.type==='receipt').status,'skipped');
  assert.match((await f.play(order)).history[0].code,/^IMEN-/);
});
