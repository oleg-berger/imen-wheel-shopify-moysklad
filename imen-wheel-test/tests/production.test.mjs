import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {productionConfig} from '../scripts/prepare-production.mjs';
import {campaignDates} from '../worker/checkout-context.mjs';
import {fixture} from './fixtures/winter-runtime.mjs';

const dev = JSON.parse(readFileSync(new URL('../worker/wrangler.jsonc',import.meta.url)));
const target = {account:'a'.repeat(32),worker:'example-christmas',queue:'christmas-tasks',subdomain:'example',
  shop:'test-shop.myshopify.com',timezone:'Europe/Madrid',releaseAt:'2026-12-18T00:00:00+01:00',clientId:'b'.repeat(32)};

test('non-promotional order notices require a separate release flag',()=>{
  const options={...target,reminders:'shopify',giftSummaries:'shopify'};
  assert.equal(productionConfig(options,dev).vars.ORDER_NOTICE_PROVIDER,undefined);
  assert.throws(()=>productionConfig({...options,orderNotice:'shopify'},dev),/order notice provider/);
  const {vars}=productionConfig({...options,orderNotice:'gmail'},dev);
  assert.equal(vars.ORDER_NOTICE_PROVIDER,'gmail');
  assert.equal(vars.REMINDER_PROVIDER,'shopify');
  assert.equal(vars.GIFT_SUMMARY_PROVIDER,'shopify');
});

test('physical summaries require an explicit opt-in and keep Gmail for codes',()=>{
  const reminders={...target,reminders:'shopify'};
  assert.equal(productionConfig(reminders,dev).vars.GIFT_SUMMARY_PROVIDER,undefined);
  assert.throws(()=>productionConfig({...target,giftSummaries:'shopify'},dev),/gift summary provider/);
  const {vars}=productionConfig({...reminders,giftSummaries:'shopify'},dev);
  assert.equal(vars.GIFT_SUMMARY_PROVIDER,'shopify');
  assert.equal(vars.MAIL_PROVIDER,'gmail');
  assert.equal(vars.FLOW_ENABLED,'true');
});

test('production settings isolate the queue, Gmail, secrets and Madrid payment window',()=>{
  const config = productionConfig(target,dev);
  const {vars,queues,secrets} = config;
  assert.equal(vars.ENVIRONMENT,'production');
  assert.equal(vars.SHOPIFY_API_KEY,target.clientId);
  assert.equal(vars.MAIL_PROVIDER,'gmail');
  assert.equal(vars.FLOW_ENABLED,'false');
  assert.equal(config.send_email,undefined);
  assert.ok(!Object.keys(vars).some(key=>key.startsWith('DEV_')));
  assert.deepEqual(queues.producers,[{binding:'TASKS',queue:target.queue}]);
  assert.equal(queues.consumers[0].queue,target.queue);
  assert.deepEqual(config.triggers.crons,['* * * * *']);
  assert.equal(config.durable_objects.bindings[0].name,'WHEEL');
  assert.deepEqual(config.migrations[0].new_sqlite_classes,['WheelCampaign']);
  for(const key of ['GMAIL_REFRESH_TOKEN','TELEGRAM_CHAT_ID','TELEGRAM_BOT_TOKEN','DASHBOARD_ADMIN','ACCESS_AUD','SHOPIFY_API_SECRET']){
    assert.ok(secrets.required.includes(key));
    assert.ok(!(key in vars));
  }
  assert.deepEqual(campaignDates(vars.SHOP_TIMEZONE,vars),{
    start:Date.parse('2026-12-17T23:00:00Z'),close:Date.parse('2026-12-31T23:00:00Z'),
    timezone:'Europe/Madrid',remindAfter:1800000,automaticAfter:10800000,
  });
  const draft = productionConfig({...target,clientId:null},dev);
  assert.equal(draft.vars.SHOPIFY_API_KEY,undefined);
  assert.ok(draft.secrets.required.includes('SHOPIFY_API_KEY'));
});

