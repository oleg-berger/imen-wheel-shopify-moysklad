import test from 'node:test';
import assert from 'node:assert/strict';
import { deliverGift, issueCard, revokeCard, operations } from '../worker/rewards.mjs';

import {shopify, orderId, variantId, gift, card, code, total, zero, line, variants} from './fixtures/winter-shopify.mjs';

test('T11 adds repeat gifts as two individually discounted units and keeps the paid copy intact', async () => {
  const { args, data } = shopify();
  const paid = structuredClone(data.lines[0]);
  const first = await deliverGift(args);
  assert.deepEqual(first, { delivery:'order', orderId, variantId, quantity:1, unitPrice:0 });
  assert.equal(args.state.phase, 'done');
  assert.equal(data.calls.at(-1), 'order');
  data.pageSize = 1;
  const second = { ...args, state:null, award:{ ...gift, id:'wheel-spin-2' }, checkpoint:async next => { second.state = next; } };
  await deliverGift(second);
  await deliverGift(second);
  await deliverGift(args);
  await deliverGift({ ...args, state:null }); // even a missing local checkpoint must not append a duplicate
  assert.deepEqual(data.mutations, ['begin', 'add', 'free', 'commit', 'begin', 'add', 'free', 'commit']);
  assert.deepEqual(data.lines, [paid, line('gift-edit-1', 'IMEN wheel-spin-1'), line('gift-edit-2', 'IMEN wheel-spin-2')]);
  assert.deepEqual(data.order.totalOutstandingSet, zero());
  assert.match(operations.add, /quantity:1, allowDuplicates:true/);
  assert.match(operations.free, /percentValue:100/);
});

test('T14 resumes a lost staging response or committed receipt without repeating a mutation', async () => {
  for (const lose of ['add', 'free', 'commit']) {
    const { args, data } = shopify();
    data.lose = lose;
    await assert.rejects(deliverGift(args), { code:'SHOPIFY_UNAVAILABLE', message:'SHOPIFY_UNAVAILABLE' });
    if (lose === 'commit') {
      data.drafts.clear();
      data.order.fulfillments.push({ id:'shipped' });
    }
    await deliverGift({ ...args, state:structuredClone(args.state) });
    assert.equal(args.state.phase, 'done');
    assert.deepEqual(data.mutations, ['begin', 'add', 'free', 'commit']);
    assert.equal(data.lines.length, 2);
  }
});

test('T14 interrupted requests discard isolated, incomplete drafts but only retry commit on the original edit', async () => {
  for (const lost of ['add', 'free', 'commit']) {
    const { args, data } = shopify();
    const { admin } = args;
    args.admin = (op, vars) => {
      if (op === operations[lost]) throw Object.assign(Error('rate limited'), { status:429 });
      return admin(op, vars);
    };
    await assert.rejects(deliverGift(args), { code:'THROTTLED' });
    await deliverGift({ ...args, admin });
    assert.equal(data.drafts.size, lost === 'commit' ? 1 : 2);
    assert.equal(data.mutations.filter(x => x === 'commit').length, 1);
    assert.equal(data.drafts.get('edit-1').committed, lost === 'commit');
    assert.equal(data.lines.length, 2);
  }
});

test('T14 a failed checkpoint never permits a new order edit for a committed gift', async () => {
  for (const phase of ['committing', 'done']) {
    const { args, data } = shopify();
    const persist = args.checkpoint;
    args.checkpoint = async state => {
      if (state.phase === phase) throw Error('storage unavailable');
      await persist(state);
    };
    await assert.rejects(deliverGift(args), /storage unavailable/);
    assert.equal(data.lines.length, phase === 'committing' ? 1 : 2);
    await assert.rejects(deliverGift({ ...args, award:{ ...gift, id:'wheel-spin-2' } }), { code:'STATE_MISMATCH' });
    await deliverGift({ ...args, checkpoint:persist });
    assert.deepEqual(data.mutations, ['begin', 'add', 'free', 'commit']);
    assert.equal(args.state.phase, 'done');
  }
});

