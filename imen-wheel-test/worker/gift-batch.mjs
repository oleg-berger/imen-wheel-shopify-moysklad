import {paid,cancelled,countryOf,fault} from './shopify.mjs';
import {verify,request,mutate,checkOrigin,validateAward,digest,price,zero,fullDiscount,
  beforeFulfillment,variantFor} from './rewards.mjs';

const marker = item=>'IMEN '+item.id;
const discount = 'OrderStagedChangeAddLineItemDiscount';
const addition = 'OrderStagedChangeAddVariant';
const same = (a,b)=>JSON.stringify(a)===JSON.stringify(b);
const chunkSize=6;

function cursor(page,seen) {
  verify(typeof page?.hasNextPage==='boolean','SHOPIFY_RESPONSE');
  if (!page.hasNextPage) return null;
  verify(page.endCursor && !seen.has(page.endCursor),'SHOPIFY_RESPONSE');
  seen.add(page.endCursor);
  return page.endCursor;
}

// Only proof on a specific, zero-price line can satisfy an award. Never consume a
// paid copy, a third-party discount or another attempt, even for identical SKUs.
export async function inspectBatch({admin,env,orderId,country},items,allowCancelled=false,onMarker) {
  const expected=new Map(items.map(item=>[marker(item),item]));
  const ids=new Set(), pages=new Set(), found=new Map(), versions=new Map(), originals=[];
  let after=null, order;
  do {
    const result=await request(admin,'order',{id:orderId,after});
    checkOrigin(result,orderId,env);
    const page=result.order;
    order ??= page;
    verify(page.updatedAt && page.updatedAt===order.updatedAt);
    if (allowCancelled) verify(cancelled(page));
    else {
      verify(paid(page),'ORDER_NOT_PAID');
      verify(country && countryOf(page)===country,'COUNTRY_CONFLICT');
      verify(zero(page.totalOutstandingSet));
    }
    const {nodes,pageInfo}=page.lineItems ?? {};
    verify(Array.isArray(nodes),'SHOPIFY_RESPONSE');
    for (const line of nodes) {
      verify(line?.id && !ids.has(line.id) && Array.isArray(line.discountAllocations) &&
        Number.isSafeInteger(line.quantity) && Number.isSafeInteger(line.currentQuantity));
      ids.add(line.id);
      const tags=[];
      for (const {discountApplication:a} of line.discountAllocations) {
        const names=new Set([a?.title,a?.description].filter(v=>/^IMEN wheel-spin-/.test(v)));
        for (const name of names) tags.push({name,value:a.value});
      }
      if (!tags.length) {
        originals.push([line.id,line.variant?.id,line.quantity,line.currentQuantity,price(line.originalUnitPriceSet),
          price(line.discountedTotalSet),price(line.discountedUnitPriceAfterAllDiscountsSet),
          line.discountAllocations.map(a=>[price(a.allocatedAmountSet),a.discountApplication])]);
        continue;
      }
      // Even an invalid or partial set is evidence of a possible issue. A
      // cancellation must not release those units as never delivered.
      if (!found.size) onMarker?.();
      const item=expected.get(tags[0].name);
      verify(item && tags.length===1 && !found.has(item.id) && fullDiscount(tags[0].value) &&
        line.variant?.id===item.variantId && line.quantity===1 &&
        (line.currentQuantity===1 || (allowCancelled && line.currentQuantity===0)) &&
        zero(line.discountedTotalSet) && zero(line.discountedUnitPriceAfterAllDiscountsSet));
      found.set(item.id,line.id);
      // Only a version such as v2 can supplement a catalog label in Telegram.
      // Never echo arbitrary order or product text.
      if (/^v\d{1,4}(?:\.\d{1,4})?$/i.test(line.variantTitle)) versions.set(item.id,line.variantTitle);
    }
    after=cursor(pageInfo,pages);
  } while (after);
  verify(found.size===0 || found.size===items.length);
  const total=price(order.currentTotalPriceSet);
  originals.sort(([a],[b])=>a<b?-1:a>b?1:0);
  return {order,total,count:ids.size,versions,fingerprint:await digest([total,originals]),
    receipts:found.size ? items.map(({id,sku,variantId})=>({id,sku,variantId,lineId:found.get(id)})) : null};
}

