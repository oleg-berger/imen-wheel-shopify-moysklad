import {spinDurationMs, spinLabels} from '../shared/wheel-layout.mjs';
import {wheelSvg, spinControlSvg} from '../wheel-svg.mjs';
import {listPrizes} from '../worker/campaign.mjs';

const prizes = listPrizes();
const face = document.querySelector('#face');
const button = document.querySelector('button');
const status = document.querySelector('[role="status"]');
let current = 0;

function showControl(state) {
  button.innerHTML = spinControlSvg(state);
  button.setAttribute('aria-label', spinLabels[state]);
}

face.innerHTML = wheelSvg(current, prizes);
showControl('first');

button.addEventListener('click', () => {
  if (button.disabled) return;
  button.disabled = true;
  const sample = Math.random() * 100;
  let cumulative = 0;
  const next = prizes.find(prize => {
    cumulative += prize.chance;
    return sample < cumulative;
  }) ?? prizes.at(-1);
  face.innerHTML = wheelSvg(next.sector, prizes, true, current);
  showControl('spinning');
  status.textContent = spinLabels.spinning;

  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  setTimeout(() => {
    current = next.sector;
    face.innerHTML = wheelSvg(current, prizes);
    const title = face.querySelector(`[data-sector="${current}"] title`).textContent;
    status.textContent = 'Preview result · ' + title;
    button.disabled = false;
    showControl('again');
  }, reducedMotion ? 0 : spinDurationMs);
});
