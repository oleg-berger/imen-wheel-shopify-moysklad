import {isShortCode} from './card-code.mjs';
import { cancelled, countryOf, fault, paid } from './shopify.mjs';

// Shopify Admin GraphQL 2026-10. Each retry receives the same persisted award and code.
const SHOP = 'shop { myshopifyDomain currencyCode plan { partnerDevelopment } }';
const MONEY = '{ shopMoney { amount currencyCode } presentmentMoney { amount currencyCode } }';
const ORDER = 'id test cancelledAt displayFinancialStatus';
const PERCENTAGE = 'value { ... on PricingPercentageValue { percentage } }';
const DRAFT = `id originalOrder { id } totalOutstandingSet ${MONEY} totalPriceSet ${MONEY}
  addedLineItems(first:2) { nodes { id quantity variant { id } hasStagedLineItemDiscount discountedUnitPriceSet ${MONEY} } }
  stagedChanges(first:3) { nodes { __typename
    ... on OrderStagedChangeAddVariant { quantity variant { id } }
    ... on OrderStagedChangeAddLineItemDiscount { description ${PERCENTAGE} }
  } }`;
const ERRORS = 'userErrors { field }';
const CHANGE = `__typename
  ... on OrderStagedChangeAddVariant { quantity variant { id } }
  ... on OrderStagedChangeAddLineItemDiscount { description ${PERCENTAGE} }`;

export const operations = {
  shipments: `query WheelGiftShipments($id:ID!) {
    order(id:$id) {
      id cancelledAt updatedAt
      fulfillments(first:10) {
        id fulfillmentLineItems(first:50) { pageInfo { hasNextPage } nodes { lineItem { id } } }
      }
    }
  }`,
  order: `query WheelRewardOrder($id:ID!, $after:String) { ${SHOP} order(id:$id) { ${ORDER}
    updatedAt shippingAddress { countryCodeV2 } merchantEditable displayFulfillmentStatus
    totalOutstandingSet ${MONEY} currentTotalPriceSet ${MONEY}
    fulfillments(first:1) { id }
    fulfillmentOrders(first:50) { nodes { status requestStatus } pageInfo { hasNextPage } }
    lineItems(first:30,after:$after) { pageInfo { hasNextPage endCursor }
      nodes { id quantity currentQuantity variant { id } variantTitle originalUnitPriceSet ${MONEY}
        discountedTotalSet(withCodeDiscounts:true) ${MONEY} discountedUnitPriceAfterAllDiscountsSet ${MONEY}
        discountAllocations { allocatedAmountSet ${MONEY} discountApplication { __typename targetType targetSelection allocationMethod ... on ManualDiscountApplication { title description ${PERCENTAGE} } } }
      }
    }
  } }`,
  variants: `query WheelRewardVariant($query:String!) { productVariants(first:10,query:$query) {
    nodes { id sku barcodes(first:20) { nodes { value } } product { status } } pageInfo { hasNextPage } } }`,
  begin: `mutation WheelBegin($id:ID!) { orderEditBegin(id:$id) { calculatedOrder { ${DRAFT} } ${ERRORS} } }`,
  draft: `query WheelDraft($id:ID!) { node(id:$id) { ... on CalculatedOrder { ${DRAFT} } } }`,
  add: `mutation WheelAddGift($id:ID!, $variantId:ID!) { orderEditAddVariant(id:$id, variantId:$variantId,
    quantity:1, allowDuplicates:true) { calculatedOrder { ${DRAFT} } ${ERRORS} } }`,
  free: `mutation WheelFreeGift($id:ID!, $line:ID!, $marker:String!) { orderEditAddLineItemDiscount(
    id:$id, lineItemId:$line, discount:{percentValue:100,description:$marker}) { calculatedOrder { ${DRAFT} } ${ERRORS} } }`,
  batchDraft: `query WheelBatchDraft($id:ID!, $lines:String, $changes:String, $readLines:Boolean!, $readChanges:Boolean!) {
    node(id:$id) { ... on CalculatedOrder {
      id originalOrder { id } totalOutstandingSet ${MONEY} totalPriceSet ${MONEY}
      addedLineItems(first:30,after:$lines) @include(if:$readLines) {
        pageInfo { hasNextPage endCursor }
        nodes { id quantity variant { id } hasStagedLineItemDiscount discountedUnitPriceSet ${MONEY}
          stagedChanges { ${CHANGE} } }
      }
      stagedChanges(first:60,after:$changes) @include(if:$readChanges) {
        pageInfo { hasNextPage endCursor } nodes { ${CHANGE} }
      }
    } }
  }`,
  batchAdd: `mutation WheelBatchAdd($id:ID!, $variantId:ID!, $location:ID) {
    orderEditAddVariant(id:$id,variantId:$variantId,locationId:$location,quantity:1,allowDuplicates:true) {
      calculatedOrder { id } calculatedLineItem { id quantity variant { id } } ${ERRORS}
    }
  }`,
  batchFree: `mutation WheelBatchFree($id:ID!, $line:ID!, $marker:String!) {
    orderEditAddLineItemDiscount(id:$id,lineItemId:$line,discount:{percentValue:100,description:$marker}) {
      calculatedOrder { id } ${ERRORS}
    }
  }`,
  commit: `mutation WheelCommit($id:ID!, $marker:String!) { orderEditCommit(id:$id, staffNote:$marker,
    notifyCustomer:false) { order { id } ${ERRORS} } }`,
  existingCode: `query WheelExistingCode($id:ID!, $key:String!, $code:String!) { ${SHOP}
    order(id:$id) { ${ORDER} win:metafield(namespace:"$app",key:$key) { jsonValue } }
    codeDiscountNodeByCode(code:$code) { id codeDiscount { __typename ... on DiscountCodeBasic {
      tags startsAt endsAt status usageLimit asyncUsageCount
      codes(first:2) { nodes { code asyncUsageCount } }
      context { __typename } minimumRequirement { __typename }
      combinesWith { orderDiscounts productDiscounts shippingDiscounts }
      customerGets {
        items { ... on AllDiscountItems { allItems } }
        value { ... on DiscountAmount { amount { amount currencyCode } appliesOnEachItem } }
        appliesOnOneTimePurchase appliesOnSubscription
      }
    } } }
  }`,
  issue: `mutation WheelIssueDiscount($discount:DiscountCodeBasicInput!) {
    discountCodeBasicCreate(basicCodeDiscount:$discount) { codeDiscountNode { id } userErrors { field code } } }`,
  record: `mutation WheelRecordWin($win:MetafieldsSetInput!) {
    metafieldsSet(metafields:[$win]) { metafields { key jsonValue } userErrors { field code } } }`,
  deactivate: `mutation WheelDeactivateDiscount($id:ID!) {
    discountCodeDeactivate(id:$id) { codeDiscountNode { id } ${ERRORS} } }`,
  usage: `query WheelDiscountUsage($query:String!) { orders(first:1,query:$query) { nodes { discountCodes } } }`,
};

