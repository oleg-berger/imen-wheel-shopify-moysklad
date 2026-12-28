import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {setImmediate} from 'node:timers/promises';
import {invitation, invitationImage} from '../extensions/imen-wheel-thank-you/src/invitation.mjs';
import {
  appUrl, availability, awardStatus, canSpin, nextRefresh, orderLanguage, requestWheel,
  wheelImage, wheelSession, suggestWheel,
} from '../extensions/imen-wheel-thank-you/src/order-wheel.mjs';
import {showcaseReadyMs, wheelOrder} from '../shared/wheel-layout.mjs';
import {listPrizes} from '../worker/campaign.mjs';
import {present} from '../worker/engine.mjs';
import {prizeName} from '../worker/locales.mjs';
import {mailContent} from '../worker/mail.mjs';
import {wheelSvg} from '../wheel-svg.mjs';
import {wheelLanguage} from '../wheel-language.mjs';

const start = Date.UTC(2026, 11, 20);
const dueAt = start + 180_000;
const reveal = showcaseReadyMs + 300;
const language = 'ru';
const first = {id: 'wheel-spin-1', kind: 'gift', sector: 2, mode: 'manual', status: 'current', variantLabel: 'Bengal'};
const card = {id: 'wheel-spin-2', kind: 'card', sector: 15, mode: 'auto', status: 'issued',
  amount: 200, code: 'IMEN-EXAMPLE', expiresAt: start + 90 * 86_400_000};
const prizes = listPrizes();
const state = (remaining, history = [], now = start) => present({
  allocated: history.length + remaining, remaining, prizes, history, conflict: false,
}, {dueAt, language}, now);
const file = path => readFileSync(new URL('../extensions/imen-wheel-thank-you/' + path, import.meta.url), 'utf8');

// Shopify supplies the active catalog independently of the extension script.
function checkoutUi(locale) {
  const {copy} = wheelLanguage(locale);
  return orderLanguage(locale, (key, values = {}) =>
    copy[key].replace(/{{(\w+)}}/g, (_, name) => values[name]));
}

function session(t, replies, thankYou = false) {
  t.mock.timers.enable({apis: ['Date', 'setTimeout'], now: start});
  const calls = [], views = [];
  const client = wheelSession(async (id, signal) => {
    calls.push(id);
    const response = replies.shift();
    if (response instanceof Error) throw response;
    if (typeof response === 'function') return response(signal);
    return response;
  }, view => views.push(view),thankYou);
  t.after(() => client.stop());
  const tick = async ms => { t.mock.timers.tick(ms); await setImmediate(); };
  return {client, calls, views, last: () => views.at(-1), tick};
}

test('T17 the only action in the wheel panel is a native spin button below the image', () => {
  const view = file('src/Wheel.jsx');
  const face = view.slice(view.indexOf('function WheelImage'), view.indexOf('function Invite'));
  assert.match(face, /<s-button[^>]*onClick=\{onSpin\}[^>]*>\s*\{t\(control\)\}/);
  assert.equal(face.match(/<s-button\b/g)?.length, 1);
  assert.ok(face.indexOf('<s-image') >= 0 && face.indexOf('<s-image') < face.indexOf('onClick={onSpin}'));
  assert.match(face, /inlineSize="auto" loading="eager"/);
  assert.doesNotMatch(face, /wheel-control\.svg/);
  assert.doesNotMatch(face, /s-clickable|reloadImage/);
  assert.equal(new URL(wheelImage('en', 3, null, true)).searchParams.has('reload'), false);
});

test('Thank you renders a clickable invitation before order confirmation and locks the actual draw', () => {
  const view = file('src/Wheel.jsx');
  const panel = view.slice(view.indexOf('function ThankYouPanel'), view.indexOf('function PrizeList'));
  assert.match(file('src/Checkout.jsx'), /<Preview thankYou/);
  assert.match(view, /if \(thankYou\) return <ThankYouPanel/);
  assert.match(view, /<WheelImage[^>]+control="first" disabled onSpin=\{undefined\}/);
  assert.match(panel, /<s-clickable[^>]*command="--show" commandFor=\{modalId\}/);
  assert.match(panel, /<s-image[^>]*loading="eager"/);
  assert.match(panel, /<s-modal id=\{modalId\}/);
  assert.doesNotMatch(panel, /wheel-control\.svg|useEffect|setTimeout/);
  assert.equal(checkoutUi('ru').t('giftsLoading'), 'Подождите, подарки загружаются…');
  assert.doesNotMatch(view, /hint === false/);
});

