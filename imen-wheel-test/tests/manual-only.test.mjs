import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './fixtures/winter-runtime.mjs';
import {canSpin, nextRefresh} from '../extensions/imen-wheel-thank-you/src/order-wheel.mjs';
import {renderDashboard} from '../worker/dashboard/page.mjs';

function exempt(f, o, marker = o.id) {
  const rows = f.app.jobs.rows(`UPDATE work SET status='skipped',payload=json_object('manualOnly',?)
    WHERE id=? AND type='auto' AND orderId=? AND status='queued' AND payload='null' RETURNING id`,
    marker, 'auto/'+o.id, o.id);
  return rows.length;
}

test('existing hold survives original deadline and restart, ordinary buyer still draws automatically',async t=>{
  const f=fixture(t,{production:true});
  const custom=f.create(62.36,'IL'), other=f.create(60,'IL');
  for (const o of [custom,other]) await f.event(o);
  const before=f.app.engine.view().pool;
  const job=(o,type)=>f.app.jobs.get(type+'/'+o.id);
  const reminder=job(custom,'reminder');
  assert.equal(exempt(f,custom),1);
  assert.equal(exempt(f,custom),0);
  assert.deepEqual(job(custom,'reminder'),reminder);
  f.restart();
  const state=()=>f.app.play({orderId:custom.id},custom.customer.id,'state');
  const opening=JSON.parse(JSON.stringify(await state()));
  assert.equal(opening.remaining,1);
  assert.equal('automaticAt' in opening,false);
  assert.equal(canSpin(opening),true);
  assert.ok(nextRefresh(opening,false,0,f.time())>=60000);
  assert.equal(f.app.engine.view().pool.reserved,before.reserved);
  assert.equal(f.app.engine.view().pool.free,before.free);
  const view=f.app.engine.view();
  const flagged=view.orders.find(o=>o.orderId===custom.id);
  assert.equal(flagged.manualOnly,true);
  assert.equal(flagged.dueAt,f.time()+10800000); // Preserved for reminder diagnostics.
  assert.equal(view.orders.find(o=>o.orderId===other.id).manualOnly,undefined);
  assert.equal(view.orders.find(o=>o.orderId===other.id).dueAt,f.time()+10800000);
  const page=renderDashboard({...view,now:f.time(),environment:'production',role:'viewer'},
    new URLSearchParams('view=schedule'),'test');
  assert.match(page,/Без срока/);
  f.advance(10800000);
  assert.equal((await f.play(other)).automatic,true);
  assert.equal(canSpin(await state()),true);
  await f.app.runner.run('auto/'+other.id);
  assert.equal(f.status(other.id).history[0].mode,'auto');
  assert.equal(f.status(other.id).remaining,0);
  await f.app.runner.run('auto/'+custom.id);
  assert.equal(f.app.engine.draw(custom.id,'wheel-spin-1','auto').remaining,1);
  assert.equal(f.status(custom.id).history.length,0);
  f.advance(30*86400000);
  await f.event(custom,'updated');
  const foreign=await f.app.play({orderId:custom.id},other.customer.id,'state');
  assert.equal(foreign.attempts,0);
  assert.equal(canSpin(await state()),true);
  await Promise.all([f.play(custom,1),f.play(custom,1)]);
  assert.equal(f.status(custom.id).history.length,1);
  assert.equal(f.status(custom.id).history[0].mode,'manual');
  assert.equal(f.status(custom.id).remaining,0);
  assert.equal(f.app.engine.view().pool.reserved,0);
  assert.equal(job(custom,'auto').status,'skipped');
});

test('manual window is owner-specific, a requeued timer cannot draw, cancellation still releases stock',async t=>{
  const f=fixture(t,{production:true});
  const o=f.create(60), control=f.create(60);
  for(const order of [o,control]) await f.event(order);
  assert.equal(exempt(f,o),1);
  assert.equal(exempt(f,control,o.id),1);
  f.advance(10800001);
  assert.equal((await f.play(control)).automatic,true);
  f.app.jobs.sql.exec("UPDATE work SET status='queued' WHERE id=?",'auto/'+o.id);
  await f.app.runner.run('auto/'+o.id);
  assert.equal(f.app.jobs.get('auto/'+o.id).status,'skipped');
  assert.equal(f.status(o.id).remaining,1);
  const before=f.app.engine.view().pool.free;
  o.cancelledAt=new Date(f.time()).toISOString();
  await f.event(o,'orders/cancelled');
  assert.equal(f.status(o.id).remaining,0);
  assert.equal(f.app.engine.view().pool.free,before+1);
  assert.equal(f.status(o.id).history.length,0);
});
