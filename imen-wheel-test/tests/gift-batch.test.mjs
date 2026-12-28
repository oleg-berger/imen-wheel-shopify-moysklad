import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {fixture,start,worker} from './fixtures/winter-runtime.mjs';
import {inventoryQuery} from '../worker/inventory.mjs';
import {renderDashboard} from '../worker/dashboard/page.mjs';
import {checkoutKey} from '../worker/checkout-preflight.mjs';
import {configure,listPrizes,poolState,reduce,stockDetails} from '../worker/campaign.mjs';
import {line} from './fixtures/winter-shopify.mjs';
import {nextRefresh,awardStatus,canSpin} from '../extensions/imen-wheel-thank-you/src/order-wheel.mjs';

const from=new Date(start).toISOString();
const jobId=id=>'giftBatch/'+id;
const notice=id=>'telegram/gift-summary-'+id;
function game(t,sectors,enabled=true,attempts=sectors.length) {
  const f=fixture(t);
  if (enabled) f.env.GIFT_BATCH_FROM=from;
  for (const p of listPrizes()) for (const sku of p.skus) f.variantIds.set(sku,'gid://shopify/ProductVariant/'+sku);
  const order=f.create(60*attempts), id=order.id, data=f.shops.get(id).data;
  let i=0;
  t.mock.method(crypto,'getRandomValues',a=>{
    const p=f.status(id).prizes, sector=sectors[i++];
    assert.ok(p[sector]?.chance>0,'expected draw '+i);
    const point=p.slice(0,sector).reduce((n,x)=>n+x.chance,0)+p[sector].chance/2;
    return a.fill(Math.floor(point*2**32/100));
  });
  const counts=()=>['begin','commit'].map(key=>data.calls.filter(k=>k===key).length)
    .concat(data.applied.length,f.app.jobs.get(notice(id))?1:0,f.notices.filter(n=>n.includes('Проверьте комплектацию')).length);
  const finish=async()=>{for(let j=f.status(id).history.length;j<attempts;j++) await f.play(order,j+1);};
  return {f,order,id,data,counts,finish};
}
function refund(order,euros) {
  order.displayFinancialStatus='PARTIALLY_REFUNDED';
  for (const m of Object.values(order.currentSubtotalPriceSet)) m.amount=euros.toFixed(2);
}

test('P07/P22 two Shine wins beside a paid copy, wait without polling, one edit, one grouped notice',async t=>{
  const {f,order,id,data,counts}=game(t,[5,5]);
  data.lines[0].variant.id=f.variantIds.get('6961136578143');
  const paid=structuredClone(data.lines[0]);
  await f.event(order);
  const first=await f.play(order,1);
  await f.drain();
  assert.deepEqual(counts(),[0,0,0,0,0]);
  assert.equal(awardStatus(first.history[0]),'won');
  assert.ok(canSpin(first));
  assert.ok(nextRefresh(first,false,2)>120000);
  await f.play(order,2);
  await f.drain();
  assert.deepEqual(counts(),[1,1,1,1,1]);
  assert.deepEqual(data.lines[0],paid);
  assert.deepEqual(data.lines.slice(1).map(l=>l.discountAllocations[0].discountApplication.title),['IMEN wheel-spin-1','IMEN wheel-spin-2']);
  assert.match(f.notices[0],/6961136578143 × 2/);
  assert.equal(f.mail.length,0);
});
for (const enabled of [true,false]) test('P05/P12/P20 refund between auto chunks keeps one email with code, batch='+enabled,async t=>{
  const {f,order,id,counts}=game(t,[11,5,5,6,8,9,10],enabled);
  await f.event(order);
  f.advance(180000);
  await f.app.runner.run('auto/'+id);
  assert.equal(f.status(id).remaining,1);
  if(enabled) assert.equal(f.app.jobs.get(jobId(id)),undefined);
  refund(order,360);
  await f.event(order,'refund1');
  await f.drain();
  f.restart();
  await f.event(order,'updated');
  f.advance(310000);
  await f.drain();
  assert.equal(f.status(id).remaining,0);
  assert.equal(f.mail.length,1);
  assert.ok(f.mail[0].text.includes(f.status(id).history[0].code));
  if(enabled) assert.deepEqual(counts(),[1,1,1,1,1]);
});