// Shared by the legacy single-item edit and the grouped edit implementation.
export {verify, request, mutate, checkOrigin, validateAward, digest, price, zero, fullDiscount,
  beforeFulfillment, variantFor};

function verify(condition, code = 'RECONCILE_REQUIRED') {
  if (!condition) throw fault(code);
}

// Never put order data, a discount code, or Shopify's free-form error messages in job logs.
async function request(admin, operation, variables) {
  let data;
  try {
    data = await admin(operations[operation], variables);
  } catch (error) {
    if (error?.status === 429) throw fault('THROTTLED');
    if (['SHOPIFY_ACCESS', 'SHOPIFY_AUTH', 'THROTTLED', 'CANCELLATION_PENDING'].includes(error?.code)) throw fault(error.code);
    throw fault('SHOPIFY_UNAVAILABLE');
  }
  verify(data && !data.errors?.length, 'SHOPIFY_RESPONSE');
  return data;
}

// Keep only schema field names and enum values. Never persist raw error paths or messages.
const cardFields = new Set(['code','title','tags','context','all','usageLimit','appliesOncePerCustomer',
  'combinesWith','customerGets','items','discountAmount','amount','appliesOnEachItem',
  'appliesOnOneTimePurchase','appliesOnSubscription','startsAt','endsAt','recurringCycleLimit',
  'ownerId','namespace','key','value','type','compareDigest']);
function cardError(operation, error) {
  const field = Array.isArray(error?.field) && error.field.findLast(part=>cardFields.has(part));
  const reason = /^[A-Z][A-Z_]{1,80}$/.test(error?.code) ? error.code : 'REJECTED';
  return ['CARD',operation,field || 'input',reason].join('_').toUpperCase().slice(0,49);
}

