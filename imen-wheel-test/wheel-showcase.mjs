import {escapeText, wrapText} from './wheel-language.mjs';
import {showcaseStartMs, spinDurationMs} from './shared/wheel-layout.mjs';

const colors = ['#43B280', '#7CE4B4', '#FFFFFF', '#E3C170', '#F8E6AF'];

// Sample Gemini's 60 fps canvas physics so a script-free SVG can play the burst.
// Horizontal velocity decays by 1% per frame. Gravity adds 0.22 px/frame each step.
const burstFrames = Array.from({length: 15}, (_, i) => {
  const frame = i * 6;
  const travel = ((1 - 0.99 ** frame) / 0.01).toFixed(3);
  const fall = (0.11 * frame * (frame - 1)).toFixed(2);
  return `${(100 * i / 14).toFixed(3)}%{
    opacity:${Math.max(0, 1 - frame * 0.012).toFixed(3)};
    transform:translate(calc(var(--vx) * ${travel}),calc(var(--vy) * ${frame} + ${fall}px))
      rotate(calc(var(--twist) * ${frame}))
  }`;
}).join('');

// Distribute the 64 particles deterministically so a cached wheel has a stable appearance.
const confetti = Array.from({length: 64}, (_, i) => {
  const angle = -Math.PI / 2 + ((i * 37 % 64) / 63 - 0.5) * 1.9;
  const speed = 4 + (i * 13 % 29) / 4;
  const vx = (Math.cos(angle) * speed).toFixed(3);
  const vy = (Math.sin(angle) * speed - 2).toFixed(3);
  const twist = ((i * 17 % 41 - 20) / 160).toFixed(4);
  return `<rect class="confetti" x="${280 + i * 23 % 40}" y="194" width="${5 + i % 7}" height="${4 + i % 6}"
    fill="${colors[i % colors.length]}" style="--vx:${vx}px;--vy:${vy}px;--twist:${twist}rad"/>`;
}).join('');

const effects = `
  <style>
    #wheelStage{transform-origin:300px 279px}
    #showcase{transform-origin:300px 279px}
    .confetti{opacity:0;transform-box:fill-box;transform-origin:center}
    @media(prefers-reduced-motion:no-preference){
      @keyframes burst{${burstFrames}}
      @keyframes dimWheel{
        from{transform:scale(1);filter:blur(0) brightness(1)}
        to{transform:scale(.93);filter:blur(4px) brightness(.45)}
      }
      @keyframes fadeInBg{from{opacity:0}to{opacity:1}}
      @keyframes showcasePop{
        from{opacity:0;transform:translateY(28px) scale(.56)}
        to{opacity:1;transform:translateY(0) scale(1)}
      }
      @keyframes heroFloat{0%,100%{transform:translateY(0)}50%{transform:translateY(-6px)}}
      .confetti{animation:burst 1400ms linear ${spinDurationMs}ms forwards}
      #wheelStage{animation:dimWheel 450ms cubic-bezier(.22,1,.36,1) ${showcaseStartMs}ms both}
      #veil{animation:fadeInBg 250ms ease-out ${showcaseStartMs}ms both}
      #showcase{animation:showcasePop 480ms cubic-bezier(.16,1.24,.36,1) ${showcaseStartMs}ms both}
      #pedestal{animation:heroFloat 3.2s ease-in-out ${showcaseStartMs}ms infinite}
    }
    @media(prefers-reduced-motion:reduce){#wheelStage{opacity:.35}}
  </style>`;

const fills = `
  <defs>
    <radialGradient id="veilPaint" cy=".45" r=".7">
      <stop stop-color="#43b280" stop-opacity=".14"/><stop offset="1" stop-color="#0e100f" stop-opacity=".68"/>
    </radialGradient>
    <linearGradient id="cardPaint" x2="0" y2="1">
      <stop stop-color="#2b4539"/><stop offset=".45" stop-color="#222423"/><stop offset="1" stop-color="#1e1d1b"/>
    </linearGradient>
    <radialGradient id="pedestalPaint" cy=".35" r=".8">
      <stop stop-color="#2d3330"/><stop offset="1" stop-color="#161817"/>
    </radialGradient>
  </defs>`;

function giftCard(amount) {
  return `<g transform="rotate(-4 300 268)">
    <rect x="236" y="227" width="128" height="82" rx="12" fill="#f4eddb" stroke="#e3c170" stroke-width="1.5"/>
    <path d="M270 227V309 M236 260H364" stroke="#43b280" stroke-width="11"/>
    <text x="317" y="291" font-size="22" font-weight="900" fill="#121212">€${amount}</text>
  </g>`;
}

export function showcaseSvg(sector, prize, {lang, copy, direction}, standalone = false) {
  const name = copy['prize' + sector];
  const artwork = prize.voucher
    ? giftCard(parseInt(prize.voucher, 10))
    : `<image x="236" y="204" width="128" height="128" preserveAspectRatio="xMidYMid meet" href="${prize.photo}"/>`;
  const kicker = prize.voucher ? copy.kickerCard : copy.kickerGift;
  const lines = wrapText(name, 28);
  const title = lines.map((line, i) =>
    `<text x="300" y="${390 + 22 * i - 11 * (lines.length - 1)}" direction="${direction}" font-size="18" fill="#fff">${escapeText(line)}</text>`
  ).join('');
  const card = `
    <g id="showcase" text-anchor="middle" font-family="Arial,sans-serif" font-weight="800">
      <title>${escapeText(name)}</title>
      <rect x="115" y="132" width="370" height="294" rx="20" fill="url(#cardPaint)" stroke="#43b280" stroke-opacity=".65" stroke-width="1.5"
        style="filter:drop-shadow(0 12px 20px #000b) drop-shadow(0 0 15px #43b28044)"/>
      <text x="300" y="167" direction="${direction}" fill="#e3c170" font-size="11" letter-spacing="${direction === 'rtl' ? 0 : 1.2}">✦ ${escapeText(kicker)} ✦</text>
      <g id="pedestal">
        <rect x="222" y="190" width="156" height="156" rx="24" fill="url(#pedestalPaint)" stroke="#e3c170" stroke-opacity=".45"
          style="filter:drop-shadow(0 8px 12px #0009) drop-shadow(0 0 12px #43b28040)"/>
        ${artwork}
      </g>
      ${title}
    </g>`;
  if (standalone) {
    return `<svg xmlns="http://www.w3.org/2000/svg" lang="${lang}" viewBox="95 129 410 300">${fills}${card}</svg>`;
  }
  return `${effects}${fills}
    <rect id="veil" x="0" y="53" width="600" height="457" rx="18" fill="url(#veilPaint)"/>
    ${card}<g>${confetti}</g>`;
}