async function settle(f) {
  await f.drain();
  for(let i=0;i<5;i++) { f.advance(2100); await f.drain(); }
}
for(const [name,sectors] of Object.entries({
  'P01':[8], 'P02':[1,5,7], 'P06 codes':[11,12], 'P06 mixed':[5,11], 'P06 last code':[7,8,11],
  R01:[10,8,7], R02:[5,5], R03:[6,7,0,5,11,12,10,9,9], R04:[7,6,6], R05:[8,10],
  'repeat files':[10,10], 'color versions':[2,2,3,3],
})) test(name+' one final basket, individual discounts and matching totals',async t=>{
  const {f,id,order,data,finish,counts}=game(t,sectors);
  data.draftPageSize=1;
  if(name==='R03') {
    data.lines[0].variant.id=f.variantIds.get('6961136578143');
    data.lines.push({...line('base-v1'),variant:{id:'paid-v1'}});
  }
  const paid=structuredClone(data.lines);
  await f.event(order);
  await finish();
  await settle(f);
  await f.event(order,'duplicate');
  await f.drain();
  const n=sectors.filter(i=>i<11).length, edit=Number(n>0), message=Number(n>1);
  const history=f.status(id).history;
  assert.deepEqual(history.map(a=>a.sector),sectors);
  assert.deepEqual(counts(),[edit,edit,edit,message,message]);
  assert.equal(f.app.jobs.report().filter(j=>j.type==='delivery').length,sectors.length-n);
  assert.deepEqual(data.lines.slice(0,paid.length),paid);
  const gifts=history.filter(a=>a.kind==='gift');
  assert.equal(new Set(gifts.map(a=>a.lineId)).size,n);
  for(const a of gifts) {
    const pos=data.lines.find(l=>l.id===a.lineId);
    assert.equal(pos.variant.id,f.variantIds.get(a.sku));
    assert.equal(pos.discountAllocations[0].discountApplication.title,'IMEN '+a.id);
    assert.equal(a.status,'current');
  }
  assert.equal(f.mail.length,sectors.length-n);
  if(message) {
    const text=f.notices.find(n=>n.includes('Проверьте комплектацию'));
    assert.match(text,/^\[DEV\]/);
    assert.doesNotMatch(text,/@|IMEN-|fixture|checkout|secret|statusPage/);
    assert.equal([...text.matchAll(/× (\d+)/g)].reduce((sum,m)=>sum+Number(m[1]),0),n);
    if(name==='R03') assert.equal(text.split('•').length-1,6);
  }
});

test('P03/P09 two tabs, revisit, original automatic deadline, queue replay and recovery',async t=>{
  const {f,order,id,counts,data}=game(t,[5,6,7,8,9]);
  await f.event(order);
  await Promise.all([f.play(order,1),f.play(order,1)]);
  await f.play(order,2);
  f.advance(90000); await f.drain();
  f.restart();
  const state=await f.play(order);
  assert.equal(state.remaining,3);
  assert.equal(state.automaticAt,start+180000);
  assert.equal(data.drafts.size,0);
  for(let i=3;i<=5;i++) await f.play(order,i);
  await Promise.all([f.app.consume(jobId(id)),f.app.consume(jobId(id))]);
  await f.event(order,'updated');
  await Promise.all([f.app.consume(notice(id)),f.app.consume(notice(id))]);
  f.advance(180000); await f.drain();
  assert.deepEqual(counts(),[1,1,1,1,1]);
  assert.ok(f.status(id).history.every(a=>a.mode==='manual'));
  assert.equal(poolState(f.storage.kv).free,147);
});

test('P04/P20 manual code now, two remaining modes, summary waits for products, bot failure is independent',async t=>{
  const {f,order,id,data,counts}=game(t,[11,5,6,8,12]);
  await f.event(order);
  await f.play(order,1);
  await f.drain();
  assert.equal(f.mail.length,1);
  await f.play(order,2);
  f.advance(60000); await f.drain();
  assert.equal(f.reminders.size,1);
  assert.equal(data.drafts.size,0);
  f.advance(120000);
  await f.app.runner.run('auto/'+id);
  await f.app.runner.run('summary/'+id);
  assert.equal(f.app.jobs.get('summary/'+id).error,'WAITING_FOR_DELIVERY');
  await f.app.runner.run(jobId(id));
  assert.equal(f.app.jobs.get('summary/'+id).due,f.time());
  t.mock.method(globalThis,'fetch',async()=>{throw Error('lost')});
  await f.drain();
  assert.equal(f.app.jobs.get(notice(id)).status,'uncertain');
  assert.deepEqual(counts(),[1,1,1,1,0]);
  assert.equal(f.mail.length,2);
  assert.ok(f.mail[1].text.includes(f.status(id).history.at(-1).code));
});

test('P05/P09 more than six auto wins, deadline race and restart during staging',async t=>{
  const {f,order,id,data,counts}=game(t,[7,7,5,5,6,8,9,10]);
  await f.event(order);
  f.advance(180000);
  await Promise.all([f.play(order,1),f.app.runner.run('auto/'+id)]);
  assert.equal(f.status(id).remaining,2);
  assert.equal(f.app.jobs.get(jobId(id)),undefined);
  f.advance(2100); await f.drain();
  assert.equal(data.applied.length,0);
  assert.equal(data.drafts.size,1);
  f.restart();
  await settle(f);
  assert.deepEqual(counts(),[1,1,1,1,1]);
  assert.ok(f.status(id).history.every(a=>a.mode==='auto'));
  assert.equal(f.mail.length,1);
});

test('P08 original lines span pages, duplicate variants and unrelated free item survive, long order gets warning',async t=>{
  const {f,order,data,counts,finish}=game(t,[9,9]);
  for(let i=1;i<249;i++) data.lines.push(line('v1-'+i));
  data.lines.push(line('free','Unrelated promo'));
  data.after=key=>{
    if (key==='commit') for (const l of data.lines.slice(250)) l.variantTitle='v2';
  };
  const original=structuredClone(data.lines);
  data.draftPageSize=1;
  await f.event(order); await finish(); await f.drain();
  assert.deepEqual(data.lines.slice(0,250),original);
  assert.deepEqual(counts(),[1,1,1,1,1]);
  assert.ok(f.notices.some(m=>m.includes('250')));
  assert.ok(f.notices.some(m=>m.includes('v2 · 6961136655349 × 2')));
});

