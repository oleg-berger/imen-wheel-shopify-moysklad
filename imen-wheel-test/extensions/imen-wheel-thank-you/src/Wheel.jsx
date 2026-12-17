import { useEffect, useRef, useState } from 'preact/hooks';

import { showcaseReadyMs, wheelOrder } from '../../../shared/wheel-layout.mjs';
import { prizeName } from '../../../worker/locales.mjs';
import { appUrl, availability, awardStatus, canSpin, orderLanguage, requestWheel, wheelImage, wheelSession } from './order-wheel.mjs';

const modalId = 'imen-order-wheel';

export function isCampaignShop() {
  return shopify.shop.myshopifyDomain === 'direct-beauty-ol3u8zii.myshopify.com';
}

// Before the order is available Shopify supplies the visitor's extension locale.
export function t(key) {
  return String(shopify.i18n.translate(key));
}

function language() {
  return shopify.localization.extensionLanguage.value.isoCode;
}

function controlImage(state, lang) {
  const url = new URL('/wheel-control.svg', appUrl);
  url.searchParams.set('v', 'winter-26');
  url.searchParams.set('lang', lang);
  url.searchParams.set('state', state);
  return url.href;
}

function WheelImage({ ui, sector, turn, won, control, disabled, onSpin }) {
  const {lang, t} = ui;
  // Keep this image mounted through the spin, confetti and prize reveal.
  const face = <s-image src={wheelImage(lang, sector, turn, won)} loading="eager" aspectRatio="600/510" alt={t('wheelAlt')} />;
  return <s-stack alignItems="center">
    <s-box inlineSize="100%" maxInlineSize="610px" borderRadius="base" overflow="hidden">
      <s-stack gap="none">
        {control && !disabled && !turn ? <s-clickable inlineSize="100%" onClick={onSpin} accessibilityLabel={t(control)}>
          {face}
        </s-clickable> : face}
        {control && <s-clickable inlineSize="100%" disabled={disabled} onClick={onSpin} accessibilityLabel={t(control)}>
          <s-image src={controlImage(control, lang)} aspectRatio="630/48" alt={t(control)} />
        </s-clickable>}
      </s-stack>
    </s-box>
  </s-stack>;
}

function Invite({ ui, remaining, playable, notice = '', onShow = undefined, children }) {
  const {lang, dir, t} = ui;
  return <s-box padding="base" background="subdued" borderRadius="base">
    <s-stack gap="base">
      {playable
        ? <s-image src={controlImage('invite', lang)} aspectRatio="620/186" alt={[t('campaign'), t('eligible'), t('pitch')].join(' ')} />
        : <s-heading>{t('campaign')}</s-heading>}
      <s-text lang={lang} dir={dir}>{t('remaining', {number: remaining})}</s-text>
      {notice && <s-paragraph lang={lang} dir={dir}>{t(notice)}</s-paragraph>}
      <s-button variant="primary" command="--show" commandFor={modalId}>
        {t(playable ? 'open' : 'view')}
      </s-button>
      <s-modal id={modalId} heading={t('wheel')} size="large" onShow={onShow}>
        <s-stack alignItems="center"><s-box inlineSize="100%" maxInlineSize="630px">{children}</s-box></s-stack>
      </s-modal>
    </s-stack>
  </s-box>;
}

function PrizeList({ ui, history, prizes = undefined }) {
  const {lang, dir, t} = ui;
  return <s-details>
    <s-summary>{t('allPrizes')}</s-summary>
    <s-query-container>
      <s-grid gridTemplateColumns="@container (inline-size > 440px) 1fr 1fr, 1fr" gap="small">
        {wheelOrder.map(sector => {
          const won = history.some(entry => entry.sector === sector);
          const reason = availability(prizes?.find(item => item.sector === sector));
          return <s-stack key={sector} gap="none">
            <s-image src={controlImage('tile-' + sector, lang)}
              aspectRatio="266/65" alt={prizeName({sector}, lang)} />
            {won && <s-text lang={lang} dir={dir}>✓ {t('wonByYou')}</s-text>}
            {reason && <s-text lang={lang} dir={dir}>{t(reason)}</s-text>}
          </s-stack>;
        })}
      </s-grid>
    </s-query-container>
  </s-details>;
}

export function Preview() {
  const ui = orderLanguage(language(), 'en');
  const {lang, dir, t} = ui;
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
  return <Invite ui={ui} remaining="∞" playable>
    <s-stack gap="base">
      <WheelImage ui={ui} sector={turn?.to ?? last?.sector ?? 0} turn={turn} won={Boolean(last)} onSpin={spin}
        control={spinning ? 'spinning' : last ? 'again' : 'first'} disabled={spinning} />
      {turn?.finished && <s-button onClick={() => setTurn(null)}>{t('back')}</s-button>}
      {last && !spinning && <s-stack accessibilityRole="status">
        <s-text lang={lang} dir={dir}>{t('previewPrize', {prize: prizeName(last, lang)})}</s-text>
      </s-stack>}
      <PrizeList ui={ui} history={history} />
      <s-text lang={lang} dir={dir}>{t('preview')}</s-text>
    </s-stack>
  </Invite>;
}