async function readDraft(admin,state) {
  const vars={id:state.editId,lines:null,changes:null,readLines:true,readChanges:true};
  const lines=[],changes=[],linePages=new Set(),changePages=new Set();
  let first;
  do {
    const {node}=await request(admin,'batchDraft',{...vars});
    if (node===null && !first) return null;
    verify(node?.id===state.editId && node.originalOrder?.id===state.orderId);
    first ??= node;
    verify(same(price(first.totalPriceSet),price(node.totalPriceSet)));
    for (const [key,field,read,out,seen] of [
      ['lines','addedLineItems','readLines',lines,linePages],
      ['changes','stagedChanges','readChanges',changes,changePages],
    ]) {
      if (!vars[read]) continue;
      verify(Array.isArray(node[field]?.nodes));
      out.push(...node[field].nodes);
      vars[key]=cursor(node[field].pageInfo,seen);
      vars[read]=!!vars[key];
    }
    verify(lines.length<=state.items.length && changes.length<=2*state.items.length);
  } while (vars.readLines || vars.readChanges);
  return {lines,changes,total:price(first.totalPriceSet),outstanding:first.totalOutstandingSet};
}

// At most one mutation can have landed without its local receipt. Recover it by
// line identity and per-line discount, never by Shopify's connection ordering.
function verifyDraft(state,draft,final=false) {
  const {lines,changes}=draft;
  const known=new Set(state.items.map(x=>x.draftId).filter(Boolean));
  const unknown=lines.filter(l=>!known.has(l.id));
  const active=state.items.find(x=>!x.free);
  if (unknown.length) {
    verify(state.phase==='adding' && unknown.length===1 && active && !active.draftId);
    active.draftId=unknown[0].id;
  }
  const byId=new Map(lines.map(l=>[l.id,l]));
  verify(byId.size===lines.length);
  const variants=[],discounts=[];
  for (const item of state.items) {
    if (!item.draftId) { verify(!final && !item.free); continue; }
    const line=byId.get(item.draftId);
    verify(line && line.quantity===1 && line.variant?.id===item.variantId && Array.isArray(line.stagedChanges));
    byId.delete(item.draftId);
    variants.push(item.variantId);
    const tags=line.stagedChanges.filter(c=>c.__typename===discount);
    if (line.hasStagedLineItemDiscount) {
      verify(item.free || (state.phase==='discounting' && item===active));
      verify(tags.length===1 && tags[0].description===marker(item) && fullDiscount(tags[0].value) &&
        zero(line.discountedUnitPriceSet));
      item.free=true;
      discounts.push(marker(item));
    } else verify(!final && !item.free && !tags.length && item===active);
  }
  verify(!byId.size);
  const adds=changes.filter(c=>c.__typename===addition && c.quantity===1);
  const frees=changes.filter(c=>c.__typename===discount && fullDiscount(c.value));
  verify(adds.length+frees.length===changes.length &&
    same(variants.sort(),adds.map(c=>c.variant?.id).sort()) &&
    same(discounts.sort(),frees.map(c=>c.description).sort()));
  if (final) verify(zero(draft.outstanding) && same(draft.total,state.total));
  return (state.phase==='adding' && !active?.draftId) || (state.phase==='discounting' && !active?.free);
}

async function resolveItems(admin,items) {
  const variants=new Map();
  for (const item of items) {
    if (!variants.has(item.sku)) variants.set(item.sku,await variantFor(admin,item));
    const variantId=variants.get(item.sku);
    verify(!item.variantId || item.variantId===variantId,'VARIANT_MISSING');
    item.variantId=variantId;
  }
  verify(new Set(variants.values()).size===variants.size,'VARIANT_MISSING');
}