for (const op of ['batchAdd','batchFree','commit']) for (const side of ['before','after']) {
  test('P10 lost '+side+' '+op+' and restart never duplicates a row or commit',async t=>{
    const {f,order,id,data,counts,finish}=game(t,[5,5,6]);
    await f.event(order); await finish();
    let n=0;
    data[side]=k=>{
      if (k===op && ++n===(op==='commit'?1:2)) throw Error('lost');
    };
    await f.app.runner.run(jobId(id));
    assert.equal(f.app.jobs.get(jobId(id)).tries,1);
    f.restart(); await settle(f);
    assert.deepEqual(counts(),[side==='before' && op!=='commit'?2:1,side==='before' && op==='commit'?2:1,1,1,1]);
    assert.equal(data.lines.length,4);
  });
}

test('P10 interrupted after confirmation, before completing the SQLite job',async t=>{
  const {f,order,id,data,finish,counts}=game(t,[5,8]);
  await f.event(order); await finish();
  const job=f.app.jobs.claim(jobId(id),f.time());
  await f.app.runner.execute(job);
  assert.equal(f.app.jobs.get(job.id).status,'running');
  assert.equal(data.applied.length,1);
  f.restart(); await f.drain();
  assert.equal(f.app.jobs.get(job.id).status,'done');
  assert.deepEqual(counts(),[1,1,1,1,1]);
});

for(const what of ['partial','duplicate','paid price','foreign change','discount swapped','debt','incomplete page','fulfilled','country','sku']) {
  test('P08/P10/P11 halt on '+what,async t=>{
    const {f,id,order,data,finish,counts}=game(t,[5,6]);
    await f.event(order); await finish();
    if (what==='partial'||what==='duplicate') {
      const l=line('outside','IMEN wheel-spin-1');
      l.variant.id=f.variantIds.get('6961136578143');
      data.lines.push(l);
      if (what==='duplicate') data.lines.push({...l,id:'outside2'});
    }
    if(what==='fulfilled') order.fulfillments.push({id:'shipment'});
    if(what==='country') order.shippingAddress.countryCodeV2='SI';
    if(what==='sku') {
      const base=f.app.runner.admin;
      f.app.runner.admin=(q,v)=>q.includes('WheelRewardVariant')?
        {productVariants:{nodes:[],pageInfo:{hasNextPage:false}}}:base(q,v);
    }
    data.after=(key,result)=>{
      if(key!=='batchDraft') return;
      if(what==='paid price') data.lines[0].originalUnitPriceSet.presentmentMoney.amount='512.00';
      if(what==='foreign change') result.node.stagedChanges.nodes.push({__typename:'Remove'});
      if(what==='discount swapped') result.node.addedLineItems.nodes[0].stagedChanges[0].description='IMEN wheel-spin-2';
      if(what==='debt') result.node.totalOutstandingSet.shopMoney.amount='1.00';
      if(what==='incomplete page') result.node.addedLineItems.pageInfo={hasNextPage:true};
    };
    await f.drain();
    assert.equal(data.applied.length,0);
    assert.equal(counts()[3],0);
    assert.ok(f.app.jobs.get(jobId(id)).error);
    assert.ok(f.status(id).history.every(a=>a.status!=='current'));
  });
}

test('P12/P21 cancelled after queueing or after staging releases the exact group once',async t=>{
  const {f,id,order,finish,counts}=game(t,[5,6,7,8,9,10,5]);
  await f.event(order); await finish();
  await f.app.runner.run(jobId(id));
  assert.deepEqual(counts(),[1,0,0,0,0]);
  order.cancelledAt=new Date(f.time()).toISOString();
  await f.event(order,'cancel');
  f.restart(); await f.event(order,'repeat');
  await settle(f);
  assert.ok(f.status(id).history.every(a=>a.released));
  assert.equal(poolState(f.storage.kv).free,152);
  assert.deepEqual(counts(),[1,0,0,0,0]);
});

for (const uncertain of [false,true]) test('P12/P21 cancel before notification, reconcile commit='+uncertain,async t=>{
  const {f,id,data,order,finish,counts}=game(t,[5,5]);
  await f.event(order); await finish();
  if(uncertain) data.lose='commit';
  await f.app.runner.run(jobId(id));
  assert.equal(data.applied.length,1);
  order.cancelledAt=new Date(f.time()).toISOString();
  for (const l of data.lines) l.currentQuantity=0;
  await f.event(order,'cancel');
  assert.ok(f.status(id).history.every(a=>!a.released));
  f.restart(); await settle(f);
  assert.ok(f.status(id).history.every(a=>a.released));
  assert.equal(poolState(f.storage.kv).free,152);
  assert.deepEqual(counts(),[1,1,1,uncertain?0:1,0]);
});

test('P10/P12 unknown commit and closed draft with no proof never frees stock or starts over',async t=>{
  const {f,id,data,order,finish,counts}=game(t,[7,8]);
  await f.event(order); await finish();
  data.before=k=>{if(k==='commit'){data.drafts.clear();throw Error('outcome unknown');}};
  await f.app.runner.run(jobId(id));
  order.cancelledAt=new Date(f.time()).toISOString();
  await f.event(order,'cancel');
  await settle(f);
  assert.equal(f.app.jobs.get(jobId(id)).error,'RECONCILE_REQUIRED');
  assert.equal(poolState(f.storage.kv).free,150);
  assert.deepEqual(counts(),[1,1,0,0,0]);
  assert.equal(f.notices.length,1);
});

