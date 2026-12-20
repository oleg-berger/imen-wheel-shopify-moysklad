import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fixture} from './fixtures/winter-runtime.mjs';
import {flowQueries} from '../worker/mail.mjs';
import {appSettings,productionConfig} from '../scripts/prepare-production.mjs';
import {appUrl} from '../shared/public-assets.mjs';

const read = path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
function messaging(t,production=false) {
  const f=fixture(t,{production});
  Object.assign(f.env,{MAIL_PROVIDER:'gmail',REMINDER_PROVIDER:'shopify',FLOW_ENABLED:'true',
    GMAIL_CLIENT_ID:'mock',GMAIL_CLIENT_SECRET:'mock',GMAIL_REFRESH_TOKEN:'mock'});
  const gmail=[];
  globalThis.fetch.mock.mockImplementation(async (url,init)=>{
    if (url.includes('telegram.org')) return Response.json({ok:true,result:{message_id:1}});
    if (url.includes('/token')) return Response.json({access_token:'mock'});
    if (url.includes('userinfo')) return Response.json({email:f.env.MAIL_FROM,email_verified:true});
    assert.equal(url,'https://gmail.googleapis.com/gmail/v1/users/me/messages/send');
    gmail.push(JSON.parse(init.body));
    return Response.json({id:'test'});
  });
  return {f,gmail,fields:order=>Object.fromEntries(f.fields.get(order.id).map(x=>[x.key,x.value]))};
}

test('one Shopify handoff after 30 min, two remaining spins and Gmail only for the automatic result',async t=>{
  const {f,gmail,fields}=messaging(t,true);
  t.mock.method(crypto,'getRandomValues',a=>a.fill(0));
  const order=f.create(180);
  await f.event(order);
  await f.play(order,1);
  await f.drain();
  f.advance(1_799_999);
  await f.drain();
  assert.equal(f.reminders.size,0);
  f.advance(1);
  await f.drain();
  assert.equal(f.reminders.size,1);
  assert.equal(gmail.length,0);
  const entry=f.reminders.get('winter-26-1');
  assert.deepEqual(entry.fields.map(x=>x.value),['1','2','ru']);
  assert.equal(fields(order).remaining,'2');
  assert.equal(+fields(order).notice_until,f.time()/1000+120);
  assert.equal(f.app.jobs.get('reminder/'+order.id).status,'handed_off');
  f.restart();
  await f.event(order);
  await f.play(order,2);
  await f.drain();
  assert.equal(fields(order).remaining,'1');
  f.advance(9_000_000);
  await f.drain();
  assert.equal(fields(order).remaining,'0');
  assert.equal(gmail.length,1);
  assert.equal(f.reminders.size,1);
});

test('two active orders of one customer never share a rendering window, even across restart',async t=>{
  const {f,gmail,fields}=messaging(t);
  const a=f.create(120),b=f.create(60);
  b.customer.id=a.customer.id;
  await f.event(a);await f.event(b);
  f.advance(60_000);
  await f.drain();
  assert.equal(f.reminders.size,1);
  const first=f.fields.has(a.id)?a:b;
  const second=first===a?b:a;
  const until=+fields(first).notice_until*1000;
  assert.equal(f.app.jobs.get('reminder/'+second.id).due,until);
  f.restart();
  f.advance(until-f.time());
  await f.drain();
  assert.equal(f.reminders.size,2);
  assert.ok(+fields(second).notice_until*1000>until);
  assert.equal(fields(a).remaining,'2');
  assert.equal(fields(b).remaining,'1');
  assert.equal(gmail.length,0);
});

test('no handoff on cancellation, exhaustion, opt-out, address mismatch, or missing Flow configuration',async t=>{
  const {f,gmail}=messaging(t);
  t.mock.method(crypto,'getRandomValues',a=>a.fill(0));
  const orders=Array.from({length:5},()=>f.create(60));
  for (const order of orders) await f.event(order);
  orders[0].cancelledAt=new Date(f.time()).toISOString();
  await f.play(orders[1],1);
  orders[2].customer.defaultEmailAddress.marketingState='UNSUBSCRIBED';
  orders[3].email='another@example.test';
  f.env.FLOW_ENABLED='false';
  f.advance(60_000);
  await f.drain();
  assert.equal(f.app.jobs.get('reminder/'+orders[4].id).error,'FLOW_CONFIG');
  assert.equal(f.reminders.size+f.fields.size+gmail.length,0);
});

test('a lost upsert response cannot cause a duplicate or a Gmail resend after rollback',async t=>{
  const {f,gmail}=messaging(t);
  const order=f.create();
  await f.event(order);
  const admin=f.app.runner.admin;
  f.app.runner.admin=async(q,v)=>{
    const result=await admin(q,v);
    if (q===flowQueries.trigger) throw new Error('response lost');
    return result;
  };
  f.advance(60_000);
  await f.drain();
  assert.equal(f.reminders.size,1);
  f.restart();
  f.env.REMINDER_PROVIDER='gmail';
  f.advance(2000);
  await f.drain();
  const key='reminder/'+order.id;
  assert.equal(f.app.jobs.get(key).error,'FLOW_CONFIG');
  assert.equal(gmail.length,0);
  f.env.REMINDER_PROVIDER='shopify';
  f.app.jobs.retry(key);
  await f.drain();
  assert.equal(f.app.jobs.get(key).status,'handed_off');
  assert.equal(f.reminders.size,1);
});

test('release keeps both checkout events and enables metaobjects only on explicit opt-in',()=>{
  const source=JSON.parse(read('worker/wrangler.jsonc'));
  const target={account:'a'.repeat(32),worker:'test-production',queue:'test-queue',subdomain:'example',
    shop:'example.myshopify.com',timezone:'Europe/Madrid',releaseAt:'2026-12-18T00:00:00+01:00',clientId:'b'.repeat(32)};
  for (const reminders of [undefined,'shopify']) {
    const options={...target,reminders};
    const {vars}=productionConfig(options,source);
    const toml=appSettings(read('shopify.app.toml'),read('worker/index.mjs'),{target:options,source,
      title:'IMÉN Christmas Wheel',oldUrl:appUrl,origin:'https://example.test'});
    assert.equal(vars.FLOW_ENABLED,String(!!reminders));
    assert.equal(vars.REMINDER_PROVIDER,reminders??'gmail');
    assert.equal(vars.MAIL_PROVIDER,'gmail');
    assert.equal(toml.includes('write_metaobjects'),!!reminders);
    assert.equal(toml.includes('[metaobjects.app.imen_wheel_reminder]'),!!reminders);
    assert.doesNotMatch(toml,/app_proxy|direct-beauty/);
    assert.equal(toml.match(/https:\/\/example.test\/webhooks\//g).length,6);
  }
});
