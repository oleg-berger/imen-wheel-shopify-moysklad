import test from 'node:test';
import assert from 'node:assert/strict';
import {
  configure, poolState, reduce, releaseAward, reserve, spin, state, updateAward,
} from '../worker/campaign.mjs';

const now = Date.UTC(2026, 11, 18, 12);
const deadline = now + 10_800_000;
const DE = {shippingCountry: 'DE', now, deadline};
const SI = {...DE, shippingCountry: 'SI'};
const GB = {...DE, shippingCountry: 'GB'};

function database() {
  const data = new Map();
  return {
    get: key => structuredClone(data.get(key)),
    put: (key, value) => data.set(key, structuredClone(value)),
  };
}

function closeTo(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-12, actual + ' vs ' + expected);
}

function assertPool(db, free, reserved, closed = false) {
  const pool = poolState(db);
  assert.deepEqual([pool.free, pool.reserved, pool.closed], [free, reserved, closed]);
  assert.equal(pool.prizes.reduce((sum, p) => sum + (p.disabled ? 0 : p.remaining), 0), free + reserved);
  for (const p of pool.prizes) {
    assert.ok(p.remaining >= 0 && p.won >= 0 && p.won + p.remaining <= p.limit);
    assert.ok(p.drawn >= p.won);
  }
}

test('unknown country blocks new and existing orders without extending the paid deadline', t => {
  t.mock.method(crypto, 'getRandomValues', array => array.fill(0));
  const db = database();
  for (const shippingCountry of [undefined, null, '  ', 'Germany', 'XX', ' ZZ ', 123]) {
    const pending = reserve(db, 'A', 3, {...DE, shippingCountry});
    assert.equal(pending.pending, true);
    assert.equal(pending.shippingCountry, null);
    assert.equal(spin(db, 'A', 'one', now).history.length, 0);
  }
  assertPool(db, 152, 0);
  reduce(db, 'A', 2);
  const allocated = reserve(db, 'A', 5, {...SI, now: deadline, deadline: deadline + 1});
  assert.equal(allocated.deadline, deadline);
  assert.equal(allocated.allocated, 2);
  assert.equal(allocated.pending, false);
  assertPool(db, 150, 2);
  reserve(db, 'A', 0, {shippingCountry: null});
  assert.equal(spin(db, 'A', 'one', deadline, 'auto').pending, true);
  assert.equal(crypto.getRandomValues.mock.callCount(), 0);
  assertPool(db, 150, 2);
  assert.equal(reserve(db, 'A', 0, {shippingCountry: ' il '}).shippingCountry, 'IL');
  assert.equal(spin(db, 'A', 'one', deadline, 'auto').remaining, 1);
  assertPool(db, 150, 1);
});

test('a conflicting award blocks both draw paths and survives an address round trip', t => {
  let point;
  t.mock.method(crypto, 'getRandomValues', array => array.fill(Math.floor(point * 2**32)));
  for (const [fraction, country, sector] of [[0.015, GB, 1], [0.03, SI, 2]]) {
    point = fraction;
    const db = database();
    reserve(db, 'A', 2, DE);
    const winner = spin(db, 'A', 'one', now).history[0];
    assert.equal(winner.sector, sector);
    const conflict = reserve(db, 'A', 0, country);
    assert.equal(conflict.conflict, true);
    assert.equal(conflict.prizes[sector].reason, 'shipping-restricted');
    assert.deepEqual(spin(db, 'A', 'two', now), conflict);
    assert.deepEqual(spin(db, 'A', 'two', deadline, 'auto'), conflict);
    assertPool(db, 150, 1);
    const restored = reserve(db, 'A', 999, {...DE, deadline: deadline + 1});
    assert.deepEqual(restored.history, [winner]);
    assert.equal(restored.conflict, false);
    assert.equal(restored.deadline, deadline);
    assert.equal(restored.remaining, 1);
    assert.equal(spin(db, 'A', 'two', deadline, 'auto').history.length, 2);
    assert.equal(reserve(db, 'A', 0, country).conflict, true);
  }
});

