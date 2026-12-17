// Catalog and limits from “Рулетка_Новый_год_IMEN”, sheet “Призы”, rows 11–26.
const gifts = [
  ['Лампа для маникюра IMÉN PLUS Sensor Control', 2, ['6961136667380']],
  ['Лампа для педикюра IMÉN', 1, ['6961136624178']],
  ['Набор гель-лаков Cat Eye', 5,
    ['6961136671622', '6961136671028', '6961136671592', '6961136671608', '6961136671639'],
    ['Bengal', 'British Shorthair', 'Maine Coon', 'Ragdoll', 'Scottish Fold']],
  ['Набор цветных билдер-гелей Color Collection', 6, ['10000067', '10000068', '10000069'], ['I', 'II', 'III']],
  ['Набор гель-лаков Christmas Glitter', 6, ['10000080']],
  ['Топ IMÉN Shine', 10, ['6961136578143']],
  ['Билдер-гель IMÉN Pink 56 г', 20, ['6961136073105']],
  ['Формы Imenka Matryoshka French', 20, ['6961136652843']],
  ['Бафы IMÉN 180/180', 20, ['6961136649300']],
  ['Rubber Base IMÉN Coat', 10, ['6961136655349']],
  ['Пилки IMÉN 100/180', 10, ['6961136649317']],
];
const cards = [[25, 20], [50, 10], [75, 7], [100, 3], [200, 2]];
const catalog = [
  ...gifts.map(([label, limit, skus, variants = []], sector) => ({
    id: 'gift-' + (sector + 1), sector, kind: 'gift', label, limit, skus, variants, amount: null,
  })),
  ...cards.map(([amount, limit], index) => ({
    id: 'card-' + amount, sector: gifts.length + index, kind: 'card',
    label: 'Подарочная карта ' + amount + ' €', limit, skus: [], variants: [], amount,
  })),
];
const limits = catalog.map(p => p.limit);
const totalUnits = limits.reduce((sum, limit) => sum + limit, 0);
const chemicalPrizes = new Set(['gift-3','gift-4','gift-5','gift-6','gift-7','gift-8','gift-10']);
const shippingRules = [
  {
    id: 'chemicals',
    countries: ['SI','IL'],
    excludes: prize => chemicalPrizes.has(prize.id),
  },
  {
    id: 'pedicureLamp',
    countries: ['AE','KW','QA','SA','EG','AU','NZ','SG','IN','ID','AM',
      'AZ','KZ','AR','BO','BR','CL','CO','EC','MX','GB','MT'],
    excludes: prize => prize.skus.includes('6961136624178'),
  },
];

function storedRule(entry) {
  // Older SI/IL reservations stored only a boolean.
  const id = entry?.shippingRule ?? (entry?.restricted ? 'chemicals' : null);
  return shippingRules.find(rule => rule.id === id);
}

const giftValidity = 30 * 24 * 60 * 60 * 1000;
const inventoryKey = 'wheel:v3:inventory';
const orderKey = orderId => 'wheel:v3:order:' + orderId;

function inventory(storage) {
  return storage.get(inventoryKey) ?? { stock: [...limits], holds: [], fixtureAssigned: false };
}

function weightedPrizes(stock, rule) {
  // In these integer units 152 is one percentage point and 15200 is 100%.
  const excluded = catalog.map(p => rule?.excludes(p) ?? false);
  const weights = limits.map((limit, i) => stock[i] > 0 && !excluded[i] ? limit * 100 : 0);
  const availableCards = catalog.filter(p => p.kind === 'card' && weights[p.sector] > 0);
  if (availableCards.length) {
    for (const p of catalog) {
      if (stock[p.sector] > 0 || excluded[p.sector]) continue;
      const freed = p.limit * 100;
      const parts = Math.max(1, Math.floor(freed / totalUnits));
      for (let i = 0; i < parts; i++) {
        const recipient = availableCards[i % availableCards.length];
        weights[recipient.sector] += i === parts - 1 ? freed - i * totalUnits : totalUnits;
      }
    }
  }
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  // Keep the shipping share separate from the usual sold-out transfer to cards.
  const excludedUnits = limits.reduce((sum, n, i) => excluded[i] ? sum + n : sum, 0);
  const freed = 100 * excludedUnits / totalUnits;
  const recipients = weights.filter(weight => weight > 0).length;
  return catalog.map(p => ({
    ...p, skus: [...p.skus], variants: [...p.variants],
    remaining: stock[p.sector], shippingRestricted: excluded[p.sector],
    chance: weights[p.sector] ? (100 - freed) * weights[p.sector] / total + freed / recipients : 0,
  }));
}

export function listPrizes() {
  return weightedPrizes(limits);
}

function unexpired(deadline, now) {
  return deadline === null || now < deadline;
}

function freeEligibleUnits(pool, now, rule) {
  const stock = pool.stock.reduce((sum, n, i) => rule.excludes(catalog[i]) ? sum : sum + n, 0);
  return pool.holds.reduce((left, hold) =>
    storedRule(hold) === rule && unexpired(hold.deadline, now) ? left - hold.remaining : left, stock);
}

