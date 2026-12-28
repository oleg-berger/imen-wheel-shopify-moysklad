import {fault} from './shopify.mjs';

const alphabet = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const shortCode = new RegExp('^IMEN-[' + alphabet + ']{6}$', 'i');
export const isShortCode = code => typeof code === 'string' && shortCode.test(code);
export const isWheelCode = code => isShortCode(code) || /^IMEN-[A-F0-9]{32}$/i.test(code);

const randomBytes = crypto.getRandomValues.bind(crypto);
export function newCardCode(taken, random = randomBytes) {
  // Reject the tail so every character has the same probability.
  const limit = 256 - 256 % alphabet.length;
  for (let attempt = 0; attempt < 32; attempt++) {
    let suffix = '';
    for (const byte of random(new Uint8Array(16))) {
      if (byte < limit) suffix += alphabet[byte % alphabet.length];
      if (suffix.length === 6) break;
    }
    if (suffix.length === 6 && !taken('IMEN-' + suffix)) return 'IMEN-' + suffix;
  }
  throw fault('CODE_COLLISION');
}
