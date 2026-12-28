import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {fixture,worker} from './fixtures/winter-runtime.mjs';
import {inventoryQuery,readInventory} from '../worker/inventory.mjs';
import {configure,listPrizes,poolState,stockDetails,spin,reserve} from '../worker/campaign.mjs';
import {renderDashboard} from '../worker/dashboard/page.mjs';

const catalog=listPrizes();
const sku=catalog[0].skus[0];
function setup(t) {
  const f=fixture(t);
  const admin=f.env.DASHBOARD_ADMIN='admin@example.test';
  f.env.DASHBOARD_VIEWERS='viewer@example.test';
  f.env.INVENTORY_LOCATION_ID='123';
  const inventory=Object.fromEntries(catalog.flatMap(p=>p.skus).map(s=>[s,100]));
  const runner=f.app.runner;
  const fallback=runner.admin;
  let calls=0;
  runner.admin=async(query,variables)=>{
    if (query!==inventoryQuery) return fallback(query,variables);
    calls++;
    assert.equal(variables.location,'gid://shopify/Location/123');
    return {productVariants:{pageInfo:{hasNextPage:false},nodes:Object.entries(inventory).map(([s,n])=>({
      sku:s,id:'gid://shopify/ProductVariant/'+s,product:{status:'ACTIVE'},
      inventoryItem:{tracked:true,inventoryLevel:{quantities:[{name:'available',quantity:n}]}}
    }))}};
  };
  const rpc=a=>f.app.dashboard(admin,a);
  const quote=async sector=>(await rpc({type:'stockQuote',sector})).quote;
  const edit=(q,adds,safety=0)=>({type:'refill',sector:q.sector,revision:q.revision,reason:'test',
    items:adds.map((add,i)=>({sku:q.lines[i]?.sku ?? null,add,safety}))});
  return {f,runner,inventory,rpc,quote,edit,kv:f.storage.kv,calls:()=>calls};
}

test('admin reads on open and save, rejects stale, unauthorized and excessive amounts, preserves odds',async t=>{
  const {f,rpc,quote,edit,kv,calls,inventory}=setup(t);
  configure(kv,{sector:0,percent:5,locked:true,oddsRevision:0});
  const q=await quote(0);
  const action=edit(q,[4],2);
  assert.equal((await f.app.dashboard(f.env.DASHBOARD_VIEWERS,action)).status,403);
  assert.equal(calls(),1);
  inventory[sku]=7;
  assert.equal((await rpc(action)).status,409);
  inventory[sku]=8;
  assert.deepEqual(await rpc(action),{ok:true});
  assert.equal(calls(),3);
  assert.equal((await rpc(action)).status,409);
  const view=await rpc({type:'view'});
  assert.equal(view.audit.total,1);
  assert.equal(view.pool.free,156);
  assert.equal(view.pool.prizes[0].limit,6);
  assert.equal(view.pool.prizes[0].baseChance,5);
  assert.equal(view.pool.prizes[0].locked,true);
  assert.match(renderDashboard(view,new URLSearchParams('view=prizes'),'nonce'),/Пополнить/);
  f.restart();
  assert.equal(stockDetails(kv,0).lines[0].safety,2);
});

test('exact variant refill replaces exhausted queue and respects per-SKU safety during sales',async t=>{
  const {rpc,quote,edit,inventory,runner,kv}=setup(t);
  const codes=catalog[2].skus;
  for (const code of codes) inventory[code]=0;
  await runner.refreshStock();
  assert.equal(poolState(kv).prizes[2].chance,0);
  inventory[codes[3]]=6;
  await runner.refreshStock();
  assert.equal(stockDetails(kv,2).remaining,0);
  const q=await quote(2);
  const action=edit(q,[0,0,0,4,0]);
  action.items[3].safety=2;
  assert.ok((await rpc(action)).ok);
  inventory[codes[3]]=3;
  await runner.refreshStock();
  assert.equal(stockDetails(kv,2).remaining,1);
  reserve(kv,'test',1,{shippingCountry:'DE'});
  t.mock.method(crypto,'getRandomValues',a=>a.fill(Math.floor(0.03*2**32)));
  assert.equal(spin(kv,'test','1').history[0].sku,codes[3]);
});

test('a shortage preserves holds and blocks draws, cards restore capacity even without Shopify',async t=>{
  const {f,kv,runner,inventory,rpc,quote,edit}=setup(t);
  reserve(kv,'old',152,{shippingCountry:'DE'});
  inventory[sku]=0;
  await runner.refreshStock();
  assert.equal(poolState(kv).shortage,true);
  assert.throws(()=>spin(kv,'old','1'),/INVENTORY_SHORTAGE/);
  assert.equal(poolState(kv).reserved,152);
  delete f.env.INVENTORY_LOCATION_ID;
  assert.equal((await rpc({type:'stockQuote',sector:0})).status,409);
  assert.ok((await rpc(edit(await quote(11),[5]))).ok);
  assert.equal(poolState(kv).free,3);
  assert.equal(poolState(kv).closed,false);
  assert.equal(reserve(kv,'new',4,{shippingCountry:'DE'}).remaining,3);
  assert.equal(poolState(kv).reserved,155);
});