test('P12/P22 check an individual cancelled item from a group with explicit admin authorization',async t=>{
  const {f,id,order,data,finish}=game(t,[5,5]);
  const admin=f.env.DASHBOARD_ADMIN='test@example.test';
  const page=async()=>renderDashboard(await f.app.dashboard(admin,{type:'view'}),new URLSearchParams('view=orders'),'test');
  await f.event(order); await f.play(order,1);
  assert.match(await page(),/ждём завершения игры/);
  await finish(); await f.drain();
  assert.match(await page(),/Подтверждено в Shopify/);
  reduce(f.storage.kv,id,0,true);
  order.cancelledAt=new Date(f.time()).toISOString();
  data.lines[2].currentQuantity=0;
  assert.match(await page(),/Проверить возврат/);
  const action={type:'checkGift',jobId:jobId(id),awardId:'wheel-spin-2',reason:'test'};
  assert.equal((await f.app.dashboard('other@example.test',action)).status,403);
  assert.equal((await f.app.dashboard(admin,{...action,awardId:'wheel-spin-3'})).status,409);
  assert.equal((await f.app.dashboard(admin,action)).ok,true);
  assert.equal((await f.app.dashboard(admin,action)).status,409);
  await f.drain();
  assert.deepEqual(f.status(id).history.map(a=>a.status),['current','cancelled']);
  assert.equal((await f.app.dashboard(admin,{type:'view'})).audit.entries[0].awardId,'wheel-spin-2');
});

for (const outcome of ['rejected','lost','malformed','sending','stale']) test('P13/P21 Telegram '+outcome+' independent of Shopify',async t=>{
  const {f,id,order,data,finish}=game(t,[8,8]);
  await f.event(order); await finish();
  await f.app.runner.run(jobId(id));
  const key=notice(id);
  let calls=0;
  globalThis.fetch.mock.mockImplementation(async()=>{
    calls++;
    if (outcome==='malformed') return Response.json({},{status:502});
    if (outcome==='lost') throw Error('provider response lost');
    return Response.json({ok:calls>1});
  });
  if(outcome==='sending') f.app.jobs.change(f.app.jobs.claim(key,f.time()),'sending');
  else {
    if(outcome==='stale') data.lines.pop();
    await f.app.runner.run(key);
  }
  f.restart(); await settle(f);
  await f.app.consume(key);
  assert.equal(f.app.jobs.get(key).status,({rejected:'sent',lost:'uncertain',malformed:'uncertain',sending:'uncertain',stale:'failed'})[outcome]);
  assert.equal(calls,({rejected:2,lost:1,malformed:1,sending:0,stale:0})[outcome]);
  assert.equal(data.applied.length,1);
  assert.equal(f.app.jobs.report().filter(j=>j.type==='telegram').length,1);
});

test('P14/P18 old queue and payment keep legacy delivery, delayed payment and duplicate stay on their original path',async t=>{
  const {f,order,id,finish,data,counts}=game(t,[5,5],false);
  await f.event(order); await f.play(order,1);
  data.lose='commit';
  await f.drain();
  f.env.GIFT_BATCH_FROM=from;
  f.restart(); await f.event(order);
  await finish(); await settle(f);
  assert.deepEqual(counts(),[2,2,2,0,0]);
  assert.equal(f.app.engine.meta(id).giftDeliveryMode,undefined);
  assert.equal(f.app.jobs.get(jobId(id)),undefined);
});
for(const offset of [-1,0,1,100]) test('P18 payment time boundary '+offset,async t=>{
  const {f,id,order,finish,counts}=game(t,[5,8]);
  f.env.GIFT_BATCH_UNTIL=new Date(start+100).toISOString();
  f.advance(1000);
  await f.app.record({id,event:'a',paidAt:start+offset});
  delete f.env.GIFT_BATCH_FROM;
  f.restart(); await f.event(order,'paid',f.time());
  await f.play(order,1); await f.drain();
  await finish(); await f.drain();
  assert.equal(f.app.engine.meta(id).paidAt,start+offset);
  assert.deepEqual(counts(),offset>=0&&offset<100?[1,1,1,1,1]:[2,2,2,0,0]);
});

test('P16 checkout hint and page load before payment never deliver prizes',async t=>{
  const {f,order,id,counts}=game(t,[5]);
  await f.app.preflight({key:await checkoutKey(order.checkoutToken),amount:'120',currency:'EUR',updatedAt:f.time()});
  assert.deepEqual(await f.play(order),{pending:true,offer:true});
  await f.play(order,1); await f.drain();
  assert.equal(f.app.engine.meta(id),undefined);
  assert.equal(poolState(f.storage.kv).free,152);
  assert.deepEqual(counts(),[0,0,0,0,0]);
});

function stock(f) {
  const quantities=Object.fromEntries([...f.variantIds.keys()].map(sku=>[sku,100]));
  f.env.INVENTORY_LOCATION_ID='123';
  const fallback=f.app.runner.admin;
  f.app.runner.admin=(q,v)=>{
    if(q!==inventoryQuery) return fallback(q,v);
    assert.equal(v.location,'gid://shopify/Location/123');
    return {productVariants:{pageInfo:{hasNextPage:false},nodes:[...f.variantIds].map(([sku,id])=>({
      sku,id,product:{status:'ACTIVE'},inventoryItem:{tracked:true,
        inventoryLevel:{quantities:[{name:'available',quantity:quantities[sku]}]}}
    }))}};
  };
  return quantities;
}

