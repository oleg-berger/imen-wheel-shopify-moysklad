import {showcaseReadyMs, wheelOrder} from '../../../shared/wheel-layout.mjs';

import {appUrl} from '../../../shared/public-assets.mjs';
export {appUrl};

export function wheelImage(lang, sector, turn, won) {
  const url = new URL('/wheel.svg', appUrl);
  url.searchParams.set('v', 'winter-26-ui5');
  url.searchParams.set('lang', lang);
  url.searchParams.set('sector', String(sector));
  if (turn) {
    url.searchParams.set('motion', 'reveal');
    url.searchParams.set('from', String(turn.from));
    url.searchParams.set('play', String(turn.play));
  } else if (won) {
    url.searchParams.set('motion', 'won');
  }
  return url.href;
}

// Shopify already sends the chosen extension locale. Do not bundle six catalogs again.
export function orderLanguage(language, translate) {
  const code = language?.toLowerCase().split(/[-_]/)[0];
  const lang = ['en', 'de', 'es', 'fr', 'ru', 'he'].includes(code) ? code : 'en';
  return {
    lang,
    dir: /** @type {'rtl'|'ltr'} */ (lang === 'he' ? 'rtl' : 'ltr'),
    t: translate,
  };
}

export function availability(prize) {
  switch (prize?.reason) {
    case 'disabled': return 'disabled';
    case 'shipping-restricted': return 'shippingRestricted';
    case 'sold-out': return 'outOfStock';
    case 'reserved': return 'reserved';
    default: return null;
  }
}

export function awardStatus(award, now = Date.now()) {
  switch (award.status) {
    case 'adding': return award.kind === 'card' ? 'preparing' : 'adding';
    case 'issued':
      if (Number.isFinite(award.expiresAt) && award.expiresAt <= now) return 'expired';
      // The server also withholds the code during cancellation.
      return award.kind === 'card' && award.code && award.expiresAt > now ? 'issued' : 'revoked';
    case 'absent': return 'revoked';
    case 'won': case 'current': case 'redeemed': case 'expired':
    case 'revoked': case 'cancelled': case 'failed': return award.status;
    default: return 'failed';
  }
}

export function canSpin(game) {
  return game?.remaining > 0 && !game.automatic && !game.conflict;
}

// This is an invitation, never a right to spin. For presentment currencies the
// actual EUR subtotal will be known only after Shopify supplies shopMoney.
export function suggestWheel(subtotal,now = Date.now(),
    start = '2026-12-18T00:00:00+01:00', close = '2027-01-01T00:00:00+01:00') {
  if (now < Date.parse(start) || now >= Date.parse(close)) return false;
  // An initial empty or zero snapshot may precede the final checkout total.
  // Only a confirmed game can enable a draw, including on a zero-value order.
  const amount = Number(subtotal?.amount);
  return subtotal?.currencyCode !== 'EUR' || !Number.isFinite(amount) || amount === 0 || amount >= 60;
}

// Wait for the server's automatic draw without continuously polling idle orders.
// A short backoff is only needed during payment, drawing or fulfilment.
export function nextRefresh(game, pending, checks, now = Date.now()) {
  const retry = Math.min(30_000, 2_000 * 2 ** Math.min(checks, 4));
  if (pending && !game) {
    if (checks >= 17) return null;
    return [400, 600, 1_000, 1_500, 2_500, 4_000][checks] ?? 10_000;
  }
  if (pending) return retry;
  if (!game?.history) return null;
  const delays = [];
  if (!game.conflict) {
    if (game.remaining > 0) {
      if (game.automatic || game.automaticAt <= now) delays.push(retry);
      else delays.push(game.automaticAt ? game.automaticAt - now + 1_000 : 60_000);
    }
    const waiting = game.giftDeliveryMode === 'batch-v1' && game.remaining > 0;
    if (game.history.some(a => a.status === 'adding' ||
      (a.status === 'won' && !(waiting && a.kind === 'gift')))) delays.push(retry);
  }
  for (const award of game.history) {
    if (awardStatus(award, now) === 'issued') delays.push(award.expiresAt - now);
  }
  // A 90-day expiry is longer than the maximum delay accepted by setTimeout.
  return delays.length ? Math.min(...delays, 2_147_483_647) : null;
}

