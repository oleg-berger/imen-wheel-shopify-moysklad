import {redistribute} from './odds.mjs';
// Catalog and limits from the IMÉN Christmas prize workbook, sheet “Призы”, rows 11–26.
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
    id: 'israel',
    countries: ['IL'],
    excludes: prize => prize.id !== 'gift-8' && chemicalPrizes.has(prize.id),
  },
  {
    id: 'chemicals',
    countries: ['SI'],
    excludes: prize => chemicalPrizes.has(prize.id),
  },
  {
    id: 'pedicureLamp',
    countries: ['AE','KW','QA','SA','EG','AU','NZ','SG','IN','ID','AM',
      'AZ','KZ','AR','BO','BR','CL','CO','EC','MX','GB','MT'],
    excludes: prize => prize.skus.includes('6961136624178'),
  },
];

// This campaign has its own ledger. Never import expiring demo holds or preset wins.
const inventoryKey = 'wheel:v4:inventory';
const orderKey = orderId => 'wheel:v4:order:' + orderId;
const cardValidity = 90 * 86_400_000;

function fail(code) {
  throw Object.assign(new Error(code), {code});
}

export function countryCode(value) {
  const country = typeof value === 'string' ? value.trim().toUpperCase() : '';
  return /^[A-Z]{2}$/.test(country) && !['XX', 'ZZ'].includes(country) ? country : null;
}

function ruleFor(country) {
  return shippingRules.find(rule => rule.countries.includes(country));
}

function freshPool() {
  return {
    stock: [...limits], disabled: limits.map(() => false),
    won: limits.map(() => 0), drawn: limits.map(() => 0),
    // A returned SKU goes behind the other variants. Editing stock never advances the cycle.
    variants: catalog.map(p => p.variants.length
      ? Array.from({length: p.limit}, (_, i) => i % p.skus.length)
      : null),
    reserved: 0, byRule: Object.fromEntries(shippingRules.map(rule => [rule.id, 0])),
    closed: false, paused: false,
  };
}

function inventory(storage) {
  return storage.get(inventoryKey) ?? freshPool();
}

// A lost commit response may already be reflected in Shopify's stock. Keep the
// physical allocation intact but promise only the safely drawable prefix of
// the variant queue. A later inventory read resolves the temporary restriction.
function drawable(pool,prize) {
  const n=pool.stock[prize.sector];
  if (!n || !prize.skus.some(sku=>pool.supply?.[sku]?.uncertainUnits)) return n;
  const budgets=prize.skus.map(sku=>{
    const row=pool.supply[sku];
    return row?.uncertainUnits ? Math.max(0,row.available-row.pending-(pool.safety?.[sku] ?? 0)) : n;
  });
  const queue=pool.variants[prize.sector];
  if (!queue) return Math.min(n,budgets[0]);
  for (let i=0;i<n;i++) if (budgets[queue[i]]-- <= 0) return i;
  return n;
}

// The two sets of prohibited prizes are disjoint, so the two groups together
// can receive the entire catalog. Check total capacity and each group separately.
// This stays sufficient even after a sector is disabled or its stock changes.
function capacity(pool, rule) {
  const units = catalog.reduce((sum, prize) => {
    if (pool.disabled[prize.sector] || rule?.excludes(prize)) return sum;
    return sum + drawable(pool,prize);
  }, 0);
  // SI holds also consume the wider IL pool. Legacy holds stay in the stricter group.
  const held = rule?.id === 'israel' ? pool.byRule.chemicals + (pool.byRule.israel ?? 0)
    : rule ? pool.byRule[rule.id] : pool.reserved;
  return units - (rule && pool.bonusHeld ? 1 : 0) - held;
}

// A stock revision changes on draws, returns and administrative edits. The Shopify
// snapshot itself never grants new attempts. Only an explicit refill can do that.
function stockChanged(pool) {
  pool.stockRevision = (pool.stockRevision ?? 0) + 1;
}

