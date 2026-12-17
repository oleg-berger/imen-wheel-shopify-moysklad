import presentation from './wheel-presentation.json' with {type: 'json'};
import geminiWheel from './wheel-gemini.json' with {type: 'json'};
import artwork from './wheel-artwork.json' with {type: 'json'};
import photos from './wheel-photos.json' with {type: 'json'};
import {spinDurationMs, wheelOrder} from './shared/wheel-layout.mjs';
import {showcaseSvg} from './wheel-showcase.mjs';
import {bannerSvg, escapeText, prizeTileSvg, spinButtonSvg, wheelHeading, wheelLanguage} from './wheel-language.mjs';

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

const sectorDegrees = 360 / wheelOrder.length;
const easePower = 4.2;
// Sample the HTML wheel's easing curve for CSS in a script-free SVG image.
const spinCurve = Array.from({length: 161}, (_, i) =>
  (1 - (1 - i / 160) ** easePower).toFixed(7)
).join(',');

function pointerFrames(distance) {
  // Invert the same easing curve at each brass peg, half a sector from the start.
  const impacts = Array.from({length: Math.round(distance / sectorDegrees)}, (_, i) => {
    const progress = (i + 0.5) * sectorDegrees / distance;
    return spinDurationMs * (1 - (1 - progress) ** (1 / easePower));
  });
  const percent = ms => (100 * ms / spinDurationMs).toFixed(5) + '%';
  const frames = [];
  let restAngle = 0;
  for (const [i, hit] of impacts.entries()) {
    const interval = (impacts[i + 1] ?? spinDurationMs) - hit;
    const speed = (1 - hit / spinDurationMs) ** (easePower - 1);
    const angle = -(14 + 14 * speed);
    // At high speed the next peg arrives before the spring fully recovers.
    const peak = hit + Math.min(45, interval * 0.55);
    frames.push(`${percent(hit)}{transform:rotate(${restAngle}deg);animation-timing-function:ease-out}`);
    frames.push(`${percent(peak)}{transform:rotate(${angle.toFixed(2)}deg);animation-timing-function:cubic-bezier(.22,1.4,.36,1)}`);
    restAngle = (angle * Math.max(0, 1 - interval / 95)).toFixed(2);
    if (interval > 215) frames.push(`${percent(peak + 170)}{transform:rotate(0deg)}`);
  }
  return frames.join('');
}

function geminiMotion(start, finish, spinning, won) {
  if (!spinning) {
    return won ? `
      @keyframes bulbCelebrate{from{opacity:.45}to{opacity:1}}
      .bulb{animation:bulbCelebrate 0.55s ease-in-out infinite alternate}` : `
      @keyframes bulbIdle{0%,100%{opacity:.42}50%{opacity:1}}
      .bulb{animation:bulbIdle 2.8s ease-in-out infinite}
      .bulb:nth-child(odd){animation-delay:-1.4s}`;
  }
  return `
    @keyframes turn{from{transform:rotate(${start}deg)}to{transform:rotate(${finish}deg)}}
    @keyframes flap{0%,100%{transform:rotate(0deg)}${pointerFrames(finish - start)}}
    @keyframes bulbChase{
      0%,35%{opacity:1;transform:scale(1.18)}
      50%,100%{opacity:.28;transform:scale(.88)}
    }
    #wheelDisc{animation:turn ${spinDurationMs}ms cubic-bezier(.2,.84,.43,1) both;animation-timing-function:linear(${spinCurve})}
    #pointer{animation:flap ${spinDurationMs}ms linear both}
    @keyframes bulbCelebrate{from{opacity:.45;transform:scale(1)}to{opacity:1;transform:scale(1)}}
    .bulb{
      animation:bulbChase 0.48s linear infinite,bulbCelebrate 0.55s ease-in-out infinite alternate;
      animation-delay:calc(var(--i) * -0.03s),${spinDurationMs}ms
    }`;
}

