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

// Convert each local midnight separately, including half-hour and daylight-saving offsets.
export function campaignDates(ianaTimezone, env = {}) {
  if (!ianaTimezone) throw Error('Missing shop time zone');
  const format = new Intl.DateTimeFormat('en-GB', {timeZone:ianaTimezone, timeZoneName:'longOffset'});
  function midnight(day) {
    const time = day + 'T00:00:00';
    const offset = format.formatToParts(Date.parse(time + 'Z')).find(p => p.type === 'timeZoneName').value;
    return Date.parse(time + (offset === 'GMT' ? 'Z' : offset.slice(3)));
  }
  const dev = env.ENVIRONMENT === 'dev';
  const start = dev ? Date.parse(env.DEV_START) : midnight('2026-12-18');
  // The closing instant is exclusive. Advance the calendar date before applying the shop offset.
  const nextDay = new Date('2026-12-31T24:00:00Z');
  const close = dev ? Date.parse(env.DEV_CLOSE) : midnight(nextDay.toISOString().slice(0,10));
  const launch = Date.parse(env.RELEASE_AT);
  if (!(start < close) || (env.ENVIRONMENT && !Number.isFinite(launch))) throw Error('Invalid campaign dates');
  return {
    start:Math.max(start, launch || start), close, timezone:ianaTimezone,
    remindAfter:dev ? 60_000 : 30 * 60_000, automaticAfter:dev ? 180_000 : 3 * 3600_000,
  };
}