function lines(pool, sector) {
  const p = catalog[sector];
  const queue = pool.variants[sector]?.slice(0,pool.stock[sector]);
  return p.skus.map((sku,index)=>{
    const {available=null,pending=0} = pool.supply?.[sku] ?? {};
    const safety = pool.safety?.[sku] ?? 0;
    const allocated = queue ? queue.filter(i=>i===index).length : pool.stock[sector];
    return {sku,label:p.variants[index] ?? p.label,available,pending,safety,allocated};
  });
}

function deficit(pool) {
  return capacity(pool)<0 || shippingRules.some(rule=>capacity(pool,rule)<0);
}

export function stockDetails(storage,sector) {
  const pool = inventory(storage);
  return {sector,revision:pool.stockRevision ?? 0,remaining:pool.stock[sector],won:pool.won[sector],
    limit:pool.limits?.[sector] ?? limits[sector],lines:lines(pool,sector)};
}

export function reconcileSupply(storage,supply) {
  const pool = structuredClone(inventory(storage));
  pool.supply = supply;
  const cuts = [];
  for (const p of catalog) {
    const i = p.sector;
    if (!p.skus.length) continue;
    const counts = lines(pool,i).map(row=>{
      // A commit with a lost response may already be deducted. Cut only proven
      // shortages, and protect the uncertain units from new draws below.
      const pending=row.pending-(supply[row.sku]?.uncertainUnits ?? 0);
      // A failed lookup is not evidence of a sale. Never erase an allocation on a partial read.
      if (row.allocated && row.available===null) fail('INVENTORY_INCOMPLETE');
      const keep = Math.min(row.allocated,Math.max(0,(row.available ?? 0)-row.safety-pending));
      if (keep < row.allocated) cuts.push({sku:row.sku,removed:row.allocated-keep});
      return keep;
    });
    const next = counts.reduce((n,v)=>n+v,0);
    if (next===pool.stock[i]) continue;
    if (pool.variants[i]) pool.variants[i] = pool.variants[i].slice(0,pool.stock[i]).filter(v=>counts[v]-- > 0);
    pool.stock[i] = next;
  }
  if (cuts.length) stockChanged(pool);
  storage.put(inventoryKey,pool);
  return {cuts,blocked:deficit(pool),revision:pool.stockRevision ?? 0};
}

export function refill(storage,{sector,revision,items},supply) {
  const pool = structuredClone(inventory(storage));
  const p = catalog[sector];
  if (!Number.isInteger(sector) || !p || revision!==(pool.stockRevision ?? 0) ||
      !Array.isArray(items) || items.length!==(p.skus.length || 1)) fail('INVALID_CONFIG');
  const count = n=>Number.isSafeInteger(n) && n>=0 && n<=100000;
  if (p.skus.length && !supply) fail('INVENTORY_CONFIG');
  if (supply) pool.supply=supply;
  const before = lines(pool,sector);
  let added=0, changed=false;
  pool.safety ??= {};
  if (pool.variants[sector]) pool.variants[sector] = pool.variants[sector].slice(0,pool.stock[sector]);
  for (const [i,item] of items.entries()) {
    if (!item || !count(item.add) || !count(item.safety)) fail('INVALID_CONFIG');
    if (p.skus.length) {
      const row = before[i];
      if (item.sku!==row.sku || !pool.supply || ((item.add || item.safety!==row.safety) && row.available===null) ||
          row.allocated+item.add>Math.max(0,(row.available ?? 0)-item.safety-row.pending)) fail('STOCK_LIMIT');
      changed ||= item.safety!==row.safety;
      pool.safety[row.sku]=item.safety;
    } else if (item.sku!==null || item.safety!==0) fail('INVALID_CONFIG');
    added+=item.add;
  }
  if (!added && !changed) fail('INVALID_CONFIG');
  pool.limits ??= [...limits];
  const next = pool.stock[sector]+added;
  pool.limits[sector]=Math.max(pool.limits[sector],pool.won[sector]+next);
  if (pool.limits[sector]>100000) fail('STOCK_LIMIT');
  if (pool.variants[sector]) {
    const rounds=Math.max(...items.map(v=>v.add));
    for (let round=0;round<rounds;round++) {
      items.forEach((v,i)=>{if (v.add>round) pool.variants[sector].push(i);});
    }
  }
  pool.stock[sector]=next;
  if (added && !pool.disabled[sector] && capacity(pool)>0) pool.closed=false;
  stockChanged(pool);
  storage.put(inventoryKey,pool);
  return stockDetails(storage,sector);
}

