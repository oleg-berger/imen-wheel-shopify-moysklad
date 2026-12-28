import test from 'node:test';
import assert from 'node:assert/strict';
import { listPrizes, poolState, reserve, spin, state, updateAward } from '../worker/campaign.mjs';

const now = Date.UTC(2026, 11, 18);
const day = 86_400_000;
const deadline = now + 14 * day;
function database() {
  const data = new Map();
  return {
    get: key => structuredClone(data.get(key)),
    put: (key, value) => data.set(key, structuredClone(value)),
  };
}

test('the campaign displays every worksheet sector in order with its finite limit', () => {
  const prizes = listPrizes();
  assert.deepEqual(prizes.map(p => p.limit), [2,1,5,6,6,10,20,20,20,10,10,20,10,7,3,2]);
  assert.deepEqual(prizes.filter(p => p.kind === 'card').map(p => p.amount), [25,50,75,100,200]);
  assert.equal(prizes[0].label, 'Лампа для маникюра IMÉN PLUS Sensor Control');
  assert.equal(prizes[10].label, 'Пилки IMÉN 100/180');
  assert.ok(Math.abs(prizes[2].chance - 3.289473684210526) < 1e-12);
});

const blocked = ['gift-3','gift-4','gift-5','gift-6','gift-7','gift-8','gift-10'];
test('IL allows gift-8 while SI keeps all seven exclusions', () => {
  const db = database();
  for (const shippingCountry of ['SI','IL','SK','DE']) {
    const {prizes} = reserve(db, shippingCountry, 2, {now,deadline,shippingCountry});
    const restricted = ['SI','IL'].includes(shippingCountry);
    assert.equal(prizes.length, 16);
    for (const p of prizes) {
      const excluded = restricted && blocked.includes(p.id) && !(shippingCountry==='IL' && p.id==='gift-8');
      const expected = excluded ? 0 : (p.limit + (shippingCountry==='IL' ? 57/10 : restricted ? 77/9 : 0)) * 100/152;
      assert.equal(p.shippingRestricted, excluded);
      assert.ok(Math.abs(p.chance - expected) < 1e-12, p.label);
      assert.equal(p.remaining, p.limit);
    }
    assert.ok(Math.abs(prizes.reduce((sum,p) => sum+p.chance,0)-100) < 1e-10);
    assert.deepEqual(state(db, shippingCountry, now).prizes, prizes);
  }
});

test('restricted orders redistribute across in-stock sectors only', t => {
  t.mock.method(crypto, 'getRandomValues', arr => arr.fill(0));
  const db = database();
  reserve(db, 'SI', 2, {now,deadline,shippingCountry:'SI'});
  spin(db, 'SI', 'a', now);
  const result = spin(db, 'SI', 'b', now);
  assert.deepEqual(result.history.map(a => a.prizeId), ['gift-1','gift-1']);
  assert.equal(result.prizes[0].chance, 0);
  assert.ok(Math.abs(result.prizes[1].chance - (1 + 77/8)*100/152) < 1e-12);
  reserve(db, 'DE', 2, {now,deadline,shippingCountry:'DE'});
  assert.equal(spin(db, 'DE', 'a', now).history[0].prizeId, 'gift-2');
});

test('mixed reservations protect all 95 eligible units without overbooking or leaking stock', t => {
  t.mock.method(crypto, 'getRandomValues', arr => arr.fill(0xffffffff));
  const db = database();
  assert.equal(reserve(db,'IL',40,{now,deadline,shippingCountry:'IL'}).remaining,40);
  assert.equal(reserve(db,'SI',80,{now,deadline,shippingCountry:'SI'}).remaining,55);
  assert.equal(reserve(db,'DE',100,{now,deadline,shippingCountry:'DE'}).remaining,57);
  const before = state(db,'SI',now).prizes.map(p=>p.chance);
  for (const [id,count] of [['DE',57],['SI',55],['IL',40]]) {
    for (let i=0; i<count; i++) {
      const result = spin(db,id,'r'+i,now);
      assert.equal(blocked.includes(result.history[i].prizeId) && result.history[i].prizeId!=='gift-8', id==='DE');
      if (result.remaining) assert.ok(Math.abs(result.prizes.reduce((s,p)=>s+p.chance,0)-100)<1e-10);
    }
    assert.equal(spin(db,id,'extra',now).exhausted,true);
    if (id==='DE') assert.deepEqual(state(db,'SI',now).prizes.map(p=>p.chance),before);
  }
  assert.ok(state(db,'IL',now).prizes.every(p=>!p.remaining && !p.chance));
});

