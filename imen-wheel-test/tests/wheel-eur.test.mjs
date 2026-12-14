import test from 'node:test';
import assert from 'node:assert/strict';
import { getWheelEligibility } from '../wheel-eligibility.mjs';

test('German checkout uses the EUR merchandise subtotal, regardless of the accounting currency', () => {
  const order = { test: true, checkoutToken: 'checkout', cancelledAt: null, displayFinancialStatus: 'PAID',
    subtotalPriceSet: { shopMoney: { currencyCode: 'USD', amount: '115.00' }, presentmentMoney: { currencyCode: 'EUR', amount: '100.00' } } };
  const check = () => getWheelEligibility(order, 'checkout');
  assert.deepEqual(check(), { attempts: 2 });
  order.subtotalPriceSet.presentmentMoney.amount = '49.99';
  assert.deepEqual(check(), { attempts: 0 });
  order.subtotalPriceSet.presentmentMoney = { currencyCode: 'USD', amount: '100.00' };
  assert.deepEqual(check(), { attempts: 0 });
});