test('Thank you ships animated artwork with the first render, with real counts only after confirmation', () => {
  for (const lang of ['en', 'es', 'de', 'fr', 'ru', 'he']) {
    const ui = checkoutUi(lang);
    const pending = invitation(ui, null, false, 'giftsLoading');
    assert.equal(pending.count, '…');
    assert.equal(pending.action, ui.t('open'));
    assert.equal(pending.description, ui.t('pitch'));
    const ready = invitation(ui, 3, true, '');
    assert.equal(ready.count, '3');
    assert.equal(ready.description, ui.t('pitch'));
    const played = invitation(ui, 0, false, '');
    assert.equal(played.action, ui.t('view'));
    assert.equal(played.count, '0');
    const demo = invitation(ui, '∞', true, '');
    assert.equal(demo.count, '∞ ' + ui.t('unlimited'));
    for (const card of [pending, ready, played, demo]) {
      for (const small of [true, false]) {
        const src = invitationImage(card, small);
        assert.ok(src.startsWith('data:image/svg+xml;'));
        const svg = decodeURIComponent(src.slice(src.indexOf(',') + 1));
        assert.ok(svg.includes(small ? 'viewBox="0 0 360 222"' : 'viewBox="0 0 588 208"'));
        assert.ok(svg.includes('direction="' + ui.dir + '"'));
        assert.ok(svg.includes(card.action));
        assert.equal(svg.includes('∞'), card === demo);
        assert.equal((svg.match(/<path /g) || []).length, 8);
        assert.match(svg, /prefers-reduced-motion:no-preference/);
        assert.match(svg, /slowOrbit 6s linear infinite/);
        assert.doesNotMatch(svg, /<image|<script|href=|undefined/);
      }
    }
  }
});

