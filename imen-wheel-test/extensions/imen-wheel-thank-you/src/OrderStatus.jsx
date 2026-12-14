import '@shopify/ui-extensions/preact';
import { render } from 'preact';
import { useState } from 'preact/hooks';
import { OrderWheel, Preview, isCampaignShop } from './Wheel.jsx';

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
      <s-text>Войдите, чтобы увидеть попытки и выигрыши по этому заказу.</s-text>
      <s-button loading={openingLogin} onClick={signIn}>Войти в аккаунт</s-button>
    </s-stack>;
  }
  if (!orderId) return <s-text>Загружаем заказ…</s-text>;
  return <OrderWheel key={orderId} orderId={orderId} checkoutToken={checkoutToken} />;
}
