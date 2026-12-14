const TEST_SHOP = 'direct-beauty-ol3u8zii.myshopify.com';
const SHOP = 'shop { myshopifyDomain plan { partnerDevelopment } }';
const MONEY = '{ shopMoney { amount } presentmentMoney { amount } }';
const ORDER = `id test cancelledAt displayFinancialStatus displayFulfillmentStatus
  fulfillments(first:1) { id }
  fulfillmentOrders(first:100) { nodes { status requestStatus } pageInfo { hasNextPage } }`;
const DRAFT = `id committed originalOrder { id } totalOutstandingSet ${MONEY}
  addedLineItems(first:2) { nodes { id quantity variant { id } discountedUnitPriceSet ${MONEY} } }
  stagedChanges(first:3) { nodes { __typename ... on OrderStagedChangeAddLineItemDiscount { description } } }`;
const ERRORS = 'userErrors { field message }';

export const operations = {
  order: `query WheelRewardOrder($id:ID!) { ${SHOP} order(id:$id) { ${ORDER} } }`,
  shop: `query WheelRewardShop { ${SHOP} }`,
  variants: `query WheelRewardVariant($query:String!) { productVariants(first:20,query:$query) {
    nodes { id sku barcode product { status } } pageInfo { hasNextPage } } }`,
  begin: `mutation WheelBegin($id:ID!) { orderEditBegin(id:$id) { calculatedOrder { ${DRAFT} } ${ERRORS} } }`,
  draft: `query WheelDraft($id:ID!) { node(id:$id) { ... on CalculatedOrder { ${DRAFT} } } }`,
  add: `mutation WheelAddGift($id:ID!, $variantId:ID!) { orderEditAddVariant(id:$id, variantId:$variantId,
    quantity:1, allowDuplicates:true) { calculatedOrder { ${DRAFT} } ${ERRORS} } }`,
  free: `mutation WheelFreeGift($id:ID!, $line:ID!, $marker:String!) { orderEditAddLineItemDiscount(
    id:$id, lineItemId:$line, discount:{percentValue:100,description:$marker}) { calculatedOrder { ${DRAFT} } ${ERRORS} } }`,
  commit: `mutation WheelCommit($id:ID!, $marker:String!) { orderEditCommit(id:$id, staffNote:$marker,
    notifyCustomer:false) { order { id } ${ERRORS} } }`,
  receipt: `query WheelGiftReceipt($id:ID!, $after:String) { order(id:$id) { lineItems(first:100,after:$after) {
    nodes { variant { id } quantity discountAllocations { discountApplication {
    ... on ManualDiscountApplication { title description } } } } pageInfo { hasNextPage endCursor } } } }`,
  existingCode: `query WheelExistingCode($code:String!) { codeDiscountNodeByCode(code:$code) { id
    metafield(namespace:"$app:imen-wheel",key:"reward") { jsonValue }
    codeDiscount { __typename ... on DiscountCodeApp { endsAt } } } }`,
  issue: `mutation WheelIssueDiscount($discount:DiscountCodeAppInput!) {
    discountCodeAppCreate(codeAppDiscount:$discount) { codeAppDiscount { discountId } ${ERRORS} } }`,
};

function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}

function testShop(shop) {
  if (shop?.myshopifyDomain !== TEST_SHOP || shop.plan?.partnerDevelopment !== true) {
    fail('TEST_SHOP_REQUIRED', 'Rewards require the configured Shopify development store.');
  }
}

function paid(order) {
  if (!order?.test || order.cancelledAt || order.displayFinancialStatus !== 'PAID') {
    fail('TEST_ORDER_REQUIRED', 'The reward requires a paid, uncancelled test order.');
  }
}

function beforeFulfillment(order) {
  const orders = order.fulfillmentOrders;
  if (order.displayFulfillmentStatus !== 'UNFULFILLED' || order.fulfillments.length ||
      orders.nodes.some(f => f.status !== 'OPEN' || f.requestStatus !== 'UNSUBMITTED')) {
    fail('FULFILLMENT_STARTED', 'The current order is no longer available for a gift.');
  }
  if (!orders.nodes.length || orders.pageInfo.hasNextPage) {
    fail('FULFILLMENT_UNVERIFIED', 'Fulfillment routing is incomplete.');
  }
}

async function inspectOrder(admin, id) {
  const { shop, order } = await admin(operations.order, { id });
  testShop(shop);
  paid(order);
  if (order.id !== id) fail('ORDER_MISMATCH', 'Unexpected order.');
  return order;
}

async function variantFor(admin, award) {
  const keys = [...new Set([award.sku, award.barcode].filter(Boolean).map(String))];
  if (!keys.length || keys.some(k => !/^[\w.-]{1,128}$/.test(k))) fail('VARIANT_MISSING', 'Missing catalog identifier.');
  const query = keys.flatMap(k => [`sku:"${k}"`, `barcode:"${k}"`]).join(' OR ');
  const { productVariants } = await admin(operations.variants, { query });
  const matches = productVariants.nodes.filter(v =>
    (keys.includes(v.sku) || keys.includes(v.barcode)) && v.product?.status === 'ACTIVE');
  if (productVariants.pageInfo.hasNextPage || matches.length !== 1) fail('VARIANT_MISSING', 'Expected one exact active Shopify variant.');
  return matches[0].id;
}

