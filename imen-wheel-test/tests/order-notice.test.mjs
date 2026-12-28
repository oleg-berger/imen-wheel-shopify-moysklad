import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './fixtures/winter-runtime.mjs';
import {flowQueries} from '../worker/mail.mjs';
import {fault} from '../worker/shopify.mjs';

const halfHour=1800000;
const payment=Date.parse('2026-12-31T23:50:00+01:00');

function setup(t,state='NOT_SUBSCRIBED') {
  const f=fixture(t,{production:true,now:payment});
  Object.assign(f.env,{ORDER_NOTICE_PROVIDER:'gmail',REMINDER_PROVIDER:'shopify',MAIL_PROVIDER:'gmail',
    FLOW_ENABLED:'true',GIFT_SUMMARY_PROVIDER:'shopify',GMAIL_CLIENT_ID:'mock',GMAIL_CLIENT_SECRET:'mock',GMAIL_REFRESH_TOKEN:'mock'});
  const sent=[];
  globalThis.fetch.mock.mockImplementation(async (url,options)=>{
    if(url.includes('telegram.org'))return Response.json({ok:true,result:{message_id:3}});
    if(url.includes('/token'))return Response.json({access_token:'mock'});
    if(url.includes('userinfo'))return Response.json({email:f.env.MAIL_FROM,email_verified:true});
    assert.equal(url,'https://gmail.googleapis.com/gmail/v1/users/me/messages/send');
    const raw=Buffer.from(JSON.parse(options.body).raw,'base64url').toString();
    const parts=['plain','html'].map(format=>Buffer.from(raw.split('Content-Type: text/'+format+';')[1].split('\r\n\r\n')[1].split('\r\n--')[0],'base64').toString());
    sent.push({raw,parts});
    if(f.loseResponse)throw Error('lost Gmail response');
    return Response.json({id:'mock'});
  });
  const o=f.create(180);
  o.customer.defaultEmailAddress.marketingState=state;
  t.mock.method(crypto,'getRandomValues',a=>a.fill(0));
  return {f,o,sent};
}
for(const state of ['SUBSCRIBED','NOT_SUBSCRIBED','UNSUBSCRIBED','PENDING']) {
  test('P20 grouped delivery across Madrid midnight and consent '+state,async t=>{
    const {f,o,sent}=setup(t,state);
    f.env.GIFT_BATCH_FROM=new Date(payment).toISOString();
    // All three awards use the same physical variant.
    globalThis.crypto.getRandomValues.mock.mockImplementation(a=>a.fill(Math.floor(.16*2**32)));
    await f.event(o);
    await f.play(o,1);
    f.advance(halfHour);
    await f.drain();
    assert.equal(f.shops.get(o.id).data.drafts.size,0);
    assert.equal(sent.length,Number(state==='NOT_SUBSCRIBED'));
    assert.equal(f.reminders.size,Number(state==='SUBSCRIBED'));
    f.advance(5*halfHour);
    await f.drain();
    assert.equal(f.shops.get(o.id).data.applied.length,1);
    assert.equal(f.app.jobs.get('summary/'+o.id).status,state==='SUBSCRIBED'?'handed_off':'sent');
    assert.equal(f.app.jobs.get('telegram/gift-summary-'+o.id).status,'sent');
    assert.equal(sent.length,Number(state==='NOT_SUBSCRIBED')+Number(state!=='SUBSCRIBED'));
  });
}

