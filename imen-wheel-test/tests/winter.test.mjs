import {newCardCode} from '../worker/card-code.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {fixture,worker,start} from './fixtures/winter-runtime.mjs';
import {cost} from '../worker/shopify.mjs';
import {poolState} from '../worker/campaign.mjs';
import {mailContent} from '../worker/mail.mjs';
import {operations} from '../worker/rewards.mjs';

function drawAt(t,...numbers) {
  let i = 0;
  t.mock.method(crypto,'getRandomValues',a=>a.fill(Math.floor(numbers[Math.min(i++,numbers.length-1)] * 2**32)));
}

test('T17 Shopify can load the public wheel and controls as anonymous cross-origin SVG images',async ()=>{
  for (const path of ['/wheel.svg?v=winter-26&lang=en&sector=0', '/wheel-control.svg?v=winter-26&lang=en&state=first']) {
    const response = await worker.fetch(new Request('https://test'+path,{headers:{Origin:'https://shopify.com'}}),{});
    assert.equal(response.status,200);
    assert.equal(response.headers.get('Content-Type'),'image/svg+xml');
    assert.equal(response.headers.get('Access-Control-Allow-Origin'),'*');
    assert.equal(response.headers.has('Access-Control-Allow-Credentials'),false);
    assert.match(await response.text(),/^\s*<svg\b/);
  }
});

test('T01/T02 threshold, discounts, shipping and currency freeze, explicit USD simulation only',async t=>{
  const f = fixture(t);
  for (const [euros,expected] of [[59.99,0],[60,1],[119.99,1],[120,2],[180,3],[600,10]]) {
    const order = f.create(euros);
    order.totalPriceSet = {shopMoney:{amount:'800.00',currencyCode:'EUR'}};
    order.currentSubtotalPriceSet.presentmentMoney = {amount:'8888',currencyCode:'JPY'};
    await f.event(order);
    assert.equal(f.status(order.id).remaining,expected);
    if (!expected) continue;
    order.currentSubtotalPriceSet.shopMoney.amount = '2000.00';
    await f.event(order,'new-rate');
    assert.equal((await f.play(order)).remaining,expected);
    assert.equal(f.app.engine.meta(order.id).currency,'JPY');
    assert.equal(f.app.engine.meta(order.id).cents,Math.round(euros*100));
  }
  const order = f.create(72);
  order.currentSubtotalPriceSet.shopMoney.currencyCode = 'USD';
  assert.equal(cost(order,f.env).cents,7200);
  order.currentSubtotalPriceSet.presentmentMoney.currencyCode = 'USD';
  assert.throws(()=>cost(order,f.env),/CURRENCY_UNSUPPORTED/);
  f.env.DEV_SIMULATE_EUR = 'true';
  assert.equal(cost(order,f.env).cents,6000);
  assert.equal(cost(order,f.env).simulated,true);
  assert.throws(()=>cost(order,{...f.env,ENVIRONMENT:'production'}),/CURRENCY_UNSUPPORTED/);
});

test('T03 partial play, Flow at one minute, both automatic results and only one summary',async t=>{
  const f = fixture(t);
  drawAt(t,0.01,0.5,0.99);
  const order = f.create();
  await f.event(order);
  await f.play(order,1);
  await f.drain();
  assert.equal(f.status(order.id).history[0].status,'current');
  f.advance(59999);
  await f.drain();
  assert.equal(f.reminders.size,0);
  f.advance(1);
  await f.drain();
  assert.equal(f.reminders.size,1);
  assert.equal(f.fields.get(order.id)[0].value,'2');
  f.advance(120000);
  f.restart();
  await f.drain();
  const results = f.status(order.id);
  assert.deepEqual(results.history.map(a=>a.mode),['manual','auto','auto']);
  assert.deepEqual(results.history.map(a=>a.status),['current','current','issued']);
  assert.equal(f.fields.get(order.id)[0].value,'0');
  assert.equal(f.mail.length,1);
  assert.ok(f.mail[0].text.includes(results.history[2].code));
  assert.ok(f.mail[0].html.includes(order.statusPageUrl));
  assert.equal(f.shops.get(order.id).data.lines.length,3);
  assert.equal(f.app.jobs.report().filter(j=>j.error).length,0);
});

