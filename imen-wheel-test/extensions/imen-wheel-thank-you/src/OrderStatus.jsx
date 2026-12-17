import '@shopify/ui-extensions/preact';
import { render } from 'preact';
import { useState } from 'preact/hooks';
import { OrderWheel, Preview, isCampaignShop, t } from './Wheel.jsx';

export default function extension() {
  render(<OrderStatus />, document.body);
}

function OrderStatus() {
  const [openingLogin, setOpeningLogin] = useState(false);
  if (!isCampaignShop()) return null;
  if (shopify.extension.editor) return <Preview />;
  if (shopify.cost.subtotalAmount.value?.currencyCode !== 'EUR') return null;
  const orderId = shopify.order.value?.id;
  const checkoutToken = shopify.checkoutToken.value;
  if (!checkoutToken && shopify.authenticationState.value !== 'fully_authenticated') {
    async function signIn() {
      setOpeningLogin(true);
      try { await shopify.requireLogin(); }
      catch { /* A dismissed Shopify sign-in can be opened again. */ }
      finally { setOpeningLogin(false); }
    }
    return <s-stack gap="base">
      <s-text>{t('signInHint')}</s-text>
      <s-button loading={openingLogin} onClick={signIn}>{t('signIn')}</s-button>
    </s-stack>;
  }
  if (!orderId) return <s-text>{t('loading')}</s-text>;
  return <OrderWheel key={orderId} orderId={orderId} checkoutToken={checkoutToken} />;
}