// Honor the existing v4 hold. The one-time grant has already run in production.
const bonusSector = catalog.find(p=>p.id==='card-75').sector;

function room(pool, rule, previousId) {
  const own = capacity(pool, rule);
  if (rule?.id === 'chemicals' && previousId !== 'israel') return Math.min(own, capacity(pool, ruleFor('IL')));
  if (rule?.id === 'israel' && previousId === 'chemicals') return Infinity;
  return own;
}

function weightedPrizes(pool, rule, heldId = rule?.id) {
  const protectedGroups = shippingRules.filter(other => other !== rule &&
    !(other.id === 'israel' && rule?.id === 'chemicals') &&
    !(other.id === 'chemicals' && heldId === 'chemicals') && capacity(pool, other) === 0);
  const prizes = catalog.map(p => {
    const i = p.sector;
    const shippingRestricted = rule?.excludes(p) ?? false;
    const disabled = pool.disabled[i];
    const remaining = pool.stock[i];
    const disputed=remaining && !drawable(pool,p);
    const reason = pool.bonusHeld && i===bonusSector && remaining===1 ? 'reserved' : disabled ? 'disabled' : shippingRestricted ? 'shipping-restricted'
      : !remaining ? 'sold-out' : disputed || protectedGroups.some(group => !group.excludes(p)) ? 'reserved' : null;
    return {
      ...p, limit:pool.limits?.[i] ?? p.limit, skus: [...p.skus], variants: [...p.variants],
      remaining, disabled, shippingRestricted, reason, won: pool.won[i], drawn: pool.drawn[i],
      locked: pool.locks?.[i] ?? false,
      baseChance: pool.odds?.[i] ?? 100 * p.limit / totalUnits, chance: 0,
    };
  });

  const available = prizes.filter(p => !p.reason);
  if (!available.length) return prizes;

  // Keep 75fa4dc's whole-point transfers for exhausted (or protected) sectors.
  // Keep exact legacy units until an admin sets custom percentages.
  const units = p => pool.odds ? p.baseChance * totalUnits : limits[p.sector] * 100;
  const weights = prizes.map(p => p.reason ? 0 : units(p));
  const availableCards = available.filter(p => p.kind === 'card');
  let excludedUnits = 0;
  for (const p of prizes) {
    if (p.disabled || p.shippingRestricted) {
      excludedUnits += units(p);
    } else if (p.reason && availableCards.length) {
      const freed = units(p);
      const parts = Math.max(1, Math.floor(freed / totalUnits));
      for (let i = 0; i < parts; i++) {
        const recipient = availableCards[i % availableCards.length];
        weights[recipient.sector] += i === parts - 1 ? freed - i * totalUnits : totalUnits;
      }
    }
  }
  // With no cards, normalization spreads the depleted share proportionally.
  // Shipping and disabled shares are pooled once, then divided equally.
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const excludedShare = excludedUnits / totalUnits;
  for (const p of available) {
    p.chance = (100 - excludedShare) * weights[p.sector] / total + excludedShare / available.length;
  }
  return prizes;
}

export function listPrizes() {
  return weightedPrizes(freshPool());
}

function describePool(pool, rule) {
  return {
    oddsRevision: pool.oddsRevision ?? 0, free: Math.max(0,capacity(pool)), reserved: pool.reserved, closed: pool.closed, paused: pool.paused || deficit(pool),
    shortage:deficit(pool),stockRevision:pool.stockRevision ?? 0,
    prizes: weightedPrizes(pool, rule),
  };
}

export function poolState(storage, country = 'DE') {
  return describePool(inventory(storage), ruleFor(countryCode(country)));
}

