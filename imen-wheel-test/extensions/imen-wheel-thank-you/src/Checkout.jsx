import '@shopify/ui-extensions/preact';
import { render } from 'preact';
import { OrderWheel, Preview, isCampaignShop, t } from './Wheel.jsx';

export default function extension() {
  render(<ThankYou />, document.body);
}

function ThankYou() {
  if (!isCampaignShop()) return null;
  if (shopify.extension.editor) return <Preview />;
  const orderId = shopify.orderConfirmation.value?.order?.id;
  const checkoutToken = shopify.checkoutToken.value;
  if (!orderId || !checkoutToken) return <s-text>{t('waiting')}</s-text>;
  return <OrderWheel key={orderId} orderId={orderId} checkoutToken={checkoutToken} />;
}