test('T04 no visit, no consent, withdrawn consent, missing email, no late reminders',async t=>{
  const f = fixture(t);
  const orders = [f.create(60),f.create(60),f.create(60)];
  for (const order of orders) await f.event(order);
  orders[0].customer.defaultEmailAddress.marketingState = 'UNSUBSCRIBED';
  orders[1].email = null;
  orders[2].email = 'other@example.test';
  f.advance(60000);
  await f.drain();
  assert.equal(f.reminders.size,0);
  const late = f.create(60);
  await f.event(late);
  f.advance(180000);
  await f.drain();
  for (const order of [...orders,late]) assert.equal(f.status(order.id).history[0].mode,'auto');
  assert.equal(f.reminders.size,0);
  assert.equal(f.mail.length,2);
});

test('validation stops unchanged input, retry after restart issues the original code and one receipt',async t=>{
  const f = fixture(t,{production:true});
  drawAt(t,0.999);
  const order = f.create(60);
  await f.event(order);
  await f.play(order,1);
  const original = f.status(order.id).history[0];
  const admin = f.app.runner.admin;
  f.app.runner.admin = (query,vars)=>query===operations.issue ?
    {discountCodeBasicCreate:{userErrors:[{code:'TOO_LONG',field:['basicCodeDiscount','tags','0'],message:original.code}]}} :
    admin(query,vars);
  await f.drain();
  const job = f.app.jobs.report().find(j=>j.type==='delivery');
  assert.equal(job.status,'failed');
  assert.equal(job.error,'CARD_ISSUE_TAGS_TOO_LONG');
  assert.equal(job.tries,1);
  assert.ok(!JSON.stringify(job).includes(original.code));
  assert.equal(f.mail.length,0);
  f.restart();
  f.app.jobs.retry(job.id);
  await f.drain();
  await f.app.runner.run(job.id);
  await f.drain();
  assert.equal(f.shops.get(order.id).data.discounts.size,1);
  assert.equal(f.status(order.id).history.length,1);
  assert.equal(f.mail.length,1);
  assert.ok(f.mail[0].text.includes(original.code));
  assert.equal(f.app.jobs.report().find(j=>j.type==='receipt').status,'sent');
});

test('T05/T12 manual code, redemption on another paid order, no automatic code email',async t=>{
  const f = fixture(t);
  drawAt(t,0.999);
  const order = f.create(60);
  await f.event(order);
  const early = await f.play(order,1);
  assert.equal(early.history[0].code,undefined);
  await f.drain();
  const award = (await f.play(order)).history[0];
  assert.equal(award.amount,200);
  assert.match(award.code,/^IMEN-[2-9A-HJ-KM-NP-Z]{6}$/);
  assert.equal(f.mail.length,1);
  const next = f.create(30);
  next.discountCodes = [award.code.toLowerCase()];
  await f.event(next);
  f.advance(190000);
  await f.drain();
  assert.equal(f.reminders.size,0);
  assert.equal(f.mail.length,1);
  assert.equal(f.status(order.id).history[0].status,'redeemed');
  assert.ok(!JSON.stringify(f.app.engine.view()).includes(award.code));
  assert.equal((await f.play(order)).history[0].code,undefined);
});

test('T07 missing country, later address, protected cancelled awards and no new deadline',async t=>{
  const f = fixture(t);
  const order = f.create(120,'XX');
  await f.event(order);
  assert.equal(f.status(order.id).remaining,0);
  assert.equal(f.app.jobs.get('sync/paid/'+order.id).error,'COUNTRY_UNKNOWN');
  f.advance(180001);
  order.shippingAddress.countryCodeV2 = 'SI';
  await f.drain();
  assert.equal(f.status(order.id).deadline,start+180000);
  assert.equal(f.status(order.id).history.length,2);
  assert.equal(f.reminders.size,0);
});

