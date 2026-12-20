import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';

import { showcaseReadyMs, wheelOrder } from '../../../shared/wheel-layout.mjs';
import { invitation, invitationImage } from './invitation.mjs';
import { availability, awardStatus, canSpin, orderLanguage, requestWheel, wheelImage, wheelSession } from './order-wheel.mjs';

const modalId = 'imen-order-wheel';

export function isCampaignShop() {
  return shopify.shop.myshopifyDomain === 'direct-beauty-ol3u8zii.myshopify.com';
}

export function t(key, values = {}) {
  return String(shopify.i18n.translate(key, values));
}

function useOrderLanguage() {
  const locale = shopify.localization.extensionLanguage.value.isoCode;
  return useMemo(() => orderLanguage(locale, t), [locale]);
}

function prizeName(award) {
  return [t('prize' + award.sector), award.variantLabel].filter(Boolean).join(' · ');
}

function WheelImage({ ui, sector, turn, won, control, disabled, onSpin }) {
  const {lang, t} = ui;
  const src = wheelImage(lang, sector, turn, won);
  return <s-stack gap="small" alignItems="center">
    <s-box inlineSize="100%" maxInlineSize="600px" borderRadius="base" overflow="hidden">
      <s-image key={src} src={src} inlineSize="auto" loading="eager" alt={t('wheelAlt')} />
    </s-box>
    {control && <s-button variant="primary" disabled={disabled} onClick={onSpin}>
      {t(control)}
    </s-button>}
  </s-stack>;
}

function Invite({ ui, remaining, playable, thankYou = false, notice = '', onShow = undefined, children }) {
  if (thankYou) return <ThankYouPanel ui={ui} remaining={remaining} playable={playable} notice={notice} onShow={onShow}>
    {children}
  </ThankYouPanel>;

  const {lang, dir, t} = ui;
  return <s-box padding="base" background="subdued" borderRadius="base">
    <s-stack gap="base">
      <s-heading>IMÉN · {t('campaign')}</s-heading>
      {playable && <s-paragraph lang={lang} dir={dir}>{t('pitch')}</s-paragraph>}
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

function ThankYouPanel({ ui, remaining, playable, notice, onShow, children }) {
  const {lang, dir, t} = ui;
  const [opened, setOpened] = useState(false);
  // Polling the order must not rebuild or restart the two animated images.
  const card = useMemo(() => {
    const data = invitation(ui, remaining, playable, notice);
    return {label: data.label, wide: invitationImage(data, false), small: invitationImage(data, true)};
  }, [ui, remaining, playable, notice]);
  function show() {
    setOpened(true);
    onShow?.();
  }
  return <s-stack gap="none">
    <s-query-container>
      <s-clickable inlineSize="100%" command="--show" commandFor={modalId} lang={lang} accessibilityLabel={card.label}>
        <s-box display="@container (inline-size > 455px) auto, none">
          <s-image src={card.wide} loading="eager" inlineSize="fill" aspectRatio="588/208" alt={card.label} />
        </s-box>
        <s-box display="@container (inline-size > 455px) none, auto">
          <s-image src={card.small} loading="eager" inlineSize="fill" aspectRatio="360/222" alt={card.label} />
        </s-box>
      </s-clickable>
    </s-query-container>
    <s-modal id={modalId} heading={t('wheel')} size="large" onShow={show}>
      {opened && <s-stack alignItems="center" gap="small">
        <s-stack accessibilityRole="status" direction="inline" alignItems="center" gap="small">
          {notice === 'giftsLoading' && <s-spinner size="small" />}
          {remaining !== null && <s-badge>{t('remaining', {number: remaining})}</s-badge>}
          {notice && <s-text lang={lang} dir={dir} type="strong">{t(notice)}</s-text>}
        </s-stack>
        <s-box inlineSize="100%" maxInlineSize="630px">{children}</s-box>
      </s-stack>}
    </s-modal>
  </s-stack>;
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
            <s-text lang={lang} dir={dir} type="strong">{prizeName({sector})}</s-text>
            {won && <s-text lang={lang} dir={dir}>✓ {t('wonByYou')}</s-text>}
            {reason && <s-text lang={lang} dir={dir}>{t(reason)}</s-text>}
          </s-stack>;
        })}
      </s-grid>
    </s-query-container>
  </s-details>;
}

