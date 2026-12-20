import '@shopify/ui-extensions/preact';
import { render } from 'preact';
import { OrderWheel, Preview, isCampaignShop } from './Wheel.jsx';
import { suggestWheel } from './order-wheel.mjs';

export default function extension() {
  render(<ThankYou />, document.body);
}

function ThankYou() {
  if (!isCampaignShop()) return null;
  if (shopify.extension.editor) return <Preview thankYou />;
  const orderId = shopify.orderConfirmation.value?.order?.id;
  const checkoutToken = shopify.checkoutToken.value;
  // Keep the invitation mounted while Shopify publishes the order identity.
  const offer = suggestWheel(shopify.cost.subtotalAmount.value, Date.now(),
    '2026-12-17T10:42:01Z', '2027-01-31T00:00:00Z');
  return <OrderWheel orderId={orderId} checkoutToken={checkoutToken} thankYou offer={offer} />;
}