test('conflicting reservations still protect earlier units and can be reconciled by a refund', () => {
  const db = database();
  reserve(db, 'SI', 74, SI);
  reserve(db, 'DE', 3, DE);
  assert.equal(reserve(db, 'DE', 0, SI).conflict, true);
  assertPool(db, 75, 77);
  assert.equal(reduce(db, 'DE', 1).conflict, false);
  assert.equal(reserve(db, 'late', 1, SI).allocated, 0);
  assertPool(db, 77, 75);
  reduce(db, 'SI', 0, true);
  assert.equal(reserve(db, 'late', 5, DE).allocated, 0);
  assert.equal(reserve(db, 'new', 100, SI).allocated, 74);
  assertPool(db, 77, 75);
});

test('disabled, shipping-restricted and sold-out shares never count the same sector twice', () => {
  const db = database();
  configure(db, {sector: 2, disabled: true, remaining: 0});
  configure(db, {sector: 0, disabled: true});
  configure(db, {sector: 1, remaining: 0});
  const {prizes} = poolState(db, 'IL');
  assert.equal(prizes[2].disabled, true);
  assert.equal(prizes[2].shippingRestricted, true);
  assert.equal(prizes[0].reason, 'disabled');
  assert.equal(prizes[1].reason, 'sold-out');
  assert.equal(prizes[3].reason, 'shipping-restricted');
  const available = [7, 8, 10, 11, 12, 13, 14, 15];
  for (const p of prizes) {
    // 57 restricted units plus one disabled sector of 2 shared across 8.
    // The depleted pedicure lamp's entire share transfers to the first card.
    const expected = available.includes(p.sector) ? p.limit + 59/8 + (p.sector === 11 ? 1 : 0) : 0;
    closeTo(p.chance, 100 * expected / 152);
    closeTo(p.baseChance, 100 * p.limit / 152);
  }
  closeTo(prizes.reduce((sum, p) => sum + p.chance, 0), 100);
  assertPool(db, 144, 0);
});

test('a country change after final allocation still respects a disabled sector and the other orders', t => {
  t.mock.method(crypto, 'getRandomValues', array => array.fill(0));
  const db = database();
  reserve(db, 'A', 2, DE);
  reserve(db, 'B', 150, DE);
  reduce(db, 'B', 148);
  configure(db, {sector: 0, disabled: true});
  const next = reserve(db, 'A', 0, GB);
  assert.equal(next.conflict, false);
  assert.equal(next.remaining, 2);
  assert.equal(next.prizes[0].reason, 'disabled');
  assert.equal(next.prizes[1].reason, 'shipping-restricted');
  assertPool(db, 0, 150, true);
  const result = spin(db, 'A', 'one', deadline, 'auto');
  assert.equal(result.history[0].sector, 2);
  assert.equal(reserve(db, 'A', 0, SI).conflict, true);
  assertPool(db, 0, 149, true);
});

test('no remaining cards means proportional sold-out weights, plus equal shipping increments', () => {
  const db = database();
  for (let sector = 11; sector < 16; sector++) configure(db, {sector, remaining: 0});
  const prizes = poolState(db, 'GB').prizes;
  for (const p of prizes) {
    const allowed = p.kind === 'gift' && p.sector !== 1;
    closeTo(p.chance, allowed ? (151 * p.limit / 109 + 1/10) * 100 / 152 : 0);
  }
  for (let sector = 0; sector < 11; sector++) configure(db, {sector, disabled: true});
  assert.ok(poolState(db).prizes.every(p => p.chance === 0));
  assert.equal(reserve(db, 'none', 1, DE).remaining, 0);
  configure(db, {sector: 0, disabled: false});
  assert.equal(reserve(db, 'other', 10, DE).remaining, 2);
  assert.equal(poolState(db).prizes[0].chance, 100);
});

