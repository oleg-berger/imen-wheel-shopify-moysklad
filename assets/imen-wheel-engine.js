// Temporary demonstration catalog. Discount allocation is not a final campaign rule.
const giftNames = ['Набор Cat Eye', 'Гель-лак · Молочный', 'Гель-лак · Бордо', 'Гель-лак · Розовый кварц', 'База для маникюра', 'Топ для маникюра', 'Масло для кутикулы', 'Набор пилок'];
const giftChances = [3, 4, 5, 5, 6, 6, 5, 6];
const giftLimits = [3, 10, 10, 10, 8, 8, 15, 20];
const discountChances = [12, 10, 9, 8, 7, 6, 5, 3];
const discountValues = [5, 7, 10, 12, 15, 17, 20, 25];
export const catalog = giftNames.flatMap((name, index) => [
  { id: `gift-${index + 1}`, kind: 'gift', name, chance: giftChances[index], limit: giftLimits[index], label: `П${index + 1}` },
  { id: `discount-${index + 1}`, kind: 'discount', name: `Скидка ${discountValues[index]}%`, chance: discountChances[index], percent: discountValues[index], label: `−${discountValues[index]}%` },
]);
export function createCampaign() {
  return { version: 2, stock: Object.fromEntries(catalog.filter(p => p.kind === 'gift').map(p => [p.id, p.limit])) };
}
export function createSession(attempts) {
  if (!Number.isSafeInteger(attempts) || attempts < 0) throw Error('Invalid attempts');
  return { version: 2, remaining: attempts, history: [], createdAt: new Date().toISOString() };
}
export function probabilities(campaign) {
  const prizes = catalog.map(p => ({ ...p, chance: p.kind === 'gift' && campaign.stock[p.id] <= 0 ? 0 : p.chance }));
  const discounts = prizes.filter(p => p.kind === 'discount');
  // Demo policy: give whole percentage points to discounts 1..8 in order, restarting per gift.
  for (const gift of catalog.filter(p => p.kind === 'gift' && campaign.stock[p.id] <= 0)) {
    for (let point = 0; point < gift.chance; point++) discounts[point % discounts.length].chance += 1;
  }
  return prizes;
}
export function draw(campaign, session, requestId, random = Math.random()) {
  if (typeof requestId !== 'string' || !requestId || requestId.length > 128) throw Error('Invalid request id');
  const previous = session.history.find(result => result.id === requestId);
  if (previous) return previous;
  if (!Number.isFinite(random) || random < 0 || random >= 1) throw Error('Invalid random');
  if (session.remaining <= 0) throw Error('No attempts remaining');
  let cumulative = 0;
  const prize = probabilities(campaign).find(p => { cumulative += p.chance; return random * 100 < cumulative; });
  if (!prize) throw Error('Invalid probabilities');
  if (prize.kind === 'gift') campaign.stock[prize.id] -= 1;
  const receipt = {
    id: requestId, prize, sector: catalog.findIndex(p => p.id === prize.id),
    createdAt: new Date().toISOString(), mode: 'demo',
    ...(prize.kind === 'gift' ? { unitPrice: 0, quantity: 1, delivery: 'demo-order' } : { code: `DEMO-${prize.percent}-${session.history.length + 1}`, delivery: 'demo-code' }),
  };
  session.remaining -= 1;
  session.history.push(receipt);
  return receipt;
}
export function reminder(session) {
  return session?.remaining > 0 ? { remaining: session.remaining, subject: 'Ваши попытки в колесе фортуны IMEN ждут вас' } : null;
}