test('T17 both targets use the same order UI and delegate eligibility to the server', () => {
  const config = file('shopify.extension.toml').replaceAll('\r\n', '\n');
  for (const [name, target, orderKey] of [
    ['Checkout', 'purchase.thank-you.block.render', 'orderConfirmation.value?.order?.id'],
    ['OrderStatus', 'customer-account.order-status.block.render', 'order.value?.id'],
  ]) {
    const src = file('src/' + name + '.jsx');
    assert.ok(config.includes('module = "./src/' + name + '.jsx"\ntarget = "' + target + '"'));
    assert.ok(src.includes('shopify.' + orderKey));
    if (name === 'Checkout') {
      assert.match(src, /<OrderWheel orderId={orderId} checkoutToken={checkoutToken} thankYou offer={offer}/);
      assert.match(src, /suggestWheel\(shopify.cost.subtotalAmount.value,/);
      assert.doesNotMatch(src, /if \(!orderId/);
    } else {
      assert.match(src, /<OrderWheel key={orderId} orderId={orderId} checkoutToken={checkoutToken}/);
      assert.doesNotMatch(src, /subtotalAmount|currencyCode|\bEUR\b/);
    }
  }
  const view = file('src/Wheel.jsx');
  assert.match(view, /if \(!remaining && !history.length\) return null/);
  assert.match(view, /remaining.*number: remaining/);
  assert.match(view, /<Award key={award.id}/);
  assert.match(view, /<WheelImage[^>]*sector={turn\?\.to \?\? last\?\.sector/);
  assert.match(view, /disabled={busy} onSpin=/);
  assert.match(view, /status === 'issued' && <Code/);
  assert.match(view, /dir="ltr" type="strong">{award.code}/);
  assert.match(view, /dir={dir}>{t\('cardTerms'\)}/);
  const oldActions = /wheel-claim|cartUrl|openCart|chooseClaim|howToClaim|spinDeadline|claimBy|countdown|onClaim/;
  assert.match('wheel-claim', oldActions);
  assert.doesNotMatch(view + file('src/order-wheel.mjs'), oldActions);
});

test('T17 the six order locales agree on all 16 names, variants, available counts, RTL and email links', () => {
  const orderUrl = 'https://example.test/orders/123';
  for (const lang of ['ru', 'en', 'de', 'fr', 'es', 'he']) {
    const dict = JSON.parse(file('locales/' + (lang === 'en' ? 'en.default' : lang) + '.json'));
    const ui = checkoutUi(lang + '-XX');
    assert.equal(ui.lang, lang);
    assert.equal(ui.dir, lang === 'he' ? 'rtl' : 'ltr');
    for (const n of [0, 1, 17, 152]) assert.equal(ui.t('remaining', {number: n}), dict.remaining.replace('{{number}}', n));
    for (const key of ['giftsLoading', 'collapse', 'won', 'adding', 'preparing', 'current', 'issued', 'expired', 'redeemed', 'cancelled',
      'revoked', 'failed', 'automatic', 'auto', 'reserved', 'disabled', 'outOfStock', 'shippingRestricted', 'conflict']) {
      assert.ok(ui.t(key).trim(), lang + '/' + key);
    }
    for (const key of ['cart', 'openCart', 'howToClaim', 'claimBy', 'spinDeadline', 'save', 'chooseClaim']) {
      assert.equal(dict[key], undefined);
    }
    const titles = wheelOrder.map(sector => prizeName({sector}, ui.lang));
    assert.equal(new Set(titles).size, 16);
    for (const [position, sector] of wheelOrder.entries()) assert.equal(titles[position], dict['prize' + sector]);
    assert.equal(prizeName(first, lang), dict.prize2 + ' · Bengal');
    assert.equal(prizeName({sector: 3, variantLabel: 'II'}, lang), dict.prize3 + ' · II');
    const message = mailContent({history: [first, card]}, undefined, orderUrl, lang, start);
    assert.ok(message.html.includes('dir="' + ui.dir + '"'));
    assert.ok(message.html.includes('href="' + orderUrl + '"'));
    assert.ok(message.text.includes(prizeName(first, lang)) && message.text.includes(prizeName(card, lang)));
    assert.ok(message.text.includes(card.code));
  }
  assert.equal(checkoutUi('he_IL').lang, 'he');
  assert.equal(checkoutUi('pl').lang, 'en');
  assert.equal(prizeName(first, 'unsupported'), prizeName(first, 'en'));
});

test('Thank you can invite before an order exists but only a confirmed game permits a spin', async t=>{
  for (const [amount,expected] of [[59.99,false],[60,true],[120,true]]) {
    assert.equal(suggestWheel({amount,currencyCode:'EUR'},start),expected);
  }
  assert.equal(suggestWheel({amount:45,currencyCode:'GBP'},start),true);
  for (const amount of [undefined, null, 0, '0.00']) {
    assert.equal(suggestWheel({amount,currencyCode:'EUR'},start),true);
  }
  assert.equal(suggestWheel(undefined,Date.parse('2026-12-17T22:59:59Z')),false);
  assert.equal(suggestWheel(undefined,Date.parse('2026-12-31T23:00:00Z')),false);
  const {vars}=JSON.parse(readFileSync(new URL('../worker/wrangler.jsonc',import.meta.url),'utf8'));
  assert.ok(file('src/Checkout.jsx').includes("'"+vars.RELEASE_AT+"', '"+vars.DEV_CLOSE+"'"));
  assert.equal(suggestWheel(undefined,Date.parse('2027-01-02T00:00:00Z'),vars.RELEASE_AT,vars.DEV_CLOSE),true);
  const {client,last,tick,calls}=session(t,[{pending:true,offer:true},{pending:true},state(2)],true);
  await client.refresh();
  assert.equal(last().offer,true);
  await client.spin();
  await tick(399);
  assert.equal(calls.length,1);
  await tick(1);
  await client.spin();
  await tick(600);
  assert.deepEqual(calls,[undefined,undefined,undefined]);
  assert.equal(canSpin(last().game),true);
});

test('Thank you retries initial outages automatically without replaying a draw',async t=>{
  const {client,last,tick,calls}=session(t,[Error('503'),Error('network'),state(1)],true);
  await client.refresh();
  await tick(600);
  await tick(1500);
  assert.equal(last().game.remaining,1);
  assert.deepEqual(calls,[undefined,undefined,undefined]);
});

test('a missing Admin order stops polling after two minutes, then manual retry still works',async t=>{
  const {client,last,tick,calls}=session(t,[...Array(18).fill({pending:true}),state(1)],true);
  await client.refresh();
  for (const wait of [400,600,1000,1500,2500,4000,...Array(11).fill(10000)]) await tick(wait);
  assert.equal(last().error,'loadError');
  await tick(3600000);
  assert.equal(calls.length,18);
  await client.refresh();
  assert.equal(last().game.remaining,1);
});

test('T17 payment pending is retried and a server no-attempt response stays hidden', async t => {
  const {client, calls, last, tick} = session(t, [{pending: true}, {attempts: 0}]);
  await client.refresh();
  assert.ok(last().pending);
  await client.spin();
  await tick(2_000);
  assert.deepEqual(last().game, {attempts: 0});
  assert.equal(last().pending, false);
  await client.spin();
  await tick(180_000);
  assert.deepEqual(calls, [undefined, undefined]);
});

test('T10/T17 each spin is single-flight until the returned sector is revealed, including the last draw', async t => {
  const draw = Promise.withResolvers();
  const won = {...card, mode: 'manual', status: 'won'};
  const {client, calls, last, tick} = session(t, [
    state(1, [first]), draw.promise, state(0, [first, {...won, status: 'adding'}]),
    state(0, [first, {...won, status: 'issued'}]),
  ]);
  await client.refresh();
  const waiting = client.spin();
  await Promise.all([client.spin(), client.refresh()]);
  assert.equal(last().action, 'spin');
  draw.resolve(state(0, [first, won]));
  await waiting;
  const {turn} = last();
  assert.equal(turn.from, first.sector);
  assert.equal(turn.to, card.sector);
  const url = new URL(wheelImage(language, turn.to, turn, true));
  const params = url.searchParams;
  assert.equal(params.get('motion'), 'reveal');
  assert.equal(params.get('lang'), language);
  const svg = wheelSvg(Number(params.get('sector')), prizes, params.get('motion'), Number(params.get('from')), params.get('lang'));
  assert.ok(svg.includes('<title>' + prizeName(won, language) + '</title>'));
  await tick(reveal - 1);
  await client.spin();
  assert.equal(last().game.remaining, 1);
  assert.deepEqual(calls, [undefined, 'wheel-spin-2']);
  await tick(1);
  assert.equal(last().action, '');
  assert.equal(last().game.remaining, 0);
  assert.equal(awardStatus(last().game.history[1]), 'won');
  assert.equal(last().game.history[1].code, undefined);
  await tick(2_000);
  assert.equal(awardStatus(last().game.history[1]), 'preparing');
  await tick(4_000);
  assert.equal(awardStatus(last().game.history[1]), 'issued');
  assert.equal(last().game.history[1].code, card.code);
  await client.spin();
  client.back();
  assert.equal(last().turn, null);
  assert.equal(last().game.history.length, 2);
  assert.deepEqual(calls, [undefined, 'wheel-spin-2', undefined, undefined]);
});

test('T03/T17 the open page waits for the server draw and follows automatic order delivery', async t => {
  const auto = {...first, id: 'wheel-spin-3', mode: 'auto'};
  const {client, calls, last, tick} = session(t, [
    state(2, [first]), state(2, [first], dueAt),
    state(0, [first, card, {...auto, status: 'adding'}], dueAt),
    state(0, [first, card, auto], dueAt),
  ]);
  await client.refresh();
  await tick(dueAt - start - 1);
  assert.equal(calls.length, 1);
  await tick(1_001);
  assert.ok(last().game.automatic);
  await client.spin();
  assert.equal(calls.length, 2);
  await tick(2_000);
  assert.equal(last().game.remaining, 0);
  assert.equal(awardStatus(last().game.history[2]), 'adding');
  await tick(2_000);
  assert.deepEqual(last().game.history.map(a => awardStatus(a)), ['current', 'issued', 'current']);
  assert.deepEqual(last().game.history.map(a => a.mode), ['manual', 'auto', 'auto']);
  assert.equal(last().turn, null);
  assert.deepEqual(calls, Array(4).fill(undefined));
});

test('T10/T14 ambiguous responses reconcile with state and never skip the attempt number', async t => {
  const lost = Error('offline');
  const {client, calls, last, tick} = session(t, [
    state(1), lost, lost, lost, state(0, [first]),
  ]);
  await client.refresh();
  await client.spin();
  assert.equal(last().error, 'spinError');
  assert.equal(last().action, '');
  await client.spin();
  await tick(reveal);
  assert.deepEqual(calls, [undefined, 'wheel-spin-1', undefined, 'wheel-spin-1', undefined]);
  assert.equal(last().game.history.length, 1);
  assert.equal(last().turn.to, first.sector);
  assert.equal(last().error, '');
});

test('T10 a deadline or address conflict response preserves history and blocks another spin', async t => {
  const {client, calls, last} = session(t, [
    state(1, [first]), {...state(1, [first]), conflict: true},
    state(1, [first]), state(0, [first, card], dueAt),
  ]);
  await client.refresh();
  await client.spin();
  assert.equal(canSpin(last().game), false);
  await client.spin();
  assert.equal(calls.length, 2);
  await client.refresh();
  await client.spin();
  assert.equal(last().turn, null);
  assert.equal(last().game.history[1].mode, 'auto');
  assert.equal(last().game.remaining, 0);
  assert.equal(last().error, '');
});

test('T12/T13 the buyer can only see a live issued code until the exact expiry', () => {
  assert.equal(awardStatus(card, card.expiresAt - 1), 'issued');
  assert.equal(awardStatus(card, card.expiresAt), 'expired');
  const expired = state(0, [first, card], card.expiresAt);
  assert.equal(expired.history[1].code, undefined);
  assert.equal(awardStatus(expired.history[1], card.expiresAt), 'expired');
  assert.equal(awardStatus({...card, code: undefined}, start), 'revoked');
  assert.equal(nextRefresh(state(0, [card]), false, 0, card.expiresAt - 75), 75);
  assert.equal(nextRefresh(expired, false, 0, card.expiresAt), null);
  for (const status of ['failed', 'cancelled', 'redeemed', 'revoked']) {
    const entry = state(0, [{...card, status}]).history[0];
    assert.equal(awardStatus(entry, start), status);
    assert.equal(entry.code, undefined);
  }
});

test('T07 the four independent prize availability reasons stay distinct', () => {
  assert.deepEqual([null, 'shipping-restricted', 'sold-out', 'disabled', 'reserved'].map(reason => availability({reason})),
    [null, 'shippingRestricted', 'outOfStock', 'disabled', 'reserved']);
  assert.deepEqual(state(1).prizes.map(p => p.sector), wheelOrder);
});

test('T17 unmount aborts in-flight work and discards late status responses', async t => {
  const late = Promise.withResolvers();
  let signal;
  const {client, views, tick} = session(t, [s => { signal = s; return late.promise; }]);
  const load = client.refresh();
  client.stop();
  assert.ok(signal.aborted);
  late.resolve(state(1, [first]));
  await load;
  await tick(240_000);
  assert.equal(views.length, 1);
  assert.equal(views[0].game, null);
});

test('T14 a stalled token request cannot permanently lock the order', async t => {
  const stalled = Promise.withResolvers();
  const {client, last, tick} = session(t, [stalled.promise, state(1)]);
  const loading = client.refresh();
  await tick(20_000);
  await loading;
  assert.equal(last().error, 'loadError');
  assert.equal(last().action, '');
  await client.refresh();
  stalled.resolve({attempts: 0});
  await tick(1);
  assert.equal(last().game.remaining, 1);
  assert.equal(last().error, '');
});

test('T17 authenticated POSTs use the Worker endpoints and reject demo results', async t => {
  const order = {orderId: 'gid://shopify/Order/7', checkoutToken: 'checkout'};
  const getToken = t.mock.fn(async () => 'session');
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json(state(1)));
  for (const id of [undefined, 'wheel-spin-1']) {
    await requestWheel(order, getToken, id);
    const [url, init] = fetch.mock.calls.at(-1).arguments;
    assert.equal(url, appUrl + (id ? '/api/wheel-spin' : '/api/wheel-state'));
    assert.equal(init.method, 'POST');
    assert.equal(init.headers.Authorization, 'Bearer session');
    assert.deepEqual(JSON.parse(init.body), id ? {...order, requestId: id} : order);
  }
  assert.equal(getToken.mock.callCount(), 2);
  fetch.mock.mockImplementation(async () => Response.json({...state(1), mode: 'demo'}));
  await assert.rejects(requestWheel(order, getToken), /Unexpected/);
});

for (const thankYou of [true,false]) test('P22 waiting gift does not poll or block play on '+(thankYou?'Thank you':'Order status'),async t=>{
  const batch=(remaining,history)=>({...state(remaining,history),giftDeliveryMode:'batch-v1'});
  const won={...first,status:'won'};
  const second={...first,id:'wheel-spin-2'};
  const {client,last,calls,tick}=session(t,[
    batch(1,[won]),batch(0,[won,{...second,status:'won'}]),batch(0,[first,second])
  ],thankYou);
  await client.refresh();
  await tick(90000);
  assert.equal(calls.length,1);
  assert.equal(awardStatus(last().game.history[0]),'won');
  assert.equal(canSpin(last().game),true);
  assert.equal(nextRefresh(batch(1,[won,{...card,status:'won'}]),false,0),2000);
  await client.spin();
  await tick(reveal);
  await tick(2000);
  assert.deepEqual(calls,[undefined,'wheel-spin-2',undefined]);
  assert.ok(last().game.history.every(a=>awardStatus(a)==='current'));
});
