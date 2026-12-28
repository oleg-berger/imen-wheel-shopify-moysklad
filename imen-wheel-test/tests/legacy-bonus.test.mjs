import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './fixtures/winter-runtime.mjs';
import {configure} from '../worker/campaign.mjs';
import {metaKey} from '../worker/engine.mjs';

// Recreate the persisted v4 records left by the one-time production grant.
// Use synthetic orders only. The production migration must never run here.
async function withHold(t) {
  const f = fixture(t,{production:true});
  t.mock.method(crypto,'getRandomValues',array=>array.fill(Math.floor(.1*2**32)));
  const owner = f.create(70,'ES'), other = f.create(70,'ES');
  for (const order of [owner,other]) {
    await f.event(order);
    await f.play(order,1);
    await f.drain();
    assert.equal(f.status(order.id).history[0].prizeId,'gift-5');
    assert.equal(f.status(order.id).history[0].status,'current');
  }
  const {id} = owner;
  const {kv,sql} = f.storage;
  const poolKey = 'wheel:v4:inventory', orderKey = 'wheel:v4:order:'+id;
  const pool = kv.get(poolKey);
  const chances = f.status(other.id).prizes.map(p=>p.chance);
  f.storage.transactionSync(()=>{
    kv.put(poolKey,{...pool,reserved:pool.reserved+1,bonusHeld:true});
    kv.put(orderKey,{...kv.get(orderKey),bonus:true,remaining:1});
    kv.put(metaKey(id),{...kv.get(metaKey(id)),entitled:2,bonusGrantedAt:f.time()});
    sql.exec("UPDATE work SET payload=? WHERE id=? AND status='skipped'",
      JSON.stringify({manualOnly:id}),'auto/'+id);
  });
  // A rollout while this old reservation is open must not move it to grouped delivery.
  f.env.GIFT_BATCH_FROM=new Date(f.time()).toISOString();
  f.restart();
  await f.app.tick();
  assert.deepEqual(f.status(other.id).prizes.map(p=>p.chance),chances);
  assert.equal(f.status(other.id).remaining,0);
  assert.equal(f.app.engine.view().pool.reserved,1);
  return {f,owner,other,sector:f.status(id).prizes.find(p=>p.id==='card-75').sector};
}

test('v4 bonus survives restart and the deadline, one manual draw consumes it exactly once',async t=>{
  const {f,owner,other,sector} = await withHold(t);
  const {id} = owner;
  const original = f.status(id).history[0];
  const stock = f.status(id).prizes[sector].remaining;
  f.advance(4*3600_000);
  await f.drain();
  assert.equal(f.app.engine.draw(id,'wheel-spin-2','auto').remaining,1);
  assert.equal((await f.app.play({orderId:id,requestId:'wheel-spin-2'},other.customer.id,'spin')).attempts,0);
  const game = await f.play(owner);
  assert.equal(game.automatic,false);
  for (const p of game.prizes) assert.equal(p.chance,p.sector===sector ? 100 : 0);
  await Promise.all([f.play(owner,2),f.play(owner,2)]);
  await f.drain();
  f.restart();
  await f.app.tick();
  await f.play(owner,2);
  const after = f.status(id);
  assert.equal(after.remaining,0);
  assert.equal(after.history.length,2);
  assert.deepEqual(after.history[0],original);
  assert.equal(f.app.jobs.get('giftBatch/'+id),undefined);
  assert.equal(f.app.jobs.get('telegram/gift-summary-'+id),undefined);
  assert.equal(after.history[1].prizeId,'card-75');
  assert.equal(after.history[1].status,'issued');
  assert.equal(after.prizes[sector].remaining,stock-1);
  assert.equal(f.app.engine.view().pool.reserved,0);
  assert.equal(f.storage.kv.get('wheel:v4:inventory').bonusHeld,undefined);
});

for (const reason of ['cancellation','partial refund']) {
  test('last reserved card stays protected until '+reason,async t=>{
    const {f,owner,other,sector} = await withHold(t);
    const check = order=>f.status(order.id).prizes[sector];
    configure(f.storage.kv,{sector,remaining:1});
    assert.equal(check(owner).chance,100);
    assert.equal(check(other).reason,'reserved');
    assert.equal(check(other).chance,0);
    for (const change of [{disabled:true},{remaining:0}]) {
      assert.throws(()=>configure(f.storage.kv,{sector,...change}),/RESERVED_STOCK/);
    }
    if (reason==='cancellation') {
      owner.cancelledAt = new Date(f.time()).toISOString();
      await f.event(owner,'orders/cancelled');
    } else {
      owner.displayFinancialStatus = 'PARTIALLY_REFUNDED';
      owner.currentSubtotalPriceSet.shopMoney.amount = '61.00';
      await f.event(owner,'updated');
    }
    await f.app.tick();
    assert.equal(f.status(owner.id).remaining,0);
    assert.equal(f.status(owner.id).history.length,1);
    assert.equal(f.app.engine.view().pool.reserved,0);
    assert.ok(check(other).chance>0);
  });
}

test('a mismatched manual timer cannot consume the held card',async t=>{
  const {f,owner,other} = await withHold(t);
  f.storage.sql.exec('UPDATE work SET payload=? WHERE id=?',
    JSON.stringify({manualOnly:other.id}),'auto/'+owner.id);
  assert.throws(()=>f.app.engine.draw(owner.id,'wheel-spin-2','manual'),/BONUS_UNAVAILABLE/);
  assert.equal(f.status(owner.id).remaining,1);
  assert.equal(f.status(owner.id).history.length,1);
});
