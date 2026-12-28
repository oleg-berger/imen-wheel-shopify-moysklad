import {listPrizes} from '../worker/campaign.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './fixtures/winter-runtime.mjs';
import {flowQueries} from '../worker/mail.mjs';
import {routeGiftSummary, giftCatalog} from '../worker/summary-flow.mjs';
import {fault} from '../worker/shopify.mjs';
function make(t,marketing='SUBSCRIBED'){
  const f=fixture(t,{production:true});
  Object.assign(f.env,{GIFT_SUMMARY_PROVIDER:'shopify',MAIL_PROVIDER:'gmail',REMINDER_PROVIDER:'shopify',FLOW_ENABLED:'true',GMAIL_CLIENT_ID:'mock',GMAIL_CLIENT_SECRET:'mock',GMAIL_REFRESH_TOKEN:'mock'});
  const sent=[];
  globalThis.fetch.mock.mockImplementation(async (url,opts)=>{
    if(url.includes('telegram.org'))return Response.json({ok:true,result:{message_id:3}});
    if(url.includes('/token'))return Response.json({access_token:'test'});
    if(url.includes('userinfo'))return Response.json({email:f.env.MAIL_FROM,email_verified:true});
    assert.equal(url,'https://gmail.googleapis.com/gmail/v1/users/me/messages/send');
    sent.push(opts.body);return Response.json({id:'mock'});
  });
  const o=f.create(120);o.customer.defaultEmailAddress.marketingState=marketing;
  t.mock.method(crypto,'getRandomValues',a=>a.fill(0));
  return {f,o,sent};
}
async function auto(f,o) {
  await f.event(o);f.advance(10800010);await f.drain();
}
test('subscribed two gifts, one metaobject, no mail or order lines for notification',async t=>{
  const {f,o,sent}=make(t);await auto(f,o);
  assert.equal(f.app.jobs.get('summary/'+o.id).status,'handed_off');
  assert.equal(sent.length,0);assert.equal(f.reminders.size,1);
  assert.equal(f.shops.get(o.id).data.lines.length,3);
  assert.deepEqual(f.reminders.get('gifts-26-1').fields.map(x=>x.value),['1','1_ru_aa']);
  assert.equal(f.fields.size,0);
  f.restart();await f.drain();assert.equal(f.reminders.size,1);assert.equal(sent.length,0);
});
for(const state of ['UNSUBSCRIBED','NOT_SUBSCRIBED','PENDING','mismatch','denied','off']){
 test('only Gmail when '+state,async t=>{
  const {f,o,sent}=make(t,['mismatch','denied','off'].includes(state)?'SUBSCRIBED':state);
  if(state==='mismatch')o.customer.defaultEmailAddress.emailAddress='other@example.test';
  if(state==='off')delete f.env.GIFT_SUMMARY_PROVIDER;
  const orig=f.app.runner.admin;
  if(state==='denied')f.app.runner.admin=(q,v)=>{if(q.includes('marketingState'))throw fault('SHOPIFY_ACCESS');return orig(q,v)};
  await auto(f,o);assert.equal(sent.length,1);assert.equal(f.reminders.size,0);
  assert.equal(f.app.jobs.get('summary/'+o.id).status,'sent');
 });
}
test('manual and auto code, mixed history or invalid product cannot enter Flow',async t=>{
 assert.equal(giftCatalog.length,17);
 const {f,o}=make(t);
 for(const x of [{kind:'card',code:'DUMMY'},{kind:'gift',sku:'unknown'},{kind:'gift',code:'DUMMY',...giftCatalog[0]}]){
   f.app.runner.kv.delete('gift-mail:'+o.id);
   const history=[{...giftCatalog[0],kind:'gift',mode:'auto',status:'current'},{status:'current',mode:'manual',...x}];
   assert.equal(await routeGiftSummary(f.app.runner,o,o,{history},{language:'en'}),null);
 }
 assert.equal(f.reminders.size,0);
});
test('lost response followed by restart uses same handle and never Gmail',async t=>{
 const {f,o,sent}=make(t);let lost=false;
 const prev=f.app.runner.admin;
 f.app.runner.admin=async(q,v)=>{const r=await prev(q,v);if(q===flowQueries.trigger&&!lost){lost=true;throw fault('SHOPIFY_UNAVAILABLE')}return r};
 await auto(f,o);assert.equal(lost,true);assert.equal(f.reminders.size,1);
 f.restart();f.advance(5000);await f.drain();
 assert.equal(f.app.jobs.get('summary/'+o.id).status,'handed_off');assert.equal(f.reminders.size,1);assert.equal(sent.length,0);
});
test('retry after opt-out never reroutes an ambiguous send',async t=>{
 const {f,o,sent}=make(t);const prev=f.app.runner.admin;
 f.app.runner.admin=async(q,v)=>{const r=await prev(q,v);if(q===flowQueries.trigger)throw fault('SHOPIFY_UNAVAILABLE');return r};
 await auto(f,o);o.customer.defaultEmailAddress.marketingState='UNSUBSCRIBED';f.restart();f.advance(5000);await f.drain();
 assert.equal(f.app.jobs.get('summary/'+o.id).status,'failed');assert.equal(f.reminders.size,1);assert.equal(sent.length,0);
});
test('two orders from one customer have nonoverlapping tag windows',async t=>{
 const {f,o}=make(t);const second=f.create(60);second.customer.id=o.customer.id;
 const history=[{...giftCatalog[1],kind:'gift',mode:'auto',status:'current'}];
 const go=x=>routeGiftSummary(f.app.runner,x,x,{history},{language:'en'});
 assert.equal(await go(o),'handed_off');assert.equal((await go(second)).retryAt,f.time()+180000);f.advance(180001);
 assert.equal(await go(second),'handed_off');assert.equal(f.reminders.size,2)
});

for(const mode of ['manual','auto']) test('subscriber Gmail contains '+(mode==='manual'?'manual code with a physical gift in summary':'both automatic codes'),async t=>{
  const {f,o,sent}=make(t);
  await f.event(o);
  const prizes=listPrizes();
  const index=prizes.findIndex(p=>p.amount===25);
  const midpoint=prizes.slice(0,index).reduce((sum,p)=>sum+p.chance,0)+prizes[index].chance/2;
  const random=crypto.getRandomValues.mock;
  random.mockImplementation(a=>a.fill(Math.floor(midpoint/100*2**32)));
  if(mode==='manual'){
    await f.play(o,1);
    await f.drain();
    assert.equal(sent.length,1);
    random.mockImplementation(a=>a.fill(0));
  }
  f.advance(10800010);
  await f.drain();
  const [first,second]=f.status(o.id).history;
  assert.equal(first.kind,'card');
  assert.equal(first.mode,mode);
  assert.equal(second.kind,mode==='manual'?'gift':'card');
  assert.equal(sent.length,mode==='manual'?2:1);
  assert.equal(f.reminders.size,0);
  for(const raw of sent){
    const mime=Buffer.from(JSON.parse(raw).raw,'base64url').toString();
    for(const format of ['plain','html']){
      const section=mime.split('Content-Type: text/'+format+';')[1].split('\r\n\r\n')[1].split('\r\n--')[0];
      const body=Buffer.from(section,'base64').toString();
      assert.ok(first.code && body.includes(first.code));
      if(second.code) assert.ok(body.includes(second.code));
    }
  }
});
