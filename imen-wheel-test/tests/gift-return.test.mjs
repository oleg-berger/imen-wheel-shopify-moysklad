import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './fixtures/winter-runtime.mjs';
import {poolState,reduce} from '../worker/campaign.mjs';
import {operations} from '../worker/rewards.mjs';
import {renderDashboard} from '../worker/dashboard/page.mjs';

async function purchase(t,units=1) {
  const f=fixture(t,{production:true});
  f.env.FLOW_ENABLED='false';
  const order=f.create(60*units);
  const {data}=f.shops.get(order.id);
  // Pick the collection sector with three different variants.
  t.mock.method(crypto,'getRandomValues',a=>a.fill(Math.floor(0.06*2**32)));
  await f.event(order);
  for(let i=1;i<=units;i++) { await f.play(order,i); await f.drain(); }
  assert.equal(data.lines.length,units+1);
  const first=f.status(order.id).history[0];
  assert.equal(first.sector,3);
  assert.equal(first.status,'current');
  const original=[...data.mutations];
  order.cancelledAt=new Date(f.time()).toISOString();
  order.displayFulfillmentStatus='FULFILLMENT_NOT_REQUIRED';
  order.fulfillmentOrders.nodes[0].status='CLOSED';
  for(const line of data.lines) line.currentQuantity=0;
  const key=order.id+'/'+first.id;
  return {f,order,data,first,key,original,pool:()=>poolState(f.storage.kv),
    cancel:async()=>{await f.event(order,'cancel');await f.drain();}};
}

test('return: eligible restores exactly the won variant, keeps history and sends nothing',async t=>{
  const {f,order,data,first,pool,original,cancel}=await purchase(t);
  data.pageSize=1;
  const stock=pool().prizes[first.sector];
  const before=f.storage.kv.get('wheel:v4:inventory').variants[first.sector];
  await cancel();
  const p=pool().prizes[first.sector];
  assert.equal(pool().free,152);
  assert.equal(p.remaining,stock.remaining+1);
  assert.equal(p.won,0);
  assert.equal(p.drawn,1);
  assert.deepEqual(f.storage.kv.get('wheel:v4:inventory').variants[first.sector],[...before,p.skus.indexOf(first.sku)]);
  const snapshot=f.status(order.id);
  assert.equal(snapshot.remaining,0);
  assert.equal(snapshot.history.length,1);
  assert.equal(snapshot.history[0].released,true);
  assert.equal(snapshot.history[0].status,'cancelled');
  assert.equal(snapshot.history[0].id,first.id);
  assert.deepEqual(data.mutations,original);
  assert.equal(f.notices.length+f.mail.length,0);
});

test('return: unsafe partial refund leaves the gift spent, even if its quantity is zero',async t=>{
  const {order,pool,cancel}=await purchase(t);
  order.cancelledAt=null;
  order.displayFinancialStatus='PARTIALLY_REFUNDED';
  await cancel();
  assert.equal(pool().free,151);
});

for (const [name,change] of Object.entries({
  shipped:({order,data})=>{order.fulfillments=[shipment(data.lines[1].id)];},
  incomplete:({order})=>{order.fulfillments=[shipment('paid',true)];},
  inconsistent:({order})=>{order.displayFulfillmentStatus='FULFILLED';},
  unknownQuantity:({data})=>{delete data.lines[1].currentQuantity;},
  wrongVariant:({data})=>{data.lines[1].variant.id='other';},
  duplicate:({data})=>{data.lines.push({...data.lines[1],id:'duplicate'});},
  missingMarker:({data})=>{data.lines[1].discountAllocations=[];},
  paid:({data})=>{data.lines[1].discountedTotalSet.shopMoney.amount='1.00';},
})) test('return: unsafe '+name+' requires review without changing stock',async t=>{
  const a=await purchase(t);
  change(a);
  await a.cancel();
  assert.equal(a.pool().free,151);
  assert.equal(a.f.status(a.order.id).history[0].status,'current');
  assert.deepEqual(a.data.mutations,a.original);
  assert.equal(a.f.app.jobs.get('returnGift/'+a.key)?.status,'failed');
});

function shipment(id,truncated=false) {
  return {id:'shipment',fulfillmentLineItems:{nodes:[{lineItem:{id}}],pageInfo:{hasNextPage:truncated}}};
}

test('return: eligible mixed shipment restores only a different unshipped gift',async t=>{
  const {order,data,pool,cancel,f}=await purchase(t,2);
  order.displayFulfillmentStatus='PARTIALLY_FULFILLED';
  order.fulfillments=[shipment(data.lines[1].id)];
  await cancel();
  assert.equal(pool().free,151);
  assert.deepEqual(f.status(order.id).history.map(a=>a.status),['current','cancelled']);
});

