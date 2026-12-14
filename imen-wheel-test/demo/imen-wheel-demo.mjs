import { catalog, createCampaign, createSession, probabilities, draw, reminder } from '../../assets/imen-wheel-engine.js';
import { wheelFaceSvg, wheelScene } from '../wheel-svg.mjs';
import { spinLabels } from '../shared/wheel-layout.mjs';
import photos from '../wheel-photos.json' with {type: 'json'};

const giftArt = {
  'gift-1': [['CAT EYE', 'SET'], '6961136671622'],
  'gift-2': [['MILKY', 'GEL POLISH']],
  'gift-3': [['BURGUNDY', 'GEL POLISH']],
  'gift-4': [['ROSE', 'QUARTZ']],
  'gift-5': [['RUBBER', 'BASE'], '6961136655349'],
  'gift-6': [['TOP', 'SHINE'], '6961136578143'],
  'gift-7': [['CUTICLE', 'OIL']],
  'gift-8': [['NAIL FILE', 'SET'], '6961136649317'],
};

function mount(root) {
  if (root.dataset.ready) return;
  root.dataset.ready = 'true';
  const find = key => root.querySelector(`[data-${key}]`);
  const key = 'imen-wheel-demo-v2';
  let state = { campaign: createCampaign(), session: null, inbox: false };
  let spinning = false, rotation = 0, announceFrame;
  const amount = find('amount');
  const announce = message => {
    cancelAnimationFrame(announceFrame);
    find('status').textContent = '';
    announceFrame = requestAnimationFrame(() => { find('status').textContent = message; });
  };
  function read() {
    const value = localStorage.getItem(key);
    if (!value) return;
    const saved = JSON.parse(value);
    if (saved.campaign?.version !== 2 || !saved.campaign.stock || (saved.session && (saved.session.version !== 2 || !Array.isArray(saved.session.history)))) throw Error('Invalid saved demo');
    state = saved;
  }
  function save() { localStorage.setItem(key, JSON.stringify(state)); }
  async function transaction(action, restore = true) {
    const run = () => {
      const previous = structuredClone(state);
      try { if (restore) read(); action(); save(); render(); return true; }
      catch { state = previous; render(); announce('Не удалось сохранить демо. Разрешите хранение данных в браузере и повторите.'); return false; }
    };
    return navigator.locks ? navigator.locks.request(key, run) : run();
  }
  const attempts = () => {
    const cents = Math.round(Number(amount.value) * 100);
    return Number.isSafeInteger(cents) && cents >= 0 && cents <= 5000000 ? Math.floor(cents / 5000) : 0;
  };
  function estimate() { find('estimate').textContent = `Попыток после оплаты: ${attempts()}. Первая попытка — от 50 €.`; }
  const sectors = catalog.map(prize => {
    if (prize.kind === 'discount') return {lines: ['DISCOUNT', prize.label], voucher: prize.label, title: prize.label + ' discount'};
    const [lines, sku] = giftArt[prize.id];
    return {lines, photo: photos[sku], title: lines.join(' ')};
  });
  root.style.setProperty('--wheel-scene', `url("${wheelScene}")`);
  find('disc').innerHTML = wheelFaceSvg(sectors, sectors.map((_, index) => index));
  const rotor = find('disc').querySelector('.wheel');
  function restoreAngle(session) {
    rotation = (360 - (session?.history.at(-1)?.sector ?? 0) * 22.5) % 360;
    rotor.classList.remove('is-spinning');
    rotor.style.transform = `rotate(${rotation}deg)`;
  }
  function render() {
    const session = state.session;
    rotor.ownerSVGElement.classList.toggle('is-turning', spinning);
    find('preview').hidden = Boolean(session);
    find('game').hidden = !session || state.inbox;
    find('inbox').hidden = !session || !state.inbox;
    find('spin').hidden = !session || state.inbox;
    find('spin').disabled = spinning || !session?.remaining;
    find('spin').textContent = spinning ? spinLabels.spinning : session?.remaining === 0 ? 'No spins left' : session?.history.length ? spinLabels.again : spinLabels.first;
    find('close').disabled = spinning;
    find('exhaust').disabled = spinning || state.campaign.stock['gift-1'] === 0;
    find('reset').disabled = spinning;
    find('attempts').textContent = `Попыток: ${session?.remaining ?? 0}`;
    find('order-list').replaceChildren(); find('discount-list').replaceChildren();
    const history = session?.history ?? [];
    for (const receipt of history) {
      const row = document.createElement('li'); const detail = document.createElement('span');
      row.textContent = receipt.prize.name;
      detail.textContent = receipt.prize.kind === 'gift' ? '1 шт. · 0,00 € · демо' : receipt.code;
      row.append(detail); find(receipt.prize.kind === 'gift' ? 'order-list' : 'discount-list').append(row);
    }
    find('order-count').textContent = history.filter(r => r.prize.kind === 'gift').length;
    find('discount-count').textContent = history.filter(r => r.prize.kind === 'discount').length;
    const last = history.at(-1);
    find('result').hidden = !last || spinning;
    if (last) {
      find('prize').textContent = last.prize.name;
      find('delivery').textContent = last.prize.kind === 'gift' ? 'Автоматически добавлен в демо-заказ за 0,00 €.' : `Тестовый промокод ${last.code}. Условия скидок утвердим позже.`;
    }
    const mail = reminder(session);
    find('mail-subject').textContent = mail?.subject ?? 'Все попытки уже использованы';
    find('mail-body').textContent = mail ? `Спасибо за заказ! У вас осталось попыток: ${mail.remaining}. Вернитесь к колесу — закрытие страницы не отменяет ваше участие.` : 'Напоминание не требуется. История выигрышей сохранена.';
    find('pool').replaceChildren();
    const pool = probabilities(state.campaign);
    for (const prize of pool) {
      const row = document.createElement('tr'); row.dataset.prizeId = prize.id;
      for (const value of [`${prize.label} · ${prize.name}`, `${prize.chance}%`, prize.kind === 'gift' ? `${state.campaign.stock[prize.id]} / ${prize.limit}${prize.chance === 0 ? ' · Разобран' : ''}` : 'Без лимита']) {
        const cell = document.createElement('td'); cell.textContent = value; row.append(cell);
      }
      if (!prize.chance) row.className = 'imen-wheel__sold-out';
      find('pool').append(row);
    }
    find('total').textContent = `Всего ${pool.reduce((sum, p) => sum + p.chance, 0)}%`;
  }
  find('form').addEventListener('submit', async event => {
    event.preventDefault();
    if (!attempts()) { announce('Для участия нужна сумма от 50 €.'); return; }
    const ok = await transaction(() => { if (!state.session) state.session = createSession(attempts()); });
    if (ok) announce('Демо-заказ оплачен. Попытки сохранены, можно закрыть страницу и вернуться.');
  });
  find('spin').addEventListener('click', async () => {
    if (spinning) return;
    spinning = true; render();
    let receipt;
    const ok = await transaction(() => { receipt = draw(state.campaign, state.session, crypto.randomUUID()); });
    if (!ok) { spinning = false; render(); return; }
    const target = (360 - receipt.sector * 22.5) % 360;
    rotation += 1440 + (target - rotation % 360 + 360) % 360;
    rotor.classList.add('is-spinning');
    rotor.style.transform = `rotate(${rotation}deg)`;
    announce('Колесо крутится…');
    window.setTimeout(() => { spinning = false; render(); announce(`Вы выиграли: ${receipt.prize.name}. Результат сохранён.`); }, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 2390);
  });
  find('close').addEventListener('click', async () => { const ok = await transaction(() => { state.inbox = true; }); if (ok) announce('Страница закрыта. Ниже — пример письма со ссылкой на сохранённую игру.'); });
  find('return').addEventListener('click', async () => { const ok = await transaction(() => { state.inbox = false; }); if (ok) announce('Вы вернулись к сохранённой игре.'); });
  find('exhaust').addEventListener('click', async () => {
    const ok = await transaction(() => { state.campaign.stock['gift-1'] = 0; });
    if (ok) announce('Cat Eye: остаток 0, шанс 0%. Первые три скидки получили по 1 процентному пункту. Сектор П1 остался на колесе.');
  });
  find('reset').addEventListener('click', async () => {
    const ok = await transaction(() => { state = { campaign: createCampaign(), session: null, inbox: false }; }, false);
    if (ok) { restoreAngle(null); announce('Демонстрация сброшена. Остатки восстановлены.'); }
  });
  amount.addEventListener('input', estimate);
  window.addEventListener('storage', event => { if (event.key === key && !spinning) { try { read(); restoreAngle(state.session); render(); } catch { announce('Не удалось восстановить демо.'); } } });
  try { read(); } catch { announce('Сохранённая игра недоступна. При необходимости сбросьте демо.'); }
  restoreAngle(state.session); estimate(); render();
}
document.querySelectorAll('[data-imen-wheel]').forEach(mount);
document.addEventListener('shopify:section:load', event => { event.target.querySelectorAll('[data-imen-wheel]').forEach(mount); });