test('never subscribed: one order notice at 30 min, live count, no Flow or notification edits',async t=>{
  const {f,o,sent}=setup(t);
  await f.event(o);
  await f.play(o,1);await f.drain();
  const before=f.shops.get(o.id).data.lines.length;
  f.advance(halfHour-1);await f.drain();assert.equal(sent.length,0);
  f.advance(1);await f.drain();
  f.restart();await f.event(o);await f.drain();
  assert.equal(sent.length,1);
  assert.ok(sent[0].raw.includes('To: '+o.email+'\r\n'));
  for(const body of sent[0].parts){
    assert.ok(body.includes(o.statusPageUrl));
    assert.match(body,/Осталось попыток — 2/);
    assert.match(body,/02:50/);
    assert.doesNotMatch(body,/Сыграть|подарок|скидк|промокод|выигра|wheel\.jpg/i);
  }
  assert.equal(f.reminders.size+f.fields.size,0);
  assert.equal(f.shops.get(o.id).data.lines.length,before);
  assert.equal(f.app.jobs.get('reminder/'+o.id).status,'sent');
  assert.equal(f.status(o.id).remaining,2);
  f.advance(5*halfHour);await f.drain();
  assert.equal(f.status(o.id).remaining,0);
  assert.equal(sent.length,2);
});
for(const lang of ['ru','en','fr','de','es','he'])test('order notice '+lang+' shows the Madrid date and authenticated order',async t=>{
  const {f,o,sent}=setup(t);
  o.customerLocale=lang;
  await f.event(o);f.advance(halfHour);await f.drain();
  assert.equal(sent.length,1);
  const [plain,html]=sent[0].parts;
  for(const body of [plain,html]){
    assert.match(body,/2027/);
    assert.match(body,/02:50/);
    assert.ok(body.includes(o.statusPageUrl));
  }
  assert.ok(html.includes('lang="'+lang+'"'));
  assert.equal(html.includes('dir="rtl"'),lang==='he');
  assert.equal((html.match(/href=/g)||[]).length,1);
});
test('existing subscriber still gets only Shopify',async t=>{
  const {f,o,sent}=setup(t,'SUBSCRIBED');
  await f.event(o);f.advance(halfHour);await f.drain();
  assert.equal(f.reminders.size,1);assert.equal(sent.length,0);
});
for(const mode of ['UNSUBSCRIBED','INVALID','REDACTED','PENDING','unknown','no customer','other address','no email','off','cancelled','finished','expired'])test('skip notice: '+mode,async t=>{
  const {f,o,sent}=setup(t);
  await f.event(o);
  if(mode===mode.toUpperCase())o.customer.defaultEmailAddress.marketingState=mode;
  if(mode==='unknown')delete o.customer.defaultEmailAddress.marketingState;
  if(mode==='other address')o.customer.defaultEmailAddress.emailAddress='other@example.test';
  if(mode==='no customer')o.customer=null;
  if(mode==='no email')o.email=null;
  if(mode==='off')delete f.env.ORDER_NOTICE_PROVIDER;
  if(mode==='cancelled')o.cancelledAt=new Date(f.time()).toISOString();
  if(mode==='finished')for(let i=1;i<=3;i++){await f.play(o,i);await f.drain();}
  f.advance(mode==='expired'?halfHour*6:halfHour);await f.drain();
  assert.equal(f.app.jobs.get('reminder/'+o.id).status,'skipped');
  if(mode!=='expired')assert.equal(sent.length+f.reminders.size,0);
});
test('a lost Shopify response and a status change cannot produce a second notice',async t=>{
  const {f,o,sent}=setup(t,'SUBSCRIBED');
  const next=f.app.runner.admin;
  f.app.runner.admin=async(q,v)=>{const result=await next(q,v);if(q===flowQueries.trigger)throw fault('SHOPIFY_UNAVAILABLE');return result};
  await f.event(o);f.advance(halfHour);await f.drain();
  o.customer.defaultEmailAddress.marketingState='NOT_SUBSCRIBED';
  f.restart();f.advance(5000);await f.drain();
  assert.equal(f.reminders.size,1);assert.equal(sent.length,0);
});
test('ambiguous Gmail delivery is held for review across restart',async t=>{
  const {f,o,sent}=setup(t);f.loseResponse=true;
  await f.event(o);f.advance(halfHour);await f.drain();
  f.restart();f.advance(10000);await f.drain();
  assert.equal(f.app.jobs.get('reminder/'+o.id).status,'uncertain');
  assert.equal(sent.length,1);assert.equal(f.reminders.size,0);
});
test('the manual-only exception must never promise automatic results',async t=>{
  const {f,o,sent}=setup(t);
  await f.event(o);
  f.app.jobs.rows("UPDATE work SET status='skipped',payload=json_object('manualOnly',?) WHERE id=? RETURNING id",o.id,'auto/'+o.id);
  f.advance(halfHour);await f.drain();
  assert.equal(f.app.jobs.get('reminder/'+o.id).status,'skipped');
  assert.equal(sent.length+f.reminders.size,0);
});
test('check contact at send time when buyer subscribes after payment',async t=>{
  const {f,o,sent}=setup(t);
  await f.event(o);o.customer.defaultEmailAddress.marketingState='SUBSCRIBED';
  f.advance(halfHour);await f.drain();
  assert.equal(f.reminders.size,1);assert.equal(sent.length,0);
});