function mutation(data, name) {
  const result = data?.[name];
  if (!result || !Array.isArray(result.userErrors)) fail('SHOPIFY_RESPONSE', 'Shopify mutation response missing.');
  if (result.userErrors.length) fail('SHOPIFY_REJECTED', result.userErrors.map(e => e.message).join(' / '));
  return result;
}

function zero(bag) {
  return [bag?.shopMoney?.amount, bag?.presentmentMoney?.amount].every(a => typeof a === 'string' && /^0(?:\.0+)?$/.test(a));
}

async function committedLineExists(admin, orderId, variantId, marker) {
  let after = null;
  do {
    const { order } = await admin(operations.receipt, { id: orderId, after });
    const lines = order.lineItems;
    if (lines.nodes.some(line => line.variant?.id === variantId && line.quantity === 1 &&
        line.discountAllocations.some(({ discountApplication: a }) => a?.title === marker || a?.description === marker))) return true;
    after = lines.pageInfo.hasNextPage ? lines.pageInfo.endCursor : null;
  } while (after);
  return false;
}

// The caller serializes by order, persists each checkpoint before resolution, and reuses it on retries.
export async function deliverGift({ admin, orderId, award, state = null, checkpoint }) {
  const order = await inspectOrder(admin, orderId);
  const marker = 'IMEN ' + award.id;
  if (state && (state.orderId !== orderId || state.awardId !== award.id)) fail('STATE_MISMATCH', 'Mismatched reward checkpoint.');
  const variantId = state?.variantId || await variantFor(admin, award);
  const receipt = { delivery:'order', orderId, variantId, quantity:1, unitPrice:0 };
  if (state?.phase === 'done') return receipt;
  if (state?.phase === 'committing' && await committedLineExists(admin, orderId, variantId, marker)) {
    await checkpoint({ ...state, phase:'done' });
    return receipt;
  }
  // Once commit has been sent the next-order alternative is unsafe until the prior commit is reconciled.
  if (state?.phase !== 'committing') beforeFulfillment(order);
  let draft;
  if (state?.editId) {
    draft = (await admin(operations.draft, { id:state.editId })).node;
  }
  if (state?.phase === 'committing' && draft?.id === state.editId &&
      draft.originalOrder?.id === orderId && draft.committed === true) {
    await checkpoint({ ...state, phase:'done' });
    return receipt;
  }
  // If a staging request was lost before it reached Shopify, abandon its isolated draft.
  // A late result can only modify that old draft. Never start another edit after sending a commit.
  const missingAdd = state?.phase === 'adding' && !draft?.addedLineItems.nodes.length;
  const missingDiscount = state?.phase === 'discounting' && !draft?.stagedChanges.nodes.some(
    change => change.__typename === 'OrderStagedChangeAddLineItemDiscount');
  if (state?.phase !== 'committing' && (!draft || missingAdd || missingDiscount)) {
    draft = mutation(await admin(operations.begin, { id:orderId }), 'orderEditBegin').calculatedOrder;
    if (!draft?.id || draft.id === state?.editId || draft.stagedChanges.nodes.length) {
      fail('EDIT_CONFLICT', 'A new, empty order edit session is required.');
    }
    state = { orderId, awardId:award.id, variantId, editId:draft.id, phase:'staging' };
    await checkpoint(state);
  }
  if (!draft || draft.originalOrder?.id !== orderId || draft.committed) fail('RECONCILE_REQUIRED', 'Order edit requires reconciliation.');
  if (state.phase === 'committing') {
    try { beforeFulfillment(order); } catch { fail('RECONCILE_REQUIRED', 'Fulfillment changed after commit was requested.'); }
  }
  if (!draft.addedLineItems.nodes.length && !draft.stagedChanges.nodes.length && state.phase === 'staging') {
    // A timed out staging mutation may be in flight. Re-read the same draft on retry, never append blindly.
    state = { ...state, phase:'adding' };
    await checkpoint(state);
    draft = mutation(await admin(operations.add, { id:draft.id, variantId }), 'orderEditAddVariant').calculatedOrder;
  }
  const lines = draft.addedLineItems.nodes;
  if (lines.length !== 1 || lines[0].quantity !== 1 || lines[0].variant?.id !== variantId) {
    fail('RECONCILE_REQUIRED', 'Cannot confirm exactly one staged gift.');
  }
  let changes = draft.stagedChanges.nodes;
  if (changes.length === 1 && changes[0].__typename === 'OrderStagedChangeAddVariant' &&
      !['discounting','committing'].includes(state.phase)) {
    state = { ...state, phase:'discounting' };
    await checkpoint(state);
    draft = mutation(await admin(operations.free, { id:draft.id, line:lines[0].id, marker }), 'orderEditAddLineItemDiscount').calculatedOrder;
    changes = draft.stagedChanges.nodes;
  }
  if (changes.length !== 2 || !changes.some(c => c.__typename === 'OrderStagedChangeAddVariant') ||
      !changes.some(c => c.__typename === 'OrderStagedChangeAddLineItemDiscount' && c.description === marker) ||
      !zero(draft.addedLineItems.nodes[0]?.discountedUnitPriceSet) || !zero(draft.totalOutstandingSet)) {
    fail('RECONCILE_REQUIRED', 'Cannot confirm zero line price and unchanged customer balance.');
  }
  const current = await inspectOrder(admin, orderId);
  try { beforeFulfillment(current); } catch (error) {
    if (state.phase === 'committing') fail('RECONCILE_REQUIRED', 'Commit requires reconciliation.');
    throw error;
  }
  state = { ...state, phase:'committing' };
  await checkpoint(state);
  const result = mutation(await admin(operations.commit, { id:draft.id, marker }), 'orderEditCommit');
  if (result.order?.id !== orderId) fail('RECONCILE_REQUIRED', 'Order commit was not acknowledged.');
  await checkpoint({ ...state, phase:'done' });
  return receipt;
}

