import test from 'node:test';
import assert from 'node:assert/strict';
import { catalog, createCampaign, createSession, probabilities, draw, reminder } from '../../assets/imen-wheel-engine.js';

test('16 sectors, 8 gifts and 8 discounts, total 100%', () => {
  assert.equal(catalog.length, 16);
  assert.equal(catalog.filter(p => p.kind === 'gift').length, 8);
  assert.equal(catalog.filter(p => p.kind === 'discount').length, 8);
  assert.equal(probabilities(createCampaign()).reduce((s, p) => s + p.chance, 0), 100);
});
test('Cat Eye exhaustion moves exactly 1 percentage point to three discounts', () => {
  const campaign = createCampaign();
  const before = probabilities(campaign);
  campaign.stock['gift-1'] = 0;
  const after = probabilities(campaign);
  assert.equal(after[0].chance, 0);
  assert.equal(after.length, 16);
  assert.deepEqual(after.filter(p => p.kind === 'discount').map((p, i) => p.chance - before.filter(x => x.kind === 'discount')[i].chance), [1, 1, 1, 0, 0, 0, 0, 0]);
  assert.deepEqual(after.filter(p => p.kind === 'gift').slice(1).map(p => p.chance), before.filter(p => p.kind === 'gift').slice(1).map(p => p.chance));
});
test('last gift cannot be won twice; retries do not spend another attempt', () => {
  const campaign = createCampaign(); campaign.stock['gift-1'] = 1;
  const session = createSession(3);
  const first = draw(campaign, session, 'request-1', 0);
  assert.equal(first.prize.id, 'gift-1');
  assert.equal(first.unitPrice, 0);
  assert.deepEqual(draw(campaign, session, 'request-1', 0), first);
  assert.equal(session.remaining, 2);
  assert.equal(campaign.stock['gift-1'], 0);
  const next = draw(campaign, session, 'request-2', 0);
  assert.equal(next.prize.kind, 'discount');
  assert.equal(campaign.stock['gift-1'], 0);
});
test('all gifts exhausted retains 16 sectors and total 100%, always discounts', () => {
  const campaign = createCampaign(); Object.keys(campaign.stock).forEach(k => campaign.stock[k] = 0);
  assert.equal(probabilities(campaign).reduce((s, p) => s + p.chance, 0), 100);
  for (const random of [0, 0.1, 0.5, 0.999999]) assert.equal(draw(campaign, createSession(1), String(random), random).prize.kind, 'discount');
});
test('refresh retains attempts, outcomes and stock; no draw after attempts spent', () => {
  let campaign = createCampaign(); let session = createSession(1);
  draw(campaign, session, 'request-1', 0);
  ({ campaign, session } = JSON.parse(JSON.stringify({ campaign, session })));
  assert.equal(session.remaining, 0);
  assert.equal(session.history.length, 1);
  assert.equal(campaign.stock['gift-1'], 2);
  assert.throws(() => draw(campaign, session, 'request-2', 0), /attempts/);
  assert.equal(reminder(session), null);
});
test('reminder exists for paid session before the first visit and only with remaining attempts', () => {
  const session = createSession(2);
  assert.equal(reminder(session).remaining, 2);
  draw(createCampaign(), session, 'request-1', 0.9);
  assert.equal(reminder(session).remaining, 1);
});
test('invalid attempts and random values fail without consuming stock or attempts', () => {
  assert.throws(() => createSession(-1));
  assert.throws(() => createSession(1.5));
  const campaign = createCampaign(), session = createSession(1);
  assert.throws(() => draw(campaign, session, 'request-1', 1));
  assert.equal(session.remaining, 1);
  assert.equal(campaign.stock['gift-1'], 3);
});
