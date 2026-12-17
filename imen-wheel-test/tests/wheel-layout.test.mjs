import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {spinControlSvg, wheelSvg} from '../wheel-svg.mjs';
import {wheelOrder, spinDurationMs, showcaseStartMs} from '../shared/wheel-layout.mjs';
import prizeNames from '../shared/prize-names.json' with {type: 'json'};
import {listPrizes} from '../worker/campaign.mjs';
import photos from '../wheel-photos.json' with {type: 'json'};

const prizes = listPrizes();

test('only the small invite wheel orbits automatically and respects reduced motion', () => {
  const invite = spinControlSvg('invite');
  assert.match(invite, /@keyframes slowOrbit\s*\{to\{transform:rotate\(360deg\)/);
  assert.match(invite, /@media\s*\(prefers-reduced-motion:no-preference\)\s*\{\s*#inviteWheel\{animation:slowOrbit 10s linear infinite/);
  assert.equal((invite.match(/<path /g) ?? []).length, 8);
  assert.ok(invite.indexOf('<image ') < invite.indexOf('<g id="inviteWheel">'));
  assert.ok(!spinControlSvg('first').includes('slowOrbit'));
});

test('all storefront languages cover checkout, images, result cards and prize names', () => {
  const load = code => JSON.parse(readFileSync(new URL(
    '../extensions/imen-wheel-thank-you/locales/' + code + '.json', import.meta.url), 'utf8'));
  const english = load('en.default');
  const variables = text => text.match(/{{\w+}}/g) ?? [];
  for (const lang of ['es', 'fr', 'de', 'he', 'ru']) {
    const copy = load(lang);
    assert.deepEqual(Object.keys(copy).sort(), Object.keys(english).sort());
    for (const key in english) {
      assert.ok(copy[key].trim(), lang + ':' + key);
      assert.deepEqual(variables(copy[key]), variables(english[key]));
    }
    const invite = spinControlSvg('invite', lang, prizes);
    assert.ok(invite.includes(copy.eyebrow) && invite.includes('slowOrbit 10s'));
    assert.equal(invite.includes('direction="rtl"'), lang === 'he');
    for (const state of ['first', 'again', 'spinning']) {
      assert.ok(spinControlSvg(state, lang, prizes).includes(copy[state].toUpperCase()));
    }
    for (const sector of wheelOrder) {
      const name = copy['prize' + sector];
      const svg = wheelSvg(sector, prizes, 'reveal', 0, lang);
      assert.ok(svg.includes('<title>' + name + '</title>'));
      assert.ok(svg.includes('>' + copy.wedgeCard + '</tspan>'));
      assert.ok(!svg.includes('YOUR GUARANTEED PRIZE'));
      assert.ok(spinControlSvg('tile-' + sector, lang, prizes).includes(name));
      assert.ok(spinControlSvg('award-' + sector, lang, prizes).includes(name));
    }
  }
  assert.equal(wheelSvg(0, prizes, 'idle', 0, 'fr-CA'), wheelSvg(0, prizes, 'idle', 0, 'fr'));
  assert.equal(spinControlSvg('invite', 'unknown'), spinControlSvg('invite', 'en'));
});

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
    assert.match(svg, new RegExp('>€' + prizes[wheelOrder[pos]].amount + '<'));
    assert.ok([3, 4].includes((cardPositions[(i + 1) % 5] - pos + 16) % 16));
  });
});

test('each spin begins at the previous award and eases to the new award', () => {
  assert.equal(spinDurationMs, 4800);
  for (const from of wheelOrder) {
    for (const to of wheelOrder) {
      const svg = wheelSvg(to, prizes, true, from);
      const [, start, finish] = svg.match(/@keyframes turn\{from\{transform:rotate\(([-.\d]+)deg\)\}to\{transform:rotate\(([-.\d]+)deg\)/);
      assert.equal(Number(start) + wheelOrder.indexOf(from) * 22.5, 0);
      assert.equal((Number(finish) + wheelOrder.indexOf(to) * 22.5) % 360, 0);
      const distance = Number(finish) - Number(start);
      assert.ok(distance >= 7 * 360 && distance < 8 * 360);
      assert.ok(svg.includes('animation:turn 4800ms'));
      const kicks = [...svg.matchAll(/([\d.]+)%\{transform:rotate\([-\d.]+deg\);animation-timing-function:ease-out/g)];
      assert.equal(kicks.length, distance / 22.5);
      for (const [i, kick] of kicks.entries()) {
        const t = Number(kick[1]) / 100;
        const angle = distance * (1 - (1 - t) ** 4.2);
        assert.ok(Math.abs(angle - (i + 0.5) * 22.5) < 0.01);
      }
      assert.match(svg, /prefers-reduced-motion:no-preference/);
    }
  }
});

test('Gemini lights and spring pointer follow the wheel state', () => {
  const idle = wheelSvg(0, prizes);
  const spinning = wheelSvg(0, prizes, true, 0);
  const won = wheelSvg(0, prizes, 'won');
  assert.equal([...idle.matchAll(/class="bulb"/g)].length, 32);
  assert.ok(idle.includes('animation:bulbIdle 2.8s'));
  assert.ok(spinning.includes('animation:bulbChase 0.48s'));
  assert.ok(spinning.includes('#pointer{animation:flap 4800ms'));
  assert.ok(won.includes('animation:bulbCelebrate 0.55s'));
  for (const still of [idle, won]) assert.ok(!still.includes('@keyframes flap'));
});

test('only a new win launches confetti and brings the selected prize forward', () => {
  assert.equal(showcaseStartMs, spinDurationMs + 450);
  for (const sector of wheelOrder) {
    const svg = wheelSvg(sector, prizes, 'reveal', 5);
    const overlay = svg.split('id="showcase"')[1];
    assert.ok(overlay.includes(prizeNames[sector]));
    assert.equal((overlay.match(/class="confetti"/g) ?? []).length, 64);
    assert.ok(svg.includes('animation:burst 1400ms linear 4800ms'));
    assert.ok(svg.includes('animation:showcasePop 480ms cubic-bezier(.16,1.24,.36,1) 5250ms'));
    const prize = prizes[sector];
    if (prize.kind === 'card') assert.ok(overlay.includes('>€' + prize.amount + '<'));
    else assert.ok(overlay.includes(photos[prize.skus[0]]));
  }
  for (const motion of ['idle', 'won', 'spin']) {
    assert.ok(!wheelSvg(0, prizes, motion).includes('id="showcase"'));
  }
});