test('P11/P19 one unit for two gifts cannot be committed, stock is rechecked after staging',async t=>{
  const {f,id,order,data,finish,counts}=game(t,[5,5]);
  const quantities=stock(f);
  await f.event(order); await finish();
  data.after=k=>{if(k==='batchDraft') quantities['6961136578143']=1;};
  await f.app.runner.run(jobId(id));
  assert.equal(f.app.jobs.get(jobId(id)).error,'INVENTORY_SHORTAGE');
  assert.deepEqual(counts(),[1,0,0,0,0]);
  quantities['6961136578143']=2;
  delete data.after;
  await settle(f);
  assert.deepEqual(counts(),[1,1,1,1,1]);
});

test('P15/P19 two orders, pending gifts, refill, ambiguous inventory and concurrent recovery',async t=>{
  const {f,id,order,data,finish,counts}=game(t,[5,5,5,5],true,3);
  const quantities=stock(f), sku='6961136578143';
  const other=f.create(60);
  const admin=f.env.DASHBOARD_ADMIN='test@example.test';
  await f.event(order); await f.event(other);
  await f.play(order,1);
  await f.play(other,1);
  const q=(await f.app.dashboard(admin,{type:'stockQuote',sector:5})).quote;
  assert.equal(q.lines[0].pending,2);
  assert.equal((await f.app.dashboard(admin,{type:'refill',sector:5,revision:q.revision,reason:'test',items:[{sku,add:2,safety:1}]})).ok,true);
  await f.app.runner.refreshStock();
  await finish();
  quantities[sku]=4;
  await f.app.runner.run(jobId(id));
  assert.equal(f.app.jobs.get(jobId(id)).error,'INVENTORY_SHORTAGE');
  assert.equal(data.drafts.size,0);
  quantities[sku]=14;
  await f.app.runner.run(jobId(other.id));
  assert.equal(f.status(other.id).history[0].status,'current');
  data.lose='commit';
  f.advance(2100);
  await f.app.runner.run(jobId(id));
  assert.equal(data.applied.length,1);
  quantities[sku]=9;
  const before=stockDetails(f.storage.kv,5).remaining;
  await f.app.runner.refreshStock();
  assert.equal(stockDetails(f.storage.kv,5).remaining,before);
  await settle(f);
  assert.deepEqual(counts(),[1,1,1,1,1]);
  assert.equal((await f.app.dashboard(admin,{type:'stockQuote',sector:5})).quote.lines[0].pending,0);
});

test('P12 partial markers at first inspection block release even on a later cancellation',async t=>{
  const {f,id,data,order,finish}=game(t,[5,6]);
  await f.event(order); await finish();
  const external=line('external','IMEN wheel-spin-1');
  external.variant.id=f.variantIds.get('6961136578143');
  data.lines.push(external);
  await f.drain();
  assert.equal(f.app.jobs.get(jobId(id)).error,'RECONCILE_REQUIRED');
  order.cancelledAt=new Date(f.time()).toISOString();
  order.fulfillments.push({id:'shipping'});
  await f.event(order,'cancel');
  assert.equal(poolState(f.storage.kv).free,150);
  assert.ok(f.status(id).history.every(a=>!a.released));
  assert.equal(f.app.jobs.get(jobId(id)).status,'failed');
});

test('P19 stock falls to zero while commit evidence is delayed',async t=>{
  const {f,id,order,data,finish}=game(t,[5,5],true,2);
  const quantities=stock(f);
  const other=f.create(60);
  await f.event(order); await f.event(other); await finish();
  data.lose='commit';
  await f.app.runner.run(jobId(id));
  quantities['6961136578143']=0;
  await f.app.runner.refreshStock();
  assert.equal(stockDetails(f.storage.kv,5).remaining,0);
  assert.equal(f.status(other.id).prizes[5].chance,0);
  await settle(f);
  assert.equal(data.applied.length,1);
});

test('P11 a single conflict warning followed by safe automatic recovery',async t=>{
  const {f,id,order,finish,counts}=game(t,[5,6]);
  await f.event(order); await finish();
  order.shippingAddress.countryCodeV2='SI';
  await f.drain();
  assert.equal(f.notices.length,1);
  assert.match(f.notices[0],/giftBatch.*COUNTRY_CONFLICT/);
  order.shippingAddress.countryCodeV2='DE';
  await f.event(order,'update');
  await f.drain();
  assert.deepEqual(counts(),[1,1,1,1,1]);
  assert.equal(f.app.jobs.get(jobId(id)).status,'done');
});

test('P21 queued cancellation blocks Telegram even while Admin API is stale',async t=>{
  const {f,id,order,finish,counts}=game(t,[5,5]);
  await f.event(order); await finish();
  await f.app.runner.run(jobId(id));
  await f.app.record({id,event:'orders/cancelled/event1',paidAt:null});
  await f.app.runner.run(notice(id));
  assert.deepEqual(counts(),[1,1,1,1,0]);
  assert.equal(f.app.jobs.get(notice(id)).status,'skipped');
});

