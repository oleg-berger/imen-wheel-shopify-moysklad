import { useEffect, useRef, useState } from 'preact/hooks';

import { spinDurationMs, spinLabels } from '../../../shared/wheel-layout.mjs';

const appUrl = 'https://direct-beauty-imen-wheel-test.bergersport99.workers.dev';
const modalId = 'imen-order-wheel';
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

export function isCampaignShop() {
  return shopify.shop.myshopifyDomain === 'direct-beauty-ol3u8zii.myshopify.com';
}

async function request(path, order, extra = {}, signal = undefined) {
  const token = await shopify.sessionToken.get();
  const response = await fetch(new URL('/api/' + path, appUrl).href, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...order, ...extra }),
    signal,
  });
  const data = await response.json();
  if (!response.ok) {
    const error = Error('Wheel request failed');
    throw Object.assign(error, { code: data.code, status: response.status });
  }
  if (data.mode === 'demo') throw Error('Campaign unavailable');
  return data;
}

function statusLabel(award) {
  switch (award.status) {
    case 'current': return 'В текущем заказе · 0 €';
    case 'cart': return 'Для следующей корзины';
    case 'issued': return 'Код готов';
    case 'redeemed': return award.kind === 'card' ? 'Код использован' : 'Получен в следующем заказе';
    case 'expired': return 'Срок истёк';
    default: return award.kind === 'gift' ? 'Выберите способ получения' : 'Код готовится';
  }
}

function awardName(award) {
  return [award.label, award.variantLabel].filter(Boolean).join(' · ');
}

function WheelImage({ sector = 0, turn = null, control = null, disabled = false, onSpin = undefined }) {
  // The URL contains only a public sector number. The Worker serves a cacheable wheel illustration.
  const url = new URL('/wheel.svg', appUrl);
  url.searchParams.set('v', '6');
  url.searchParams.set('sector', String(sector));
  if (turn) {
    url.searchParams.set('motion', 'spin');
    url.searchParams.set('from', String(turn.from));
    url.searchParams.set('play', String(turn.play));
  }
  return <s-stack alignItems="center">
    <s-box inlineSize="100%" maxInlineSize="520px" borderRadius="base" overflow="hidden">
      <s-stack gap="none">
        <s-image src={url.href} aspectRatio="600/510" alt="IMÉN Wheel of Fortune. Sixteen product and gift card sectors with a gold pointer at the top." />
        {control && <s-clickable inlineSize="100%" disabled={disabled} onClick={onSpin} accessibilityLabel={spinLabels[control]}>
          <s-image src={appUrl + '/wheel-control.svg?v=6&state=' + control} aspectRatio="600/90" alt={spinLabels[control]} />
        </s-clickable>}
      </s-stack>
    </s-box>
  </s-stack>;
}

function Invite({ remaining, children }) {
  return <s-box padding="base" background="subdued" borderRadius="base">
    <s-stack gap="base">
      <s-heading>IMÉN Wheel of Fortune</s-heading>
      <s-text>{remaining ? 'Ваш заказ участвует в розыгрыше. ' : ''}Осталось попыток: {remaining}</s-text>
      <s-button variant="primary" command="--show" commandFor={modalId}>
        {remaining ? 'Открыть колесо' : 'Посмотреть выигрыши'}
      </s-button>
      <s-modal id={modalId} heading="IMÉN Wheel of Fortune">
        {children}
      </s-modal>
    </s-stack>
  </s-box>;
}

export function Preview() {
  return <Invite remaining={2}>
    <s-stack gap="base">
      <WheelImage />
      <s-text>Одна попытка за каждые 50 € стоимости товаров после скидок.</s-text>
      <s-text>В редакторе показан пример. В оплаченном заказе здесь появится кнопка вращения.</s-text>
    </s-stack>
  </Invite>;
}