test('a partial refund retains a win, but fulfillment blocks even the beginning of an edit', async () => {
  const { args, data } = shopify();
  data.order.displayFinancialStatus = 'PARTIALLY_REFUNDED';
  data.order.fulfillments.push({ id:'shipping' });
  await assert.rejects(deliverGift(args), { code:'FULFILLMENT_STARTED' });
  assert.deepEqual(data.mutations, []);
  data.order.fulfillments = [];
  await deliverGift(args);
  assert.equal(data.lines.length, 2);
});

test('only a unique, active, exact match by SKU or any barcode is eligible', async () => {
  for (const candidates of [variants().slice(0, 1), [...variants(), { sku:gift.sku, id:'other', product:{ status:'ACTIVE' } }]]) {
    const { args, data } = shopify();
    data.variants = candidates;
    await assert.rejects(deliverGift(args), { code:'VARIANT_MISSING' });
    assert.deepEqual(data.mutations, []);
  }
  const { args, data } = shopify();
  data.variants = [{ sku:gift.sku, id:variantId, product:{ status:'ACTIVE' } }];
  await deliverGift(args);
  assert.equal(data.lines.length, 2);
});

test('the exact gift must be free in both currencies with an unchanged preview total and no balance', async () => {
  for (const tamper of [
    d => { d.totalOutstandingSet.shopMoney.amount = '0.01'; },
    d => { d.totalPriceSet.presentmentMoney.amount = '511.03'; },
    d => { d.addedLineItems.nodes[0].discountedUnitPriceSet.presentmentMoney.amount = '1.00'; },
    d => { d.addedLineItems.nodes[0].variant.id = 'other'; },
    d => { d.addedLineItems.nodes[0].quantity = 2; },
    d => { d.addedLineItems.nodes[0].hasStagedLineItemDiscount = false; },
    d => { d.stagedChanges.nodes[1].value.percentage = 99; },
    d => { d.stagedChanges.nodes.push({ __typename:'OrderStagedChangeRemoveShippingLine' }); },
    d => { d.originalOrder.id = 'other'; },
  ]) {
    const { args, data } = shopify();
    data.after = (key, result) => { if (key === 'free') tamper(result.orderEditAddLineItemDiscount.calculatedOrder); };
    await assert.rejects(deliverGift(args), { code:'RECONCILE_REQUIRED' });
    assert.equal(data.mutations.includes('commit'), false);
  }
});

test('the pre-commit refresh catches address, payment, price, editability and fulfillment changes', async () => {
  for (const [change, code] of [
    [d => { d.order.shippingAddress = null; }, 'COUNTRY_UNKNOWN'],
    [d => { d.order.shippingAddress.countryCodeV2 = 'SI'; }, 'COUNTRY_CONFLICT'],
    [d => { d.order.cancelledAt = '2026-12-22T14:00:00Z'; }, 'ORDER_NOT_PAID'],
    [d => { d.order.displayFinancialStatus = 'REFUNDED'; }, 'ORDER_NOT_PAID'],
    [d => { d.lines[0].discountedTotalSet.shopMoney.amount = '1.00'; }, 'RECONCILE_REQUIRED'],
    [d => { d.order.merchantEditable = false; }, 'ORDER_NOT_EDITABLE'],
    [d => { d.order.fulfillmentOrders.nodes[0].requestStatus = 'SUBMITTED'; }, 'FULFILLMENT_STARTED'],
    [d => { d.order.fulfillmentOrders.pageInfo.hasNextPage = true; }, 'FULFILLMENT_UNVERIFIED'],
  ]) {
    const { args, data } = shopify();
    data.after = key => { if (key === 'free') change(data); };
    await assert.rejects(deliverGift(args), { code });
    assert.equal(data.mutations.includes('commit'), false);
  }
});