test('P12 full refund without cancellation after a lost commit requests human review',async t=>{
  const {f,id,order,finish,data}=game(t,[5,5]);
  await f.event(order); await finish();
  data.lose='commit';
  await f.app.runner.run(jobId(id));
  order.displayFinancialStatus='REFUNDED';
  await f.event(order,'refund');
  await settle(f);
  assert.equal(f.app.engine.meta(id).awaitingCancellation,true);
  assert.ok(f.status(id).history.every(a=>a.status==='current' && !a.released));
  assert.equal(f.app.jobs.get(notice(id)),undefined);
  assert.equal(f.notices.filter(n=>n.includes('CANCEL_REVIEW')).length,1);
});

test('P12 partial refund ending manual play delivers the won subset without any summary email',async t=>{
  const {f,id,order,counts}=game(t,[5,8,9]);
  await f.event(order);
  await f.play(order,1); await f.play(order,2);
  refund(order,60);
  await f.event(order,'refund');
  await f.drain();
  assert.equal(f.status(id).remaining,0);
  assert.equal(f.mail.length,0);
  assert.deepEqual(counts(),[1,1,1,1,1]);
});

test('P09 failed batch insertion rolls back the award and the stock consumption',async t=>{
  const {f,id,order}=game(t,[5,5],true,1);
  await f.event(order);
  f.storage.sql.exec("CREATE TRIGGER reject_batch BEFORE INSERT ON work WHEN NEW.type='giftBatch' BEGIN SELECT RAISE(ABORT,'test rejection'); END");
  await assert.rejects(f.play(order,1),/test rejection/);
  assert.equal(f.status(id).history.length,0);
  assert.equal(f.status(id).remaining,1);
  assert.equal(poolState(f.storage.kv).reserved,1);
  assert.equal(stockDetails(f.storage.kv,5).won,0);
});

// Sign real webhook payloads and keep Admin reads stale until the test advances them.
async function changed(f,order,topic='orders/cancelled',valid=true) {
  const body=JSON.stringify({test:true,admin_graphql_api_id:order.id,order_id:order.id.split('/').at(-1)});
  const result=await worker.fetch(new Request('https://wheel.test/webhooks/'+topic.replace('/','-'),{
    method:'POST',body,headers:{
      'X-Shopify-Shop-Domain':f.env.SHOP_DOMAIN,'X-Shopify-Topic':topic,
      'X-Shopify-Event-Id':'preflight','X-Shopify-Triggered-At':new Date(f.time()).toISOString(),
      'X-Shopify-Hmac-Sha256':createHmac('sha256',valid?f.env.SHOPIFY_API_SECRET:'wrong').update(body).digest('base64'),
    },
  }),f.env);
  assert.equal(result.status,valid?200:401);
}

for(const mode of [true,false]) {
  test('Preflight P12 cancellation before delayed payment survives restart, batch='+mode,async t=>{
    const {f,id,order,data}=game(t,[5,5,11],mode);
    await changed(f,order);
    f.restart();
    await changed(f,order,'orders/paid');
    await f.drain();
    assert.equal(f.app.engine.meta(id),undefined);
    assert.equal(poolState(f.storage.kv).reserved,0);
    assert.equal((await f.play(order,1)).attempts,0);
    assert.equal(data.discounts.size+data.applied.length+f.mail.length,0);
  });
  test('Preflight T13 stale cancellation prevents new spins, automatic draws and notices, batch='+mode,async t=>{
    const {f,id,order,data}=game(t,[11,5,5],mode);
    await f.event(order);
    await f.play(order,1);
    await changed(f,order);
    f.restart();
    await f.drain();
    assert.equal(data.discounts.size,0);
    assert.equal((await f.play(order,2)).attempts,0);
    f.advance(61000); await f.drain();
    f.advance(120000); await f.drain();
    assert.equal(f.status(id).history.length,1);
    assert.equal(f.reminders.size+f.mail.length+data.applied.length,0);
    order.cancelledAt=new Date(f.time()).toISOString();
    f.advance(310000);
    await f.drain();
    assert.ok(f.status(id).cancelled);
    assert.equal(poolState(f.storage.kv).free,152);
  });
  test('Preflight T13 stale cancellation hides issued code and prevents receipt, batch='+mode,async t=>{
    const {f,id,order,data}=game(t,[11],mode);
    await f.event(order); await f.play(order,1);
    await f.app.runner.run('delivery/'+id+'/wheel-spin-1');
    assert.equal(data.discounts.size,1);
    await changed(f,order);
    await f.drain();
    assert.equal(f.mail.length,0);
    assert.equal((await f.play(order)).attempts,0);
    order.cancelledAt=new Date(f.time()).toISOString();
    f.advance(310000); await f.drain();
    assert.equal(f.status(id).history[0].status,'revoked');
  });
}

test('Preflight invalid cancellation never blocks a legitimate win',async t=>{
  const {f,id,order,finish,counts}=game(t,[5,5]);
  await changed(f,order,'orders/cancelled',false);
  await f.event(order); await finish(); await settle(f);
  assert.deepEqual(counts(),[1,1,1,1,1]);
  assert.equal(f.status(id).history.length,2);
});

