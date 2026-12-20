import {campaignDates} from './checkout-context.mjs';
import {countryCode} from './campaign.mjs';

export const orderQuery = `query WheelOrder($id:ID!) {
  shop { myshopifyDomain ianaTimezone currencyCode plan { partnerDevelopment } }
  order(id:$id) {
    id name createdAt test checkoutToken customer { id } customerLocale cancelledAt displayFinancialStatus
    shippingAddress { countryCodeV2 }
    currentSubtotalPriceSet { shopMoney { amount currencyCode } presentmentMoney { amount currencyCode } }
    discountCodes
  }
}`;
// The live store uses Shopify customer accounts. Its app can read the order
// email, but not the token-bearing statusPageUrl. Keep the DEV link unchanged.
const mailQuery = (reminder,dev) => `query Wheel${reminder?'Reminder':''}Contact($id:ID!) {
  ${dev?'':'shop { id myshopifyDomain }'}
  order(id:$id) {
    id email cancelledAt displayFinancialStatus ${dev?'statusPageUrl':''}
    ${reminder?'customer { id defaultEmailAddress { emailAddress marketingState } }':''}
  }
}`;
export const contactQuery = mailQuery(false,false);
export const reminderQuery = mailQuery(true,false);
export const devContactQuery = mailQuery(false,true);
export const devReminderQuery = mailQuery(true,true);

export async function mailContact(admin,env,id,reminder) {
  const dev = env.ENVIRONMENT === 'dev';
  const query = dev ? (reminder ? devReminderQuery : devContactQuery) :
    (reminder ? reminderQuery : contactQuery);
  const {shop,order} = await admin(query,{id});
  if (!order) return null;
  if (order.id !== id) throw fault('ORDER_MISMATCH');
  if (dev) return order;
  if (env.ENVIRONMENT !== 'production' || shop?.myshopifyDomain !== env.SHOP_DOMAIN) {
    throw fault('SHOP_MISMATCH');
  }
  const shopId = /^gid:\/\/shopify\/Shop\/([1-9]\d*)$/.exec(shop.id)?.[1];
  const orderId = /^gid:\/\/shopify\/Order\/([1-9]\d*)$/.exec(id)?.[1];
  if (!shopId || !orderId) throw fault('INVALID_ORDER_LINK');
  // This URL confers no access. Shopify authenticates the buyer on its own domain.
  return {...order,statusPageUrl:`https://shopify.com/${shopId}/account/orders/${orderId}`};
}

export function fault(code) {
  return Object.assign(new Error(code), {code});
}

export function checkShop(env,shop,order) {
  const dev = env.ENVIRONMENT === 'dev';
  if (!['dev','production'].includes(env.ENVIRONMENT) || shop?.myshopifyDomain !== env.SHOP_DOMAIN ||
      shop.plan?.partnerDevelopment !== dev || order?.test !== dev ||
      (!dev && (env.DEV_SIMULATE_EUR === 'true' || shop.currencyCode !== 'EUR' ||
        (env.SHOP_TIMEZONE && shop.ianaTimezone !== env.SHOP_TIMEZONE)))) throw fault('SHOP_MISMATCH');
  return campaignDates(shop.ianaTimezone, env);
}

// Use exact cents. Subtotals are net merchandise, after discounts and line returns.
function cents(money) {
  const matched = /^(\d+)(?:\.(\d{1,2})0*)?$/.exec(money?.amount);
  if (!matched) throw fault('INVALID_AMOUNT');
  const value = Number(matched[1] + (matched[2] || '').padEnd(2,'0'));
  if (!Number.isSafeInteger(value)) throw fault('INVALID_AMOUNT');
  return value;
}
export function cost(order,env) {
  const {shopMoney:shop,presentmentMoney:paid} = order.currentSubtotalPriceSet ?? {};
  const dev = env.ENVIRONMENT === 'dev';
  let value, simulated = false;
  if (shop?.currencyCode === 'EUR') value = cents(shop);
  else if (dev && paid?.currencyCode === 'EUR') value = cents(paid);
  else if (dev && shop?.currencyCode === 'USD' && env.DEV_SIMULATE_EUR === 'true') {
    // Test fixture only, 1.20 USD per EUR. Never applied to a production store.
    value = Math.round(cents(shop) / 1.2);
    simulated = true;
  } else throw fault('CURRENCY_UNSUPPORTED');
  if (!paid?.currencyCode || !paid?.amount) throw fault('INVALID_AMOUNT');
  return {currency:paid.currencyCode, amount:paid.amount, cents:value, simulated, entitled:Math.floor(value / 6000)};
}

export const cancelled = order => !!order.cancelledAt || ['REFUNDED','VOIDED'].includes(order.displayFinancialStatus);
export const paid = order => !cancelled(order) && ['PAID','PARTIALLY_REFUNDED'].includes(order.displayFinancialStatus);
export const countryOf = order => countryCode(order.shippingAddress?.countryCodeV2);

export class Shopify {
  constructor(env) { this.env = env; }
  async token() {
    if (this.env.SHOPIFY_ADMIN_TOKEN) return this.env.SHOPIFY_ADMIN_TOKEN;
    if (this.access?.until > Date.now()) return this.access.token;
    // The app and shop must belong to the same organization for client credentials.
    if (!this.authorizing) this.authorizing = this.authorize().finally(() => { this.authorizing = null; });
    return this.authorizing;
  }
  async authorize() {
    const response = await fetch('https://' + this.env.SHOP_DOMAIN + '/admin/oauth/access_token', {
      method:'POST', redirect:'manual', signal:AbortSignal.timeout(10000),
      body:new URLSearchParams({grant_type:'client_credentials',client_id:this.env.SHOPIFY_API_KEY,client_secret:this.env.SHOPIFY_API_SECRET}),
    });
    if (!response.ok) throw fault('SHOPIFY_AUTH');
    const {access_token, expires_in} = await response.json();
    if (!access_token) throw fault('SHOPIFY_AUTH');
    this.access = {token:access_token,until:Date.now() + (expires_in - 60) * 1000};
    return access_token;
  }
  async query(query,variables) {
    const response = await fetch('https://' + this.env.SHOP_DOMAIN + '/admin/api/2026-10/graphql.json', {
      method:'POST', redirect:'manual', signal:AbortSignal.timeout(15000),
      headers:{'Content-Type':'application/json','X-Shopify-Access-Token':await this.token()},
      body:JSON.stringify({query,variables}),
    });
    if (response.status === 401) this.access = null;
    if (!response.ok) throw fault(response.status === 429 ? 'THROTTLED' : 'SHOPIFY_UNAVAILABLE');
    const {data,errors} = await response.json();
    if (!data || errors?.length) {
      if (errors?.some(e=>e.extensions?.code === 'THROTTLED')) throw fault('THROTTLED');
      if (errors?.some(e=>e.extensions?.code === 'ACCESS_DENIED')) throw fault('SHOPIFY_ACCESS');
      throw fault('SHOPIFY_UNAVAILABLE');
    }
    return data;
  }
}
