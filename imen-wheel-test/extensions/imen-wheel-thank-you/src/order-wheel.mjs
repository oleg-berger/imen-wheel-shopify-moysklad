import {wheelLanguage} from '../../../wheel-language.mjs';
import {showcaseReadyMs, wheelOrder} from '../../../shared/wheel-layout.mjs';

export const appUrl = 'https://direct-beauty-imen-wheel-test.bergersport99.workers.dev';

export function wheelImage(lang, sector, turn, won, reload = 0) {
  const url = new URL('/wheel.svg', appUrl);
  url.searchParams.set('v', 'winter-26-ui5');
  if (reload) url.searchParams.set('reload', String(reload));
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

export function orderLanguage(language, fallback) {
  const {lang, copy, direction} = wheelLanguage(language || fallback);
  return {
    lang,
    dir: /** @type {'rtl'|'ltr'} */ (direction),
    t: (key, values = {}) => copy[key].replace(/{{(\w+)}}/g, (_, name) => values[name]),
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

// Wait for the server's automatic draw without continuously polling idle orders.
// A short backoff is only needed during payment, drawing or fulfilment.
export function nextRefresh(game, pending, checks, now = Date.now()) {
  const retry = Math.min(30_000, 2_000 * 2 ** Math.min(checks, 4));
  if (pending) return retry;
  if (!game?.history) return null;
  const delays = [];
  if (!game.conflict) {
    if (game.remaining > 0) {
      if (game.automatic || game.automaticAt <= now) delays.push(retry);
      else delays.push(game.automaticAt ? game.automaticAt - now + 1_000 : 60_000);
    }
    if (game.history.some(a => a.status === 'won' || a.status === 'adding')) delays.push(retry);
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
export function wheelSession(request, render) {
  let game = null, turn = null, pending = false;
  let action = '', error = '', checks = 0;
  let timer, controller, stopped = false;
  const publish = () => render({game, turn, action, error, pending});

  async function send(requestId) {
    controller = new AbortController();
    const {signal} = controller;
    const timeout = setTimeout(() => controller.abort(), 20_000);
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
    if (next) pending = Boolean(next.pending);
    action = '';
    publish();
    const delay = nextRefresh(game, pending, checks);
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