async function mutate(admin, operation, name, variables) {
  const payload = (await request(admin, operation, variables))[name];
  verify(Array.isArray(payload?.userErrors), 'SHOPIFY_RESPONSE');
  if (payload.userErrors.length && (operation === 'issue' || operation === 'record')) {
    throw fault(cardError(operation,payload.userErrors[0]));
  }
  verify(!payload.userErrors.length, 'SHOPIFY_REJECTED');
  return payload;
}

function checkOrigin({ shop, order }, id, env) {
  const dev = env?.ENVIRONMENT === 'dev';
  verify((dev || env?.ENVIRONMENT === 'production') && env.SHOP_DOMAIN && shop?.myshopifyDomain === env.SHOP_DOMAIN &&
    shop.plan?.partnerDevelopment === dev, 'SHOP_MISMATCH');
  verify(dev || (shop.currencyCode === 'EUR' && env.DEV_SIMULATE_EUR !== 'true'), 'SHOP_CURRENCY');
  verify(order?.id === id && order.test === dev && order.cancelledAt !== undefined, 'ORDER_MISMATCH');
}

function validateAward(orderId, award, kind) {
  verify(/^gid:\/\/shopify\/Order\/[1-9]\d*$/.test(orderId) && award?.kind === kind &&
    typeof award.id === 'string' && /^[a-zA-Z0-9_-]{1,48}$/.test(award.id), 'INVALID_REWARD');
}

async function digest(value) {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}

function decimal(amount) {
  verify(typeof amount === 'string' && /^\d+(?:\.\d+)?$/.test(amount));
  const [whole, fraction] = amount.split('.');
  const rest = fraction?.replace(/0+$/, '');
  return rest ? whole + '.' + rest : whole;
}

function price(bag) {
  return [bag?.shopMoney, bag?.presentmentMoney].map(money => {
    verify(/^[A-Z]{3}$/.test(money?.currencyCode));
    return [money.currencyCode, decimal(money.amount)];
  });
}

function zero(bag) {
  return price(bag).every(([, amount]) => amount === '0');
}

// Shopify documents negative PricingPercentageValue and shows positive values in staged edits.
function fullDiscount(value) {
  return value?.percentage === 100 || value?.percentage === -100;
}

function beforeFulfillment(order) {
  const orders = order.fulfillmentOrders;
  verify(orders?.nodes?.length && orders.pageInfo?.hasNextPage === false && Array.isArray(order.fulfillments),
    'FULFILLMENT_UNVERIFIED');
  verify(order.displayFulfillmentStatus === 'UNFULFILLED' && order.fulfillments.length === 0 &&
    orders.nodes.every(f => f.status === 'OPEN' && f.requestStatus === 'UNSUBMITTED'), 'FULFILLMENT_STARTED');
  verify(order.merchantEditable === true, 'ORDER_NOT_EDITABLE');
}

async function variantFor(admin, award) {
  const sku = String(award.sku ?? '');
  verify(/^[\w.-]{1,128}$/.test(sku), 'VARIANT_MISSING');
  const query = `sku:"${sku}" OR barcode:"${sku}"`;
  const { productVariants } = await request(admin, 'variants', { query });
  const matches = productVariants?.nodes?.filter(v =>
    (v.sku === sku || v.barcodes?.nodes?.some(b => b.value === sku)) && v.product?.status === 'ACTIVE');
  verify(productVariants?.pageInfo?.hasNextPage === false && matches?.length === 1 && matches[0].id, 'VARIANT_MISSING');
  return matches[0].id;
}

