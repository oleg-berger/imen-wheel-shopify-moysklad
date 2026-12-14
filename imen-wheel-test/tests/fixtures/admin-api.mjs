// Test process only: emulate Shopify Admin, never used by the application startup.
const originalFetch = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  const value = String(url);
  if (value.endsWith('/admin/oauth/access_token')) return Response.json({ access_token: 'test-token', expires_in: 3600 });
  if (value.endsWith('/admin/api/2026-10/graphql.json')) {
    const id = JSON.parse(options.body).variables.id;
    return Response.json({ data: { order: {
      checkoutToken: 'test-checkout', test: id !== 'gid://shopify/Order/2', cancelledAt: null,
      displayFinancialStatus: 'PAID', subtotalPriceSet: { presentmentMoney: { amount: '100.00', currencyCode: 'EUR' } },
    } } });
  }
  return originalFetch(url, options);
};