test('T08/T09/T16 threshold jumps and simultaneous last three reservations, no reopening',async t=>{
  const f = fixture(t);
  await f.event(f.create(149*60,'DE'));
  const last = Array.from({length:10},()=>f.create(600));
  await Promise.all(last.map(o=>f.event(o)));
  assert.equal(poolState(f.storage.kv).reserved,152);
  const winners = last.filter(order=>f.status(order.id).remaining);
  assert.equal(winners.length,1);
  assert.equal(f.status(winners[0].id).remaining,3);
  await f.drain();
  assert.equal(f.notices.filter(n=>n.includes('Свободно')).length,4);
  assert.equal(f.notices.filter(n=>n.includes('не хватило 7')).length,1);
  winners[0].cancelledAt = new Date(f.time()).toISOString();
  await f.event(winners[0],'cancel');
  assert.equal(poolState(f.storage.kv).free,3);
  assert.equal(poolState(f.storage.kv).closed,true);
  const newOrder = f.create();
  await f.event(newOrder);
  assert.equal(f.status(newOrder.id).allocated,0);
});

test('T10 duplicate event, concurrent tabs, and draw at deadline select a single award per attempt',async t=>{
  const f = fixture(t);
  const order = f.create();
  await f.event(order);
  await Promise.all([f.play(order,1),f.play(order,1),f.event(order,'paid',f.time()+30000)]);
  assert.equal(f.status(order.id).remaining,2);
  assert.equal(f.app.engine.meta(order.id).paidAt,start);
  f.advance(180000);
  await Promise.all([f.play(order,2),f.app.alarm(),f.play(order,3)]);
  await f.drain();
  const results = f.status(order.id);
  assert.deepEqual(results.history.map(a=>a.mode),['manual','auto','auto']);
  assert.equal(f.app.jobs.report().filter(j=>j.type==='delivery' && j.status==='done').length,3);
});

test('T13 partial and full refunds release only verified free awards',async t=>{
  const f = fixture(t);
  drawAt(t,0.99,0.1);
  const order = f.create();
  await f.event(order);
  await f.play(order,1);
  await f.play(order,2);
  await f.drain();
  order.displayFinancialStatus = 'PARTIALLY_REFUNDED';
  order.currentSubtotalPriceSet.shopMoney.amount = '60.00';
  await f.event(order,'partial');
  assert.equal(f.status(order.id).remaining,0);
  assert.equal(f.status(order.id).history.length,2);
  order.displayFinancialStatus = 'REFUNDED';
  await f.event(order,'refund');
  await f.drain();
  assert.deepEqual(f.status(order.id).history.map(a=>a.status),['revoked','current']);
  assert.equal(poolState(f.storage.kv).free,151);
  assert.ok(f.notices.some(n=>n.includes('CANCEL_REVIEW')));
  const other = f.create();
  await f.event(other);
  other.cancelledAt = new Date().toISOString();
  await f.event(other,'cancel');
  f.advance(180000);
  await f.drain();
  assert.equal(f.status(other.id).history.length,0);
});

test('T14 crash after commit, lost API response, one persisted gift and no reroll',async t=>{
  const f = fixture(t);
  drawAt(t,0);
  const order = f.create(60);
  const data = f.shops.get(order.id).data;
  data.lose = 'commit';
  await f.event(order);
  await f.play(order,1);
  await f.drain();
  assert.equal(data.lines.length,2);
  const job = f.app.jobs.report().find(j=>j.type==='delivery');
  assert.equal(job.tries,1);
  f.advance(2001);
  f.restart();
  await f.drain();
  assert.equal(f.status(order.id).history[0].status,'current');
  assert.equal(data.mutations.filter(x=>x==='commit').length,1);
});

test('T15 email failure and Telegram failure cannot consume a second gift or leak a customer address',async t=>{
  const f = fixture(t);
  drawAt(t,0.98);
  delete f.env.TELEGRAM_BOT_TOKEN;
  f.env.EMAIL.send = async()=>{throw Error('ambiguous delivery');};
  const order = f.create(60);
  await f.event(order);
  await f.play(order,1);
  await f.drain();
  const jobs = f.app.jobs.report();
  assert.equal(jobs.find(j=>j.type==='receipt').status,'uncertain');
  assert.equal(jobs.find(j=>j.type==='telegram').error,'TELEGRAM_CONFIG');
  assert.equal(f.status(order.id).history[0].status,'issued');
  assert.equal(f.shops.get(order.id).data.discounts.size,1);
  assert.ok(!JSON.stringify(jobs).includes(order.email));
});