// An order may be cancelled after shipping. Match the exact free line on
// a stable Shopify snapshot, even when a paid unit has the same variant.
export async function verifyGiftReturn({admin,env,order,award}) {
  validateAward(order.id,award,'gift');
  const confirmed = ok => verify(ok,'CANCEL_REVIEW');
  confirmed(Number.isFinite(Date.parse(order.cancelledAt)));
  const variantId = award.variantId ?? await variantFor(admin,award);
  const marker = 'IMEN ' + award.id;
  const seen = new Set(), cursors = new Set();
  let after=null, first, gift;
  for (;;) {
    const result = await request(admin,'order',{id:order.id,after});
    checkOrigin(result,order.id,env);
    const page = result.order;
    first ??= page;
    confirmed(page.cancelledAt===order.cancelledAt && page.updatedAt && page.updatedAt===first.updatedAt);
    const {nodes,pageInfo} = page.lineItems ?? {};
    confirmed(Array.isArray(nodes) && typeof pageInfo?.hasNextPage==='boolean');
    for (const line of nodes) {
      confirmed(line?.id && !seen.has(line.id) && Array.isArray(line.discountAllocations));
      seen.add(line.id);
      const tags = line.discountAllocations.map(a=>a.discountApplication)
        .filter(a=>a?.title===marker || a?.description===marker);
      if (!tags.length) continue;
      confirmed(!gift && (!award.lineId || award.lineId===line.id) && tags.length===1 && fullDiscount(tags[0].value) &&
        line.variant?.id===variantId && line.quantity===1 &&
        zero(line.discountedTotalSet) && zero(line.discountedUnitPriceAfterAllDiscountsSet));
      gift = line;
    }
    if (!pageInfo.hasNextPage) break;
    after = pageInfo.endCursor;
    confirmed(after && !cursors.has(after));
    cursors.add(after);
  }
  confirmed(gift && Array.isArray(first.fulfillments));
  if (!first.fulfillments.length) {
    confirmed(['FULFILLMENT_NOT_REQUIRED','UNFULFILLED','RESTOCKED'].includes(first.displayFulfillmentStatus));
    // Shopify can deliver the cancellation before the line reduction is visible.
    if (gift.currentQuantity===1) throw fault('GIFT_REMOVAL_PENDING');
    confirmed(gift.currentQuantity===0);
    return;
  }
  confirmed(gift.currentQuantity===0);
  // Other lines may have shipped. Truncated evidence always needs review.
  const {order:detail} = await request(admin,'shipments',{id:order.id});
  confirmed(detail?.id===order.id && detail.cancelledAt===order.cancelledAt &&
    detail.updatedAt===first.updatedAt && Array.isArray(detail.fulfillments) &&
    detail.fulfillments.length>0 && detail.fulfillments.length<10 &&
    detail.fulfillments.some(f=>f.id===first.fulfillments[0].id));
  for (const shipment of detail.fulfillments) {
    const lines=shipment.fulfillmentLineItems;
    confirmed(lines?.pageInfo?.hasNextPage===false && Array.isArray(lines.nodes) &&
      lines.nodes.length>0 && lines.nodes.every(n=>seen.has(n.lineItem?.id) && n.lineItem.id!==gift.id));
  }
}

// A fingerprint of all pre-existing lines is small enough to checkpoint even for large orders.
// Exclude only this award's unique 100% line. Other free units and paid copies remain protected.
async function inspectOrder({ admin, orderId, country, env }, variantId, marker) {
  let after = null;
  let order;
  let gift;
  const lines = [];
  const cursors = new Set();
  const ids = new Set();
  do {
    const result = await request(admin, 'order', { id:orderId, after });
    checkOrigin(result, orderId, env);
    const page = result.order;
    verify(paid(page), 'ORDER_NOT_PAID');
    const actualCountry = countryOf(page);
    verify(country && actualCountry, 'COUNTRY_UNKNOWN');
    verify(actualCountry === country, 'COUNTRY_CONFLICT');
    verify(zero(page.totalOutstandingSet) && (!order || order.updatedAt === page.updatedAt));
    order = page;
    const { nodes, pageInfo } = order.lineItems ?? {};
    verify(Array.isArray(nodes) && typeof pageInfo?.hasNextPage === 'boolean', 'SHOPIFY_RESPONSE');
    for (const line of nodes) {
      verify(line?.id && !ids.has(line.id) && Array.isArray(line.discountAllocations) &&
        Number.isSafeInteger(line.quantity) && Number.isSafeInteger(line.currentQuantity));
      ids.add(line.id);
      const checks = line.discountAllocations.filter(({ discountApplication:a }) =>
        a?.title === marker || a?.description === marker);
      if (checks.length) {
        verify(!gift && checks.length === 1 && fullDiscount(checks[0].discountApplication.value) &&
          line.variant?.id === variantId && line.quantity === 1 && line.currentQuantity === 1 &&
          zero(line.discountedTotalSet) && zero(line.discountedUnitPriceAfterAllDiscountsSet));
        gift = line.id;
      } else {
        lines.push([line.id, line.variant?.id, line.quantity, line.currentQuantity,
          price(line.discountedTotalSet), price(line.discountedUnitPriceAfterAllDiscountsSet)]);
      }
    }
    after = pageInfo.endCursor;
    if (!pageInfo.hasNextPage) break;
    verify(after && !cursors.has(after), 'SHOPIFY_RESPONSE');
    cursors.add(after);
  } while (true);
  lines.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  const total = JSON.stringify(price(order.currentTotalPriceSet));
  return { order, gift, total, fingerprint:await digest([total, lines]) };
}