test('reject dev resources, absent account data, invalid release dates and placeholder IDs',()=>{
  for(const patch of [{worker:dev.name},{queue:dev.queues.producers[0].queue},{shop:dev.vars.SHOP_DOMAIN},
    {clientId:'0'.repeat(32)},{shop:'https://example.com'},{subdomain:undefined},{account:''},
    {timezone:'UTC'},{releaseAt:'2026-12-17T12:00:00+01:00'},{releaseAt:'2027-01-01T00:00:00+01:00'}]){
    assert.throws(()=>productionConfig({...target,...patch},dev));
  }
});

test('Madrid 23:50 payment: one manual spin, Gmail at 30 minutes, two auto awards at three hours',async t=>{
  const f=fixture(t,{production:true,now:Date.parse('2026-12-31T23:50:00+01:00')});
  Object.assign(f.env,productionConfig(target,dev).vars,{GMAIL_CLIENT_ID:'test',GMAIL_CLIENT_SECRET:'test',GMAIL_REFRESH_TOKEN:'test'});
  f.restart();
  const order=f.create(180);
  f.shops.get(order.id).data.shop.ianaTimezone=target.timezone;
  t.mock.method(crypto,'getRandomValues',a=>a.fill(0));
  const sent=[];
  globalThis.fetch.mock.mockImplementation(async(url,options)=>{
    if (url.includes('userinfo')) return Response.json({email:f.env.MAIL_FROM,email_verified:true});
    if (url.includes('/token')) return Response.json({access_token:'test'});
    assert.equal(url,'https://gmail.googleapis.com/gmail/v1/users/me/messages/send');
    const raw=Buffer.from(JSON.parse(options.body).raw,'base64url').toString();
    sent.push(Buffer.from(raw.split('Content-Type: text/html;')[1].split('\r\n\r\n')[1].split('\r\n--')[0],'base64').toString());
    return Response.json({id:'test'});
  });
  await f.event(order);
  await f.play(order,1);
  await f.drain();
  f.advance(600000);
  const late=f.create(60);
  f.shops.get(late.id).data.shop.ianaTimezone=target.timezone;
  await f.event(late);
  assert.equal(f.status(late.id).remaining,0);
  f.advance(1199999);
  await f.drain();
  assert.equal(sent.length,0);
  f.advance(1);
  await f.drain();
  assert.equal(sent.length,1);
  assert.match(sent[0],/Осталось попыток — 2/);
  assert.ok(sent[0].includes(order.statusPageUrl));
  f.advance(8999999);
  await f.drain();
  assert.equal(f.status(order.id).remaining,2);
  f.advance(1);
  await f.drain();
  assert.deepEqual(f.status(order.id).history.map(a=>a.mode),['manual','auto','auto']);
  assert.equal(sent.length,2);
  assert.equal(f.reminders.size+f.mail.length,0);
});

test('P18 grouped gifts need explicit valid release times, without inheriting DEV settings',()=>{
  const giftBatchFrom='2026-12-29T11:00:00+01:00', giftBatchUntil='2026-12-30T18:00:00+01:00';
  const source={...dev,vars:{...dev.vars,GIFT_BATCH_FROM:giftBatchFrom}};
  assert.equal(productionConfig(target,source).vars.GIFT_BATCH_FROM,undefined);
  const {vars}=productionConfig({...target,giftBatchFrom,giftBatchUntil},source);
  assert.equal(vars.GIFT_BATCH_FROM,giftBatchFrom);
  assert.equal(vars.GIFT_BATCH_UNTIL,giftBatchUntil);
  assert.equal(vars.RELEASE_AT,target.releaseAt);
  for (const changes of [{giftBatchUntil},{giftBatchFrom:'2026-12-29T11:00:00'},
    {giftBatchFrom,giftBatchUntil:giftBatchFrom},{giftBatchFrom:'2026-12-17T00:00:00Z'}])
    assert.throws(()=>productionConfig({...target,...changes},source),/gift batch window/);
});