export function OrderWheel({ orderId, checkoutToken }) {
  const [view, setView] = useState({game: null, turn: null, action: '', error: '', pending: false});
  const session = useRef(null);

  useEffect(() => {
    const order = {orderId, checkoutToken};
    const current = wheelSession(
      (id, signal) => requestWheel(order, () => shopify.sessionToken.get(), id, signal),
      setView,
    );
    session.current = current;
    current.refresh();
    return () => current.stop();
  }, [orderId, checkoutToken]);

  const {game, pending, turn, action, error} = view;
  const ui = orderLanguage(game?.language, language());
  const {lang, dir, t} = ui;
  const busy = Boolean(action);
  const refresh = () => session.current.refresh();
  if (!game) return <s-stack gap="base" accessibilityRole="status">
    <s-text lang={lang} dir={dir}>{t(error || (pending ? 'pending' : 'checking'))}</s-text>
    {(error || pending) && <s-button disabled={busy} onClick={refresh}>{t('retry')}</s-button>}
  </s-stack>;

  const {remaining, history = [], prizes} = game;
  if (!remaining && !history.length) return null;
  const last = history[history.length - 1];
  const playable = !pending && canSpin(game);
  const control = action === 'spin' ? 'spinning' : history.length ? 'again' : 'first';
  const notice = pending ? 'pending' : game.conflict ? 'conflict' : game.automatic && remaining ? 'automatic' : '';
  return <Invite ui={ui} remaining={remaining} playable={playable} notice={notice} onShow={refresh}>
    <s-stack gap="base">
      <WheelImage ui={ui} sector={turn?.to ?? last?.sector ?? 0} turn={turn} won={Boolean(last)}
        control={playable ? control : null} disabled={busy} onSpin={() => session.current.spin()} />
      <s-stack accessibilityRole="status" gap="small">
        <s-text lang={lang} dir={dir}>{t('remaining', {number: remaining})}</s-text>
        {notice && <s-paragraph lang={lang} dir={dir}>{t(notice)}</s-paragraph>}
      </s-stack>
      {turn && action !== 'spin' &&
        <s-button disabled={busy} onClick={() => session.current.back()}>{t('back')}</s-button>}
      {error && <s-stack accessibilityRole="alert">
        <s-text lang={lang} dir={dir}>{t(error)}</s-text>
      </s-stack>}
      {(error || game.conflict || history.some(a => a.status === 'failed')) &&
        <s-button disabled={busy} onClick={refresh}>{t('retry')}</s-button>}
      {last && <s-stack gap="small">
        <s-heading>{t('yourPrizes')}</s-heading>
        {history.slice().reverse().map((award, i) =>
          <Award key={award.id} ui={ui} award={award} number={history.length - i} />)}
      </s-stack>}
      <PrizeList ui={ui} history={history} prizes={prizes} />
    </s-stack>
  </Invite>;
}

function Award({ ui, award, number }) {
  const {lang, dir, t} = ui;
  const status = awardStatus(award);
  return <s-box padding="base" border="base" borderRadius="base">
    <s-stack gap="small">
      <s-text lang={lang} dir={dir} type="strong">{number}. {prizeName(award, lang)}</s-text>
      {award.mode === 'auto' && <s-text lang={lang} dir={dir} color="subdued">{t('auto')}</s-text>}
      <s-stack accessibilityRole="status">
        <s-text lang={lang} dir={dir}>{t(status)}</s-text>
      </s-stack>
      {status === 'issued' && <Code ui={ui} award={award} />}
    </s-stack>
  </s-box>;
}

function Code({ ui, award }) {
  const {lang, dir, t} = ui;
  const [feedback, setFeedback] = useState('');
  const expiry = new Intl.DateTimeFormat(lang, {dateStyle: 'long', timeStyle: 'short', timeZone: 'UTC'}).format(award.expiresAt);
  const clipboard = 'code-' + award.id;
  return <s-stack gap="small">
    <s-text dir="ltr" type="strong">{award.code}</s-text>
    <s-paragraph lang={lang} dir={dir}>{t('expires', {date: expiry + ' UTC'})}</s-paragraph>
    <s-paragraph lang={lang} dir={dir}>{t('cardTerms')}</s-paragraph>
    <s-clipboard-item id={clipboard} text={award.code} onCopy={() => setFeedback('copied')} onCopyError={() => setFeedback('copyFailed')} />
    <s-button commandFor={clipboard} command="--copy">{t('copyCode')}</s-button>
    {feedback && <s-stack accessibilityRole="status">
      <s-text lang={lang} dir={dir}>{t(feedback)}</s-text>
    </s-stack>}
  </s-stack>;
}
