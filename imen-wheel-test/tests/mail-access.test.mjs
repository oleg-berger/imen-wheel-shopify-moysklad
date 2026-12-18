import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './fixtures/winter-runtime.mjs';
import {fault} from '../worker/shopify.mjs';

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
  for (const html of sent) assert.ok(html.includes(order.statusPageUrl));
});
