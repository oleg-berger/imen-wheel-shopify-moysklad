import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,worker} from './fixtures/winter-runtime.mjs';
import {poolState,listPrizes} from '../worker/campaign.mjs';

for(const batch of [false,true]) test('T20 ten buyers draw the full fund with duplicate requests and reconciled Shopify receipts, batch='+batch,async t=>{
  const f = fixture(t);
  if (batch) {
    f.env.GIFT_BATCH_FROM=new Date(f.time()).toISOString();
    for (const p of listPrizes()) for (const sku of p.skus) f.variantIds.set(sku,'gid://shopify/ProductVariant/'+sku);
  }
  const orders = ['SI','IL','GB','AU','MT','DE','ES','FR','SK','US'].map((country,i)=>f.create((i<2?16:15)*60,country));
  const latency = [];
  let repeats = 0;
  await Promise.all(orders.map(o=>f.event(o)));
  assert.equal(poolState(f.storage.kv).reserved,152);
  const begin = performance.now();
  await Promise.all(orders.map(async(o,index)=>{
    const count = f.status(o.id).remaining;
    for (let n=1;n<=count;n++) {
      const started = performance.now();
      const snapshot = await f.play(o,n);
      latency.push(performance.now()-started);
      assert.equal(snapshot.history.length,n);
      if ((n+index)%4===0) {
        const replay = await f.play(o,n);
        repeats++;
        assert.equal(replay.history.at(-1).sku,snapshot.history.at(-1).sku);
        assert.equal(replay.history.length,n);
      }
    }
  }));
  const drain = performance.now();
  await f.drain();
  if (batch) for (let i=0;i<3;i++) { f.advance(2100); await f.drain(); }
  const end = performance.now();
  const jobs = f.app.jobs.report();
  const errors = jobs.filter(j=>j.error);
  const results = orders.flatMap(o=>f.status(o.id).history);
  const pool = poolState(f.storage.kv);
  latency.sort((a,b)=>a-b);
  const stats = {spins:latency.length,repeats,errors:errors.length,p50:latency[Math.floor(latency.length*.5)].toFixed(2),
    p95:latency[Math.floor(latency.length*.95)].toFixed(2),queueMs:(end-drain).toFixed(2),totalMs:(end-begin).toFixed(2)};
  t.diagnostic(JSON.stringify(stats));
  assert.deepEqual(errors.slice(0,1),[]);
  assert.equal(pool.free,0);
  assert.equal(pool.reserved,0);
  assert.ok(pool.closed);
  assert.equal(results.length,152);
  assert.equal(results.filter(a=>a.status==='current').length,110);
  assert.equal(results.filter(a=>a.status==='issued').length,42);
  assert.equal(new Set(results.filter(a=>a.kind==='card').map(a=>a.code)).size,42);
  for (const prize of pool.prizes) assert.equal(results.filter(a=>a.sector===prize.sector).length,prize.limit);
  assert.equal(f.mail.length,42);
  assert.equal(f.notices.filter(m=>m.includes('Розыгрыш завершён')).length,1);
  assert.equal(jobs.filter(j=>j.type==='delivery' && j.status==='done').length,batch?42:152);
  if (batch) {
    for (const {id} of orders) {
      const n=f.status(id).history.filter(a=>a.kind==='gift').length;
      const {data}=f.shops.get(id);
      assert.equal(data.applied.length,Number(n>0));
      assert.equal(data.lines.length,n+1);
      assert.equal(f.app.jobs.get('telegram/gift-summary-'+id)?.status,n>=2?'sent':undefined);
    }
  }
});

test('T14 worker queue handles duplicate messages, enqueue failure, and fallback for lost messages',async t=>{
  const f = fixture(t);
  const messages = [];
  f.env.TASKS = {async send(body) { messages.push(body); }};
  const o = f.create(180);
  await f.event(o);
  await f.play(o,1);
  await f.app.alarm();
  assert.equal(messages.length,1);
  const tuple = {body:messages[0],ack(){},retry(){assert.fail('unexpected queue failure');}};
  await Promise.all([worker.queue({messages:[tuple]},f.env),worker.queue({messages:[tuple]},f.env)]);
  assert.ok(['current','issued'].includes(f.status(o.id).history[0].status));
  await f.play(o,2);
  await f.drain();
  assert.equal(f.status(o.id).history[1].status,'won');
  f.advance(60001);
  await f.drain();
  assert.ok(['current','issued'].includes(f.status(o.id).history[1].status));
  f.env.TASKS.send = async()=>{throw Error('queue unavailable');};
  await f.play(o,3);
  await f.drain();
  assert.ok(['current','issued'].includes(f.status(o.id).history[2].status));
  assert.equal(f.app.jobs.report().filter(j=>j.type==='delivery' && j.status==='done').length,3);
});

test('T10 a failed delivery job insert rolls back the draw, stock, code and hold together',async t=>{
  const f = fixture(t);
  const order = f.create(60);
  await f.event(order);
  f.storage.sql.exec("CREATE TRIGGER reject_job BEFORE INSERT ON work WHEN NEW.type='delivery' BEGIN SELECT RAISE(ABORT,'storage fault'); END");
  await assert.rejects(f.play(order,1),/storage fault/);
  assert.equal(f.status(order.id).history.length,0);
  assert.equal(poolState(f.storage.kv).reserved,1);
  assert.equal(poolState(f.storage.kv).prizes.reduce((n,p)=>n+p.remaining,0),152);
  f.storage.sql.exec('DROP TRIGGER reject_job');
  await f.play(order,1);
  await f.drain();
  assert.equal(f.status(order.id).history.length,1);
});
