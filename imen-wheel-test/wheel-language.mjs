import en from './extensions/imen-wheel-thank-you/locales/en.default.json' with {type: 'json'};
import es from './extensions/imen-wheel-thank-you/locales/es.json' with {type: 'json'};
import fr from './extensions/imen-wheel-thank-you/locales/fr.json' with {type: 'json'};
import de from './extensions/imen-wheel-thank-you/locales/de.json' with {type: 'json'};
import he from './extensions/imen-wheel-thank-you/locales/he.json' with {type: 'json'};
import ru from './extensions/imen-wheel-thank-you/locales/ru.json' with {type: 'json'};

const translations = {en, es, fr, de, he, ru};

export function wheelLanguage(locale) {
  const requested = locale?.toLowerCase().split(/[-_]/)[0];
  const lang = Object.hasOwn(translations, requested) ? requested : 'en';
  return {lang, copy: translations[lang], direction: lang === 'he' ? 'rtl' : 'ltr'};
}

export function escapeText(value) {
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

// SVG text does not wrap automatically. Break only at word boundaries.
export function wrapText(text, limit) {
  const lines = [];
  for (const word of text.split(' ')) {
    const last = lines.length - 1;
    if (last < 0 || lines[last].length + word.length + 1 > limit) lines.push(word);
    else lines[last] += ' ' + word;
  }
  return lines;
}

export function wheelHeading(text) {
  const split = text.lastIndexOf(' ');
  if (split < 0) return `<tspan fill="#43B280">${escapeText(text)}</tspan>`;
  return escapeText(text.slice(0, split)) + ` <tspan fill="#43B280">${escapeText(text.slice(split + 1))}</tspan>`;
}

export function bannerSvg({lang, direction, copy}, wheel) {
  const x = direction === 'rtl' ? 596 : 24;
  const lines = wrapText(copy.eligible + ' ' + copy.pitch, 51);
  const description = lines.map((line, index) =>
    `<text x="${x}" y="${96 + index * 20}" font-size="14" fill="#d0d0d0">${escapeText(line)}</text>`
  ).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" lang="${lang}" viewBox="0 0 620 186" font-family="Arial,sans-serif">
    <defs>
      <linearGradient id="bg" x2="0.2" y2="1">
        <stop stop-color="#252a27"/><stop offset="1" stop-color="#191a19"/>
      </linearGradient>
      <radialGradient id="glow" cx="${direction === 'rtl' ? '.1' : '.9'}" cy=".15" r=".67">
        <stop stop-color="#43b280" stop-opacity=".16"/><stop offset="1" stop-color="#43b280" stop-opacity="0"/>
      </radialGradient>
    </defs>
    <rect x="1" y="1" width="618" height="184" rx="16" fill="url(#bg)" stroke="#325947"/>
    <rect x="1" y="1" width="618" height="184" rx="16" fill="url(#glow)"/>
    <g direction="${direction}" text-anchor="start">
      <text x="${x}" y="38" font-size="11.5" font-weight="800" letter-spacing=".65" fill="#e3c170">✦ ${escapeText(copy.eyebrow)} ✦</text>
      <text x="${x}" y="70" font-size="22" font-weight="800" fill="#fff">${wheelHeading(copy.campaign)}</text>
      ${description}
    </g>
    <g style="filter:drop-shadow(0 6px 14px #0008)">${wheel}</g>
  </svg>`;
}

export function spinButtonSvg(state, {lang, direction, copy}) {
  return `<svg xmlns="http://www.w3.org/2000/svg" lang="${lang}" viewBox="0 0 630 48">
    <defs>
      <linearGradient id="mint" x2="0" y2="1">
        <stop stop-color="#4dc18c"/><stop offset=".55" stop-color="#43b280"/><stop offset="1" stop-color="#379a6d"/>
      </linearGradient>
    </defs>
    <rect width="630" height="48" fill="#181818"/>
    <rect x="195" y=".6" width="240" height="46.8" rx="23.4" fill="url(#mint)" stroke="#71d2aa"/>
    <text x="315" y="30" text-anchor="middle" direction="${direction}" font-family="Arial,sans-serif" font-size="16" font-weight="900" fill="#121212">${escapeText(copy[state].toUpperCase())}</text>
  </svg>`;
}

export function prizeTileSvg(sector, prize, {lang, direction, copy}) {
  const rtl = direction === 'rtl';
  const x = rtl ? 209 : 57;
  const imageX = rtl ? 218 : 10;
  const name = copy['prize' + sector];
  const lines = wrapText(name, 26);
  const tag = {0: 'grand', 4: 'winter', 14: 'vip', 15: 'jackpot'}[sector] ?? (prize.voucher ? 'giftCard' : 'gift');
  const label = lines.map((line, i) =>
    `<text x="${x}" y="${(lines.length > 1 ? 19 : 28) + i * 15}" fill="#fff" font-weight="700" font-size="12.5">${escapeText(line)}</text>`
  ).join('');
  const icon = prize.voucher
    ? `<text x="${imageX + 19}" y="37" font-size="12" font-weight="800" text-anchor="middle" fill="#43B280">€${parseInt(prize.voucher, 10)}</text>`
    : `<image x="${imageX + 1}" y="14.5" width="36" height="36" href="${prize.photo}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" lang="${lang}" viewBox="0 0 266 65" font-family="Arial,sans-serif">
    <title>${escapeText(name)}</title>
    <rect x=".5" y=".5" width="265" height="64" rx="10" fill="#212121" stroke="#2c2c2c"/>
    <rect x="${imageX}" y="13.5" width="38" height="38" rx="9" fill="#292929"/>${icon}
    <g direction="${direction}" text-anchor="start">
      ${label}
      <text x="${x}" y="${lines.length > 1 ? 51 : 45}" font-weight="600" font-size="11" fill="#43B280">${escapeText(copy[tag])}</text>
    </g>
  </svg>`;
}
