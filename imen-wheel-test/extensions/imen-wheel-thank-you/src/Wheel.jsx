import { useEffect, useRef, useState } from 'preact/hooks';

import { showcaseReadyMs, wheelOrder } from '../../../shared/wheel-layout.mjs';

const appUrl = 'https://direct-beauty-imen-wheel-test.bergersport99.workers.dev';
const modalId = 'imen-order-wheel';
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

export function t(key, values = {}) {
  return String(shopify.i18n.translate(key, values));
}

function language() {
  return shopify.localization.extensionLanguage.value.isoCode;
}

function controlImage(state) {
  const url = new URL('/wheel-control.svg', appUrl);
  url.searchParams.set('v', 'gemini-l10n5');
  url.searchParams.set('lang', language());
  url.searchParams.set('state', state);
  return url.href;
}

function prizeName(sector) {
  return t('prize' + sector);
}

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
    case 'current': return t('current');
    case 'cart': return t('cart');
    case 'issued': return t('issued');
    case 'redeemed': return award.kind === 'card' ? t('codeRedeemed') : t('giftRedeemed');
    case 'expired': return t('expired');
    default: return award.kind === 'gift' ? t('chooseClaim') : t('preparing');
  }
}

function awardName(award) {
  return [prizeName(award.sector), award.variantLabel].filter(Boolean).join(' · ');
}

function WheelImage({ sector = 0, turn = null, won = false, control = null, disabled = false, onSpin = undefined }) {
  // Keep the same image mounted through the spin, confetti and prize reveal.
  const url = new URL('/wheel.svg', appUrl);
  url.searchParams.set('v', 'gemini-l10n5');
  url.searchParams.set('lang', language());
  url.searchParams.set('sector', String(sector));
  if (turn) {
    url.searchParams.set('motion', 'reveal');
    url.searchParams.set('from', String(turn.from));
    url.searchParams.set('play', String(turn.play));
  } else if (won) {
    url.searchParams.set('motion', 'won');
  }
  const face = <s-image src={url.href} loading="eager" aspectRatio="600/510" alt={t('wheelAlt')} />;
  return <s-stack alignItems="center">
    <s-box inlineSize="100%" maxInlineSize="610px" borderRadius="base" overflow="hidden">
      <s-stack gap="none">
        {control && !disabled && !turn ? <s-clickable inlineSize="100%" onClick={onSpin} accessibilityLabel={t('first')}>
          {face}
        </s-clickable> : face}
        {control && <s-clickable inlineSize="100%" disabled={disabled} onClick={onSpin} accessibilityLabel={t(control)}>
          <s-image src={controlImage(control)} aspectRatio="630/48" alt={t(control)} />
        </s-clickable>}
      </s-stack>
    </s-box>
  </s-stack>;
}

function Invite({ remaining, children }) {
  return <s-box padding="base" background="subdued" borderRadius="base">
    <s-stack gap="base">
      <s-image src={controlImage('invite')} aspectRatio="620/186" alt={[t('campaign'), t('eligible'), t('pitch')].join(' ')} />
      <s-text>{t('remaining', {number: remaining})}</s-text>
      <s-button variant="primary" command="--show" commandFor={modalId}>
        {remaining ? t('open') : t('view')}
      </s-button>
      <s-modal id={modalId} heading={t('wheel')} size="large">
        <s-stack alignItems="center"><s-box inlineSize="100%" maxInlineSize="630px">{children}</s-box></s-stack>
      </s-modal>
    </s-stack>
  </s-box>;
}

/** @param {{history: {sector: number}[], prizes?: {sector: number, remaining: number, shippingRestricted?: boolean}[]}} props */
function PrizeList({ history, prizes = undefined }) {
  return <s-details>
    <s-summary>{t('allPrizes')}</s-summary>
    <s-query-container>
      <s-grid gridTemplateColumns="@container (inline-size > 440px) 1fr 1fr, 1fr" gap="small">
        {wheelOrder.map(sector => {
          const won = history.some(entry => entry.sector === sector);
          const prize = prizes?.find(item => item.sector === sector);
          return <s-stack key={sector} gap="none">
            <s-image src={controlImage('tile-' + sector)}
              aspectRatio="266/65" alt={prizeName(sector)} />
            {won && <s-text>✓ {t('wonByYou')}</s-text>}
            {prize?.shippingRestricted ? <s-text>{t('shippingRestricted')}</s-text>
              : prize?.remaining === 0 && <s-text>{t('outOfStock')}</s-text>}
          </s-stack>;
        })}
      </s-grid>
    </s-query-container>
  </s-details>;
}