export async function requestWheel(order, getToken, requestId, signal) {
  const path = requestId ? 'wheel-spin' : 'wheel-state';
  const token = await getToken();
  const response = await fetch(appUrl + '/api/' + path, {
    method: 'POST',
    headers: {Authorization: 'Bearer ' + token, 'Content-Type': 'application/json'},
    body: JSON.stringify({...order, requestId}),
    signal,
  });
  if (!response.ok) throw Error('Wheel request failed');
  const data = await response.json();
  if (data.mode === 'demo' || !(data.pending || data.attempts === 0 ||
      (Array.isArray(data.history) && Number.isInteger(data.remaining)))) {
    throw Error('Unexpected wheel response');
  }
  return data;
}

// One session per mounted order. A refresh cannot overtake a draw or its animation.
export function wheelSession(request, render, thankYou = false) {
  let game = null, turn = null, pending = false;
  let offer, failures = 0;
  let action = '', error = '', checks = 0;
  let timer, controller, stopped = false;
  const publish = () => render({game, turn, action, error, pending, offer});

  async function send(requestId) {
    controller = new AbortController();
    const {signal} = controller;
    const timeout = setTimeout(() => controller.abort(), thankYou && !game ? 5_000 : 20_000);
    // Shopify's sessionToken.get() can still be waiting before fetch sees the signal.
    const aborted = new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(Error('Wheel request aborted')), {once: true});
    });
    try { return await Promise.race([request(requestId, signal), aborted]); }
    finally { clearTimeout(timeout); }
  }

  function finish(next) {
    if (stopped) return;
    if (next && !next.pending) {
      const last = next.history?.at(-1);
      if (last?.id !== turn?.id) turn = null;
      if (game?.history?.length !== next.history?.length || game?.automatic !== next.automatic || pending) checks = 0;
      game = next;
    }
    if (next) {
      failures = 0;
      pending = Boolean(next.pending);
      offer = next.offer;
    }
    // Retry only initial reads, never a draw. Keep a manual retry on persistent errors.
    const delay = !next && !game
      ? (thankYou ? [600, 1_500, 3_000][failures++] ?? null : null)
      : nextRefresh(game, pending, checks);
    if (!game && pending && delay == null) error = 'loadError';
    action = '';
    publish();
    if (delay != null) {
      checks++;
      timer = setTimeout(refresh, delay);
    }
  }

  async function update(spin) {
    if (stopped || action || (spin && (pending || !canSpin(game)))) return;
    clearTimeout(timer);
    action = spin ? 'spin' : 'load';
    error = '';
    if (spin) turn = null;
    publish();
    // Replays, including from a second tab, use the same next attempt number.
    const requestId = spin ? 'wheel-spin-' + (game.history.length + 1) : undefined;
    let next;
    try {
      next = await send(requestId);
    } catch {
      if (stopped) return;
      // A lost response may already have spent the attempt. Read before retrying.
      if (spin) {
        try { next = await send(undefined); }
        catch { /* Keep the last confirmed history. */ }
      }
      if (!next) error = spin ? 'spinError' : 'loadError';
    }
    if (stopped) return;
    const last = next?.history?.at(-1);
    if (spin && last?.id === requestId && last.mode === 'manual' && wheelOrder.includes(last.sector)) {
      turn = {id: requestId, from: game.history.at(-1)?.sector ?? 0, to: last.sector, play: Date.now()};
      publish();
      timer = setTimeout(() => finish(next), showcaseReadyMs + 300);
      return;
    }
    if (spin && canSpin(next) && !next.history.some(a => a.id === requestId)) error = 'spinError';
    finish(next);
  }

  const refresh = () => update(false);
  return {
    refresh,
    spin: () => update(true),
    back() { if (!stopped && !action) { turn = null; publish(); } },
    stop() { stopped = true; clearTimeout(timer); controller?.abort(); },
  };
}