function checkDraft(draft, orderId, editId) {
  verify(draft?.id && draft.id === editId && draft.originalOrder?.id === orderId &&
    Array.isArray(draft.addedLineItems?.nodes) && Array.isArray(draft.stagedChanges?.nodes));
}

function addedLine(draft, state) {
  checkDraft(draft, state.orderId, state.editId);
  const lines = draft.addedLineItems.nodes;
  const changes = draft.stagedChanges.nodes;
  const added = changes.find(c => c.__typename === 'OrderStagedChangeAddVariant');
  verify(lines.length === 1 && lines[0].id && lines[0].quantity === 1 && lines[0].variant?.id === state.variantId &&
    added?.variant?.id === state.variantId && added.quantity === 1);
  return lines[0];
}

function confirmDraft(draft, state, marker, total) {
  const line = addedLine(draft, state);
  const changes = draft.stagedChanges.nodes;
  verify(changes.length === 2 && changes.some(c => c.__typename === 'OrderStagedChangeAddLineItemDiscount' &&
    c.description === marker && fullDiscount(c.value)) && line.hasStagedLineItemDiscount === true &&
    zero(line.discountedUnitPriceSet) && zero(draft.totalOutstandingSet) &&
    JSON.stringify(price(draft.totalPriceSet)) === total);
}

// The caller serializes edits per order and persists each checkpoint before the next mutation.
export async function deliverGift(args) {
  const { admin, orderId, award, checkpoint } = args;
  let { state } = args;
  validateAward(orderId, award, 'gift');
  if (state) {
    verify(state.orderId === orderId && state.awardId === award.id && state.variantId && state.fingerprint &&
      ['staging', 'adding', 'discounting', 'committing', 'done'].includes(state.phase), 'STATE_MISMATCH');
  }
  const marker = 'IMEN ' + award.id;
  const variantId = state?.variantId ?? await variantFor(admin, award);
  const inspect = () => inspectOrder(args, variantId, marker);
  const before = await inspect();
  const initial = { orderId, awardId:award.id, variantId, fingerprint:before.fingerprint };
  // A completed award may have been followed by more gifts or a partial refund.
  verify(!state || state.phase === 'done' || state.fingerprint === before.fingerprint);

  async function finish(receipt) {
    verify(receipt.gift && receipt.fingerprint === before.fingerprint);
    if (state?.phase !== 'done') await checkpoint({ ...(state ?? initial), phase:'done' });
    return { delivery:'order', orderId, variantId, quantity:1, unitPrice:0 };
  }

  if (before.gift) return finish(before);
  verify(state?.phase !== 'done');
  beforeFulfillment(before.order);
  let draft;
  if (state) {
    verify(state.editId, 'STATE_MISMATCH');
    draft = (await request(admin, 'draft', { id:state.editId })).node;
    // Since 2026-01 Shopify returns CalculatedOrder only for an open edit.
    if (draft || state.phase === 'committing') checkDraft(draft, orderId, state.editId);
  }

  // A lost staging request may still land, so discard its isolated draft if the step is absent.
  // Once commit might have run, never open another edit. Only retry the same uncommitted draft.
  const missingAdd = state?.phase === 'adding' && !draft?.addedLineItems.nodes.length;
  const missingDiscount = state?.phase === 'discounting' && !draft?.stagedChanges.nodes.some(
    c => c.__typename === 'OrderStagedChangeAddLineItemDiscount');
  if (!draft || missingAdd || missingDiscount) {
    draft = (await mutate(admin, 'begin', 'orderEditBegin', { id:orderId })).calculatedOrder;
    checkDraft(draft, orderId, draft?.id);
    verify(draft.id !== state?.editId && !draft.stagedChanges.nodes.length && !draft.addedLineItems.nodes.length,
      'EDIT_CONFLICT');
    state = { ...initial, editId:draft.id, phase:'staging' };
    await checkpoint(state);
  }

  if (state.phase === 'staging') {
    verify(!draft.addedLineItems.nodes.length && !draft.stagedChanges.nodes.length, 'EDIT_CONFLICT');
    state = { ...state, phase:'adding' };
    await checkpoint(state);
    draft = (await mutate(admin, 'add', 'orderEditAddVariant', { id:draft.id, variantId })).calculatedOrder;
  }
  if (state.phase === 'adding') {
    const line = addedLine(draft, state);
    verify(draft.stagedChanges.nodes.length === 1);
    state = { ...state, phase:'discounting' };
    await checkpoint(state);
    draft = (await mutate(admin, 'free', 'orderEditAddLineItemDiscount', {
      id:draft.id, line:line.id, marker,
    })).calculatedOrder;
  }
  confirmDraft(draft, state, marker, before.total);
  const current = await inspect();
  if (current.gift) return finish(current);
  verify(current.fingerprint === before.fingerprint);
  beforeFulfillment(current.order);
  await args.checkInventory?.(variantId);
  state = { ...state, phase:'committing' };
  await checkpoint(state);
  const result = await mutate(admin, 'commit', 'orderEditCommit', { id:draft.id, marker });
  verify(result.order?.id === orderId);
  return finish(await inspect());
}