export function Preview() {
  const [turn, setTurn] = useState(null);
  const [history, setHistory] = useState([]);
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  const last = history[history.length - 1];
  const spinning = Boolean(turn && !turn.finished);
  function spin() {
    if (timer.current !== null) return;
    const sector = wheelOrder[Math.floor(Math.random() * wheelOrder.length)];
    setTurn({from: last?.sector ?? 0, to: sector, play: Date.now()});
    timer.current = setTimeout(() => {
      timer.current = null;
      setHistory(previous => [...previous, {sector}]);
      setTurn(current => ({...current, finished: true}));
    }, showcaseReadyMs + 300);
  }
  return <Invite remaining="∞">
    <s-stack gap="base">
      <WheelImage sector={turn?.to ?? last?.sector ?? 0} turn={turn} won={Boolean(last)} onSpin={spin}
        control={spinning ? 'spinning' : last ? 'again' : 'first'} disabled={spinning} />
      {turn?.finished && <s-button onClick={() => setTurn(null)}>{t('back')}</s-button>}
      {last && !spinning && <s-stack accessibilityRole="status">
        <s-text>{t('previewPrize', {prize: prizeName(last.sector)})}</s-text>
      </s-stack>}
      <PrizeList history={history} />
      <s-text>{t('preview')}</s-text>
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
        } else setError('pending');
      } catch {
        if (!controller.signal.aborted) setError('loadError');
      }
    }
    load(0);
    return () => { generation.current++; controller.abort(); cancelRetry(); };
  }, [orderId, checkoutToken, reload]);

  async function spin() {
    if (busy.current || !game?.remaining) return;
    busy.current = true;
    setAction('spin');
    setTurn(null);
    setError('');
    // A retry (including another tab) submits the same key for this order's next draw.
    const currentGeneration = generation.current;
    const requestId = 'wheel-spin-' + (game.history.length + 1);
    try {
      const next = await request('wheel-spin', order, { requestId });
      if (generation.current !== currentGeneration) return;
      const drawn = next.history?.find(entry => entry.id === requestId);
      if (!drawn) throw Error('Missing draw');
      setTurn({ id: requestId, from: game.history.at(-1)?.sector ?? 0, to: drawn.sector, play: Date.now() });
      await delay(showcaseReadyMs + 300);
      if (generation.current !== currentGeneration) return;
      setGame(next);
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
      setError('spinError');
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
        setError('fulfillmentError');
      } else {
        setError('claimError');
      }
    } finally {
      busy.current = false;
      setAction('');
    }
  }

  if (!game) return <s-stack gap="base" accessibilityRole="status">
    <s-text>{t(error || 'checking')}</s-text>
    {error && <s-button onClick={() => setReload(value => value + 1)}>{t('retry')}</s-button>}
  </s-stack>;
  const history = game.history ?? [];
  if (!game.remaining && !history.length) return null;
  const last = history[history.length - 1];
  const award = history.find(entry => entry.id === selected) ?? last;
  const featured = award && turn?.id === award.id && action !== 'spin';
  const spinControl = action === 'spin' ? 'spinning' : history.length ? 'again' : 'first';
  return <Invite remaining={game.remaining}>
    <s-stack gap="base">
      <WheelImage sector={turn?.to ?? last?.sector ?? 0} turn={turn} won={Boolean(last)}
        control={game.remaining > 0 && !featured ? spinControl : null}
        disabled={Boolean(action)} onSpin={spin} />
      {featured && <s-stack gap="base">
        <Award award={award} action={action} onClaim={choice => claim(award.id, choice)} showImage={false} />
        {game.remaining > 0 && <s-button disabled={Boolean(action)} onClick={spin}>{t('again')}</s-button>}
        <s-button disabled={Boolean(action)} onClick={() => setTurn(null)}>{t('back')}</s-button>
      </s-stack>}
      <PrizeList history={history} prizes={game.prizes} />
      <s-stack accessibilityRole="status" gap="small">
        <s-text>{t('remaining', {number: game.remaining})}</s-text>
        {game.remaining > 0 && <s-text>{t('spinDeadline')}</s-text>}
        {last && action !== 'spin' && <s-text type="strong">{t('youWon', {prize: awardName(last)})}</s-text>}
      </s-stack>
      {error && <s-stack accessibilityRole="alert"><s-text>{t(error)}</s-text></s-stack>}
      {award && !featured && action !== 'spin' && <s-stack gap="base">
        <s-heading>{t('yourPrizes')}</s-heading>
        {history.length > 1 && <s-select label={t('choosePrize')} value={award.id}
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

    </s-stack>
  </Invite>;
}

function Award({ award, action, onClaim, showImage = true }) {
  const busy = Boolean(action);
  const giftDeadline = award.kind === 'gift' && award.expiresAt && shopify.i18n.formatDate(new Date(award.expiresAt), {
    day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short',
  });
  return <s-box padding="base" border="base" borderRadius="base">
    <s-stack gap="base">
      {showImage && <s-image src={controlImage('award-' + award.sector)} aspectRatio="380/278" alt={t('yourPrize', {prize: awardName(award)})} />}
      {award.variantLabel && <s-text type="strong">{award.variantLabel}</s-text>}
      {award.kind === 'card' && <s-text>{t('cardTerms')}</s-text>}
      {giftDeadline && ['won', 'cart'].includes(award.status) && <s-text>{t('claimBy', {date: giftDeadline})}</s-text>}
      {award.status === 'expired' && <s-text>{t('claimEnded')}</s-text>}
      {award.status === 'redeemed' && <s-text>{statusLabel(award)}</s-text>}
      {award.status === 'current' && <s-text>{t('giftAdded')}</s-text>}
      {award.status === 'cart' && <s-stack gap="small">
        <s-text>{t('saved')}</s-text>
        {award.code && <s-text>{t('giftCode', {code: award.code})}</s-text>}
        {award.cartUrl && <s-link href={award.cartUrl}>{t('openCart')}</s-link>}
      </s-stack>}
      {award.status === 'issued' && <s-text type="strong">{t('code', {code: award.code})}</s-text>}
      {award.kind === 'card' && award.status === 'won' &&
        <s-button disabled={busy} loading={action === 'card'} onClick={() => onClaim('card')}>{t('getCode')}</s-button>}
      {award.kind === 'gift' && award.status === 'won' && <s-stack gap="base">
        <s-text>{award.currentUnavailable
          ? t('cannotAdd')
          : t('howToClaim')}</s-text>
        <s-button disabled={busy || award.currentUnavailable} loading={action === 'current'} onClick={() => onClaim('current')}>{t('add')}</s-button>
        <s-button disabled={busy} href={award.cartUrl}>{t('save')}</s-button>
      </s-stack>}
    </s-stack>
  </s-box>;
}
