import {poolState} from './campaign.mjs';
import {cost} from './shopify.mjs';

// Hints are deliberately disposable. A cold start, skipped webhook or price change
// cannot affect payment, entitlement, order ownership or prize inventory.
const ttl = 15 * 60_000;
const limit = 512;

export async function checkoutKey(token) {
  if (typeof token !== 'string' || !token || token.length > 512) return null;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2,'0')).join('');
}

export class CheckoutHints {
  #entries = new Map();

  constructor(kv,env) {
    this.kv = kv;
    this.env = env;
  }

  remember({key,amount,currency,updatedAt},now = Date.now()) {
    const dates = this.kv.get('dates');
    if (!key || !dates || now < dates.start || now >= dates.close ||
        !Number.isFinite(updatedAt) || updatedAt <= now-ttl || updatedAt > now+60_000) return;
    if (this.#entries.get(key)?.updatedAt > updatedAt) return;
    const money = {amount,currencyCode:currency};
    let entitled;
    try {
      entitled = cost({currentSubtotalPriceSet:{shopMoney:money,presentmentMoney:money}},this.env).entitled;
    } catch {
      // A presentment currency cannot establish eligibility in shop EUR.
      this.#entries.delete(key);
      return;
    }
    const pool = poolState(this.kv);
    const offer = entitled > 0 && !pool.closed && !pool.paused && pool.free > 0;
    this.#entries.delete(key);
    if (this.#entries.size >= limit) this.#entries.delete(this.#entries.keys().next().value);
    this.#entries.set(key,{offer,updatedAt,expires:Math.min(dates.close,updatedAt+ttl)});
  }

  pending(key,now = Date.now()) {
    const hint = this.#entries.get(key);
    if (!hint) return;
    // Avoid serializing redundant Admin requests ahead of the paid webhook.
    // After a short grace period always fall back to a fresh order lookup.
    hint.firstRead ??= now;
    if (now >= hint.expires || now-hint.firstRead >= 5_000) {
      this.#entries.delete(key);
      return;
    }
    return {pending:true,offer:hint.offer};
  }
}
