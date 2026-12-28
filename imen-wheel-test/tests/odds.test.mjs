import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './fixtures/winter-runtime.mjs';
import {configure,poolState,reserve,spin} from '../worker/campaign.mjs';
import {renderDashboard} from '../worker/dashboard/page.mjs';

const edit = {sector:0,percent:5,locked:true,oddsRevision:0};
const close = (a,b) => assert.ok(Math.abs(a-b)<1e-10,a+' vs '+b);
const db = () => {
  const m = new Map();
  return {get:k=>m.get(k),put:(k,v)=>m.set(k,v)};
};

test('proportional increase and decrease include codes and preserve locks until released',()=>{
  const store=db();
  const original=poolState(store);
  const first=configure(store,edit);
  for (const p of first.prizes.slice(1)) close(p.baseChance,95*p.limit/150);
  const second=configure(store,{sector:1,percent:3,locked:true,oddsRevision:1});
  assert.equal(second.prizes[0].baseChance,5);
  const third=configure(store,{sector:2,percent:1,locked:false,oddsRevision:2});
  assert.deepEqual(third.prizes.slice(0,3).map(p=>p.baseChance),[5,3,1]);
  assert.ok(third.prizes.at(-1).baseChance>second.prizes.at(-1).baseChance);
  configure(store,{sector:0,locked:false,oddsRevision:3});
  const fourth=configure(store,{sector:2,percent:7,locked:true,oddsRevision:4});
  assert.ok(fourth.prizes[0].baseChance<5);
  assert.equal(fourth.prizes[1].baseChance,3);
  assert.equal(fourth.free,original.free);
});

test('existing holds use new odds on manual and auto draws, history and stock survive restore',t=>{
  const store=db();
  reserve(store,'a',3,{shippingCountry:'DE'});
  t.mock.method(crypto,'getRandomValues',a=>a.fill(Math.floor(0.04*2**32)));
  configure(store,edit);
  const a=spin(store,'a','1');
  assert.equal(a.history[0].sector,0);
  configure(store,{...edit,sector:0,percent:2,oddsRevision:1});
  configure(store,{...edit,sector:1,oddsRevision:2});
  const b=spin(store,'a','2',Date.now(),'auto');
  assert.deepEqual(b.history.map(p=>p.sector),[0,1]);
  const before=poolState(store);
  const reset=configure(store,{restoreOdds:true,oddsRevision:3});
  assert.equal(reset.reserved,1);
  assert.equal(reset.free,before.free);
  assert.deepEqual(reset.prizes.map(p=>p.remaining),before.prizes.map(p=>p.remaining));
  assert.ok(reset.prizes.every(p=>!p.locked && p.baseChance===100*p.limit/152));
  assert.deepEqual(spin(store,'a','1').history,b.history);
});

test('shipping restrictions, disabled and sold-out sectors use custom shares once',()=>{
  const store=db();
  configure(store,{...edit,sector:1,percent:15});
  const de=poolState(store).prizes;
  const gb=poolState(store,'GB').prizes;
  close(gb[0].chance,de[0].chance+1);
  assert.equal(gb[1].chance,0);
  configure(store,{sector:1,disabled:true});
  close(poolState(store,'GB').prizes[0].chance,gb[0].chance);
  configure(store,{sector:0,remaining:0});
  for (const country of ['DE','SI','IL','GB']) {
    const rows=poolState(store,country).prizes;
    close(rows.reduce((n,p)=>n+p.chance,0),100);
    for (const p of rows) assert.equal(p.chance===0,!!p.reason);
  }
});

test('invalid edits, unavailable redistribution and stock limit failures are atomic',()=>{
  const store=db();
  const before=poolState(store);
  for (const percent of [0,-1,100,99.99999,1.123456,NaN,null,'5']) {
    assert.throws(()=>configure(store,{...edit,percent}));
  }
  assert.throws(()=>configure(store,{...edit,remaining:3}));
  assert.deepEqual(poolState(store),before);
  for (let i=1;i<16;i++) configure(store,{sector:i,locked:true,oddsRevision:i-1});
  assert.throws(()=>configure(store,{...edit,oddsRevision:15}));
});

test('admin dashboard persists, audits and rejects stale edits and unauthorized resets',async t=>{
  const f=fixture(t);
  const admin=f.env.DASHBOARD_ADMIN='admin@example.test';
  const viewer=f.env.DASHBOARD_VIEWERS='viewer@example.test';
  const rpc=action=>f.app.dashboard(admin,action);
  const action={type:'stock',reason:'test',...edit};
  const restore={type:'restoreOdds',reason:'restore',oddsRevision:1};
  for (const a of [action,restore]) assert.equal((await f.app.dashboard(viewer,a)).status,403);
  assert.equal((await rpc(action)).ok,true);
  f.restart();
  assert.equal((await rpc(action)).status,409);
  const view=await rpc({type:'view'});
  assert.equal(view.pool.oddsRevision,1);
  assert.equal(view.audit.total,1);
  assert.match(view.audit.entries[0].after.odds,/5.00000% 🔒/);
  const html=renderDashboard(view,new URLSearchParams('view=prizes'),'nonce');
  assert.match(html,/data-revision="1"/);
  assert.match(html,/Зафиксировать базовый шанс/);
  assert.match(html,/Восстановить исходные проценты/);
  assert.equal((await rpc(restore)).ok,true);
  assert.equal((await rpc(restore)).status,409);
});