const CARD_VALIDITY = 90 * 24 * 60 * 60 * 1000;
const NO_COMBINATIONS = { orderDiscounts:false, productDiscounts:false, shippingDiscounts:false };
// Shopify can omit fractional seconds from its DateTime responses.
const sameSecond = (date, timestamp) => Math.floor(Date.parse(date) / 1000) === Math.floor(timestamp / 1000);

async function cardIdentity({ env, order, award, code }) {
  validateAward(order?.id, award, 'card');
  verify(typeof code === 'string' && (isShortCode(code) || /^[a-zA-Z0-9-]{12,128}$/.test(code)) && (!award.code || award.code === code) &&
    [25, 50, 75, 100, 200].includes(award.amount) &&
    Number.isSafeInteger(award.createdAt) && award.createdAt > 0 &&
    award.expiresAt === award.createdAt + CARD_VALIDITY && Number.isFinite(new Date(award.expiresAt).getTime()),
    'INVALID_REWARD');
  // Basic discounts do not accept metafields on create. Attach a non-personal ownership tag
  // in that same mutation, so a lost response can be reconciled before writing the order note.
  const hash = await digest([env?.SHOP_DOMAIN, order.id, award.id, award.createdAt, award.amount, code.toUpperCase()]);
  return { id:order.id, key:'wheel_card_' + award.id, code, tag:'imen-wheel-' + hash.slice(0, 32) };
}

function denomination(shop, env, award) {
  if (shop.currencyCode === 'EUR') return { currency:'EUR', amount:award.amount };
  verify(env.ENVIRONMENT === 'dev' && shop.currencyCode === 'USD' && env.DEV_SIMULATE_EUR === 'true', 'SHOP_CURRENCY');
  // Synthetic dev rate: 1 EUR = 1.20 USD. Never treat a USD amount as if it were EUR.
  return { currency:'USD', amount:award.amount * 120 / 100 };
}

function winDetails(award, value, discountId) {
  return {
    awardId:award.id, amountEUR:award.amount, discountId, expiresAt:award.expiresAt,
    ...(value.currency === 'USD' ? { simulatedUSD:value.amount } : {}),
  };
}

function verifyNote(actual, expected) {
  verify(Object.entries(expected).every(([key, value]) => actual?.[key] === value), 'CODE_COLLISION');
}