function snapshot(order, pool, now) {
  const remaining = order && unexpired(order.deadline, now) ? order.remaining : 0;
  const history = (order?.history ?? []).map(award => {
    if (award.kind === 'gift' && award.status === 'won' && now >= award.expiresAt) {
      return { ...award, status: 'expired' };
    }
    return award;
  });
  const rule = storedRule(order);
  // Both exclusion lists are disjoint. Once a group needs every eligible unit,
  // other groups can only draw prizes that this group cannot receive.
  let stock = pool.stock;
  for (const other of shippingRules) {
    if (other !== rule && freeEligibleUnits(pool, now, other) === 0) {
      stock = stock.map((n, i) => other.excludes(catalog[i]) ? n : 0);
    }
  }
  return {
    allocated: order?.allocated ?? 0, remaining, history,
    deadline: order?.deadline ?? null, prizes: weightedPrizes(stock, rule),
  };
}

export function state(storage, orderId, now = Date.now()) {
  return snapshot(storage.get(orderKey(orderId)), inventory(storage), now);
}

// The caller wraps mutations in a Durable Object SQLite transactionSync.
export function reserve(storage, orderId, attempts, {fixture = false, now = Date.now(), deadline = null, shippingCountry} = {}) {
  if (!Number.isSafeInteger(attempts) || attempts < 0) throw Error('Invalid attempts');
  if (!Number.isSafeInteger(now) || (deadline !== null && !Number.isSafeInteger(deadline))) throw Error('Invalid time');
  const pool = inventory(storage);
  const previous = storage.get(orderKey(orderId));
  const country = shippingCountry?.trim().toUpperCase();
  const rule = country ? shippingRules.find(r => r.countries.includes(country)) : storedRule(previous);
  if (previous && (rule === storedRule(previous) || !unexpired(previous.deadline, now))) {
    return snapshot(previous, pool, now);
  }
  // Replace a changed destination's hold, preserving its deadline and already spent attempts.
  pool.holds = pool.holds.filter(hold => hold.orderId !== orderId && unexpired(hold.deadline, now));
  const stockLeft = pool.stock.reduce((sum, n) => sum + n, 0);
  const reserved = pool.holds.reduce((sum, hold) => sum + hold.remaining, 0);
  const capacity = rule ? Math.min(stockLeft - reserved, freeEligibleUnits(pool, now, rule)) : stockLeft - reserved;
  const expires = previous ? previous.deadline : deadline;
  const remaining = unexpired(expires, now) ? Math.min(previous?.remaining ?? attempts, capacity) : 0;
  const demo = !previous && !rule && fixture === true && remaining >= 2 && !pool.fixtureAssigned;
  const history = previous?.history ?? [];
  const shippingRule = rule?.id ?? null;
  const order = {allocated: history.length + remaining, remaining, deadline: expires, fixture: demo, shippingRule, history};
  if (remaining) pool.holds.push({orderId, remaining, deadline: expires, shippingRule});
  if (demo) pool.fixtureAssigned = true;
  storage.put(inventoryKey, pool);
  storage.put(orderKey(orderId), order);
  return snapshot(order, pool, now);
}

function selectPrize(prizes, order) {
  if (order.fixture && order.history.length < 2) {
    const preset = prizes[order.history.length === 0 ? 2 : 11];
    if (preset.chance > 0) return preset;
  }
  let point = crypto.getRandomValues(new Uint32Array(1))[0] / 2**32 * 100;
  for (const p of prizes) {
    if (point < p.chance) return p;
    point -= p.chance;
  }
  throw Error('Reserved draw has no available prize');
}

export function spin(storage, orderId, requestId, now = Date.now()) {
  if (typeof requestId !== 'string' || !requestId || requestId.length > 128) throw Error('Invalid request ID');
  const pool = inventory(storage);
  const order = storage.get(orderKey(orderId));
  const current = snapshot(order, pool, now);
  if (current.history.some(a => a.id === requestId)) return current;
  if (!current.remaining) return { ...current, exhausted: true };

  const prize = selectPrize(current.prizes, order);
  const variant = prize.skus.length ? (prize.limit - prize.remaining) % prize.skus.length : 0;
  const award = {
    id: requestId, prizeId: prize.id, sector: prize.sector, kind: prize.kind, label: prize.label,
    sku: prize.skus[variant] ?? null, variantLabel: prize.variants[variant] ?? null,
    amount: prize.amount, status: 'won', createdAt: now,
    expiresAt: prize.kind === 'gift' ? now + giftValidity : null,
  };
  const hold = pool.holds.find(entry => entry.orderId === orderId);
  if (!hold || hold.remaining !== order.remaining) throw Error('Inconsistent reservation');
  pool.stock[prize.sector]--;
  hold.remaining--;
  if (!hold.remaining) pool.holds = pool.holds.filter(entry => entry.orderId !== orderId);
  order.remaining--;
  order.history.push(award);
  storage.put(inventoryKey, pool);
  storage.put(orderKey(orderId), order);
  return snapshot(order, pool, now);
}

// Fulfillment may attach status, provider IDs and delivery details. Preserve the original draw.
const immutableAwardFields = new Set([
  'id', 'prizeId', 'sector', 'kind', 'label', 'sku', 'variantLabel', 'amount', 'createdAt', 'expiresAt',
]);
export function updateAward(storage, orderId, awardId, patch) {
  const order = storage.get(orderKey(orderId));
  const award = order?.history.find(a => a.id === awardId);
  if (!award) return null;
  for (const [key, value] of Object.entries(patch)) {
    if (immutableAwardFields.has(key)) throw Error('Immutable award field: ' + key);
    if (['__proto__', 'constructor', 'prototype'].includes(key)) throw Error('Invalid award field');
    award[key] = value;
  }
  storage.put(orderKey(orderId), order);
  return award;
}