export function OrderWheel({ orderId, checkoutToken }) {
  const [game, setGame] = useState(null);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [action, setAction] = useState('');
  const [selected, setSelected] = useState('');
  const [turn, setTurn] = useState(null);
  const busy = useRef(false);
  const generation = useRef(0);
  const order = { orderId, checkoutToken };

  useEffect(() => {
    const controller = new AbortController();
    let cancelRetry = () => {};
    generation.current++;
    busy.current = false;
    setAction('');
    setTurn(null);
    setGame(null);
    setError('');
    async function load(attempt) {
      try {
        const next = await request('wheel-state', order, {}, controller.signal);
        if (controller.signal.aborted) return;
        if (!next.pending) {
          setGame(next);
          return;
        }
        if (attempt < 11) {
          const timer = setTimeout(() => load(attempt + 1), 1800);
          cancelRetry = () => clearTimeout(timer);
        } else setError('Оплата ещё не подтверждена. Проверьте заказ через минуту.');
      } catch {
        if (!controller.signal.aborted) setError('Не удалось загрузить попытки и выигрыши.');
      }
    }
    load(0);
    return () => { generation.current++; controller.abort(); cancelRetry(); };
  }, [orderId, checkoutToken, reload]);

  async function spin() {
    if (busy.current || !game?.remaining) return;
    busy.current = true;
    setAction('spin');
    setError('');
    // A retry (including another tab) submits the same key for this order's next draw.
    const currentGeneration = generation.current;
    const requestId = 'wheel-spin-' + (game.history.length + 1);
    try {
      const next = await request('wheel-spin', order, { requestId });
      if (generation.current !== currentGeneration) return;
      const drawn = next.history?.find(entry => entry.id === requestId);
      if (!drawn) throw Error('Missing draw');
      setTurn({ from: game.history.at(-1)?.sector ?? 0, to: drawn.sector, play: Date.now() });
      await delay(spinDurationMs + 300);
      if (generation.current !== currentGeneration) return;
      setGame(next);
      setTurn(null);
      setSelected(requestId);
    } catch (failure) {
      if (generation.current !== currentGeneration) return;
      if (failure instanceof Error && 'status' in failure && failure.status === 409) {
        try {
          const next = await request('wheel-state', order);
          if (generation.current !== currentGeneration) return;
          if (Array.isArray(next.history)) {
            setGame(next);
            if (!next.remaining) return;
          }
        } catch { /* Retry the same draw after the connection recovers. */ }
      }
      setError('Не удалось подтвердить результат. Повторите вращение для той же попытки.');
    } finally {
      if (generation.current === currentGeneration) {
        busy.current = false;
        setAction('');
      }
    }
  }

  async function claim(awardId, choice) {
    if (busy.current) return;
    busy.current = true;
    setAction(choice);
    setError('');
    try {
      const result = await request('wheel-claim', order, { awardId, choice });
      const next = Array.isArray(result.history) ? result : await request('wheel-state', order);
      if (!Array.isArray(next.history)) throw Error('Missing award');
      setGame(next);
    } catch (failure) {
      // A claim can be committed even when the response is lost.
      try {
        const next = await request('wheel-state', order);
        const saved = next.history?.find(award => award.id === awardId);
        if (saved) setGame(next);
        if (saved && ['current', 'cart', 'issued', 'redeemed', 'expired'].includes(saved.status)) return;
      } catch { /* Keep the last confirmed state and let the buyer retry. */ }
      if (failure instanceof Error && 'code' in failure && failure.code === 'FULFILLMENT_STARTED') {
        setError('Сборка заказа уже началась. Вы можете сохранить подарок для следующей корзины.');
      } else {
        setError('Не удалось подтвердить выдачу. Повторите запрос для этого выигрыша.');
      }
    } finally {
      busy.current = false;
      setAction('');
    }
  }

  if (!game) return <s-stack gap="base" accessibilityRole="status">
    <s-text>{error || 'Проверяем оплату и доступные попытки…'}</s-text>
    {error && <s-button onClick={() => setReload(value => value + 1)}>Проверить ещё раз</s-button>}
  </s-stack>;
  const history = game.history ?? [];
  if (!game.remaining && !history.length) return null;
  const last = history[history.length - 1];
  const award = history.find(entry => entry.id === selected) ?? last;
  return <Invite remaining={game.remaining}>
    <s-stack gap="base">
      <WheelImage sector={turn?.to ?? last?.sector ?? 0} turn={turn}
        control={game.remaining > 0 ? (action === 'spin' ? 'spinning' : history.length ? 'again' : 'first') : null}
        disabled={Boolean(action)} onSpin={spin} />
      <s-stack accessibilityRole="status" gap="small">
        <s-text>Осталось попыток: {game.remaining}</s-text>
        {game.remaining > 0 && <s-text>Прокрутки доступны до 7 января 2027 года включительно по времени магазина.</s-text>}
        {last && action !== 'spin' && <s-text type="strong">Вы выиграли! {awardName(last)}</s-text>}
      </s-stack>
      {error && <s-stack accessibilityRole="alert"><s-text>{error}</s-text></s-stack>}
      {award && action !== 'spin' && <s-stack gap="base">
        <s-heading>Ваши выигрыши</s-heading>
        {history.length > 1 && <s-select label="Выберите выигрыш" value={award.id}
          disabled={Boolean(action)} onChange={event => {
            const select = event.currentTarget;
            if (select && 'value' in select && typeof select.value === 'string') setSelected(select.value);
            setError('');
          }}>
          {history.map((entry, index) => <s-option key={entry.id} value={entry.id}>
            {index + 1}. {awardName(entry)} · {statusLabel(entry)}
          </s-option>)}
        </s-select>}
        <Award award={award} action={action} onClaim={choice => claim(award.id, choice)} />
      </s-stack>}
      {game.prizes?.length > 0 && <s-details>
        <s-summary>Призы в 16 секторах</s-summary>
        <s-ordered-list>
          {game.prizes.map(prize => <s-list-item key={prize.id}>{prize.label}{prize.remaining === 0 ? ' · закончился' : ''}</s-list-item>)}
        </s-ordered-list>
      </s-details>}
    </s-stack>
  </Invite>;
}

