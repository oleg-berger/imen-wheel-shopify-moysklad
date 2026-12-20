import {escapeText, wrapText} from '../../../wheel-language.mjs';
import {miniWheel} from '../../../shared/mini-wheel.mjs';

// The artwork ships in the extension. No customer data or image request is needed.
export function invitation(ui, remaining, playable, notice) {
  const {t} = ui;
  const preview = remaining === '∞';
  const count = preview ? '∞ ' + t('unlimited') : String(remaining ?? '…');
  const description = t(notice === 'giftsLoading' ? 'pitch' :
    notice || (preview ? 'demoPitch' : playable ? 'pitch' : 'played'));
  const action = t(remaining === null || playable ? 'open' : 'view');
  const label = [t('campaign'), description, t('remaining', {number: count}), action].join(' · ');
  return {ui, count, description, action, label};
}

// Two fixed view boxes reserve the complete card before the first image decode.
// The wide coordinates follow the 588 × 208 CSS pixel Gemini invitation.
export function invitationImage({ui, count, description, action}, compact) {
  const {t, dir, lang} = ui;
  const rtl = dir === 'rtl';
  const w = compact ? 360 : 588;
  const h = compact ? 222 : 208;
  const inset = compact ? 16 : 23;
  const x = rtl ? w - inset : inset;
  const buttonW = compact ? 204 : 201;
  const longLabel = lang === 'de' || lang === 'ru';
  const pillW = compact ? 114 : longLabel ? 184 : 148;
  const buttonX = rtl ? w - inset - buttonW : inset;
  const pillX = rtl ? buttonX - 10 - pillW : buttonX + buttonW + (compact ? 10 : 14);
  const y = h - inset - 41;
  const highlight = t('wheel').toLocaleLowerCase(lang);
  const campaign = t('campaign');
  const start = campaign.toLocaleLowerCase(lang).indexOf(highlight);
  const title = escapeText(campaign).replace(escapeText(campaign.slice(start, start + highlight.length)), '<tspan fill="#43B280">$&</tspan>');
  const lines = wrapText(description, compact ? 32 : 54);
  // Keep a short closing word or amount with the rest of its phrase.
  if (lines.length > 1 && lines.at(-1).length < 10) {
    const previous = lines.at(-2).split(' ');
    lines[lines.length - 1] = previous.splice(-2).join(' ') + ' ' + lines.at(-1);
    lines[lines.length - 2] = previous.join(' ');
  }
  const body = lines.map((line, i) =>
    `<text x="${x}" y="${compact ? 83 + i * 18 : 104 + i * 20}">${escapeText(line)}</text>`).join('');
  const amount = compact && count.startsWith('∞') ? '∞' : count;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" lang="${lang}"
      font-family="-apple-system,BlinkMacSystemFont,Segoe UI,Inter,Roboto,Arial,sans-serif">
    <defs>
      <linearGradient id="bg" x2=".22" y2="1">
        <stop stop-color="#212523"/><stop offset="1" stop-color="#1B1B1B"/>
      </linearGradient>
      <radialGradient id="glow" cx="${rtl ? '.05' : '.95'}" cy=".15" r="1.15">
        <stop stop-color="#43B280" stop-opacity=".2"/><stop offset=".48" stop-color="#43B280" stop-opacity=".04"/>
        <stop offset=".72" stop-color="#43B280" stop-opacity="0"/>
      </radialGradient>
      <radialGradient id="gold" cx="${rtl ? 1 : 0}" cy="1" r=".54">
        <stop stop-color="#E3C170" stop-opacity=".09"/><stop offset="1" stop-color="#E3C170" stop-opacity="0"/>
      </radialGradient>
      <linearGradient id="button" x2="0" y2="1">
        <stop stop-color="#4DC18C"/><stop offset=".55" stop-color="#43B280"/><stop offset="1" stop-color="#379A6D"/>
      </linearGradient>
    </defs>
    <g>
      <rect width="100%" height="100%" rx="16" fill="url(#bg)"/>
      <rect width="100%" height="100%" rx="16" fill="url(#glow)"/>
      <rect x=".5" y=".5" width="${w-1}" height="${h-1}" rx="16" fill="url(#gold)" stroke="#43B280" stroke-opacity=".36"/>
    </g>
    <g direction="${dir}" font-weight="700">
      <text x="${x}" y="${compact ? 28 : 38}" font-size="${compact ? 10 : 11}" letter-spacing="${compact ? .65 : 1.32}" fill="#E3C170">✦ ${escapeText(t('eyebrow'))} ✦</text>
      <text x="${x}" y="${compact ? 57 : 73}" font-size="${compact ? 18 : 21}" letter-spacing="-.3" fill="white">${title}</text>
      <g font-size="14" font-weight="400" fill="#C5C5C5">${body}</g>
      <g text-anchor="middle" transform="translate(0 ${y})">
        <rect x="${buttonX}" width="${buttonW}" height="41" rx="10" fill="url(#button)" stroke="#75CCA6"
          style="filter:drop-shadow(0 6px 15px #43B28040)"/>
        <text x="${buttonX+buttonW/2}" y="26" font-size="14" fill="#121212">${escapeText(action)}</text>
        <rect x="${pillX}" y="3.5" width="${pillW}" height="34" rx="10" fill="#181818" stroke="#2A2A2A"/>
        <text x="${pillX+pillW/2}" y="25" font-size="${longLabel ? 12 : 13}" font-weight="400" fill="#C5C5C5">${escapeText(t('spins'))}:  <tspan fill="#43B280" font-weight="700">${escapeText(amount)}</tspan></text>
      </g>
    </g>
    <g style="filter:drop-shadow(0 6px 14px #0009)">
      ${miniWheel(rtl ? (compact ? 51 : 69) : (compact ? 309 : 519), compact ? 106 : 117, compact ? .7 : .88, 6)}
    </g>
  </svg>`;
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}
