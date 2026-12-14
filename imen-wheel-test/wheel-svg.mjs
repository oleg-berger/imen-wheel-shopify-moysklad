import artwork from './wheel-artwork.json' with {type: 'json'};
import photos from './wheel-photos.json' with {type: 'json'};
import {spinDurationMs, spinLabels, wheelOrder} from './shared/wheel-layout.mjs';

const giftCaptions = {
  '6961136667380': ['IMÉN PLUS', 'LAMP'],
  '6961136624178': ['PEDICURE', 'LAMP'],
  '6961136671622': ['CAT EYE', 'SET'],
  '10000067': ['COLOR', 'COLLECTION'],
  '10000080': ['CHRISTMAS', 'GLITTER'],
  '6961136578143': ['TOP', 'SHINE'],
  '6961136073105': ['BUILDER', 'GEL 56g'],
  '6961136652843': ['MATRYOSHKA', 'NAIL FORMS'],
  '6961136649300': ['BUFFERS', '180/180'],
  '6961136655349': ['RUBBER', 'BASE'],
  '6961136649317': ['NAIL FILES', '100/180'],
};

export const wheelScene = artwork.scene;

function escapeText(value) {
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

const definitions = `
  <radialGradient id="emerald" gradientUnits="userSpaceOnUse" cx="250" cy="250" r="219">
    <stop stop-color="#65b68d"/><stop offset=".62" stop-color="#398366"/><stop offset="1" stop-color="#204f40"/>
  </radialGradient>
  <radialGradient id="graphite" gradientUnits="userSpaceOnUse" cx="250" cy="250" r="219">
    <stop stop-color="#51514f"/><stop offset=".68" stop-color="#383436"/><stop offset="1" stop-color="#242426"/>
  </radialGradient>
  <linearGradient id="gold" x2=".85" y2="1">
    <stop stop-color="#9e7441"/><stop offset=".40" stop-color="#f9dfa5"/>
    <stop offset=".70" stop-color="#bd965c"/><stop offset="1" stop-color="#f1d49c"/>
  </linearGradient>
  <radialGradient id="bulb-halo">
    <stop stop-color="#fff9d9"/><stop offset=".24" stop-color="#fff2c2" stop-opacity=".85"/>
    <stop offset="1" stop-color="#ffd078" stop-opacity="0"/>
  </radialGradient>
  <g id="voucher" transform="rotate(-12 250 109)">
    <rect x="228" y="97" width="44" height="29" rx="4" fill="#132b22" opacity=".6"/>
    <rect x="228" y="95" width="44" height="29" rx="4" fill="#f2efe1"/>
    <path d="M239 95v29m-11-19h44" stroke="#388264" stroke-width="4"/>
    <path d="M239 104c-11-2-8-11-3-7l3 7c0-9 8-12 8-7 0 3-4 6-8 7Z" fill="none" stroke="#286749" stroke-width="2"/>
  </g>
  <g id="gift-icon" fill="none" stroke="#f3dfad" stroke-width="2.2" stroke-linejoin="round">
    <path d="M235 105h30v7h-30zm3 7v17h24v-17m-12-7v24m0-24c-12 0-11-9-6-9 3 0 6 5 6 9 0-5 4-9 7-9 5 0 5 9-7 9Z"/>
  </g>`;

// One wedge is drawn upright, then rotated together with its lettering and product.
const wedge = 'M250 250 L207.275 35.208 A219 219 0 0 1 292.725 35.208 Z';

function renderSector({lines, photo, voucher, title}, index, id) {
  const label = lines.map((line, i) =>
    `<tspan x="250" y="${i === 0 ? 57 : 70}">${escapeText(line)}</tspan>`
  ).join('');
  const thumbnail = photo
    ? `<image x="225" y="80" width="50" height="53" href="${photo}"/>`
    : voucher
      ? `<use href="#voucher"/><text x="256" y="119" transform="rotate(-12 250 109)" fill="#235e49" font-size="8" font-weight="700">${escapeText(voucher)}</text>`
      : '<use href="#gift-icon"/>';
  return `<g data-sector="${id}" transform="rotate(${index * 22.5} 250 250)">
    <title>${escapeText(title)}</title>
    <path d="${wedge}" fill="url(#${index % 2 ? 'graphite' : 'emerald'})" stroke="url(#gold)" stroke-width="1.9"/>
    <path d="M250 237 L209.8 38.3 Q250 30.3 290.2 38.3 Z" fill="none" stroke="#e1dcc1" opacity=".19" stroke-width="1"/>
    <text fill="#fffaf0" font-size="11.2" font-weight="700">${label}</text>${thumbnail}
  </g>`;
}

export function wheelFaceSvg(sectors, order, rotation = 0, motion = '') {
  const slices = order.map((id, index) => renderSector(sectors[id], index, id)).join('');
  const glints = [45, 105, 165, 225, 285, 315].map((angle, i) =>
    `<g transform="rotate(${angle} 250 250)"><circle class="rim-glint" cx="250" cy="16.5" r="10" fill="url(#bulb-halo)" style="animation-delay:-${i * .5}s"/></g>`
  ).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" class="imen-wheel-face${motion ? ' is-turning' : ''}" width="500" height="500" viewBox="0 0 500 500" font-family="Arial, sans-serif" text-anchor="middle">
    <defs>${definitions}</defs>
    <style>
      .imen-wheel-face > .wheel{transform-origin:250px 250px;transform:rotate(${rotation}deg)}
      .imen-wheel-face .rim-glint{opacity:0}
      @keyframes imen-rim-light{0%,55%,100%{opacity:0}78%{opacity:.9}}
      @media(prefers-reduced-motion:no-preference){.imen-wheel-face.is-turning .rim-glint{animation:imen-rim-light 3s ease-in-out infinite}}
      ${motion}
    </style>
    <circle cx="250" cy="250" r="241" fill="#37352e"/>
    <g class="wheel">${slices}</g>
    <image x="0" y="0" width="500" height="500" href="${artwork.frame}"/>
    ${glints}
  </svg>`;
}

function campaignSector(prize, id) {
  if (!prize) return {lines: [String(id + 1)], title: 'Sector ' + (id + 1)};
  if (prize.kind === 'card') {
    const amount = prize.amount + '€';
    return {lines: ['GIFT', amount], voucher: amount, title: amount + ' gift card'};
  }
  const sku = prize.skus[0];
  const lines = giftCaptions[sku] ?? [prize.label];
  return {lines, photo: photos[sku], title: lines.join(' ')};
}

export function wheelSvg(sector = 0, prizes = [], spinning = false, fromSector = 0) {
  const order = prizes.length ? wheelOrder : Array.from({length: 16}, (_, i) => i);
  const sectors = Array.from({length: order.length}, (_, id) => campaignSector(prizes[id], id));
  const rotationFor = id => -Math.max(0, order.indexOf(id)) * 22.5;
  const rotation = rotationFor(sector);
  const start = rotationFor(fromSector);
  const finish = start + 8 * 360 + ((rotation - start + 360) % 360);
  const motion = spinning ? `
    @keyframes turn{from{transform:rotate(${start}deg)}to{transform:rotate(${finish}deg)}}
    @media(prefers-reduced-motion:no-preference){.imen-wheel-face > .wheel{animation:turn ${spinDurationMs}ms cubic-bezier(.28,.65,.38,1) both}}` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" lang="en" width="600" height="510" viewBox="0 0 600 510" font-family="Arial, sans-serif" text-anchor="middle">
    <title>IMÉN Wheel of Fortune</title>
    <image width="600" height="600" href="${wheelScene}"/>
    <style>
      .imen-wheel-title{filter:drop-shadow(0 0 4px #409e7966)}
      @media(max-width:480px){.imen-wheel-stage{transform:translate(79px,70px) scale(.884)}}
    </style>
    <text class="imen-wheel-title" x="300" y="60" fill="#fcfff9" font-weight="800" font-size="36" letter-spacing="-.8">WHEEL OF <tspan fill="#4cae84">FORTUNE</tspan></text>
    <g class="imen-wheel-stage" transform="translate(94 97) scale(.824)">${wheelFaceSvg(sectors, order, rotation, motion)}</g>
  </svg>`;
}

export function spinControlSvg(state) {
  const label = Object.hasOwn(spinLabels, state) ? spinLabels[state] : spinLabels.first;
  return `<svg xmlns="http://www.w3.org/2000/svg" lang="en" width="600" height="90" viewBox="0 510 600 90">
    <image width="600" height="600" href="${wheelScene}"/>
    <defs><linearGradient id="mint" x2=".2" y2="1"><stop stop-color="#6bcda1"/><stop offset=".45" stop-color="#52b78c"/><stop offset="1" stop-color="#358464"/></linearGradient></defs>
    <g style="filter:drop-shadow(0 2px 7px #3baf7155)">
      <rect x="193" y="521" width="214" height="40" rx="20" fill="#285d47"/>
      <rect x="194" y="519" width="212" height="39" rx="19.5" fill="url(#mint)" stroke="#77cda6" stroke-width="1.5"/>
    </g>
    <text x="300" y="544" font-family="Arial, sans-serif" font-size="17" font-weight="700" text-anchor="middle" fill="#102019">${label.toUpperCase()}</text>
  </svg>`;
}