function Award({ award, action, onClaim }) {
  const busy = Boolean(action);
  const giftDeadline = award.kind === 'gift' && award.expiresAt && new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short',
  }).format(new Date(award.expiresAt));
  return <s-box padding="base" border="base" borderRadius="base">
    <s-stack gap="base">
      <s-heading>{awardName(award)}</s-heading>
      {award.kind === 'card' && <s-text>Код действует на товары в одном заказе в евро. Неиспользованный остаток сгорает. Доставка оплачивается отдельно.</s-text>}
      {giftDeadline && ['won', 'cart'].includes(award.status) && <s-text>Получите подарок до {giftDeadline}.</s-text>}
      {award.status === 'expired' && <s-text>Срок получения подарка истёк.</s-text>}
      {award.status === 'redeemed' && <s-text>{award.kind === 'card' ? 'Код использован в следующем заказе.' : 'Подарок получен в следующем заказе.'}</s-text>}
      {award.status === 'current' && <s-text>Подарок добавлен в этот заказ за 0 €.</s-text>}
      {award.status === 'cart' && <s-stack gap="small">
        <s-text>Подарок сохранён для следующей корзины. Получите его в течение 30 дней с момента выигрыша.</s-text>
        {award.code && <s-text>Код подарка: {award.code}</s-text>}
        {award.cartUrl && <s-link href={award.cartUrl}>Открыть корзину с подарком</s-link>}
      </s-stack>}
      {award.status === 'issued' && <s-text type="strong">Ваш код: {award.code}</s-text>}
      {award.kind === 'card' && award.status === 'won' &&
        <s-button disabled={busy} loading={action === 'card'} onClick={() => onClaim('card')}>Получить код</s-button>}
      {award.kind === 'gift' && award.status === 'won' && <s-stack gap="base">
        <s-text>{award.currentUnavailable
          ? 'Этот заказ уже нельзя изменить. Вы можете сохранить подарок для следующей корзины на 30 дней с момента выигрыша.'
          : 'Добавьте подарок в оплаченный заказ за 0 € или сохраните его для следующей корзины на 30 дней с момента выигрыша.'}</s-text>
        <s-button disabled={busy || award.currentUnavailable} loading={action === 'current'} onClick={() => onClaim('current')}>Добавить подарок в текущий заказ за 0 €</s-button>
        <s-button disabled={busy} href={award.cartUrl}>Оставить в корзине для следующего заказа</s-button>
      </s-stack>}
    </s-stack>
  </s-box>;
}