test('an acknowledged edit is not a receipt if any original price, free line or order total is wrong', async () => {
  for (const change of [
    d => d.lines.pop(),
    d => { d.lines[0].discountedTotalSet.presentmentMoney.amount = '509'; },
    d => { d.lines[1].discountedUnitPriceAfterAllDiscountsSet.shopMoney.amount = '0.01'; },
    d => { d.lines[1].discountAllocations = []; },
    d => { d.lines[1].currentQuantity = 0; },
    d => d.lines.push(line('second', 'IMEN wheel-spin-1')),
    d => { d.order.currentTotalPriceSet.shopMoney.amount = '120.01'; },
    d => { d.order.totalOutstandingSet.presentmentMoney.amount = '0.01'; },
  ]) {
    const { args, data } = shopify();
    data.after = key => { if (key === 'commit') change(data); };
    await assert.rejects(deliverGift(args), { code:'RECONCILE_REQUIRED' });
    assert.equal(args.state.phase, 'committing');
    await assert.rejects(deliverGift(args), { code:'RECONCILE_REQUIRED' });
    data.drafts.clear();
    await assert.rejects(deliverGift(args), { code:'RECONCILE_REQUIRED' });
    assert.deepEqual(data.mutations, ['begin', 'add', 'free', 'commit']);
  }
});

