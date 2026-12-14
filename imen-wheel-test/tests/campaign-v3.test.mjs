import test from 'node:test';
import assert from 'node:assert/strict';
import { listPrizes, reserve, spin, state, updateAward } from '../worker/campaign.mjs';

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

test('paid entitlements share capacity before any spins and a retry never grows a reservation', () => {
  const db = database();
  assert.equal(reserve(db, 'A', 150, {now,deadline}).remaining, 150);
  assert.equal(reserve(db, 'A', 151, {now,deadline}).remaining, 150);
  assert.equal(reserve(db, 'B', 5, {now,deadline}).remaining, 2);
  assert.equal(reserve(db, 'C', 1, {now,deadline}).remaining, 0);
  spin(db, 'B', 'request-one', now);
  assert.equal(spin(db, 'B', 'request-one', now + 1).remaining, 1);
  assert.equal(state(db, 'B', now).history.length, 1);
  assert.equal(reserve(db, 'D', 3, {now,deadline}).remaining, 0);
});

test('expired entitlements release capacity, keep history, and do not release prizes already won', () => {
  const db = database();
  reserve(db, 'A', 152, {now,deadline:now+10});
  const won = spin(db, 'A', 'first', now).history[0];
  assert.equal(spin(db, 'A', 'second', now+10).exhausted, true);
  const replay = spin(db, 'A', 'first', now+10);
  assert.equal(replay.remaining, 0);
  assert.deepEqual(replay.history, [won]);
  assert.equal(reserve(db, 'B', 152, {now:now+10,deadline}).remaining, 151);
  assert.equal(reserve(db, 'A', 152, {now:now+10,deadline}).remaining, 0);
});

test('only the first marked two-spin order gets the Cat Eye and €25 demonstration', t => {
  t.mock.method(crypto,'getRandomValues', array => array.fill(0));
  const db = database();
  reserve(db, 'random', 2, {now,deadline});
  reserve(db, 'demo', 2, {fixture:true,now,deadline});
  reserve(db, 'also120', 2, {fixture:true,now,deadline});
  assert.equal(spin(db, 'random', 'r', now).history[0].sector, 0);
  assert.equal(spin(db, 'also120', 'r', now).history[0].sector, 0);
  const gift = spin(db, 'demo', 'a', now).history[0];
  assert.equal(gift.sku, '6961136671622');
  assert.equal(gift.status, 'won');
  assert.equal(gift.expiresAt, now + 30 * day);
  assert.deepEqual(spin(db, 'demo', 'a', now+1).history, [gift]);
  const card = spin(db, 'demo', 'b', now).history[1];
  assert.equal(card.kind, 'card');
  assert.equal(card.amount, 25);
  assert.equal(card.sector, 11);
  assert.equal(state(db, 'demo', gift.expiresAt).history[0].status, 'expired');
  assert.equal(updateAward(db, 'demo', card.id, {status:'issued', code:'test-card'}).status, 'issued');
  assert.equal(state(db, 'demo', now).history[1].code, 'test-card');
});

test('exhausting Cat Eye keeps its sector and transfers whole points and remainder to the three smallest cards', t => {
  t.mock.method(crypto,'getRandomValues', array => array.fill(Math.floor(0.03 * 2**32)));
  const db = database();
  const before = reserve(db, 'A', 5, {now,deadline}).prizes;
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
  reserve(db, 'A', 999, {now,deadline});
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