test('IL can draw all twenty forms after SI exhausts its eligible prizes', () => {
  const db = database();
  reserve(db,'first',75,{now,deadline,shippingCountry:'SI'});
  for (let i=0; i<75; i++) spin(db,'first','r'+i,now);
  assert.equal(reserve(db,'forms',21,{now,deadline,shippingCountry:'IL'}).remaining,20);
  for (let i=0;i<20;i++) assert.equal(spin(db,'forms','f'+i,now).history[i].sku,'6961136652843');
  for (const shippingCountry of ['SI','IL']) {
    const result = reserve(db,shippingCountry,1,{now,deadline,shippingCountry});
    assert.equal(result.remaining,0);
    assert.ok(result.prizes.every(p=>p.chance===0));
    assert.equal(spin(db,shippingCountry,'request',now).exhausted,true);
  }
  assert.equal(reserve(db,'DE',152,{now,deadline,shippingCountry:'DE'}).remaining,57);
  assert.ok(blocked.includes(spin(db,'DE','request',now).history[0].prizeId));
});

test('an address conflict freezes the original hold, even past the deadline, until resolved', t => {
  t.mock.method(crypto, 'getRandomValues', arr => arr.fill(0));
  const db = database();
  reserve(db,'first',74,{now,deadline:now+10,shippingCountry:'SI'});
  reserve(db,'other',3,{now,deadline,shippingCountry:'DE'});
  const first = spin(db,'other','a',now).history[0];
  const updated = reserve(db,'other',3,{now,deadline,shippingCountry:'SI'});
  assert.equal(updated.remaining,2);
  assert.equal(updated.conflict,true);
  assert.deepEqual(spin(db,'other','a',now).history,[first]);
  assert.deepEqual(spin(db,'other','b',now).history,[first]);
  assert.equal(reserve(db,'new',100,{now:now+10,deadline,shippingCountry:'SI'}).remaining,0);
  assert.equal(poolState(db).reserved,76);
  const restored = reserve(db,'other',0,{now:now+10,shippingCountry:'DE'});
  assert.equal(restored.conflict,false);
  assert.equal(restored.remaining,2);
  assert.equal(restored.deadline,deadline);
  assert.equal(spin(db,'other','b',now+11).history[1].prizeId,'gift-3');
});

test('paid entitlements share capacity before any spins and a retry never grows a reservation', () => {
  const db = database();
  const options = {now,deadline,shippingCountry:'DE'};
  assert.equal(reserve(db, 'A', 150, options).remaining, 150);
  assert.equal(reserve(db, 'A', 151, options).remaining, 150);
  assert.equal(reserve(db, 'B', 5, options).remaining, 2);
  assert.equal(reserve(db, 'C', 1, options).remaining, 0);
  spin(db, 'B', 'request-one', now);
  assert.equal(spin(db, 'B', 'request-one', now + 1).remaining, 1);
  assert.equal(state(db, 'B', now).history.length, 1);
  assert.equal(reserve(db, 'D', 3, options).remaining, 0);
});

test('manual deadline leaves all remaining units reserved for automatic spins', () => {
  const db = database();
  reserve(db, 'A', 152, {now,deadline:now+10,shippingCountry:'DE'});
  const won = spin(db, 'A', 'first', now).history[0];
  const replay = spin(db, 'A', 'first', now+10, 'auto');
  assert.equal(replay.remaining, 151);
  assert.deepEqual(replay.history, [won]);
  assert.equal(won.mode,'manual');
  assert.equal(reserve(db, 'B', 152, {now:now+10,deadline,shippingCountry:'DE'}).remaining, 0);
  const automatic = spin(db, 'A', 'second', now+10, 'auto');
  assert.equal(automatic.history[1].mode,'auto');
  assert.equal(automatic.remaining, 150);
  assert.equal(poolState(db).reserved, 150);
});