async function stage(args,state) {
  const {admin,env,checkpoint}=args;
  let draft=state.editId ? await readDraft(admin,state) : null;
  // A lost add/discount might still land. Discard only an uncommitted, isolated
  // draft if that step is absent. Never start another session after commit began.
  if (draft && verifyDraft(state,draft)) draft=null;
  if (!draft) {
    const {calculatedOrder:edit}=await mutate(admin,'begin','orderEditBegin',{id:state.orderId});
    verify(edit?.id && edit.id!==state.editId && edit.originalOrder?.id===state.orderId &&
      edit.addedLineItems?.nodes?.length===0 && edit.stagedChanges?.nodes?.length===0,'EDIT_CONFLICT');
    state.editId=edit.id;
    for (const item of state.items) { delete item.draftId; delete item.free; }
  }
  const id=state.editId;
  const location=env.INVENTORY_LOCATION_ID ? 'gid://shopify/Location/'+env.INVENTORY_LOCATION_ID : null;
  const pending=state.items.filter(item=>!item.free);
  for (const item of pending.slice(0,chunkSize)) {
    if (!item.draftId) {
      state.phase='adding';
      checkpoint(state);
      const result=await mutate(admin,'batchAdd','orderEditAddVariant',{id,variantId:item.variantId,location});
      const line=result.calculatedLineItem;
      verify(result.calculatedOrder?.id===id && line?.id && line.variant?.id===item.variantId &&
        line.quantity===1 && !state.items.some(i=>i.draftId===line.id));
      item.draftId=line.id;
    }
    state.phase='discounting';
    checkpoint(state);
    const result=await mutate(admin,'batchFree','orderEditAddLineItemDiscount',{id,line:item.draftId,marker:marker(item)});
    verify(result.calculatedOrder?.id===id);
    item.free=true;
    state.phase='staged';
    checkpoint(state);
  }
  return pending.length<=chunkSize;
}

// No transaction spans an HTTP call. Only the final stock check, commit and
// receipt share the inventory lock; other orders can play during staging.
export async function deliverBatch(args) {
  const {admin,orderId,items,checkpoint,checkStock,confirm,withInventory,checkCurrent}=args;
  let state=args.state;
  for (const item of items) validateAward(orderId,{...item,kind:'gift'},'gift');
  if (state) {
    verify(state.orderId===orderId && state.country===args.country &&
      same(state.items.map(({id,sku})=>({id,sku})),items) &&
      state.items.every(i=>i.variantId) && (state.fingerprint || state.phase==='reconciling') &&
      ['adding','discounting','staged','committing','reconciling'].includes(state.phase),'STATE_MISMATCH');
  } else await resolveItems(admin,items);
  const inspect=()=>inspectBatch(args,state?.items ?? items,args.cancelled,()=>{
    if (state?.phase!=='reconciling') checkpoint({
      ...(state ?? {orderId,country:args.country,items}),phase:'reconciling',
    });
  });
  const before=await inspect();
  if (!args.cancelled && state?.fingerprint) verify(before.fingerprint===state.fingerprint);
  state ??= {orderId,country:args.country,items,total:before.total,fingerprint:before.fingerprint,phase:'initial'};
  if (before.receipts) return confirm(before,state);
  if (args.cancelled || state.phase==='reconciling') return awaitEvidence();
  beforeFulfillment(before.order);
  if (state.phase!=='committing') {
    await checkStock(state.items);
    if (!await stage(args,state)) return 'wait';
  }
  const draft=await readDraft(admin,state);
  if (!draft && state.phase==='committing') return awaitEvidence();
  verify(draft);
  verifyDraft(state,draft,true);
  await resolveItems(admin,state.items);
  return withInventory(async()=>{
    await checkStock(state.items);
    // Read order/fulfillment last. A change can occur during the stock query
    // even when the corresponding webhook has not reached the Worker yet.
    const current=await inspect();
    verify(current.fingerprint===state.fingerprint);
    if (current.receipts) return confirm(current,state);
    beforeFulfillment(current.order);
    checkCurrent();
    state.phase='committing';
    checkpoint(state);
    const result=await mutate(admin,'commit','orderEditCommit',{id:state.editId,marker:'IMEN Christmas gifts'});
    verify(result.order?.id===orderId);
    state.phase='reconciling';
    checkpoint(state);
    const after=await inspect();
    verify(after.fingerprint===state.fingerprint);
    return after.receipts ? confirm(after,state) : awaitEvidence();
  });

  function awaitEvidence() {
    state.phase='reconciling';
    state.reads=(state.reads||0)+1;
    checkpoint(state);
    if (state.reads>=3) throw fault('RECONCILE_REQUIRED');
    return 'wait';
  }
}