test('return: replay of a legacy cancellation, duplicate events and restart is safe',async t=>{
  const {f,order,data,key,pool,original}=await purchase(t);
  reduce(f.storage.kv,order.id,0,true);
  const action={type:'checkGift',jobId:'delivery/'+key,reason:'Проверка отмены'};
  f.env.DASHBOARD_ADMIN='manager@example.test';
  const actor=f.env.DASHBOARD_ADMIN;
  const page=async()=>renderDashboard(await f.app.dashboard(actor,{type:'view'}),new URLSearchParams('view=orders'),'test');
  assert.match(await page(),/Проверить возврат/);
  assert.equal((await f.app.dashboard('outsider@example.test',action)).status,403);
  assert.equal((await f.app.dashboard(actor,action)).ok,true);
  assert.equal((await f.app.dashboard(actor,action)).status,409);
  assert.equal(pool().free,151);
  f.restart();
  await Promise.all([f.app.runner.run('returnGift/'+key),f.app.runner.run('returnGift/'+key)]);
  f.restart();
  await f.event(order,'cancel-duplicate');
  await f.drain();
  assert.equal(pool().free,152);
  assert.equal(f.app.jobs.report().filter(j=>j.type==='returnGift').length,1);
  assert.equal((await f.app.dashboard(actor,action)).status,409);
  assert.deepEqual(data.mutations,original);
  assert.equal((await f.app.dashboard(actor,{type:'view'})).audit.total,1);
  assert.match(await page(),/Возвращено в фонд/);
  assert.doesNotMatch(await page(),/Проверить возврат/);
});

test('return: replay waits for zero quantity after an early Shopify cancellation',async t=>{
  const {f,pool,cancel,data,key}=await purchase(t);
  data.lines[1].currentQuantity=1;
  await cancel();
  assert.equal(pool().free,151);
  assert.equal(f.app.jobs.get('returnGift/'+key).error,'GIFT_REMOVAL_PENDING');
  data.lines[1].currentQuantity=0;
  f.advance(60000);
  await f.drain();
  assert.equal(pool().free,152);
});

test('return: eligible cancellation after full refund with no cancellation date',async t=>{
  const {f,order,pool,cancel}=await purchase(t);
  const date=order.cancelledAt;
  order.cancelledAt=null;
  order.displayFinancialStatus='REFUNDED';
  await f.event(order,'refund');
  await f.drain();
  assert.equal(pool().free,151);
  order.cancelledAt=date;
  await cancel();
  assert.equal(pool().free,152);
});

test('return: replay after Shopify timeout keeps stock unchanged until confirmed',async t=>{
  const {f,order,pool,cancel,key}=await purchase(t);
  const admin=f.app.runner.admin;
  f.app.runner.admin=async(q,v)=>{
    if(q===operations.order)throw Error('Network interruption');
    return admin(q,v);
  };
  await cancel();
  assert.equal(pool().free,151);
  assert.equal(f.app.jobs.get('returnGift/'+key).status,'queued');
  f.restart();
  f.advance(60000);
  await f.drain();
  assert.equal(pool().free,152);
  assert.equal(f.status(order.id).history[0].released,true);
});

test('return: admin confirms a reviewed cancellation once, without another delivery',async t=>{
  const {f,order,data,key,pool,original,cancel,first}=await purchase(t);
  const actor=f.env.DASHBOARD_ADMIN='manager@example.test';
  const viewer=f.env.DASHBOARD_VIEWERS='viewer@example.test';
  const action={type:'confirmCancellation',jobId:'returnGift/'+key,reason:'Склад подтвердил отсутствие отгрузки'};
  const view=who=>f.app.dashboard(who,{type:'view'});
  const page=async who=>renderDashboard(await view(who),new URLSearchParams('view=errors'),'test');
  const confirm=()=>f.app.dashboard(actor,action);
  assert.equal((await confirm()).status,409);
  data.lines[1].discountAllocations=[];
  await cancel();
  assert.match(await page(actor),/Подтвердить отмену/);
  assert.doesNotMatch(await page(viewer),/Подтвердить отмену/);
  assert.equal((await f.app.dashboard(viewer,action)).status,403);
  assert.equal((await f.app.dashboard(actor,{...action,reason:' '})).status,400);
  assert.equal((await f.app.dashboard(actor,{...action,jobId:'delivery/'+key})).status,409);
  assert.equal(pool().free,151);
  const before=f.storage.kv.get('wheel:v4:inventory').variants[first.sector];
  assert.equal((await confirm()).ok,true);
  f.restart();
  assert.equal((await confirm()).status,409);
  assert.equal((await f.app.dashboard(actor,{...action,type:'retry'})).status,409);
  await f.event(order,'duplicate-cancel');
  await f.drain();
  assert.equal(pool().free,152);
  assert.deepEqual(f.storage.kv.get('wheel:v4:inventory').variants[first.sector],
    [...before,pool().prizes[first.sector].skus.indexOf(first.sku)]);
  assert.equal(f.status(order.id).history[0].released,true);
  assert.equal(f.app.jobs.get(action.jobId).status,'done');
  assert.match(await page(actor),/Открытых ошибок нет/);
  assert.doesNotMatch(await page(actor),/Подтвердить отмену/);
  const {audit}=await view(actor);
  assert.equal(audit.total,1);
  assert.deepEqual(audit.entries[0],{...action,actor,at:audit.entries[0].at,before:'current',after:'returned'});
  assert.deepEqual(data.mutations,original);
});