function snapshot(order, pool) {
  const history = order?.history ?? [];
  const remaining = order?.remaining ?? 0;
  const prizes = weightedPrizes(pool, ruleFor(order?.shippingCountry), order?.ruleId);
  if (order?.bonus && remaining) {
    if (!pool.bonusHeld || pool.disabled[bonusSector] || !pool.stock[bonusSector]) fail('BONUS_UNAVAILABLE');
    for (const prize of prizes) prize.chance = prize.sector===bonusSector ? 100 : 0;
    prizes[bonusSector].reason = null;
  }
  return {
    allocated: history.length + remaining, remaining, history,
    deadline: order?.deadline ?? null, shippingCountry: order?.shippingCountry ?? null,
    pending: !!order && !order.shippingCountry && !order.cancelled,
    conflict: order?.conflict ?? false, cancelled: order?.cancelled ?? false,
    prizes,
  };
}

export function state(storage, orderId) {
  return snapshot(storage.get(orderKey(orderId)), inventory(storage));
}

// All mutations run inside the caller's Durable Object SQLite transactionSync.
// The scheduler owns the manual/auto boundary. A deadline never frees a hold.
function save(storage, orderId, order, pool) {
  storage.put(inventoryKey, pool);
  storage.put(orderKey(orderId), order);
  return snapshot(order, pool);
}

function hold(pool, order, amount, ruleId = order.ruleId) {
  if (pool.reserved < order.remaining || (order.ruleId && pool.byRule[order.ruleId] < order.remaining)) {
    fail('INCONSISTENT_HOLD');
  }
  pool.reserved += amount - order.remaining;
  if (order.ruleId) pool.byRule[order.ruleId] -= order.remaining;
  if (ruleId) pool.byRule[ruleId] = (pool.byRule[ruleId] ?? 0) + amount;
  if (order.bonus && order.remaining && !amount) delete pool.bonusHeld;
  order.remaining = amount;
  order.ruleId = ruleId;
}

function refreshAddress(pool, order, country) {
  order.shippingCountry = country;
  if (!country) return;
  const rule = ruleFor(country);
  const nextRule = rule?.id ?? null;
  const incompatible = rule && order.history.some(award => !award.released && rule.excludes(catalog[award.sector]));
  // While an address is disputed the old reservation still protects its units.
  const lacksStock = rule && nextRule !== order.ruleId && room(pool, rule, order.ruleId) < order.remaining;
  order.conflict = Boolean(incompatible || lacksStock);
  if (!order.conflict) hold(pool, order, order.remaining, nextRule);
}

function validateAttempts(attempts) {
  if (!Number.isSafeInteger(attempts) || attempts < 0) fail('INVALID_ATTEMPTS');
}

export function reserve(storage, orderId, attempts, {now = Date.now(), deadline = null, shippingCountry} = {}) {
  validateAttempts(attempts);
  if (!Number.isSafeInteger(now) || (deadline !== null && !Number.isSafeInteger(deadline))) fail('INVALID_TIME');
  const pool = inventory(storage);
  const previous = storage.get(orderKey(orderId));
  const country = countryCode(shippingCountry);
  if (previous && (previous.cancelled || (previous.shippingCountry === country && !previous.conflict))) {
    return snapshot(previous, pool);
  }
  const order = previous ?? {
    deadline, remaining: 0, history: [], ruleId: null, conflict: false, cancelled: false,
    pendingAttempts: pool.closed || pool.paused || deficit(pool) ? 0 : attempts,
  };
  refreshAddress(pool, order, country);
  if (country && order.pendingAttempts !== null) {
    // An order is allocated once, including partial and zero allocations.
    const rule = ruleFor(country);
    const available = pool.closed || pool.paused || deficit(pool) ? 0 : Math.min(capacity(pool), room(pool, rule));
    hold(pool, order, Math.min(order.pendingAttempts, available));
    order.pendingAttempts = null;
    if (pool.reserved + pool.won.reduce((sum, n) => sum + n, 0) === (pool.limits ?? limits).reduce((n,v)=>n+v,0)) pool.closed = true;
  }
  return save(storage, orderId, order, pool);
}

function selectPrize(prizes) {
  let point = crypto.getRandomValues(new Uint32Array(1))[0] / 2**32 * 100;
  for (const p of prizes) {
    if (point < p.chance) return p;
    point -= p.chance;
  }
  fail('NO_AVAILABLE_PRIZE');
}