test('T12 sends one fixed, non-combinable merchandise discount with a single global use lasting 90 days', async () => {
  const { coupon, data } = shopify();
  const result = await issueCard(coupon);
  const { input, note } = data;
  assert.deepEqual(result, { discountId:'gid://shopify/DiscountCodeNode/1', expiresAt:card.expiresAt });
  assert.match(operations.issue, /discountCodeBasicCreate\(basicCodeDiscount:/);
  assert.equal(input.code, code);
  assert.equal(input.usageLimit, 1);
  assert.deepEqual(input.context, { all:'ALL' });
  assert.deepEqual(input.combinesWith, { orderDiscounts:false, productDiscounts:false, shippingDiscounts:false });
  assert.equal(input.minimumRequirement, undefined);
  assert.deepEqual(input.customerGets, {
    items:{ all:true },
    value:{ discountAmount:{ amount:'200.00', appliesOnEachItem:false } },
  });
  assert.equal(input.startsAt, '2026-12-22T13:05:00.782Z');
  assert.equal(Date.parse(input.endsAt) - Date.parse(input.startsAt), 90 * 86400000);
  assert.equal(note.ownerId, orderId);
  assert.equal(note.namespace, '$app');
  assert.equal(note.compareDigest, null);
  assert.deepEqual(JSON.parse(note.value), { awardId:card.id, amountEUR:200, ...result });
  assert.equal(JSON.stringify(note).includes(code), false);
  assert.deepEqual(data.mutations, ['issue', 'record']);
  assert.deepEqual(data.lines, [line('paid')]);
});

test('production shops rejecting subscription input accept both fixed amounts, including on retry',async()=>{
  for (const amount of [25,75]) {
    const {coupon,data}=shopify();
    coupon.env.ENVIRONMENT='production';
    data.shop.plan.partnerDevelopment=false;
    data.order.test=false;
    const admin=(op,vars)=>{
      if (op===operations.issue && Object.keys(vars.discount.customerGets).some(k=>k.startsWith('appliesOn'))) {
        return {discountCodeBasicCreate:{userErrors:[{field:['basicCodeDiscount','customerGets','appliesOnSubscription'],code:'INVALID'}]}};
      }
      return coupon.admin(op,vars);
    };
    const args={...coupon,award:{...coupon.award,amount},admin};
    const issued=await issueCard(args);
    assert.deepEqual(await issueCard(args),issued);
    assert.equal(data.input.customerGets.value.discountAmount.amount,amount.toFixed(2));
    assert.deepEqual(data.mutations,['issue','record']);
  }
});

test('distinct card wins get separate codes and order notes without overwriting a previous win', async () => {
  const { coupon, data } = shopify();
  const first = await issueCard(coupon);
  const second = await issueCard({ ...coupon, code:code + '1', award:{ ...card, id:'wheel-spin-3', amount:25 } });
  assert.notEqual(first.discountId, second.discountId);
  assert.equal(data.notes.size, 2);
  assert.equal(data.discounts.size, 2);
  assert.deepEqual([...data.notes.values()].map(note => note.jsonValue.amountEUR), [200, 25]);
  await assert.rejects(issueCard({ ...coupon, code:code + '2' }), { code:'RECONCILE_REQUIRED' });
  assert.deepEqual(data.mutations, ['issue', 'record', 'issue', 'record']);
});

test('T14 after a timeout during create or note persistence the same code and note are reused', async () => {
  for (const lose of ['issue', 'record']) {
    const { coupon, data } = shopify();
    data.lose = lose;
    await assert.rejects(issueCard(coupon), { code:'SHOPIFY_UNAVAILABLE', message:'SHOPIFY_UNAVAILABLE' });
    const retry = await issueCard(coupon);
    assert.deepEqual(await issueCard(coupon), retry);
    assert.equal(data.discounts.size, 1);
    assert.deepEqual(data.mutations, ['issue', 'record']);
  }
});

test('foreign, edited, expired or already redeemed codes never cause a second issue', async () => {
  for (const change of [
    d => { d.__typename = 'DiscountCodeApp'; },
    d => { d.tags = []; },
    d => { d.usageLimit = 2; },
    d => { d.combinesWith.shippingDiscounts = true; },
    d => { d.minimumRequirement = { __typename:'DiscountMinimumSubtotal' }; },
    d => { d.status = 'EXPIRED'; },
    d => { d.endsAt = '2027-03-25T13:05:00Z'; },
    d => { d.asyncUsageCount = 1; },
    d => { d.codes.nodes.push({ code:'EXTRA' }); },
    d => { d.customerGets.value.amount.currencyCode = 'USD'; },
    d => { d.customerGets.value.amount.amount = '200.01'; },
    d => { d.customerGets.value.appliesOnEachItem = true; },
    d => { d.customerGets.appliesOnSubscription = true; },
    d => { d.customerGets.appliesOnOneTimePurchase = false; },
  ]) {
    const { coupon, data, discount } = shopify();
    data.lose = 'issue';
    await assert.rejects(issueCard(coupon), { code:'SHOPIFY_UNAVAILABLE' });
    change(discount());
    await assert.rejects(issueCard(coupon), e => ['CODE_COLLISION', 'CODE_UNAVAILABLE'].includes(e.code));
    assert.deepEqual(data.mutations, ['issue']);
  }
});

test('a mismatched note, order, award or discount ID blocks both reuse and deactivation', async () => {
  for (const change of [
    ({ coupon }) => { coupon.award.id = 'wheel-spin-4'; },
    ({ coupon }) => { coupon.award.discountId = 'another'; },
    ({ data }) => { data.notes.get(data.note.key).jsonValue.amountEUR = 25; },
    ({ data }) => { data.order.id = 'gid://shopify/Order/20'; },
  ]) {
    const fake = shopify();
    const { data, coupon } = fake;
    await issueCard(coupon);
    change(fake);
    await assert.rejects(issueCard(coupon), e => ['CODE_COLLISION', 'ORDER_MISMATCH'].includes(e.code));
    data.order.displayFinancialStatus = 'REFUNDED';
    await assert.rejects(revokeCard(coupon), e => ['CODE_COLLISION', 'ORDER_MISMATCH'].includes(e.code));
    assert.deepEqual(data.mutations, ['issue', 'record']);
  }
});

test('T13 deactivates only after full cancellation and reconciles a lost response', async () => {
  const { data, coupon, discount } = shopify();
  Object.assign(coupon.award, await issueCard(coupon), { status:'issued' });
  data.order.displayFinancialStatus = 'PARTIALLY_REFUNDED';
  await assert.rejects(revokeCard(coupon), { code:'ORDER_NOT_CANCELLED' });
  assert.equal(discount().status, 'ACTIVE');
  data.order.cancelledAt = '2026-12-23T00:00:00Z';
  data.lose = 'deactivate';
  await assert.rejects(revokeCard(coupon), { code:'SHOPIFY_UNAVAILABLE' });
  assert.deepEqual(await revokeCard(coupon), { status:'revoked' });
  assert.deepEqual(data.mutations, ['issue', 'record', 'deactivate']);
  assert.equal(data.usageQuery, 'discount_code:"' + code + '"');
  assert.equal(discount().status, 'EXPIRED');
});

test('cancellation during creation stops issuance and allows revoking the exact unfinished code', async () => {
  const { data, coupon } = shopify();
  coupon.award.status = 'adding';
  data.after = key => { if (key === 'issue') data.order.displayFinancialStatus = 'REFUNDED'; };
  await assert.rejects(issueCard(coupon), { code:'ORDER_NOT_PAID' });
  assert.equal(data.notes.size, 0);
  assert.deepEqual(await revokeCard(coupon), { status:'revoked' });
  assert.deepEqual(data.mutations, ['issue', 'deactivate']);
});

test('invalid award metadata, tampered codes, or shortened deadlines are rejected before contacting Shopify', async () => {
  const { data, coupon } = shopify();
  for (const patch of [
    { code:code + '1' }, { amount:201 }, { expiresAt:card.expiresAt - 1 }, { kind:'gift' },
  ]) {
    await assert.rejects(issueCard({ ...coupon, award:{ ...card, ...patch } }), { code:'INVALID_REWARD' });
  }
  assert.deepEqual(data.calls, []);
});

test('usage counters or a matching order prevent return of a redeemed code to the fund', async () => {
  for (const source of ['discount', 'code', 'race', 'order']) {
    const { data, coupon, discount } = shopify();
    await issueCard(coupon);
    data.order.displayFinancialStatus = 'REFUNDED';
    if (source === 'discount') discount().asyncUsageCount = 1;
    if (source === 'code') discount().codes.nodes[0].asyncUsageCount = 1;
    if (source === 'race') data.after = key => { if (key === 'deactivate') discount().asyncUsageCount = 1; };
    if (source === 'order') data.used = [{ discountCodes:[code.toLowerCase()] }];
    assert.deepEqual(await revokeCard(coupon), { status:'redeemed' });
    assert.equal(data.mutations.includes('deactivate'), source === 'order' || source === 'race');
  }
});

test('failed deactivation, missing known codes, and ambiguous order matches stay unresolved', async () => {
  const { data, coupon, discount } = shopify();
  data.order.displayFinancialStatus = 'VOIDED';
  assert.deepEqual(await revokeCard(coupon), { status:'absent' });
  for (const status of ['adding', 'issued']) {
    await assert.rejects(revokeCard({ ...coupon, award:{ ...card, status } }), { code:'RECONCILE_REQUIRED' });
  }
  data.order.displayFinancialStatus = 'PAID';
  await issueCard(coupon);
  data.order.displayFinancialStatus = 'REFUNDED';
  data.after = key => { if (key === 'deactivate') discount().status = 'ACTIVE'; };
  await assert.rejects(revokeCard(coupon), { code:'RECONCILE_REQUIRED' });
  data.after = null;
  data.used = [{ discountCodes:['OTHER'] }];
  await assert.rejects(revokeCard(coupon), { code:'RECONCILE_REQUIRED' });
  data.discounts.clear();
  await assert.rejects(revokeCard(coupon), { code:'RECONCILE_REQUIRED' });
});

test('Shopify rejection or a partial response does not leak codes or masquerade as a miss', async () => {
  const { coupon, data } = shopify();
  const partial = async () => ({ shop:data.shop, order:{ ...data.order, win:null } });
  await assert.rejects(issueCard({ ...coupon, admin:partial }), { code:'SHOPIFY_RESPONSE' });
  const rejected = async (op, vars) => op === operations.issue
    ? { discountCodeBasicCreate:{ userErrors:[{ message:'Code already taken ' + code }] } }
    : coupon.admin(op, vars);
  await assert.rejects(issueCard({ ...coupon, admin:rejected }), { code:'CARD_ISSUE_INPUT_REJECTED', message:'CARD_ISSUE_INPUT_REJECTED' });
  assert.deepEqual(data.mutations, []);
});

test('card rejection identifies the mutation and safe field, then retries the same award',async()=>{
  for (const [op,key,field,reason,expected] of [
    ['issue','discountCodeBasicCreate',['basicCodeDiscount','tags','0'],'TOO_LONG','CARD_ISSUE_TAGS_TOO_LONG'],
    ['issue','discountCodeBasicCreate',[code],code,'CARD_ISSUE_INPUT_REJECTED'],
    ['record','metafieldsSet',['metafields','0','value'],'INVALID_VALUE','CARD_RECORD_VALUE_INVALID_VALUE'],
  ]) {
    const {coupon,data} = shopify();
    const admin = (query,vars)=>query===operations[op] ?
      {[key]:{userErrors:[{field,code:reason,message:'Private '+code}]}} : coupon.admin(query,vars);
    await assert.rejects(issueCard({...coupon,admin}),{code:expected,message:expected});
    await issueCard(coupon);
    assert.deepEqual(data.mutations,['issue','record']);
  }
});

test('only an explicitly configured development store can use a simulated USD discount', async () => {
  const { coupon, data } = shopify();
  data.shop.currencyCode = 'USD';
  await assert.rejects(issueCard(coupon), { code:'SHOP_CURRENCY' });
  coupon.env.DEV_SIMULATE_EUR = 'true';
  await issueCard(coupon);
  assert.equal(data.input.customerGets.value.discountAmount.amount, '240.00');
  assert.match(data.input.title, /DEV SIMULATION/);
  assert.equal(JSON.parse(data.note.value).simulatedUSD, 240);
  assert.equal(JSON.parse(data.note.value).amountEUR, 200);
});

test('production permits real EUR orders only, with the configured store boundary enforced on every path', async () => {
  const { coupon, args, data } = shopify();
  coupon.env.ENVIRONMENT = 'production';
  await assert.rejects(issueCard(coupon), { code:'SHOP_MISMATCH' });
  await assert.rejects(deliverGift(args), { code:'SHOP_MISMATCH' });
  data.shop.plan.partnerDevelopment = false;
  await assert.rejects(issueCard(coupon), { code:'ORDER_MISMATCH' });
  data.order.test = false;
  data.shop.currencyCode = 'USD';
  coupon.env.DEV_SIMULATE_EUR = 'true';
  await assert.rejects(issueCard(coupon), { code:'SHOP_CURRENCY' });
  data.shop.currencyCode = 'EUR';
  await assert.rejects(issueCard(coupon), { code:'SHOP_CURRENCY' });
  delete coupon.env.DEV_SIMULATE_EUR;
  assert.deepEqual(data.mutations, []);
  await issueCard(coupon);
  await deliverGift(args);
  data.shop.myshopifyDomain = 'another-shop.myshopify.com';
  data.order.cancelledAt = '2026-12-23T00:00:00Z';
  await assert.rejects(revokeCard(coupon), { code:'SHOP_MISMATCH' });
  assert.deepEqual(data.mutations, ['issue', 'record', 'begin', 'add', 'free', 'commit']);
});