test('inventory webhook is signed, location-specific, idempotent and re-reads Shopify',async t=>{
  const {f,inventory,kv}=setup(t);
  const send=(location_id,valid=true)=>{
    const body=JSON.stringify({location_id,available:900});
    return worker.fetch(new Request('https://test/webhooks/inventory-levels-update',{method:'POST',body,
      headers:{'X-Shopify-Topic':'inventory_levels/update','X-Shopify-Shop-Domain':f.env.SHOP_DOMAIN,
        'X-Shopify-Hmac-Sha256':valid?createHmac('sha256',f.env.SHOPIFY_API_SECRET).update(body).digest('base64'):'bad'}}),f.env);
  };
  assert.equal((await send(123,false)).status,401);
  await send(444);
  assert.ok(!kv.get('inventoryDirty'));
  inventory[sku]=1;
  for(let i=0;i<2;i++){
    assert.equal((await send(123)).status,200);
    assert.ok(kv.get('inventoryDirty'));
    await f.app.tick();
  }
  assert.equal(stockDetails(kv,0).remaining,1);
  assert.equal(f.notices.length,1);
  inventory[sku]=0;
  f.advance(60000);
  await f.app.tick();
  assert.equal(stockDetails(kv,0).remaining,0);
});

test('pending awards reduce capacity until Shopify confirms delivery and errors never authorize restock',async t=>{
  const {f,inventory,runner,quote,rpc,kv,edit}=setup(t);
  const order=f.create(120);
  await f.event(order);
  t.mock.method(crypto,'getRandomValues',a=>a.fill(0));
  await f.play(order,1);
  inventory[sku]=2;
  const q=await quote(0);
  assert.equal(q.lines[0].pending,1);
  assert.equal((await rpc(edit(q,[1]))).status,409);
  inventory[sku]=0;
  await assert.rejects(runner.checkDelivery(sku,'gid://shopify/ProductVariant/'+sku,0),/INVENTORY_SHORTAGE/);
  runner.admin=async()=>{throw Error('SHOPIFY_ACCESS')};
  assert.equal((await rpc(edit(q,[1]))).status,409);
  await assert.rejects(f.play(order,2),/SHOPIFY_ACCESS/);
  assert.equal(poolState(kv).reserved,1);
  assert.equal(f.status(order.id).history.length,1);
});

test('unknown inventory and incomplete pages never authorize any refill',async()=>{
  for (const hasNextPage of [false,true]) await assert.rejects(
    readInventory(async()=>({productVariants:{nodes:[],pageInfo:{hasNextPage}}}),'123'),/INVENTORY_INCOMPLETE/);
});

test('two admins cannot apply the same refill and the audit records only the successful action',async t=>{
  const {rpc,quote,edit,kv}=setup(t);
  const a=edit(await quote(0),[3]);
  const both=await Promise.all([rpc(a),rpc(a)]);
  assert.equal(both.filter(x=>x.ok).length,1);
  assert.equal(stockDetails(kv,0).remaining,5);
  assert.equal((await rpc({type:'view'})).audit.total,1);
});

test('country-specific deficit stops new reservations even if global capacity is positive',async t=>{
  const {kv,runner,inventory,quote,edit,rpc}=setup(t);
  reserve(kv,'si',75,{shippingCountry:'SI'});
  inventory[sku]=1;
  await runner.refreshStock();
  assert.ok(poolState(kv).free>0);
  assert.equal(poolState(kv).paused,true);
  assert.equal(reserve(kv,'de',1,{shippingCountry:'DE'}).remaining,0);
  await rpc(edit(await quote(11),[1]));
  assert.equal(poolState(kv).paused,false);
  assert.equal(poolState(kv).reserved,75);
});

test('stock changes never mix quantity and probability, even with no custom odds',async t=>{
  const {kv,rpc,edit,quote}=setup(t);
  const before=poolState(kv);
  assert.ok((await rpc(edit(await quote(1),[9]))).ok);
  const after=poolState(kv);
  assert.equal(after.free,161);
  assert.deepEqual(after.prizes.map(p=>p.chance),before.prizes.map(p=>p.chance));
  assert.deepEqual(after.prizes.map(p=>p.baseChance),before.prizes.map(p=>p.baseChance));
});

test('partial reads preserve allocations and report a failure instead of deleting stock',async t=>{
  const {kv,inventory,f,runner}=setup(t);
  const before=poolState(kv);
  inventory[sku]=0;
  const other=catalog[1].skus[0];
  delete inventory[other];
  await assert.rejects(runner.refreshStock(),/INVENTORY_INCOMPLETE/);
  assert.deepEqual(poolState(kv),before);
  await f.app.tick();
  assert.equal(f.app.engine.view().pool.inventoryError,true);
  inventory[other]=2;
  await runner.refreshStock();
  assert.equal(f.app.engine.view().pool.inventoryError,false);
  assert.equal(stockDetails(kv,0).remaining,0);
});

test('the last check blocks an order edit if stock sells after the draw',async t=>{
  const {f,inventory,runner}=setup(t);
  const order=f.create(60);
  await f.event(order);
  t.mock.method(crypto,'getRandomValues',a=>a.fill(0));
  await f.play(order,1);
  const saved=runner.admin;
  runner.admin=async(q,v)=>{
    const result=await saved(q,v);
    if (q===inventoryQuery) result.productVariants.nodes.find(v=>v.sku===sku).id='gid://shopify/ProductVariant/100';
    return result;
  };
  inventory[sku]=0;
  await f.drain();
  assert.equal(f.status(order.id).history.length,1);
  const delivery=f.app.jobs.report().find(j=>j.type==='delivery');
  assert.equal(delivery.error,'INVENTORY_SHORTAGE');
  inventory[sku]=1;
  f.advance(120000);
  await f.drain();
  assert.equal(f.status(order.id).history[0].status,'current');
  assert.equal(f.status(order.id).history.length,1);
});