export function spin(storage, orderId, requestId, now = Date.now(), mode = 'manual', verifyBonusOwner) {
  if (typeof requestId !== 'string' || !requestId || requestId.length > 128) fail('INVALID_REQUEST_ID');
  if (!Number.isSafeInteger(now) || !Number.isSafeInteger(now + cardValidity)) fail('INVALID_TIME');
  if (mode !== 'manual' && mode !== 'auto') fail('INVALID_MODE');
  const pool = inventory(storage);
  const order = storage.get(orderKey(orderId));
  const current = snapshot(order, pool);
  if (current.history.some(a => a.id === requestId) || current.pending || current.conflict) return current;
  if (!current.remaining) return {...current, exhausted: true};

  if (order.bonus) {
    if (mode!=='manual' || requestId!=='wheel-spin-2' || order.history.length!==1) return current;
    if (!verifyBonusOwner?.(orderId)) fail('BONUS_UNAVAILABLE');
  }
  if (deficit(pool)) fail('INVENTORY_SHORTAGE');
  const prize = selectPrize(current.prizes);
  const variant = pool.variants[prize.sector]?.shift() ?? 0;
  const supply=pool.supply?.[prize.skus[variant]];
  if (supply?.uncertainUnits) supply.pending++;
  order.history.push({
    id: requestId, prizeId: prize.id, sector: prize.sector, kind: prize.kind, label: prize.label,
    sku: prize.skus[variant] ?? null, variantLabel: prize.variants[variant] ?? null,
    amount: prize.amount, status: 'won', createdAt: now, mode,
    expiresAt: prize.kind === 'card' ? now + cardValidity : null,
  });
  stockChanged(pool);
  pool.stock[prize.sector]--;
  pool.won[prize.sector]++;
  pool.drawn[prize.sector]++;
  hold(pool, order, order.remaining - 1);
  return save(storage, orderId, order, pool);
}

// A refund can shrink unspent entitlement, never grow it or rewrite wins.
export function reduce(storage, orderId, attempts, cancelled = false) {
  validateAttempts(attempts);
  if (typeof cancelled !== 'boolean') fail('INVALID_CANCELLATION');
  const pool = inventory(storage);
  const order = storage.get(orderKey(orderId));
  if (!order || order.cancelled) return snapshot(order, pool);
  const target = cancelled ? 0 : Math.max(0, attempts - order.history.length);
  hold(pool, order, Math.min(order.remaining, target));
  if (order.pendingAttempts !== null) order.pendingAttempts = Math.min(order.pendingAttempts, target);
  order.cancelled = cancelled;
  if (cancelled) order.conflict = false;
  else if (order.conflict) refreshAddress(pool, order, order.shippingCountry);
  return save(storage, orderId, order, pool);
}

// The caller must first verify that the item is free in Shopify. No optimistic
// release on cancellation, timeouts or ambiguous provider responses.
export function releaseAward(storage, orderId, awardId) {
  const order = storage.get(orderKey(orderId));
  const award = order?.history.find(a => a.id === awardId);
  if (!award) fail('AWARD_NOT_FOUND');
  if (award.released) return award;
  const safe = award.kind === 'card'
    ? ['revoked', 'absent', 'cancelled'].includes(award.status)
    : ['won', 'cancelled'].includes(award.status);
  if (!order.cancelled || !safe) fail('RELEASE_UNCONFIRMED');
  const pool = inventory(storage);
  const i = award.sector;
  if (pool.won[i] <= 0) fail('STOCK_LIMIT');
  if (pool.variants[i]) {
    // Legacy stock reductions left hidden variants at the tail. Return the exact awarded SKU.
    pool.variants[i].splice(pool.stock[i],0,catalog[i].skus.indexOf(award.sku));
  }
  stockChanged(pool);
  pool.stock[i]++;
  pool.won[i]--;
  award.released = true;
  if (award.status !== 'revoked') award.status = 'cancelled';
  save(storage, orderId, order, pool);
  return award;
}