async function readCard({ admin, award, env }, identity, cancelling) {
  const { id, key, code, tag } = identity;
  const result = await request(admin, 'existingCode', { id, key, code });
  checkOrigin(result, id, env);
  const { shop, order, codeDiscountNodeByCode:node } = result;
  if (cancelling) {
    verify(cancelled(order), 'ORDER_NOT_CANCELLED');
  } else {
    verify(paid(order), 'ORDER_NOT_PAID');
  }
  const value = denomination(shop, env, award);
  verify(node !== undefined && order.win !== undefined, 'SHOPIFY_RESPONSE');
  if (node === null) {
    // A missing code is only proof of non-issuance when no mutation could be in flight.
    verify(!order.win && !award.discountId && !['issued', 'redeemed', 'revoked'].includes(award.status) &&
      (!cancelling || award.status === 'won'));
    return { value };
  }
  const discount = node.codeDiscount;
  const codes = discount?.codes?.nodes;
  verify(node.id && (!award.discountId || award.discountId === node.id) &&
    discount?.__typename === 'DiscountCodeBasic' && discount.tags?.includes(tag) &&
    codes?.length === 1 && codes[0].code?.toUpperCase() === code.toUpperCase(), 'CODE_COLLISION');
  const win = winDetails(award, value, node.id);
  if (order.win) verifyNote(order.win.jsonValue, win);

  const counts = [discount.asyncUsageCount, codes[0].asyncUsageCount];
  verify(counts.every(n => Number.isSafeInteger(n) && n >= 0));
  const redeemed = counts.some(n => n > 0);
  if (!cancelling) {
    const gets = discount.customerGets;
    const amount = gets?.value?.amount;
    verify(!redeemed && discount.status === 'ACTIVE' &&
      sameSecond(discount.startsAt, award.createdAt) && sameSecond(discount.endsAt, award.expiresAt) &&
      discount.usageLimit === 1 && discount.minimumRequirement === null &&
      discount.context?.__typename === 'DiscountBuyerSelectionAll' &&
      Object.keys(NO_COMBINATIONS).every(name => discount.combinesWith?.[name] === false) &&
      gets?.items?.allItems === true && gets.appliesOnOneTimePurchase === true && gets.appliesOnSubscription === false &&
      gets.value?.appliesOnEachItem === false && amount?.currencyCode === value.currency &&
      decimal(amount.amount) === String(value.amount), 'CODE_UNAVAILABLE');
  }
  return { discountId:node.id, status:discount.status, redeemed, win, recorded:!!order.win };
}

export async function issueCard(args) {
  const { admin, award, code } = args;
  const identity = await cardIdentity(args);
  let card = await readCard(args, identity, false);
  if (!card.discountId) {
    const { currency, amount } = card.value;
    const discount = {
      title:(currency === 'USD' ? 'DEV SIMULATION ' : '') + 'IMÉN ' + amount + ' ' + currency,
      tags:[identity.tag], code, usageLimit:1, appliesOncePerCustomer:true, context:{ all:'ALL' },
      combinesWith:NO_COMBINATIONS,
      // Some shops reject even an explicit appliesOnSubscription:false. Submit only
      // the basic discount and verify the returned purchase types in readCard before use.
      customerGets:{
        items:{ all:true }, value:{ discountAmount:{ amount:amount.toFixed(2), appliesOnEachItem:false } },
      },
      startsAt:new Date(award.createdAt).toISOString(),
      endsAt:new Date(award.expiresAt).toISOString(),
    };
    const created = await mutate(admin, 'issue', 'discountCodeBasicCreate', { discount });
    card = await readCard(args, identity, false);
    verify(card.discountId, 'SHOPIFY_RESPONSE');
    verify(card.discountId === created.codeDiscountNode?.id);
  }
  if (!card.recorded) {
    const win = {
      ownerId:identity.id, namespace:'$app', key:identity.key, type:'json',
      value:JSON.stringify(card.win), compareDigest:null,
    };
    const saved = await mutate(admin, 'record', 'metafieldsSet', { win });
    const note = saved.metafields?.[0];
    verify(note?.key === identity.key);
    verifyNote(note.jsonValue, card.win);
  }
  return { discountId:card.discountId, expiresAt:award.expiresAt };
}

// Deactivation retains a searchable record. Never delete or re-enable a possibly used code.
export async function revokeCard(args) {
  const { admin, award, code } = args;
  const identity = await cardIdentity(args);
  let card = await readCard(args, identity, true);
  if (!card.discountId) return { status:'absent' };
  if (card.redeemed || award.status === 'redeemed') return { status:'redeemed' };
  if (['ACTIVE', 'SCHEDULED'].includes(card.status)) {
    const id = card.discountId;
    const response = await mutate(admin, 'deactivate', 'discountCodeDeactivate', { id });
    verify(response.codeDiscountNode?.id === id);
    card = await readCard(args, identity, true);
    verify(card.discountId === id);
    if (card.redeemed) return { status:'redeemed' };
  }
  verify(card.status === 'EXPIRED');
  // Shopify's counters are asynchronous. Check orders as well, after the code is disabled.
  const { orders } = await request(admin, 'usage', { query:`discount_code:"${code}"` });
  verify(Array.isArray(orders?.nodes));
  if (!orders.nodes.length) return { status:'revoked' };
  verify(orders.nodes[0].discountCodes?.some(c => c.toUpperCase() === code.toUpperCase()));
  return { status:'redeemed' };
}