test('T16 one country exhausted does not end the global campaign',async t=>{
  const f = fixture(t);
  await f.event(f.create(95*60,'IL'));
  const unavailable = f.create(60,'SI');
  await f.event(unavailable);
  const germany = f.create(60);
  await f.event(germany);
  await f.drain();
  assert.equal(f.status(unavailable.id).allocated,0);
  assert.equal(f.status(germany.id).remaining,1);
  assert.ok(f.notices.some(s=>s.includes('SI') && s.includes('нет доступных')));
});

test('T17 all languages render plain text, escaped HTML, expiry, conditions and correct text direction',()=>{
  const snapshot = {history:[{id:'win',mode:'manual',kind:'card',status:'issued',sector:15,amount:200,
    code:'IMEN-FIXTURE',expiresAt:start+90*86400000}]};
  const subjects = new Set();
  for (const lang of ['ru','en','de','es','fr','he']) {
    const msg = mailContent(snapshot,'win','https://example.test/o?x=1&y=2',lang,start);
    assert.match(msg.html,/IMEN-FIXTURE/);
    assert.match(msg.html,/200/);
    assert.match(msg.text,/UTC/);
    assert.match(msg.html,/&amp;/);
    assert.ok(msg.html.includes(lang==='he'?'dir="rtl"':'dir="ltr"'));
    subjects.add(msg.subject);
  }
  assert.equal(subjects.size,6);
});

test('T18 wrong checkout, wrong store, unsigned webhook and removed cart are refused',async t=>{
  const f = fixture(t);
  const order = f.create();
  const body = JSON.stringify({test:true,admin_graphql_api_id:order.id});
  const headers = {'X-Shopify-Topic':'orders/paid','X-Shopify-Shop-Domain':f.env.SHOP_DOMAIN,
    'X-Shopify-Event-Id':'abc','X-Shopify-Triggered-At':new Date(start).toISOString()};
  const url = 'https://worker.test/webhooks/orders-paid';
  const send = ()=>worker.fetch(new Request(url,{method:'POST',headers,body}),f.env);
  assert.equal((await send()).status,401);
  headers['X-Shopify-Hmac-Sha256'] = createHmac('sha256',f.env.SHOPIFY_API_SECRET).update(body).digest('base64');
  assert.equal((await send()).status,200);
  assert.equal((await send()).status,200);
  assert.equal(f.app.jobs.due(start).length,1);
  await f.drain();
  assert.equal(f.status(order.id).allocated,3);
  headers['X-Shopify-Shop-Domain'] = 'other.myshopify.com';
  assert.equal((await send()).status,401);
  assert.deepEqual(await f.app.play({orderId:order.id,checkoutToken:'wrong'},null,'state'),{attempts:0});
  for (const path of ['/storefront/cart','/api/wheel-claim']) assert.equal((await worker.fetch(new Request('https://test'+path),f.env)).status,404);
});

test('T19 shop midnight cutoff, old order exclusion, late auto after closure, no production reset',async t=>{
  const last = Date.parse('2026-12-31T22:50:00Z');
  const f = fixture(t,{production:true,now:last});
  const before = f.create(60);
  await f.event(before);
  const old = f.create(60);
  await f.event(old,'paid',Date.parse('2026-12-17T21:00:00Z'));
  assert.equal(f.status(old.id).remaining,0);
  f.advance(600000);
  const after = f.create(60);
  await f.event(after);
  assert.equal(f.status(after.id).remaining,0);
  assert.equal(f.status(before.id).deadline,last+10800000);
  f.advance(1200000);
  await f.drain();
  assert.equal(f.reminders.size,1);
  f.advance(9000000);
  await f.drain();
  assert.equal(f.status(before.id).history[0].mode,'auto');
  assert.throws(()=>f.app.engine.mutate({type:'reset'}),/FORBIDDEN/);
});