async function issueReward({ admin, order, award, code }, kind) {
  paid(order);
  testShop((await admin(operations.shop, {})).shop);
  if (!order.id || !award.id || !/^[a-zA-Z0-9-]{12,128}$/.test(code)) fail('INVALID_REWARD', 'Invalid persisted reward identity.');
  const existing = (await admin(operations.existingCode, { code })).codeDiscountNodeByCode;
  const stored = existing?.metafield?.jsonValue;
  if (existing && (existing.codeDiscount?.__typename !== 'DiscountCodeApp' ||
      stored?.orderId !== order.id || stored?.awardId !== award.id || stored?.kind !== kind)) {
    fail('CODE_COLLISION', 'Discount code belongs to another award.');
  }
  const config = { kind, orderId:order.id, awardId:award.id, code };
  if (kind === 'card') {
    if (!Number.isSafeInteger(award.amount) || award.amount <= 0) fail('INVALID_REWARD', 'Invalid EUR card value.');
    config.amount = award.amount;
  } else {
    config.variantId = stored?.variantId || await variantFor(admin, award);
  }
  const rawExpiry = existing?.codeDiscount?.endsAt ?? award.expiresAt;
  const expiryMs = rawExpiry == null ? null : new Date(rawExpiry).getTime();
  if ((kind === 'gift' || rawExpiry != null) && !Number.isFinite(expiryMs)) fail('INVALID_REWARD', 'Invalid reward expiry.');
  const expiresAt = expiryMs == null ? null : new Date(Math.floor(expiryMs / 1000) * 1000).toISOString();
  let discountId = existing?.id;
  if (!discountId) {
    // Shopify's order timestamp precedes issuance on Shopify's own clock.
    const processedAt = Date.parse(order.processedAt);
    if (!Number.isFinite(processedAt)) fail('TEST_ORDER_REQUIRED', 'Missing verified Shopify order timestamp.');
    const discount = {
      functionHandle:'imen-wheel-reward', code, title:'IMEN ' + award.id, usageLimit:1, appliesOncePerCustomer:true,
      context:order.customer?.id ? { customers:{ add:[order.customer.id] } } : { all:'ALL' },
      discountClasses:[kind === 'card' ? 'ORDER' : 'PRODUCT'],
      combinesWith:{ orderDiscounts:false, productDiscounts:false, shippingDiscounts:false },
      appliesOnOneTimePurchase:true, appliesOnSubscription:false, startsAt:new Date(processedAt).toISOString(), endsAt:expiresAt,
      metafields:[{ namespace:'$app:imen-wheel', key:'reward', type:'json', value:JSON.stringify(config) }],
    };
    const result = mutation(await admin(operations.issue, { discount }), 'discountCodeAppCreate');
    discountId = result.codeAppDiscount?.discountId;
    if (!discountId) fail('SHOPIFY_RESPONSE', 'Discount creation was not acknowledged.');
  }
  const cart = new URL('/cart', 'https://' + TEST_SHOP);
  if (kind === 'gift') {
    cart.pathname = '/apps/imen-wheel/cart';
    cart.searchParams.set('imen_reward', code);
    cart.searchParams.set('imen_variant', config.variantId.split('/').pop());
  }
  const redeem = new URL('/discount/' + encodeURIComponent(code), cart);
  redeem.searchParams.set('redirect', cart.pathname + cart.search);
  return { delivery:kind === 'card' ? 'code' : 'deferred', code, discountId, expiresAt, redeemUrl:redeem.href,
    cartUrl:redeem.href, ...(kind === 'gift' ? { variantId:config.variantId } : {}) };
}

export const issueCard = args => issueReward(args, 'card');
export const issueDeferredGift = args => issueReward(args, 'gift');