test('stock changes respect global and country guarantees, including disabled sectors', () => {
  for (const [destination, limit, safeSector] of [[SI, 75, 2], [GB, 151, 1]]) {
    const db = database();
    reserve(db, 'A', 152, destination);
    const before = poolState(db);
    for (const change of [{sector: 0, remaining: 1}, {sector: 0, disabled: true}]) {
      // GB has only one spare unit. Removing both lamps violates the global count too.
      const code = destination === GB && change.disabled ? 'RESERVED_STOCK' : 'COUNTRY_RESERVE';
      assert.throws(() => configure(db, change), {code});
      assert.deepEqual(poolState(db), before);
    }
    assert.equal(before.prizes[0].reason, 'reserved');
    assert.equal(before.prizes[0].chance, 0);
    assert.equal(before.prizes[0].remaining, 2);
    configure(db, {sector: safeSector, disabled: true});
    assertPool(db, 152 - limit - before.prizes[safeSector].limit, limit);
    configure(db, {sector: safeSector, disabled: false});
    assertPool(db, 152 - limit, limit);
    assert.equal(reserve(db, 'B', 152, DE).remaining, 152 - limit);
    assert.throws(() => configure(db, {sector: safeSector, disabled: true}), {code: 'RESERVED_STOCK'});
    assertPool(db, 0, 152, true);
  }
});

test('invalid changes fail without mutating stock, and awarded quantities cannot be refilled', t => {
  t.mock.method(crypto, 'getRandomValues', array => array.fill(0));
  const db = database();
  reserve(db, 'A', 2, DE);
  spin(db, 'A', 'one', now);
  const before = poolState(db);
  for (const change of [null, {}, {sector: 3}, {sector: 16, remaining: 0}, {sector: '2', remaining: 1},
    {sector: 0, disabled: 0}, {paused: 1}, {paused: true, sector: 0}, {sector: 0, remaining: 0, limit: 3}]) {
    assert.throws(() => configure(db, change), {code: 'INVALID_CONFIG'});
  }
  for (const remaining of [NaN, Infinity, -1, 1.5, '1', null]) {
    assert.throws(() => configure(db, {sector: 0, remaining}), {code: 'INVALID_STOCK'});
  }
  assert.throws(() => configure(db, {sector: 0, remaining: 2}), {code: 'STOCK_LIMIT'});
  assert.deepEqual(poolState(db), before);
  assert.equal(before.prizes[0].won, 1);
  closeTo(before.prizes[0].chance, before.prizes[0].baseChance);
});

test('rejected administrative edits leave reference-backed in-memory storage intact', () => {
  const store = new Map();
  const db = {get: key => store.get(key), put: (key, value) => store.set(key, value)};
  reserve(db, 'A', 75, SI);
  const before = poolState(db);
  assert.throws(() => configure(db, {sector: 0, remaining: 0}), {code: 'COUNTRY_RESERVE'});
  assert.deepEqual(poolState(db), before);
});

test('a pause affects new paid orders only, and a closed campaign stays closed after cancellation', () => {
  const db = database();
  reserve(db, 'existing', 149, DE);
  assert.equal(configure(db, {paused: true}).paused, true);
  assert.equal(reserve(db, 'paused', 1, DE).remaining, 0);
  assert.equal(spin(db, 'existing', 'one', now).remaining, 148);
  assert.equal(configure(db, {paused: false}).paused, false);
  assert.equal(reserve(db, 'paused', 1, DE).remaining, 0);
  assertPool(db, 3, 148);
  assert.equal(reserve(db, 'last', 10, DE).allocated, 3);
  assertPool(db, 0, 151, true);
  assert.equal(reduce(db, 'last', 0, true).cancelled, true);
  assertPool(db, 3, 148, true);
  assert.equal(reserve(db, 'late', 2, DE).remaining, 0);
  assert.throws(() => configure(db, {paused: false}), {code: 'CAMPAIGN_CLOSED'});
  assert.equal(spin(db, 'existing', 'two', deadline, 'auto').remaining, 147);
});