test('removed demo presets cannot override randomness, cards expire after 90 days from the draw', t => {
  t.mock.method(crypto,'getRandomValues', array => array.fill(0));
  const db = database();
  reserve(db, 'demo', 2, {fixture:true,now,deadline,shippingCountry:'DE'});
  const gift = spin(db, 'demo', 'a', now).history[0];
  assert.equal(gift.sku, '6961136667380');
  assert.equal(gift.status, 'won');
  assert.equal(gift.expiresAt, null);
  assert.deepEqual(spin(db, 'demo', 'a', now+1).history, [gift]);
  crypto.getRandomValues.mock.mockImplementation(array => array.fill(0xffffffff));
  const card = spin(db, 'demo', 'b', now+1234).history[1];
  assert.equal(card.kind, 'card');
  assert.equal(card.amount, 200);
  assert.equal(card.sector, 15);
  assert.equal(card.expiresAt, now + 1234 + 90 * day);
  assert.deepEqual(state(db, 'demo', card.expiresAt).history[0], gift);
  assert.equal(updateAward(db, 'demo', card.id, {status:'issued', code:'test-card'}).status, 'issued');
  assert.equal(state(db, 'demo', now).history[1].code, 'test-card');
});

test('exhausting Cat Eye keeps its sector and transfers whole points and remainder to the three smallest cards', t => {
  t.mock.method(crypto,'getRandomValues', array => array.fill(Math.floor(0.03 * 2**32)));
  const db = database();
  const before = reserve(db, 'A', 5, {now,deadline,shippingCountry:'DE'}).prizes;
  for (let i=0; i<5; i++) spin(db, 'A', 'r'+i, now);
  const after = state(db, 'A', now);
  assert.deepEqual(after.history.map(a=>a.sku),
    ['6961136671622','6961136671028','6961136671592','6961136671608','6961136671639']);
  assert.equal(after.prizes.length, 16);
  assert.equal(after.prizes[2].chance, 0);
  assert.equal(after.prizes[2].remaining, 0);
  const gains = after.prizes.slice(11).map((p,i)=>+(p.chance-before[11+i].chance).toFixed(2));
  assert.deepEqual(gains, [1,1,1.29,0,0]);
});

test('all card sectors can sell out before gifts, all 152 awards respect SKU and unit limits', t => {
  t.mock.method(crypto,'getRandomValues', array => array.fill(0xffffffff));
  const db = database();
  reserve(db, 'A', 999, {now,deadline,shippingCountry:'DE'});
  for (let i=0; i<42; i++) spin(db, 'A', 'r'+i, now);
  const midway = state(db, 'A', now);
  assert.ok(midway.history.every(a=>a.kind==='card'));
  assert.ok(midway.prizes.slice(11).every(p=>p.chance===0));
  assert.ok(Math.abs(midway.prizes.reduce((sum,p)=>sum+p.chance,0) - 100)<1e-10);
  for (let i=42; i<152; i++) spin(db, 'A', 'r'+i, now);
  const end = state(db, 'A', now);
  assert.equal(end.remaining, 0);
  assert.equal(end.history.length, 152);
  assert.deepEqual(end.history.filter(a=>a.sector===3).map(a=>a.sku),
    ['10000067','10000068','10000069','10000067','10000068','10000069']);
  assert.ok(end.prizes.every(p=>p.remaining===0 && p.chance===0));
  assert.equal(spin(db, 'A', 'extra', now).exhausted, true);
});

test('legacy IL holds remain playable without an israel counter and cannot consume SI holds', () => {
  const db = database();
  reserve(db,'old',1,{now,deadline,shippingCountry:'SI'});
  const key = 'wheel:v4:order:old';
  db.put(key,{...db.get(key),shippingCountry:'IL'});
  const pool = db.get('wheel:v4:inventory');
  delete pool.byRule.israel;
  db.put('wheel:v4:inventory',pool);
  reserve(db,'si',74,{now,deadline,shippingCountry:'SI'});
  assert.equal(reserve(db,'il',21,{now,deadline,shippingCountry:'IL'}).remaining,20);
  assert.deepEqual(state(db,'il',now).prizes.filter(p=>p.chance).map(p=>p.id),['gift-8']);
  assert.ok(state(db,'old',now).prizes[7].chance>0);
  assert.equal(spin(db,'old','a',now).remaining,0);
  assert.equal(poolState(db).reserved,94);
});

test('address change respects both nested pools', () => {
  const db = database();
  reserve(db,'si',75,{now,deadline,shippingCountry:'SI'});
  reserve(db,'il',20,{now,deadline,shippingCountry:'IL'});
  assert.equal(reserve(db,'il',20,{now,deadline,shippingCountry:'SI'}).conflict,true);
  assert.equal(reserve(db,'si',75,{now,deadline,shippingCountry:'IL'}).conflict,false);
  assert.equal(reserve(db,'il',20,{now,deadline,shippingCountry:'SI'}).conflict,false);
});