export function Preview({ thankYou = false }) {
  const ui = useOrderLanguage();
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
  return <Invite ui={ui} remaining="∞" playable thankYou={thankYou}>
    <s-stack gap="base">
      <WheelImage ui={ui} sector={turn?.to ?? last?.sector ?? 0} turn={turn} won={Boolean(last)} onSpin={spin}
        control={spinning ? 'spinning' : last ? 'again' : 'first'} disabled={spinning} />
      {turn?.finished && <s-button onClick={() => setTurn(null)}>{t('back')}</s-button>}
      {last && !spinning && <s-stack accessibilityRole="status">
        <s-text lang={lang} dir={dir}>{t('previewPrize', {prize: prizeName(last)})}</s-text>
      </s-stack>}
      <PrizeList ui={ui} history={history} />
      <s-text lang={lang} dir={dir}>{t('preview')}</s-text>
    </s-stack>
  </Invite>;
}

export function OrderWheel({ orderId, checkoutToken, thankYou = false, offer = false }) {
  const empty = {game: null, turn: null, action: '', error: '', pending: false, offer: undefined, orderId, checkoutToken};
  const [view, setView] = useState(empty);
  const session = useRef(null);

  // Start the asynchronous read on mount without waiting for Preact's post-paint timer.
  useLayoutEffect(() => {
    if (!orderId || (thankYou && !checkoutToken)) return;
    const order = {orderId, checkoutToken};
    const current = wheelSession(
      (id, signal) => requestWheel(order, () => shopify.sessionToken.get(), id, signal),
      next => setView({...next, ...order}),
      thankYou,
    );
    session.current = current;
    current.refresh();
    return () => { current.stop(); session.current = null; };
  }, [orderId, checkoutToken, thankYou]);

  const {game, pending, turn, action, error} =
    view.orderId === orderId && view.checkoutToken === checkoutToken ? view : empty;
  const ui = useOrderLanguage();
  const {lang, dir, t} = ui;
  const busy = Boolean(action);
  const refresh = () => session.current?.refresh();
  if (!game && thankYou) {
    // An older checkout webhook can disagree with the final paid subtotal.
    // Keep the invitation visible until the order itself rules it out.
    if (!offer) return error
      ? <s-button disabled={busy} onClick={refresh}>{t('retry')}</s-button> : null;
    return <Invite ui={ui} remaining={null} playable={false} thankYou notice={error || 'giftsLoading'}>
      <s-stack gap="base">
        <WheelImage ui={ui} sector={0} turn={null} won={false} control="first" disabled onSpin={undefined} />
        {error && <s-button disabled={busy} onClick={refresh}>{t('retry')}</s-button>}
      </s-stack>
    </Invite>;
  }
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
  return <Invite ui={ui} remaining={remaining} playable={playable} thankYou={thankYou} notice={notice} onShow={refresh}>
    <s-stack gap="base">
      <WheelImage ui={ui} sector={turn?.to ?? last?.sector ?? 0} turn={turn} won={Boolean(last)}
        control={playable ? control : null} disabled={busy} onSpin={() => session.current.spin()} />
      {!thankYou && <s-stack accessibilityRole="status" gap="small">
        <s-text lang={lang} dir={dir}>{t('remaining', {number: remaining})}</s-text>
        {notice && <s-paragraph lang={lang} dir={dir}>{t(notice)}</s-paragraph>}
      </s-stack>}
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
      <s-text lang={lang} dir={dir} type="strong">{number}. {prizeName(award)}</s-text>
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
