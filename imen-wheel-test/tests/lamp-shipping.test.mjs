import test from 'node:test';
import assert from 'node:assert/strict';
import {listPrizes, reserve, spin, state} from '../worker/campaign.mjs';

const lamp = '6961136624178';
const countries = 'AE KW QA SA EG AU NZ SG IN ID AM AZ KZ AR BO BR CL CO EC MX GB MT'.split(' ');
const now = Date.UTC(2026, 11, 18);
function database() {
  const data = new Map();
  return {
    get: key => structuredClone(data.get(key)),
    put: (key, value) => data.set(key, structuredClone(value)),
  };
}

test('Pedicure lamp destinations split only its probability equally across the other 15 prizes', t => {
  // A 1.5% draw normally lands on the pedicure lamp.
  t.mock.method(crypto, 'getRandomValues', a => a.fill(Math.floor(0.015 * 2**32)));
  const original = listPrizes();
  const pedicure = original.find(p => p.skus.includes(lamp));
  assert.equal(pedicure.label, 'Лампа для педикюра IMÉN');
  const bonus = pedicure.chance / (original.length - 1);
  for (const shippingCountry of [...countries, ' gb ', 'DE', 'US', 'AT', 'SK']) {
    const db = database();
    const restricted = countries.includes(shippingCountry.trim().toUpperCase());
    const {prizes} = reserve(db, 'order', 2, {now, shippingCountry});
    assert.equal(prizes.length, 16);
    for (const p of prizes) {
      const blocked = restricted && p.skus.includes(lamp);
      assert.equal(p.shippingRestricted, blocked, shippingCountry);
      const expected = blocked ? 0 : original[p.sector].chance + (restricted ? bonus : 0);
      assert.ok(Math.abs(p.chance - expected) < 1e-12, shippingCountry + ' ' + p.label);
    }
    assert.ok(Math.abs(prizes.reduce((sum,p) => sum + p.chance, 0) - 100) < 1e-10);
    const result = spin(db, 'order', 'first', now);
    assert.equal(result.history[0].sku === lamp, !restricted, shippingCountry);
    assert.equal(result.prizes[pedicure.sector].chance, 0);
    if (restricted) {
      const next = spin(db, 'order', 'second', now);
      assert.equal(next.history[1].prizeId, 'gift-3');
    }
  }
});

test('Mixed destinations keep the last compatible prizes for each reservation', t => {
  t.mock.method(crypto, 'getRandomValues', a => a.fill(0));
  // Every prize except the lamp is needed for GB, so the SI order must get the lamp.
  for (const first of ['SI','GB']) {
    const db = database();
    assert.equal(reserve(db, 'GB', 152, {now,shippingCountry:'GB'}).remaining, 151);
    assert.equal(reserve(db, 'MT', 1, {now,shippingCountry:'MT'}).remaining, 0);
    assert.equal(reserve(db, 'SI', 2, {now,shippingCountry:'SI'}).remaining, 1);
    if (first === 'SI') assert.equal(spin(db, 'SI', 'one', now).history[0].sku, lamp);
    for (let i=0; i<151; i++) {
      const result = spin(db, 'GB', 'r'+i, now);
      assert.notEqual(result.history[i].sku, lamp);
    }
    if (first === 'GB') assert.equal(spin(db, 'SI', 'one', now).history[0].sku, lamp);
    assert.ok(state(db, 'SI', now).prizes.every(p => p.remaining===0 && p.chance===0));
  }
});

test('A saturated SI reservation leaves the other seven sectors available for lamp-restricted orders', () => {
  const db = database();
  reserve(db, 'SI', 75, {now,shippingCountry:'SI',deadline:now+10});
  const result = reserve(db, 'KZ', 100, {now,shippingCountry:'KZ'});
  assert.equal(result.remaining, 77);
  assert.deepEqual(result.prizes.filter(p=>p.chance>0).map(p=>p.id),
    ['gift-3','gift-4','gift-5','gift-6','gift-7','gift-8','gift-10']);
  const after = state(db,'KZ',now+10);
  assert.deepEqual(after.prizes, result.prizes);
  assert.equal(after.prizes.find(p=>p.skus.includes(lamp)).chance, 0);
});

test('A saturated IL reservation leaves the other six sectors available for lamp-restricted orders', () => {
  const db = database();
  reserve(db, 'IL', 95, {now,shippingCountry:'IL',deadline:now+10});
  const result = reserve(db, 'KZ', 100, {now,shippingCountry:'KZ'});
  assert.equal(result.remaining, 57);
  assert.deepEqual(result.prizes.filter(p=>p.chance>0).map(p=>p.id),
    ['gift-3','gift-4','gift-5','gift-6','gift-7','gift-10']);
  const after = state(db,'KZ',now+10);
  assert.deepEqual(after.prizes, result.prizes);
  assert.equal(after.prizes.find(p=>p.skus.includes(lamp)).chance, 0);
});

test('After a sellout the lamp share is divided only among in-stock sectors', t => {
  t.mock.method(crypto, 'getRandomValues', a => a.fill(0));
  const db = database();
  reserve(db, 'AE', 3, {now,shippingCountry:'AE'});
  spin(db, 'AE', 'one', now);
  const {prizes} = spin(db, 'AE', 'two', now);
  const available = prizes.filter(p => p.chance > 0);
  assert.equal(available.length, 14);
  assert.ok(available.every(p => !p.skus.includes(lamp)));
  for (const p of available.filter(p=>p.kind==='gift')) {
    assert.ok(Math.abs(p.chance - (p.limit + 1/14)*100/152) < 1e-12);
  }
  assert.ok(Math.abs(available.reduce((s,p)=>s+p.chance,0)-100)<1e-10);
});

test('New campaign isolates legacy reservations and protects SI stock until the address changes', () => {
  const db = database();
  db.put('wheel:v3:inventory', {
    stock:listPrizes().map(p=>p.limit), holds:[{orderId:'old',remaining:75,deadline:null,restricted:true}],
    fixtureAssigned:false,
  });
  db.put('wheel:v3:order:old', {allocated:75,remaining:75,deadline:null,restricted:true,history:[]});
  assert.equal(state(db,'old',now).remaining,0);
  assert.equal(reserve(db,'old',75,{now,shippingCountry:'SI'}).prizes.filter(p=>p.shippingRestricted).length,7);
  const other = reserve(db,'DE',1,{now,shippingCountry:'DE'});
  assert.equal(other.prizes.find(p=>p.skus.includes(lamp)).chance,0);
  const changed = reserve(db,'old',0,{now,shippingCountry:'MT'});
  assert.equal(changed.remaining,75);
  assert.ok(state(db,'DE',now).prizes.find(p=>p.skus.includes(lamp)).chance>0);
});
