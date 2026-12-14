import test from 'node:test';
import assert from 'node:assert/strict';
import { deliverGift, issueCard, issueDeferredGift, operations } from '../worker/rewards.mjs';
import { cartLinesDiscountsGenerateRun as run } from '../extensions/imen-wheel-reward/src/reward.js';

const shop = { myshopifyDomain:'direct-beauty-ol3u8zii.myshopify.com', plan:{ partnerDevelopment:true } };
const order = { id:'gid://shopify/Order/10', test:true, processedAt:'2026-11-19T13:05:00.000Z', displayFinancialStatus:'PAID', displayFulfillmentStatus:'UNFULFILLED',
  customer:{ id:'gid://shopify/Customer/30' }, fulfillments:[], fulfillmentOrders:{ nodes:[{ status:'OPEN', requestStatus:'UNSUBMITTED' }], pageInfo:{} } };
const variantId = 'gid://shopify/ProductVariant/100';
const award = { id:'test-draw', sku:'10000080', expiresAt:Date.now()+30*86400000 };
const code = 'IMEN-1234567890-AAA';
const money = amount => ({ presentmentMoney:{ amount }, shopMoney:{ amount } });

function fakeShopify() {
  const data = { order:structuredClone(order), shop:structuredClone(shop), discounts:new Map(), calls:[], mutations:[],
    draft:{ id:'edit-1', originalOrder:{ id:order.id }, committed:false, stagedChanges:{ nodes:[] }, addedLineItems:{ nodes:[] } },
    committed:false, checkoutSubtotal:'0.00' };
  async function admin(operation, vars) {
    const key = Object.keys(operations).find(k=>operations[k]===operation);
    data.calls.push(key);
    if (['add','free','commit','begin','issue'].includes(key)) data.mutations.push(key);
    if (key==='order') return { order:data.order, shop:data.shop };
    if (key==='shop') return { shop:data.shop };
    if (key==='variants') return { productVariants:{ nodes:[
      { sku:award.sku, id:'retired', product:{ status:'DRAFT' } },
      { barcode:award.sku, id:variantId, product:{ status:'ACTIVE' } },
    ], pageInfo:{} } };
    if (key==='existingCode') return { codeDiscountNodeByCode:data.discounts.get(vars.code) };
    if (key==='issue') {
      data.input=vars.discount;
      data.discounts.set(vars.discount.code,{ id:'discount-1', metafield:{ jsonValue:JSON.parse(vars.discount.metafields[0].value) },
        codeDiscount:{ __typename:'DiscountCodeApp', endsAt:vars.discount.endsAt } });
      return { discountCodeAppCreate:{ codeAppDiscount:{ discountId:'discount-1' }, userErrors:[] } };
    }
    if (key==='draft') return { node:data.draft };
    if (key==='receipt') return { order:{ lineItems:{ nodes:data.committed ? [{
      quantity:1, variant:{ id:variantId }, discountAllocations:[{discountApplication:{description:'IMEN '+award.id}}],
    }] : [], pageInfo:{} } } };
    const draft=data.draft;
    if (key==='begin') return { orderEditBegin:{ calculatedOrder:draft, userErrors:[] } };
    if (key==='add') {
      draft.addedLineItems.nodes.push({ id:'new-line', quantity:1, variant:{ id:vars.variantId }, discountedUnitPriceSet:money('10.00') });
      draft.stagedChanges.nodes.push({ __typename:'OrderStagedChangeAddVariant' });
      return { orderEditAddVariant:{ calculatedOrder:draft, userErrors:[] } };
    }
    if (key==='free') {
      draft.addedLineItems.nodes[0].discountedUnitPriceSet=money('0.00');
      draft.stagedChanges.nodes.push({__typename:'OrderStagedChangeAddLineItemDiscount',description:vars.marker});
      draft.totalOutstandingSet=money(data.checkoutSubtotal);
      return { orderEditAddLineItemDiscount:{ calculatedOrder:draft, userErrors:[] } };
    }
    if (key==='commit') {
      data.committed=true;
      return { orderEditCommit:{ order:{ id:order.id }, userErrors:[] } };
    }
    throw Error('unexpected operation '+key);
  }
  const args={ orderId:order.id, award, admin, checkpoint:async next=>{args.state=structuredClone(next);} };
  return { args, data, admin };
}

test('the order edit adds one exact active variant, discounts it and commits once',async()=>{
  const {args,data}=fakeShopify();
  const receipt=await deliverGift(args);
  assert.equal(receipt.unitPrice,0);
  assert.equal(receipt.variantId,variantId);
  assert.equal(args.state.phase,'done');
  await deliverGift(args);
  assert.deepEqual(data.mutations,['begin','add','free','commit']);
});

test('a lost mutation response reuses the existing draft or the committed receipt',async()=>{
  for (const lost of ['add','free','commit']) {
    const {args,data,admin}=fakeShopify();
    args.admin=async(op,vars)=>{
      const result=await admin(op,vars);
      if (operations[lost]===op) { args.admin=admin; throw Error('timeout'); }
      return result;
    };
    await assert.rejects(deliverGift(args),/timeout/);
    await deliverGift(args);
    assert.deepEqual(data.mutations,['begin','add','free','commit']);
  }
});

