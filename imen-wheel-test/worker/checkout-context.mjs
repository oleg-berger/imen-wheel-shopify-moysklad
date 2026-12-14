const encoder = new TextEncoder();

function fromBase64(value) {
  return Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
}

export async function validSignature(secret, signature, data) {
  if (!secret || !signature) return false;
  try {
    const key = await crypto.subtle.importKey('raw', encoder.encode(secret), {name: 'HMAC', hash: 'SHA-256'}, false, ['verify']);
    return await crypto.subtle.verify('HMAC', key, fromBase64(signature), data);
  } catch { return false; }
}

export async function sessionClaims(request, env) {
  const header = request.headers.get('Authorization') ?? '';
  if (!header.startsWith('Bearer ')) return null;
  try {
    const parts = header.slice(7).split('.');
    const decode = part => JSON.parse(new TextDecoder().decode(fromBase64(part)));
    if (parts.length !== 3 || decode(parts[0]).alg !== 'HS256') return null;
    if (!await validSignature(env.SHOPIFY_API_SECRET, parts[2], encoder.encode(parts[0] + '.' + parts[1]))) return null;
    const claims = decode(parts[1]);
    const now = Date.now() / 1000;
    if (![env.SHOP_DOMAIN, 'https://' + env.SHOP_DOMAIN, 'https://' + env.SHOP_DOMAIN + '/'].includes(claims.dest)
      || claims.aud !== env.SHOPIFY_API_KEY || !Number.isFinite(claims.exp) || claims.exp <= now
      || (claims.nbf !== undefined && (!Number.isFinite(claims.nbf) || claims.nbf > now + 5))) return null;
    return claims;
  } catch { return null; }
}

// Thank you can expose OrderIdentity before the order status page exposes Order.
export function canonicalOrderId(value) {
  if (typeof value !== 'string') return null;
  const match = /^gid:\/\/shopify\/(?:OrderIdentity|Order)\/(\d+)$/.exec(value);
  return match ? 'gid://shopify/Order/' + match[1] : null;
}

export function customerOwnsOrder(order, checkoutToken, sub) {
  if (checkoutToken) return order?.checkoutToken === checkoutToken;
  return typeof sub === 'string' && /^gid:\/\/shopify\/Customer\/\d+$/.test(sub) && sub === order?.customer?.id;
}

export async function readBody(request, limit) {
  let size = 0;
  const chunks = [];
  for await (const chunk of request.body ?? []) {
    size += chunk.length;
    if (size > limit) throw new RangeError('Request too large');
    chunks.push(chunk);
  }
  const buffer = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { buffer.set(chunk, offset); offset += chunk.length; }
  return buffer;
}

// The last eligible payment is December 31 and the final spin day is January 7,
// both in the merchant's time zone. Test orders can enter ahead of December 18.
export function campaignDates(ianaTimezone) {
  const format = new Intl.DateTimeFormat('en-GB', { timeZone: ianaTimezone, timeZoneName: 'longOffset' });
  function midnight(iso) {
    const utc = Date.parse(iso + 'T00:00:00Z');
    const offset = format.formatToParts(utc).find(part => part.type === 'timeZoneName').value;
    if (offset === 'GMT') return utc;
    return Date.parse(iso + 'T00:00:00' + offset.slice(3));
  }
  return {testStart: midnight('2026-11-19'), close: midnight('2027-01-01'), deadline: midnight('2027-01-08')};
}
