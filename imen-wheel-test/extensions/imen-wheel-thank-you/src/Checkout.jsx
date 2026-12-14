import '@shopify/ui-extensions/preact';
import { render } from 'preact';
import { OrderWheel, Preview, isCampaignShop } from './Wheel.jsx';

export default function extension() {
  render(<ThankYou />, document.body);
}

function ThankYou() {
  if (!isCampaignShop()) return null;
  if (shopify.extension.editor) return <Preview />;
  if (shopify.cost.subtotalAmount.value?.currencyCode !== 'EUR') return null;
  const orderId = shopify.orderConfirmation.value?.order?.id;
  const checkoutToken = shopify.checkoutToken.value;
  if (!orderId || !checkoutToken) return <s-text>Ждём подтверждения заказа…</s-text>;
  return <OrderWheel key={orderId} orderId={orderId} checkoutToken={checkoutToken} />;
}