test('T11/T14/T18 blocked gift pauses subsequent edits and the summary until admin retries',async t=>{
  const f = fixture(t);
  drawAt(t,0.1);
  const order = f.create(120);
  f.env.DASHBOARD_ADMIN = 'admin@example.test';
  f.env.DASHBOARD_VIEWERS = 'viewer@example.test';
  order.merchantEditable = false;
  await f.event(order);
  f.advance(180000);
  await f.drain();
  const first = f.app.jobs.report().find(j=>j.error === 'ORDER_NOT_EDITABLE');
  assert.equal(first.status,'failed');
  assert.equal(f.mail.length,0);
  const saved = f.status(order.id).history.map(a=>a.sku);
  assert.equal(saved.length,2);
  const retry = {type:'retry',jobId:first.id,reason:'Order edit enabled in test'};
  assert.equal((await f.app.dashboard(f.env.DASHBOARD_VIEWERS,retry)).status,403);
  order.merchantEditable = true;
  assert.deepEqual(await f.app.dashboard(f.env.DASHBOARD_ADMIN,retry),{ok:true});
  await f.drain();
  assert.deepEqual(f.status(order.id).history.map(a=>a.sku),saved);
  assert.deepEqual(f.status(order.id).history.map(a=>a.status),['current','current']);
  assert.equal(f.mail.length,1);
  const view = await f.app.dashboard(f.env.DASHBOARD_ADMIN,{type:'view'});
  assert.equal(view.audit.total,1);
  assert.equal(view.orders[0].history.length,2);
  assert.equal(view.orders[0].remaining,0);
});

test('T18 dev reset preserves the access audit and rejects an old payment replay',async t=>{
  const f = fixture(t);
  const order = f.create(60);
  await f.event(order);
  f.env.DASHBOARD_ADMIN = 'admin@example.test';
  f.advance(1000);
  const reset = await f.app.dashboard(f.env.DASHBOARD_ADMIN,{type:'reset',reason:'New dev run'});
  assert.equal(reset.ok,true);
  await f.event(order,'paid',start);
  const view = await f.app.dashboard(f.env.DASHBOARD_ADMIN,{type:'view'});
  assert.equal(view.audit.total,1);
  assert.equal(view.orders.length,0);
  assert.equal(view.pool.free,152);
});

test('T14 throttling backs off and a duplicate callback never obtains the same lease',async t=>{
  const f = fixture(t);
  const order = f.create(60);
  const original = f.app.runner.admin;
  const throttled = Object.assign(Error('test'),{code:'THROTTLED'});
  f.app.runner.admin = async()=>{ throw throttled; };
  await f.event(order);
  let job = f.app.jobs.get('sync/paid/'+order.id);
  assert.equal(job.due,f.time()+2000);
  f.advance(2000);
  await f.drain();
  job = f.app.jobs.get(job.id);
  assert.equal(job.due,f.time()+4000);
  f.app.runner.admin = original;
  f.advance(4000);
  await Promise.all([f.app.consume(job.id),f.app.consume(job.id)]);
  assert.equal(poolState(f.storage.kv).reserved,1);
  assert.equal(f.app.engine.meta(order.id).paidAt,start);
});

test('short codes skip occupied values and biased bytes',()=>{
  let n = 0;
  const code = newCardCode(c=>c==='IMEN-222222', bytes=>bytes.fill(n++).fill(255,0,2));
  assert.equal(code,'IMEN-333333');
  assert.throws(()=>newCardCode(()=>true),/CODE_COLLISION/);
});

test('existing long codes remain redeemable without reissue',async t=>{
  const f = fixture(t);
  drawAt(t,0.999);
  const order = f.create(60);
  await f.event(order);
  await f.play(order,1);
  const engine = f.app.engine;
  const award = engine.read(order.id).history[0];
  const code = 'IMEN-' + 'AB12'.repeat(8);
  const key = 'wheel:v4:order:'+order.id;
  const saved = engine.kv.get(key);
  engine.kv.delete('redeem:'+award.code);
  saved.history[0].code = code;
  engine.kv.put(key,saved);
  engine.kv.put('redeem:'+code,{id:order.id,awardId:award.id});
  await f.drain();
  assert.equal((await f.play(order)).history[0].code,code);
  const next = f.create(30);
  next.discountCodes = [code];
  await f.event(next);
  assert.equal(f.status(order.id).history[0].status,'redeemed');
  assert.equal(f.status(order.id).history[0].code,code);
});