test('partial returns apply to unused spins only and retries cannot add entitlement', () => {
  const db = database();
  reserve(db, 'A', 5, DE);
  assert.equal(reduce(db, 'A', 3).remaining, 3);
  assert.equal(reduce(db, 'A', 5).remaining, 3);
  assertPool(db, 149, 3);
  spin(db, 'A', 'one', now);
  const wins = spin(db, 'A', 'two', now).history;
  const reduced = reduce(db, 'A', 1);
  assert.deepEqual(reduced.history, wins);
  assert.equal(reduced.remaining, 0);
  assert.equal(reduced.allocated, 2);
  assert.equal(reduced.cancelled, false);
  assert.equal(reserve(db, 'A', 5, DE).remaining, 0);
  assert.equal(spin(db, 'A', 'three', now).exhausted, true);
  assertPool(db, 150, 0);
  assert.equal(reduce(db, 'A', 0, true).cancelled, true);
  assert.deepEqual(reduce(db, 'A', 3).history, wins);
  assert.equal(reserve(db, 'A', 7, DE).cancelled, true);
  assertPool(db, 150, 0);
});

test('cancellation releases only confirmed free units, once, even when the campaign has closed', t => {
  const db = database();
  t.mock.method(crypto, 'getRandomValues', array => array.fill(0xffffffff));
  reserve(db, 'A', 152, DE);
  spin(db, 'A', 'one', now);
  spin(db, 'A', 'two', now);
  updateAward(db, 'A', 'one', {status: 'issued', code: 'first'});
  assert.throws(() => updateAward(db, 'A', 'one', {code: 'other'}), {code: 'INVALID_AWARD_FIELD'});
  updateAward(db, 'A', 'two', {status: 'redeemed'});
  assert.throws(() => releaseAward(db, 'A', 'one'), {code: 'RELEASE_UNCONFIRMED'});
  reduce(db, 'A', 0, true);
  assertPool(db, 150, 0, true);
  for (const id of ['one', 'two']) {
    assert.throws(() => releaseAward(db, 'A', id), {code: 'RELEASE_UNCONFIRMED'});
  }
  updateAward(db, 'A', 'one', {status: 'revoked'});
  assert.equal(releaseAward(db, 'A', 'one').released, true);
  assert.equal(releaseAward(db, 'A', 'one').status, 'revoked');
  assert.throws(() => updateAward(db, 'A', 'one', {status: 'issued'}), {code: 'AWARD_FINAL'});
  assert.throws(() => updateAward(db, 'A', 'two', {status: 'revoked'}), {code: 'AWARD_FINAL'});
  assertPool(db, 151, 0, true);
  assert.equal(poolState(db).prizes[15].drawn, 2);
  assert.equal(poolState(db).prizes[15].won, 1);
  assert.equal(reserve(db, 'new', 152, DE).remaining, 0);
});

test('SKU rotation survives stock adjustments, cancellation and confirmed restocking', t => {
  t.mock.method(crypto, 'getRandomValues', array => array.fill(Math.floor(0.03 * 2**32)));
  const db = database();
  configure(db, {sector: 2, remaining: 3});
  reserve(db, 'A', 1, DE);
  const first = spin(db, 'A', 'one', now).history[0];
  assert.equal(first.variantLabel, 'Bengal');
  configure(db, {sector: 2, remaining: 4});
  assert.throws(() => releaseAward(db, 'A', 'one'), {code: 'RELEASE_UNCONFIRMED'});
  updateAward(db, 'A', 'one', {status: 'current'});
  reduce(db, 'A', 0, true);
  assert.throws(() => releaseAward(db, 'A', 'one'), {code: 'RELEASE_UNCONFIRMED'});
  updateAward(db, 'A', 'one', {status: 'cancelled'});
  releaseAward(db, 'A', 'one');
  releaseAward(db, 'A', 'one');
  assertPool(db, 152, 0);
  reserve(db, 'B', 5, DE);
  for (let i = 1; i <= 5; i++) spin(db, 'B', 'draw-' + i, now);
  assert.deepEqual(state(db, 'B').history.map(award => award.variantLabel),
    ['British Shorthair', 'Maine Coon', 'Ragdoll', 'Scottish Fold', 'Bengal']);
  assertPool(db, 147, 0);
});