export function wheelSvg(sector = 0, prizes = [], motion = 'idle', fromSector = 0, locale = 'en') {
  const spinning = motion === true || motion === 'spin' || motion === 'reveal';
  const order = prizes.length ? wheelOrder : Array.from({length: 16}, (_, i) => i);
  const sectors = Array.from({length: order.length}, (_, id) => campaignSector(prizes[id], id));
  const rotationFor = id => -Math.max(0, order.indexOf(id)) * sectorDegrees;
  const rotation = rotationFor(sector);
  const start = rotationFor(fromSector);
  const finish = start + 7 * 360 + ((rotation - start + 360) % 360);
  if (!prizes.length) {
    const faceMotion = spinning ? `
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
      <g class="imen-wheel-stage" transform="translate(94 97) scale(.824)">${wheelFaceSvg(sectors, order, rotation, faceMotion)}</g>
    </svg>`;
  }
  const language = wheelLanguage(locale);
  const {lang, copy, direction} = language;
  const face = geminiWheel
    .replace(/(data-sector="(\d+)"[^]*?<tspan [^>]+>)[^<]+(<\/tspan><tspan [^>]+>)[^<]+/g,
      (_, before, id, between) => {
        const label = copy['wedge' + id];
        const split = label?.indexOf('/');
        const first = label ? label.slice(0, split) : copy.wedgeCard;
        const second = label ? label.slice(split + 1) : '€' + prizes[id].amount;
        return before + escapeText(first) + between + escapeText(second);
      })
    .replace(/__PHOTO_(\d+)__/g, (_, id) => sectors[Number(id)]?.photo ?? '');
  const snow = Array.from({length: 48}, (_, i) =>
    '<circle class="flake" style="animation-delay:-' + (i * .28) + 's;animation-duration:' + (6 + i % 5 * 1.4) + 's" cx="' + ((i * 173 + 19) % 600) + '" cy="' + ((i * 89 + 11) % 510) +
    '" r="' + (1 + i % 3) + '" fill="' + (i % 5 ? '#ffffff' : '#43b280') + '" opacity=".45"/>').join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" lang="${lang}" width="600" height="510" viewBox="0 0 600 510">
    <rect width="600" height="510" fill="#181818"/><g>${snow}</g>
    <text x="300" y="39" direction="${direction}" text-anchor="middle" font-family="Arial,sans-serif" font-size="32" font-weight="800" fill="white">${wheelHeading(copy.wheel)}</text>
    <style>
      #wheelDisc{transform-origin:300px 300px;transform:rotate(${rotation}deg)}
      @keyframes snowfall{from{transform:translateY(-510px)}to{transform:translateY(510px)}}
      @media(prefers-reduced-motion:no-preference){
        .flake{animation-name:snowfall;animation-timing-function:linear;animation-iteration-count:infinite}
        ${geminiMotion(start, finish, spinning, motion === 'won')}
      }
    </style>
    <g id="wheelStage"><g transform="translate(74 53) scale(.753)">${face}</g></g>
    ${motion === 'reveal' ? showcaseSvg(sector, sectors[sector], language) : ''}
  </svg>`;
}

// The 620 × 186 banner contains a flattened wheel. Cover its face with the
// Gemini vector at the same centre, keeping the text and the shadow stationary.
function inviteWheelSvg(rtl = false) {
  const wedges = Array.from({length: 8}, (_, i) =>
    `<path transform="rotate(${i * 45})" d="M0 0V-43A43 43 0 0 1 30.4 -30.4Z" fill="${i % 2 ? '#232323' : '#43B280'}"/>`
  ).join('');
  return `<style>
    @keyframes slowOrbit{to{transform:rotate(360deg)}}
    @media(prefers-reduced-motion:no-preference){
      #inviteWheel{animation:slowOrbit 10s linear infinite}
    }
  </style>
  <g transform="translate(${rtl ? 70.7 : 549.3} 105.9) scale(.88)">
    <g id="inviteWheel">
      <circle r="46" fill="#181818" stroke="#E3C170" stroke-width="2.5"/>
      <g stroke="#2A2A2A" stroke-width="1">${wedges}</g>
      <circle r="13" fill="#181818" stroke="#E3C170" stroke-width="2.2"/>
      <circle r="5" fill="#43B280"/>
    </g>
  </g>`;
}

export function spinControlSvg(state, locale = 'en', prizes = []) {
  const language = wheelLanguage(locale);
  if (language.lang !== 'en') {
    if (state === 'invite') return bannerSvg(language, inviteWheelSvg(language.direction === 'rtl'));
    if (['first', 'again', 'spinning'].includes(state)) return spinButtonSvg(state, language);
    const item = /^(tile|award)-(\d+)$/.exec(state);
    if (item && prizes[Number(item[2])]) {
      const sector = Number(item[2]);
      const prize = campaignSector(prizes[sector], sector);
      return item[1] === 'tile' ? prizeTileSvg(sector, prize, language) : showcaseSvg(sector, prize, language, true);
    }
  }
  if (Object.hasOwn(presentation, state)) {
    const {width, height, src} = presentation[state];
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}">
      <image width="${width}" height="${height}" href="${src}"/>
      ${state === 'invite' ? inviteWheelSvg() : ''}
    </svg>`;
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" lang="en" width="600" height="90" viewBox="0 510 600 90">
    <rect x="0" y="510" width="600" height="90" fill="#181818"/>
    <defs><linearGradient id="mint" x2=".2" y2="1"><stop stop-color="#6bcda1"/><stop offset=".45" stop-color="#52b78c"/><stop offset="1" stop-color="#358464"/></linearGradient></defs>
    <g style="filter:drop-shadow(0 2px 7px #3baf7155)">
      <rect x="193" y="521" width="214" height="40" rx="20" fill="#285d47"/>
      <rect x="194" y="519" width="212" height="39" rx="19.5" fill="url(#mint)" stroke="#77cda6" stroke-width="1.5"/>
    </g>
    <text x="300" y="544" font-family="Arial, sans-serif" font-size="17" font-weight="700" text-anchor="middle" fill="#102019">${({first: "Spin to win", again: "Spin again", spinning: "Spinning…"})[state] ?? "Spin to win"}</text>
  </svg>`;
}
