import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {state} from '../worker/campaign.mjs';

// Substitute only the Cloudflare runtime binding. Exercise the actual Worker methods.
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier !== 'cloudflare:workers') return next(specifier, context);
    return {shortCircuit:true, url:'data:text/javascript,export class DurableObject {}'};
  },
});
const {WheelCampaign} = await import('../worker/index.mjs');
hooks.deregister();

test('Shopify shipping country controls payment, reload, and spin even if the client supplies another country', async t => {
  const paidAt = '2026-12-18T10:00:00Z';
  t.mock.method(Date, 'now', () => Date.parse(paidAt));
  // A 3% draw hits Cat Eye in the unrestricted catalog and a lamp for SI/IL.
  t.mock.method(crypto, 'getRandomValues', a => a.fill(Math.floor(0.03 * 2**32)));
  const id = 'gid://shopify/Order/123';
  const order = {
    id, test:true, checkoutToken:'checkout', processedAt:paidAt, displayFinancialStatus:'PAID',
    subtotalPriceSet:{presentmentMoney:{amount:'120.00',currencyCode:'EUR'}},
    shippingAddress:{countryCodeV2:'SI'}, billingAddress:{countryCodeV2:'DE'},
  };
  const shop = {plan:{partnerDevelopment:true},ianaTimezone:'UTC'};
  const data = new Map();
  const kv = {get:key=>structuredClone(data.get(key)),put:(key,value)=>data.set(key,structuredClone(value))};
  const worker = Object.assign(Object.create(WheelCampaign.prototype), {
    kv, ctx:{storage:{transactionSync:fn=>fn()}}, sql:{exec(){}}, env:{SHOP_DOMAIN:'test.myshopify.com'},
    async admin(query, variables) {
      assert.match(query, /shippingAddress\s*\{\s*countryCodeV2\s*\}/);
      assert.equal(variables.id, id);
      return {order,shop};
    },
  });
  const input = {orderId:id,checkoutToken:'checkout',shippingCountry:'DE',requestId:'wheel-spin-1'};
  const play = action => worker.play(input, null, action);
  const catEye = snapshot => snapshot.prizes.find(p => p.id==='gift-3');
  await worker.paid({test:true,admin_graphql_api_id:id},paidAt);
  assert.equal(catEye(state(kv,id)).chance, 0);
  assert.equal((await play('state')).remaining, 2);
  order.shippingAddress = {countryCodeV2:'DE'};
  assert.ok(catEye(await play('state')).chance > 0);
  order.shippingAddress = null;
  assert.deepEqual(await play('spin'), {pending:true});
  assert.equal(state(kv,id).remaining, 2);
  order.shippingAddress = {countryCodeV2:'IL'};
  const result = await play('spin');
  assert.equal(result.history[0].prizeId, 'gift-1');
  assert.equal(result.prizes.filter(p => p.shippingRestricted && p.chance === 0).length, 7);
  assert.deepEqual((await play('spin')).history, result.history);
  assert.equal((await play('state')).remaining, 1);
  order.shippingAddress = {countryCodeV2:'KZ'};
  input.requestId = 'wheel-spin-2';
  const changed = await play('spin');
  assert.deepEqual(changed.prizes.filter(p => p.shippingRestricted).map(p => p.skus), [['6961136624178']]);
  assert.equal(changed.prizes.find(p => p.skus.includes('6961136624178')).chance, 0);
  assert.equal(changed.history[0].id, result.history[0].id);
  assert.equal(changed.history[1].prizeId, 'gift-3');
  assert.equal(changed.remaining, 0);
});