for(const scenario of ['country','refund','fulfillment','cancel','stale update']) {
  test('Preflight P11 change during final stock read stops the commit: '+scenario,async t=>{
    const {f,id,order,finish,counts}=game(t,[5,5]);
    stock(f);
    await f.event(order); await finish();
    let reads=0;
    const run=f.app.runner, base=run.admin;
    run.admin=async(q,v)=>{
      if(q===inventoryQuery && ++reads===2) {
        if(scenario==='country') order.shippingAddress.countryCodeV2='SI';
        if(scenario==='refund') order.displayFinancialStatus='REFUNDED';
        if(scenario==='fulfillment') order.fulfillments.push({id:'shipping'});
        await changed(f,order,scenario==='refund'?'refunds/create':scenario==='cancel'?'orders/cancelled':'orders/updated');
      }
      return base(q,v);
    };
    await run.run(jobId(id));
    assert.equal(reads,2);
    assert.deepEqual(counts(),[1,0,0,0,0]);
    if(scenario==='stale update') {
      await settle(f);
      assert.deepEqual(counts(),[1,1,1,1,1]);
    }
  });
}

for(const available of [2,3]) test('Preflight P19 no reservation of disputed units with stock '+available,async t=>{
  const {f,id,order,data}=game(t,[5,5,5],true,2);
  const quantities=stock(f), sku='6961136578143';
  for(const {sector} of listPrizes()) if(sector!==5) configure(f.storage.kv,{sector,remaining:0});
  await f.event(order); await f.play(order,1); await f.play(order,2);
  data.lose='commit';
  await f.app.runner.run(jobId(id));
  assert.equal(f.storage.kv.get('giftBatch:'+id).phase,'committing');
  quantities[sku]=available;
  await f.app.runner.refreshStock();
  assert.equal(stockDetails(f.storage.kv,5).remaining,available);
  assert.equal(poolState(f.storage.kv).free,available-2);
  const other=f.create(120);
  await f.event(other);
  assert.equal(f.status(other.id).remaining,available-2);
  if(available===3) {
    await f.play(other,1);
    assert.equal(f.status(other.id).history[0].sku,sku);
  }
  f.advance(2100); await f.app.runner.run(jobId(id));
  await f.app.runner.refreshStock();
  assert.equal(poolState(f.storage.kv).free,2);
});

for(const stage of ['card','reminder','summary','auto','spin']) {
  test('Preflight T13 cancellation while awaiting '+stage+' stops the next action',async t=>{
    const {f,id,order,data}=game(t,[stage==='card'?11:5]);
    await f.event(order);
    if (stage==='card') await f.play(order,1);
    if (stage==='auto' || stage==='spin') stock(f);
    if (stage==='summary') {
      f.env.GIFT_SUMMARY_PROVIDER='shopify';
      f.advance(180000);
      await f.app.runner.run('auto/'+id);
      await f.app.runner.run(jobId(id));
      assert.equal(data.applied.length,1);
    }
    if (stage==='reminder') f.advance(60000);
    if (stage==='auto') f.advance(180000);
    const run=f.app.runner, base=run.admin;
    const trigger={card:'WheelExistingCode',reminder:'WheelCounter',summary:'WheelReminderContact',
      auto:'WheelInventory',spin:'WheelInventory'}[stage];
    let interrupted=false;
    run.admin=async(q,v)=>{
      const result=await base(q,v);
      if(!interrupted && q.includes(trigger+'(')) {
        interrupted=true;
        await changed(f,order);
      }
      return result;
    };
    if (stage==='spin') assert.equal((await f.play(order,1)).attempts,0);
    else {
      const key=stage==='card'?'delivery/'+id+'/wheel-spin-1':stage+'/'+id;
      await run.run(key);
      assert.equal(f.app.jobs.get(key).error,'CANCELLATION_PENDING');
    }
    assert.ok(interrupted);
    if(stage==='auto' || stage==='spin') assert.equal(f.status(id).history.length,0);
    assert.equal(f.reminders.size+f.mail.length+data.discounts.size,0);
  });
}

test('Preflight P11 reread fulfillment after stock check even without an update event',async t=>{
  const {f,id,order,finish,counts}=game(t,[5,5]);
  stock(f);
  await f.event(order); await finish();
  const run=f.app.runner, base=run.admin;
  let reads=0;
  run.admin=(q,v)=>{
    if(q===inventoryQuery && ++reads===2) order.fulfillments.push({id:'shipment'});
    return base(q,v);
  };
  await run.run(jobId(id));
  assert.equal(f.app.jobs.get(jobId(id)).error,'FULFILLMENT_STARTED');
  assert.deepEqual(counts(),[1,0,0,0,0]);
});

test('Telegram alerts once when cancellation overlaps a Flow handoff, without changing the handoff',async t=>{
  const {f,id,order,data}=game(t,[5]);
  await f.event(order);
  f.advance(60000);
  const run=f.app.runner, base=run.admin;
  run.admin=async(q,v)=>{
    if(q.includes('mutation WheelReminder(')) {
      await changed(f,order,'orders/cancelled',false);
      assert.equal(f.app.jobs.report().filter(j=>j.type==='telegram').length,0);
      await changed(f,order);
      await f.app.record({id,event:'orders/cancelled/again',paidAt:null});
    }
    return base(q,v);
  };
  await run.run('reminder/'+id);
  f.restart();
  await f.drain();
  assert.equal(f.app.jobs.get('reminder/'+id).status,'handed_off');
  assert.equal(f.reminders.size,1);
  assert.equal(data.applied.length,0);
  assert.equal(f.notices.length,1);
  assert.match(f.notices[0],/Отмена.*напоминани/);
  assert.match(f.notices[0],/admin\/orders\/1/);
  assert.doesNotMatch(f.notices[0],/@|checkout1|fixture|secret/);
});