test('a positive customer balance prevents commit and a prior fulfillment prevents editing',async()=>{
  const unsafe=fakeShopify();
  unsafe.data.checkoutSubtotal='0.01';
  await assert.rejects(deliverGift(unsafe.args),{code:'RECONCILE_REQUIRED'});
  assert.equal(unsafe.data.committed,false);
  const started=fakeShopify();
  started.data.order.fulfillmentOrders.nodes[0].requestStatus='SUBMITTED';
  await assert.rejects(deliverGift(started.args),{code:'FULFILLMENT_STARTED'});
  assert.deepEqual(started.data.mutations,[]);
});

test('a request lost before staging can resume on a fresh edit without committing the abandoned draft',async()=>{
  const {args,data,admin}=fakeShopify();
  let began=0;
  let lost=false;
  args.admin=async(op,vars)=>{
    if (op===operations.begin && ++began===2) {
      data.draft={id:'edit-2',originalOrder:{id:order.id},committed:false,stagedChanges:{nodes:[]},addedLineItems:{nodes:[]}};
    }
    if (op===operations.add && !lost) {lost=true; throw Error('lost before delivery');}
    return admin(op,vars);
  };
  await assert.rejects(deliverGift(args),/lost before delivery/);
  await deliverGift(args);
  assert.deepEqual(data.mutations,['begin','begin','add','free','commit']);
  assert.equal(args.state.editId,'edit-2');
});

test('Shopify can confirm an already committed edit even when a line has no discount allocation',async()=>{
  const {args,data}=fakeShopify();
  args.state={ phase:'committing', orderId:order.id, awardId:award.id, variantId, editId:data.draft.id };
  data.draft.committed=true;
  assert.equal((await deliverGift(args)).delivery,'order');
  assert.equal(args.state.phase,'done');
  assert.deepEqual(data.mutations,[]);
});

test('a live store cannot issue checkout codes or edit orders; a real order cannot get a discount',async()=>{
  const {args,data,admin}=fakeShopify();
  data.shop.plan.partnerDevelopment=false;
  await assert.rejects(deliverGift(args),{code:'TEST_SHOP_REQUIRED'});
  await assert.rejects(issueCard({admin,order,code,award:{...award,amount:20}}),{code:'TEST_SHOP_REQUIRED'});
  await assert.rejects(issueCard({admin,order:{...order,test:false},code,award}),{code:'TEST_ORDER_REQUIRED'});
  assert.deepEqual(data.mutations,[]);
});

test('codes recover after response loss, expire at exact award time and preserve an existing cart',async()=>{
  const {admin,data}=fakeShopify();
  const args={admin,order,code,award};
  await issueDeferredGift(args);
  const result=await issueDeferredGift(args);
  assert.deepEqual(data.mutations,['issue']);
  assert.equal(data.input.usageLimit,1);
  assert.deepEqual(data.input.context,{customers:{add:[order.customer.id]}});
  assert.equal(data.input.startsAt,order.processedAt);
  assert.equal(data.input.endsAt,new Date(Math.floor(award.expiresAt/1000)*1000).toISOString());
  assert.equal(new URL(result.cartUrl).searchParams.get('redirect'),'/apps/imen-wheel/cart?imen_reward='+code+'&imen_variant=100');
  await assert.rejects(issueDeferredGift({...args,award:{...award,id:'other'}}),{code:'CODE_COLLISION'});
});

const line=(id,variant,amount,quantity=1,reward=null)=>({id,quantity,reward:reward?{value:reward}:null,
  cost:{totalAmount:{amount}},merchandise:{__typename:'ProductVariant',id:variant,product:{isGiftCard:false}}});
const checkout=(config,lines,currencyCode='EUR')=>run({cart:{lines,cost:{subtotalAmount:{currencyCode}}},
  discount:{metafield:{jsonValue:config}}}).operations;

test('card limits the EUR amount to paid merchandise, excludes shipping and discards unused value',async()=>{
  const {admin,data}=fakeShopify();
  await issueCard({admin,order,code,award:{...award,amount:20,expiresAt:null}});
  const config=JSON.parse(data.input.metafields[0].value);
  const basket=[line('item','item','8.56'),line('prize',variantId,'5.00',1,'OTHER-PRIZE')];
  const [op]=checkout(config,basket);
  const [discount]=op.orderDiscountsAdd.candidates;
  assert.deepEqual(discount.value,{fixedAmount:{amount:'8.56'}});
  assert.deepEqual(discount.targets,[{orderSubtotal:{excludedCartLineIds:['prize']}}]);
  assert.deepEqual(checkout(config,basket,'USD'),[]);
  assert.deepEqual(checkout(config,[line('free','item','0.00')]),[]);
});

test('the deferred code targets one winning unit only and requires a separate paid unit',()=>{
  const config={kind:'gift',variantId,code};
  const gift=line('gift',variantId,'50.00',1,code);
  const markedOther=line('other','another','25.00',1,'OTHER-CODE');
  assert.deepEqual(checkout(config,[gift,markedOther]),[]);
  assert.deepEqual(checkout(config,[gift,line('free','item','0.00')]),[]);
  assert.deepEqual(checkout(config,[gift,line('paid','item','20.00')],'USD'),[]);
  const [op]=checkout(config,[gift,markedOther,line('paid','item','0.01')]);
  assert.deepEqual(op.productDiscountsAdd.candidates[0].targets,[{cartLine:{id:'gift',quantity:1}}]);
  assert.equal(checkout(config,[line('pair',variantId,'100',2)]).length,1);
});
