import {operations} from '../../worker/rewards.mjs';
const orderId = 'gid://shopify/Order/10';
const variantId = 'gid://shopify/ProductVariant/100';
const createdAt = Date.parse('2026-12-22T13:05:00.782Z');
const gift = { id:'wheel-spin-1', kind:'gift', sku:'10000080', status:'won', createdAt };
const card = { id:'wheel-spin-2', kind:'card', amount:200, status:'won', createdAt, expiresAt:createdAt+90*86400000 };
const code = 'IMEN-00112233445566778899AABBCCDDEEFF';
const money = (eur, pln) => ({
  shopMoney:{ amount:eur, currencyCode:'EUR' },
  presentmentMoney:{ amount:pln, currencyCode:'PLN' },
});
const total = () => money('120.00', '511.02');
const zero = () => money('0.00', '0.00');
const line = (id, marker) => ({
  id, quantity:1, currentQuantity:1, originalUnitPriceSet:total(), variant:{ id:variantId },
  discountedUnitPriceAfterAllDiscountsSet:marker ? zero() : total(),
  discountedTotalSet:marker ? zero() : total(),
  discountAllocations:marker ? [{ allocatedAmountSet:total(), discountApplication:{ title:marker, description:null, value:{ percentage:-100 } } }] : [],
});
const variants = () => [
  { id:'retired', sku:gift.sku, product:{ status:'DRAFT' } },
  { id:variantId, sku:'Christmas', barcodes:{ nodes:[{ value:'0000' }, { value:gift.sku }] }, product:{ status:'ACTIVE' } },
];
const payload = (name, fields) => ({ [name]:{ userErrors:[], ...fields } });

function basicDiscount(input, currencyCode) {
  const { amount, appliesOnEachItem } = input.customerGets.value.discountAmount;
  return {
    __typename:'DiscountCodeBasic', status:'ACTIVE', tags:input.tags,
    startsAt:input.startsAt, endsAt:input.endsAt, usageLimit:input.usageLimit,
    asyncUsageCount:0, codes:{ nodes:[{ code:input.code, asyncUsageCount:0 }] },
    context:{ __typename:'DiscountBuyerSelectionAll' }, minimumRequirement:null,
    combinesWith:input.combinesWith,
    customerGets:{
      items:{ allItems:input.customerGets.items.all },
      value:{ amount:{ amount, currencyCode }, appliesOnEachItem },
      appliesOnOneTimePurchase:input.customerGets.appliesOnOneTimePurchase ?? true,
      appliesOnSubscription:input.customerGets.appliesOnSubscription ?? false,
    },
  };
}

