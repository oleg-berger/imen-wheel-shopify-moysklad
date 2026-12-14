import assert from 'node:assert/strict';
import test from 'node:test';
import {wheelSvg} from '../wheel-svg.mjs';
import {wheelOrder, spinDurationMs} from '../shared/wheel-layout.mjs';
import {listPrizes} from '../worker/campaign.mjs';
import photos from '../wheel-photos.json' with {type: 'json'};

const prizes = listPrizes();

test('all product photos and five separated euro cards appear in wheel order', () => {
  const svg = wheelSvg(0, prizes);
  assert.deepEqual([...svg.matchAll(/data-sector="(\d+)"/g)].map(m => Number(m[1])), wheelOrder);
  assert.equal(new Set(wheelOrder).size, 16);
  const gifts = prizes.filter(prize => prize.kind === 'gift');
  assert.equal(gifts.length, 11);
  for (const gift of gifts) {
    const sector = svg.split(`data-sector="${gift.sector}"`)[1].split('data-sector="')[0];
    assert.ok(sector.includes(`href="${photos[gift.skus[0]]}"`), gift.label);
  }
  const cardPositions = wheelOrder.flatMap((id, i) => prizes[id].kind === 'card' ? [i] : []);
  assert.equal(cardPositions.length, 5);
  cardPositions.forEach((pos, i) => {
    assert.match(svg, new RegExp('>' + prizes[wheelOrder[pos]].amount + '€<'));
    assert.ok([3, 4].includes((cardPositions[(i + 1) % 5] - pos + 16) % 16));
  });
});

test('each spin begins at the previous award and eases to the new award', () => {
  assert.equal(spinDurationMs, 15000);
  for (const from of wheelOrder) {
    for (const to of wheelOrder) {
      const svg = wheelSvg(to, prizes, true, from);
      const [, start, finish] = svg.match(/@keyframes turn\{from\{transform:rotate\(([-.\d]+)deg\)\}to\{transform:rotate\(([-.\d]+)deg\)/);
      assert.equal(Number(start) + wheelOrder.indexOf(from) * 22.5, 0);
      assert.equal((Number(finish) + wheelOrder.indexOf(to) * 22.5) % 360, 0);
      assert.ok(Number(finish) - Number(start) >= 8 * 360);
      assert.match(svg, /15000ms cubic-bezier\([^)]*,1\) both/);
      assert.match(svg, /prefers-reduced-motion:no-preference/);
    }
  }
});