for(const kind of ['card','gift','batch']) test('Telegram distinguishes cancellation from a stuck '+kind,async t=>{
  const {f,id,order,data,finish}=game(t,[kind==='card'?11:5],kind!=='gift');
  stock(f);
  await f.event(order);await finish();
  const run=f.app.runner,base=run.admin;
  const stage={card:'WheelExistingCode',gift:'WheelInventory',batch:'WheelCommit'}[kind];
  let interrupted=false;
  run.admin=async(q,v)=>{
    if(!interrupted && q.includes(stage+'(')) {
      interrupted=true;
      await changed(f,order);
      if(kind==='batch') return {orderEditCommit:{order:null,userErrors:[{field:['id']}]}};
    }
    return base(q,v);
  };
  await run.run(kind==='batch'?jobId(id):'delivery/'+id+'/wheel-spin-1');
  assert.ok(interrupted);
  order.cancelledAt=new Date(f.time()).toISOString();
  f.restart();stock(f);await settle(f);
  await changed(f,order);await settle(f);
  assert.equal(data.applied.length+data.discounts.size+f.mail.length,0);
  assert.equal(poolState(f.storage.kv).free,151);
  assert.equal(f.notices.filter(s=>s.includes('Отмена во время')).length,1);
  const problem={card:'отзыв промокода',gift:'возврат подарка',batch:'возврат набора'}[kind];
  assert.equal(f.notices.filter(s=>s.includes(problem)).length,1);
  assert.equal(f.notices.length,2);
  if(kind==='batch') assert.ok(f.notices.some(s=>s.includes('Shopify отклонил правку заказа')));
  for(const s of f.notices){
    assert.match(s,/\[DEV\].*IMÉN/);
    assert.doesNotMatch(s,/@|IMEN-|checkout1|fixture|secret/);
    const code=f.status(id).history[0].code;
    if(code) assert.ok(!s.includes(code));
  }
});

test('Telegram stays silent for an ordinary cancellation with no operation in flight',async t=>{
  const {f,id,order,data}=game(t,[5,5]);
  await f.event(order);await f.play(order,1);
  order.cancelledAt=new Date(f.time()).toISOString();
  await changed(f,order);await settle(f);
  assert.equal(f.status(id).cancelled,true);
  assert.equal(poolState(f.storage.kv).free,152);
  assert.equal(data.applied.length+f.mail.length+f.notices.length,0);
});

test('Telegram cancellation alert with lost response is not sent twice, even across restart',async t=>{
  const {f,id,order}=game(t,[11]);
  await f.event(order);await f.play(order,1);await f.app.runner.run('delivery/'+id+'/wheel-spin-1');
  let sends=0;
  globalThis.fetch.mock.mockImplementation(async(url,opts)=>{
    assert.equal(url,'https://api.telegram.org/botfake/sendMessage');
    assert.match(JSON.parse(opts.body).text,/письма с кодом/);
    sends++;
    throw Error('lost');
  });
  const send=f.env.EMAIL.send;
  f.env.EMAIL.send=async message=>{await changed(f,order);await send(message);};
  await f.app.runner.run('receipt/'+id+'/wheel-spin-1');
  order.cancelledAt=new Date(f.time()).toISOString();
  await settle(f);f.restart();await changed(f,order);await settle(f);
  assert.equal(sends,1);
  assert.equal(f.mail.length,1);
  assert.equal(f.status(id).history[0].status,'revoked');
  assert.deepEqual(f.app.jobs.report().filter(j=>j.type==='telegram').map(j=>j.status),['uncertain']);
});

test('Telegram identifies the country change between batch chunks and deduplicates retry',async t=>{
  const {f,id,order,finish,counts}=game(t,[5,5,5,5,5,5,5]);
  await f.event(order);await finish();await f.app.runner.run(jobId(id));
  order.shippingAddress.countryCodeV2='FR';
  await f.event(order,'update');await settle(f);
  f.app.engine.mutate({type:'retry',jobId:jobId(id)});await settle(f);
  assert.deepEqual(counts(),[1,0,0,0,0]);
  assert.equal(f.app.jobs.get(jobId(id)).error,'STATE_MISMATCH');
  assert.equal(f.notices.length,1);
  assert.match(f.notices[0],/DE → FR/);
  assert.match(f.notices[0],/STATE_MISMATCH/);
});

test('Telegram flags possible double deduction in the existing stock notice only',async t=>{
  const {f,id,order,data,finish}=game(t,[5],false);
  const available=stock(f),sku='6961136578143';
  available[sku]=10;
  await f.event(order);await finish();
  data.lose='commit';
  await f.app.runner.run('delivery/'+id+'/wheel-spin-1');
  available[sku]=9;
  await f.app.runner.refreshStock();await settle(f);
  assert.equal(data.applied.length,1);
  assert.equal(stockDetails(f.storage.kv,5).remaining,8);
  assert.equal(f.notices.length,1);
  assert.match(f.notices[0],/двойное списание/);
  assert.match(f.notices[0],/6961136578143/);
  assert.match(f.notices[0],/admin\/orders\/1/);
});