export function configure(storage, change) {
  if (!change || typeof change !== 'object' || Array.isArray(change)) fail('INVALID_CONFIG');
  // Validate a copy so a rejected edit cannot leak through an in-memory KV adapter.
  const pool = structuredClone(inventory(storage));
  if ('oddsRevision' in change) {
    if (change.oddsRevision !== (pool.oddsRevision ?? 0)) fail('INVALID_CONFIG');
    if (change.restoreOdds === true && Object.keys(change).length === 2) {
      delete pool.odds;
      delete pool.locks;
      pool.oddsRevision = change.oddsRevision + 1;
      storage.put(inventoryKey, pool);
      return describePool(pool);
    }
    const {sector, percent, locked} = change;
    if (!Number.isInteger(sector) || !catalog[sector] || typeof locked !== 'boolean') fail('INVALID_CONFIG');
    if (percent !== undefined) {
      const next = redistribute(weightedPrizes(pool), sector, percent);
      if (!next) fail('INVALID_CONFIG');
      pool.odds = next;
    }
    pool.locks ??= limits.map(() => false);
    pool.locks[sector] = locked;
    pool.oddsRevision = change.oddsRevision + 1;
  }
  if ('paused' in change) {
    if (typeof change.paused !== 'boolean' || Object.keys(change).length !== 1) fail('INVALID_CONFIG');
    if (!change.paused && pool.closed) fail('CAMPAIGN_CLOSED');
    pool.paused = change.paused;
  } else {
    const {sector, remaining, disabled} = change;
    const keys = ['sector','remaining','disabled'];
    if ('oddsRevision' in change) keys.push('oddsRevision','locked','percent');
    if (!Number.isInteger(sector) || !catalog[sector] ||
        (remaining === undefined && disabled === undefined && !('oddsRevision' in change)) ||
        Object.keys(change).some(key => !keys.includes(key))) fail('INVALID_CONFIG');
    if (remaining !== undefined) {
      if (!Number.isInteger(remaining) || remaining < 0) fail('INVALID_STOCK');
      if (remaining>pool.stock[sector] && (pool.supply || pool.limits)) fail('STOCK_LIMIT');
      if (remaining + pool.won[sector] > (pool.limits ?? limits)[sector]) fail('STOCK_LIMIT');
      pool.stock[sector] = remaining;
    }
    if (disabled !== undefined) {
      if (typeof disabled !== 'boolean') fail('INVALID_CONFIG');
      pool.disabled[sector] = disabled;
    }
    if (remaining !== undefined || disabled !== undefined) stockChanged(pool);
    if (disabled===false && pool.limits && capacity(pool)>0) pool.closed=false;
    if (pool.bonusHeld && (!pool.stock[bonusSector] || pool.disabled[bonusSector])) fail('RESERVED_STOCK');
    if (capacity(pool) < 0) fail('RESERVED_STOCK');
    if (shippingRules.some(rule => capacity(pool, rule) < 0)) fail('COUNTRY_RESERVE');
  }
  storage.put(inventoryKey, pool);
  return describePool(pool);
}

// Fulfillment may attach status, provider IDs and delivery details. Preserve the original draw.
const immutableAwardFields = new Set([
  'id', 'prizeId', 'sector', 'kind', 'label', 'sku', 'variantLabel', 'amount', 'createdAt', 'expiresAt', 'mode', 'released',
]);
export function updateAward(storage, orderId, awardId, patch) {
  const order = storage.get(orderKey(orderId));
  const award = order?.history.find(a => a.id === awardId);
  if (!award) return null;
  for (const key of Object.keys(patch)) {
    if (immutableAwardFields.has(key) || ['__proto__', 'constructor', 'prototype'].includes(key)) fail('INVALID_AWARD_FIELD');
  }
  // Late fulfillment responses must not revive returned units or a redeemed code.
  if (Object.hasOwn(patch, 'status') && (award.released || award.status === 'redeemed') && patch.status !== award.status) {
    fail('AWARD_FINAL');
  }
  if (Object.hasOwn(patch, 'code') && award.code && patch.code !== award.code) fail('INVALID_AWARD_FIELD');
  Object.assign(award, patch);
  storage.put(orderKey(orderId), order);
  return award;
}