// In-memory Shopify with independent edits, per-key notes and delayed usage counters.
// Clone every response across the wire. A mutation may land while its response is lost.
function shopify(orderId = "gid://shopify/Order/10") {
  const env = { ENVIRONMENT:'dev', SHOP_DOMAIN:'test-shop.myshopify.com' };
  const shop = { myshopifyDomain:env.SHOP_DOMAIN, plan:{ partnerDevelopment:true }, currencyCode:'EUR' };
  const order = {
    id:orderId, test:true, cancelledAt:null, displayFinancialStatus:'PAID', displayFulfillmentStatus:'UNFULFILLED',
    updatedAt:'2026-12-22T13:05:00.000Z', shippingAddress:{ countryCodeV2:'DE' }, merchantEditable:true,
    fulfillments:[], fulfillmentOrders:{ nodes:[{ status:'OPEN', requestStatus:'UNSUBMITTED' }], pageInfo:{ hasNextPage:false } },
    totalOutstandingSet:zero(), currentTotalPriceSet:total(),
  };
  const data = {
    shop, order, lines:[line('paid')], variants:variants(), pageSize:30, calls:[], mutations:[],
    drafts:new Map(), applied:[], discounts:new Map(), notes:new Map(), used:[],
  };
  function response(key, vars) {
    if (key === 'shipments') return {order};
    if (key === 'order') {
      const start = Number(vars.after || 0);
      const end = start + data.pageSize;
      const pageInfo = { hasNextPage:end < data.lines.length, endCursor:String(end) };
      return { shop, order:{ ...order, lineItems:{ nodes:data.lines.slice(start, end), pageInfo } } };
    }
    if (key === 'variants') return { productVariants:{ nodes:data.variants, pageInfo:{ hasNextPage:false } } };
    if (key === 'existingCode') {
      return {
        shop, order:{ ...order, win:data.notes.get(vars.key) ?? null },
        codeDiscountNodeByCode:data.discounts.get(vars.code.toUpperCase()) ?? null,
      };
    }
    if (key === 'usage') {
      data.usageQuery = vars.query;
      return { orders:{ nodes:data.used } };
    }
    if (key === 'draft') {
      const edit = data.drafts.get(vars.id);
      return { node:edit?.committed ? null : edit ?? null };
    }

    if (key==='batchDraft') {
      const edit=data.drafts.get(vars.id);
      if (!edit || edit.committed) return {node:null};
      const page=(nodes,cursor)=>{
        const start=Number(cursor||0), end=start+(data.draftPageSize||30);
        return {nodes:nodes.slice(start,end),pageInfo:{hasNextPage:end<nodes.length,endCursor:String(end)}};
      };
      return {node:{...edit,
        addedLineItems:page(edit.addedLineItems.nodes,vars.lines),
        stagedChanges:page(edit.stagedChanges.nodes,vars.changes)}};
    }
    data.mutations.push(key);
    if (key === 'issue') {
      const discount = data.input = structuredClone(vars.discount);
      const id = 'gid://shopify/DiscountCodeNode/' + (data.discounts.size + 1);
      data.discounts.set(discount.code.toUpperCase(), { id, codeDiscount:basicDiscount(discount, shop.currencyCode) });
      return payload('discountCodeBasicCreate', { codeDiscountNode:{ id } });
    }
    if (key === 'record') {
      data.note = structuredClone(vars.win);
      const { key, value } = vars.win;
      const field = { key, jsonValue:JSON.parse(value) };
      data.notes.set(key, field);
      return payload('metafieldsSet', { metafields:[field] });
    }
    if (key === 'deactivate') {
      const node = [...data.discounts.values()].find(d => d.id === vars.id);
      node.codeDiscount.status = 'EXPIRED';
      node.codeDiscount.endsAt = '2026-12-23T00:00:00Z';
      return payload('discountCodeDeactivate', { codeDiscountNode:{ id:node.id } });
    }
    if (key === 'begin') {
      const edit = {
        id:'edit-' + (data.drafts.size + 1), originalOrder:{ id:vars.id }, committed:false,
        stagedChanges:{ nodes:[] }, addedLineItems:{ nodes:[] }, totalOutstandingSet:zero(), totalPriceSet:total(),
      };
      data.drafts.set(edit.id, edit);
      return payload('orderEditBegin', { calculatedOrder:edit });
    }
    const draft = data.drafts.get(vars.id);
    if (key === 'add' || key==='batchAdd') {
      const added = { quantity:1, variant:{ id:vars.variantId } };
      draft.addedLineItems.nodes.push({
        ...added, id:'new-' + draft.id+'-'+draft.addedLineItems.nodes.length, stagedChanges:[], hasStagedLineItemDiscount:false, discountedUnitPriceSet:total(),
      });
      draft.stagedChanges.nodes.push({ __typename:'OrderStagedChangeAddVariant', ...added });
      return payload('orderEditAddVariant', { calculatedOrder:draft, calculatedLineItem:draft.addedLineItems.nodes.at(-1) });
    }
    if (key === 'free' || key==='batchFree') {
      const added = draft.addedLineItems.nodes.find(l => l.id === vars.line);
      added.hasStagedLineItemDiscount = true;
      added.discountedUnitPriceSet = zero();
      draft.stagedChanges.nodes.push({
        __typename:'OrderStagedChangeAddLineItemDiscount', description:vars.marker, value:{ percentage:100 },
      });
      added.stagedChanges.push(draft.stagedChanges.nodes.at(-1));
      return payload('orderEditAddLineItemDiscount', { calculatedOrder:draft });
    }
    if (key === 'commit') {
      if (draft.committed) throw Error('Closed session');
      draft.committed = true;
      data.applied.push(draft.id);
      for (const [i,added] of draft.addedLineItems.nodes.entries()) {
        const item=line('gift-'+draft.id+(i?'-'+i:''),added.stagedChanges[0]?.description);
        item.variant={...added.variant};
        data.lines.push(item);
      }
      return payload('orderEditCommit', { order:{ id:orderId } });
    }
    throw Error('Unexpected operation');
  }
  async function admin(operation, vars) {
    const key = Object.keys(operations).find(k => operations[k] === operation);
    data.calls.push(key);
    data.before?.(key,vars);
    const result = structuredClone(response(key, vars));
    data.after?.(key, result);
    if (key === data.lose) {
      data.lose = null;
      throw Error('Lost response ' + code);
    }
    return result;
  }
  const args = {
    admin, env, orderId, award:{ ...gift }, country:'DE',
    checkpoint:async next => { args.state = structuredClone(next); },
  };
  const coupon = { admin, env, order:{ id:orderId }, award:{ ...card }, code };
  return { args, coupon, data, discount:() => data.discounts.get(code)?.codeDiscount };
}

export {shopify, orderId, variantId, gift, card, code, total, zero, line, variants};
