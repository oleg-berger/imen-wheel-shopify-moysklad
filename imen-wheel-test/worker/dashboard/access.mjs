// Only the configured Access team supplies keys. Neither request headers other
// than the assertion, nor fields such as jku on an incoming JWT, select a host.
const rsa = {name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'};
const decoder = new TextDecoder('utf-8',{fatal:true});
const encoder = new TextEncoder();
let publicKeys;

function decode(segment) {
  if (!/^[\w-]+$/.test(segment)) throw Error('Invalid token');
  const base64 = segment.replaceAll('-','+').replaceAll('_','/');
  const bytes = atob(base64);
  if (btoa(bytes).replace(/=+$/,'') !== base64) throw Error('Invalid encoding');
  return Uint8Array.from(bytes, c => c.charCodeAt(0));
}

async function signingKey(issuer,kid) {
  const matches = key => key.kid === kid && key.kty === 'RSA' &&
    (!key.alg || key.alg === 'RS256') && (!key.use || key.use === 'sig');
  // Cache public keys only. A newly rotated kid forces a fresh read.
  if (publicKeys?.issuer !== issuer || publicKeys.until <= Date.now() || !publicKeys.keys.some(matches)) {
    const response = await fetch(issuer + '/cdn-cgi/access/certs', {
      redirect:'manual',signal:AbortSignal.timeout(5000),
    });
    if (!response.ok) throw Error('Key service unavailable');
    const {keys} = await response.json();
    if (!Array.isArray(keys) || !keys.some(matches)) return null;
    publicKeys = {issuer,keys,until:Date.now() + 300_000};
  }
  return crypto.subtle.importKey('jwk',publicKeys.keys.find(matches),rsa,false,['verify']);
}

export function mailbox(value) {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return email.length <= 254 && /^[^\s,<>@]+@[^\s,<>@]+\.[^\s,<>@]+$/.test(email) ? email : null;
}

export async function accessIdentity(request,env) {
  const domain = env.ACCESS_TEAM_DOMAIN?.trim().replace(/^https:\/\//,'').replace(/\/$/,'');
  const audience = env.ACCESS_AUD?.trim();
  if (!audience || !/^[a-z\d][a-z\d-]*\.cloudflareaccess\.com$/i.test(domain)) return null;
  const issuer = 'https://' + domain.toLowerCase();
  const token = request.headers.get('Cf-Access-Jwt-Assertion');
  if (!token || token.length > 16384) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  let header,claims,signature;
  try {
    header = JSON.parse(decoder.decode(decode(parts[0])));
    claims = JSON.parse(decoder.decode(decode(parts[1])));
    signature = decode(parts[2]);
  } catch { return null; }
  if (header?.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid ||
      header.crit !== undefined || (header.typ !== undefined && header.typ !== 'JWT')) return null;
  if (claims?.iss !== issuer || claims.type !== 'app' || !mailbox(claims.email) ||
      typeof claims.sub !== 'string' || !claims.sub.trim() ||
      !(claims.aud === audience || (Array.isArray(claims.aud) && claims.aud.includes(audience)))) return null;

  const key = await signingKey(issuer,header.kid);
  if (!key || !await crypto.subtle.verify(rsa,key,signature,encoder.encode(parts[0]+'.'+parts[1]))) return null;
  const now = Math.floor(Date.now()/1000);
  if (!Number.isSafeInteger(claims.exp) || claims.exp <= now ||
      !Number.isSafeInteger(claims.iat) || claims.iat > now ||
      !Number.isSafeInteger(claims.nbf) || claims.nbf > now) return null;
  return mailbox(claims.email);
}
