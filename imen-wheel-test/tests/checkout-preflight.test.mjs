import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {fixture,worker} from './fixtures/winter-runtime.mjs';
import {checkoutKey} from '../worker/checkout-preflight.mjs';

function send(f,order,amount='120.00',topic='checkouts/create',patch={},headers={}) {
  const body = JSON.stringify({token:order.checkoutToken,subtotal_price:amount,currency:'EUR',
    updated_at:new Date(f.time()).toISOString(),...patch});
  const url = 'https://worker.test/webhooks/'+topic.replace('/','-');
  return worker.fetch(new Request(url,{method:'POST',body,headers:{
    'X-Shopify-Shop-Domain':f.env.SHOP_DOMAIN,'X-Shopify-Topic':topic,
    'X-Shopify-Hmac-Sha256':createHmac('sha256',f.env.SHOPIFY_API_SECRET).update(body).digest('base64'),
    ...headers,
  }}),f.env);
}

test('checkout topics are minimal, signed and isolated from paid order processing',async t=>{
  const config = readFileSync(new URL('../shopify.app.toml',import.meta.url),'utf8');
  const f=fixture(t),order=f.create(60);
  for (const topic of ['checkouts/create','checkouts/update']) {
    const section=config.split('[[webhooks.subscriptions]]').find(s=>s.includes('"'+topic+'"'));
    assert.ok(section?.includes('/webhooks/'+topic.replace('/','-')));
    assert.deepEqual(JSON.parse(section.match(/include_fields = (\[.*\])/)[1]),
      ['token','subtotal_price','currency','updated_at']);
    for (const headers of [{'X-Shopify-Shop-Domain':'other.example'},
      {'X-Shopify-Topic':'orders/paid'},{'X-Shopify-Hmac-Sha256':'bad'}]) {
      assert.equal((await send(f,order,'120',topic,{},headers)).status,401);
    }
  }
  assert.equal(f.app.runner.hints.pending(await checkoutKey(order.checkoutToken)),undefined);
  const admin=t.mock.method(f.app.runner,'admin');
  await send(f,order,'59.99');
  assert.deepEqual(await f.play(order),{pending:true,offer:false});
  f.advance(1000);
  await send(f,order,'60.00','checkouts/update');
  await send(f,order,'1.00','checkouts/update',{updated_at:new Date(f.time()-1000).toISOString()});
  assert.deepEqual(await f.play(order),{pending:true,offer:true});
  assert.equal(admin.mock.callCount(),0);
  assert.deepEqual(f.app.jobs.purchases(),[]);
  assert.deepEqual(f.app.jobs.report(),[]);
  assert.equal(f.app.engine.meta(order.id),undefined);
  assert.deepEqual(await f.play(order,1),{pending:true});
  assert.equal(f.status(order.id).allocated,0);
  assert.equal(f.app.engine.view().pool.free,152);
  await f.event(order);
  assert.equal((await f.play(order)).remaining,1);
  assert.deepEqual(await f.app.play({orderId:order.id,checkoutToken:'wrong'},null,'state'),{attempts:0});
});

test('payment overrides a stale checkout estimate in either direction and on restart',async t=>{
  const f=fixture(t);
  const yes=f.create(120),no=f.create(59.99);
  await send(f,yes,'1.00');
  await send(f,no,'180');
  assert.equal((await f.play(yes)).offer,false);
  assert.equal((await f.play(no)).offer,true);
  await f.event(yes);
  await f.event(no);
  assert.equal((await f.play(yes)).remaining,2);
  assert.deepEqual(await f.play(no),{attempts:0});
  f.restart();
  assert.equal((await f.play(yes)).remaining,2);
  assert.equal((await f.play(no)).attempts,0);
});

test('checkout hints expire, respect pause and never parse foreign shop amounts as euros',async t=>{
  const f=fixture(t,{production:true}),order=f.create();
  f.env.SHOP_TIMEZONE='Europe/Madrid';
  f.restart();
  const key=await checkoutKey(order.checkoutToken);
  await send(f,order,'180','checkouts/create',{currency:'USD'});
  assert.equal(f.app.runner.hints.pending(key),undefined);
  await send(f,order,'bogus');
  assert.equal(f.app.runner.hints.pending(key),undefined);
  f.app.engine.mutate({type:'pause'});
  await send(f,order);
  assert.equal(f.app.runner.hints.pending(key).offer,false);
  f.advance(5000);
  assert.equal(f.app.runner.hints.pending(key),undefined);
  await send(f,order);
  f.advance(901000);
  assert.equal(f.app.runner.hints.pending(key),undefined);
  f.advance(10*86400000);
  await send(f,order);
  assert.equal(f.app.runner.hints.pending(key),undefined);
});

test('order identity before Admin propagation is retryable only for a state read',async t=>{
  const f=fixture(t),order=f.create();
  const admin=f.app.runner.admin;
  f.app.runner.admin=async()=>({order:null});
  assert.deepEqual(await f.play(order),{pending:true});
  await assert.rejects(f.play(order,1),/ORDER_UNAVAILABLE/);
  f.app.runner.admin=admin;
  await f.event(order);
  assert.equal((await f.play(order)).remaining,3);
});