test('fulfillment cannot change immutable draw data or bypass the release check', () => {
  const db = database();
  reserve(db, 'A', 1, DE);
  const original = spin(db, 'A', 'one', now);
  for (const field of ['id', 'mode', 'prizeId', 'label', 'sku', 'variantLabel', 'sector', 'kind', 'amount',
    'createdAt', 'expiresAt', 'released', 'constructor', '__proto__', 'prototype']) {
    assert.throws(() => updateAward(db, 'A', 'one', {status: 'bad', [field]: 'changed'}), {code: 'INVALID_AWARD_FIELD'});
  }
  assert.deepEqual(state(db, 'A'), original);
});

test('malformed inputs and a missing inventory cannot spend an order reservation', () => {
  const db = database();
  for (const value of [-1, 0.5, NaN, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => reserve(db, 'A', value, DE), {code: 'INVALID_ATTEMPTS'});
  }
  const start = reserve(db, 'A', 1, DE);
  assert.throws(() => reduce(db, 'A', -1), {code: 'INVALID_ATTEMPTS'});
  assert.throws(() => spin(db, 'A', '', now), {code: 'INVALID_REQUEST_ID'});
  assert.throws(() => spin(db, 'A', 'one', NaN), {code: 'INVALID_TIME'});
  assert.throws(() => spin(db, 'A', 'one', now, 'fixture'), {code: 'INVALID_MODE'});
  assert.deepEqual(state(db, 'A'), start);
  db.put('wheel:v4:inventory', null);
  assert.throws(() => spin(db, 'A', 'one', now), {code: 'INCONSISTENT_HOLD'});
  assert.equal(state(db, 'A').history.length, 0);
});

test('ten requests for the last three units leave only three reservations', async () => {
  const db = database();
  reserve(db, 'earlier', 149, DE);
  const results = await Promise.all(Array.from({length: 10}, (_, i) =>
    Promise.resolve().then(() => reserve(db, 'order-' + i, 1, [SI, GB, DE][i % 3]))));
  assert.equal(results.filter(r => r.remaining === 1).length, 3);
  assert.equal(results.filter(r => r.allocated === 0).length, 7);
  assertPool(db, 0, 152, true);
});

test('interleaved manual and automatic draws across ten orders exhaust all sectors exactly once per unit', () => {
  const db = database();
  const customers = Array.from({length: 10}, (_, i) => ({
    id: 'customer-' + i, count: i < 2 ? 16 : 15, options: [SI, GB, DE][i % 3],
  }));
  for (const c of customers) assert.equal(reserve(db, c.id, c.count, c.options).remaining, c.count);
  assertPool(db, 0, 152, true);
  const awards = [];
  for (let i = 1; i <= 16; i++) {
    for (const c of customers.filter(customer => customer.count >= i)) {
      const key = 'wheel-spin-' + i;
      const result = i <= 8 ? spin(db, c.id, key, now) : spin(db, c.id, key, deadline, 'auto');
      assert.equal(result.remaining, c.count - i);
      const award = result.history.at(-1);
      assert.equal(award.id, key);
      if (c.options === SI) assert.ok(![2, 3, 4, 5, 6, 7, 9].includes(award.sector));
      if (c.options === GB) assert.notEqual(award.sector, 1);
      assert.deepEqual(spin(db, c.id, key, deadline + 1, 'auto'), result);
      awards.push(award);
      assertPool(db, 0, 152 - awards.length, true);
    }
  }
  assert.equal(awards.filter(a => a.kind === 'gift').length, 110);
  assert.equal(awards.filter(a => a.kind === 'card').length, 42);
  for (const p of poolState(db).prizes) {
    assert.equal(awards.filter(a => a.sector === p.sector).length, p.limit);
    assert.equal(p.remaining, 0);
    assert.equal(p.chance, 0);
  }
});
