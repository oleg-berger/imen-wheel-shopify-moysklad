> Архив прежнего прототипа. Для тестирования новой акции используйте [руководство winter-v4](../docs/imen-wheel-operations.ru.md). В действующем Worker изменены порог, сроки, выдача и способ проверки.

# IMÉN Wheel in the Direct Beauty development store

The Shopify checkout extension and the dedicated Cloudflare Worker implement the December 2026 campaign for paid EUR test orders on `direct-beauty-ol3u8zii.myshopify.com`. The extension has two targets, Thank you and Order status. Both use a buyer-activated Shopify modal and the same server-side order history.

## Buyer walkthrough

1. Open the app's development preview when testing an unreleased Shopify version. The **IMEN Wheel Test** block belongs on both **Thank you** and **Order status** in the active checkout configuration.
2. Open the [German-market test checkout](https://direct-beauty-ol3u8zii.myshopify.com/buy/49669286920419:1,49702852985059:6,49669337317603:1?context/address_country=DE). The linked merchandise total was €120 on November 19, 2026. Verify the presentment currency and discounted merchandise subtotal during checkout. Use the development store's test gateway.
3. On the Thank you page, open the wheel. The first qualifying €120 test order without shipping restrictions gets Cat Eye and a €25 code when both sectors are available. Other test orders draw from the weighted pool. Every full €50 earns one attempt while supplies last.
4. A physical prize can be added free to the original unfulfilled order, or saved for up to 30 days. The deferred link adds the reserved variant to the existing storefront cart. One paid item is required. The checkout Function discounts one qualifying gift unit.
5. Card prizes generate a unique single-use merchandise discount in EUR. The value is capped at the eligible merchandise subtotal. The code is fully consumed on redemption, with shipping charged separately. Prize codes are individually redeemable and do not combine with other discount codes.

## Campaign and delivery

- The source for the 16 sectors is the supplied workbook, sheet **Призы**. Limits cover 110 physical prizes and 42 cards. Allocation and spin results are stored transactionally in a SQLite-backed Durable Object. Reservations for previous orders reduce the pool available to new orders.
- The Worker reads `Order.shippingAddress.countryCodeV2` from Shopify at payment and on every wheel request. If Shopify does not return a country, the wheel waits without spending an attempt. Address changes affect future draws only.
- For Slovenia (`SI`) and Israel (`IL`), worksheet prizes 3–8 and 10 have zero chance, including every variant. Their combined 77/152 share is divided equally among the eligible sectors in stock. With full stock each of the two lamps, buffers, files and five cards gains 5.628655 percentage points. The wheel keeps all 16 sectors and labels shipping exclusions in the prize list.
- For `AE KW QA SA EG AU NZ SG IN ID AM AZ KZ AR BO BR CL CO EC MX GB MT`, the IMÉN pedicure lamp (SKU `6961136624178`) has zero chance. Its 1/152 share is divided equally among the other available prizes, including cards. With full stock each of the 15 sectors gains 0.043860 percentage points. The manicure lamp stays eligible.
- Each group can reserve only as many attempts as it has eligible units. When a group needs all its remaining eligible units, other orders can draw only from the sectors that group cannot receive.
- Exhausted sectors stay visible. Their probability transfers to available card sectors. When all cards are gone, the remaining merchandise sectors keep their relative initial weights.
- The campaign covers payments from December 18 through December 31, 2026 inclusive, in the shop’s time zone. Reserved spins remain available for three hours after payment. Development uses a separate test window and a three-minute timer. The Worker accepts only the configured development shop and test orders. The previous static storefront demo and local Node reference server are separate simulations with their earlier prize lists.
- Shopify posts a signed `orders/paid` webhook directly to `/webhooks/orders-paid`. It reserves attempts even when a buyer closes checkout. The order status extension verifies the checkout token or a signed customer identity against the order.
- A reminder becomes due one hour after payment. A scheduled Worker checks the remaining attempts and uses Shopify's customer order-status URL. A separate receipt includes an issued card code. Both jobs require Shopify protected customer data approval for `Order.email` and `Order.statusPageUrl`, an onboarded Cloudflare Email Sending domain, the `EMAIL` binding and a verified `MAIL_FROM` sender. An unconfigured sender leaves queued messages pending. The store owner's inbox or storefront contact address is not assumed to be a verified sender.
- A nonzero gift line or amount outstanding prevents the Worker from committing an order edit. On December 14, 2026, the buyer of paid Shopify test order #1012 won Christmas Glitter and selected delivery in the current order. The signed `orders/paid` and `orders/edited` webhooks created and updated the same test MoySklad customer order. SKU `10000080` appeared once at €0. The order total stayed at €183.91 after two local replays of the edit event. The receiver and restart instructions are in [the integration guide](../integration/docs/shopify-test/README.md).

## Operations and verification

Run `node --test tests/*.test.mjs`, `shopify app config validate`, and `shopify app build` from this directory. The app and Worker have separate deployment lifecycles. Use the dedicated Worker configuration in `worker/wrangler.jsonc`, with `SHOPIFY_API_SECRET` stored as a Worker secret. Approve **Network access** for the app in **Dev Dashboard → Settings → Access requests** before releasing a version that calls the Worker.

Runtime checks during implementation included a signed payment webhook, concurrent retries, an order-status reload, deferred gift insertion and card issuance using a local Workers runtime with SQLite. The discount Function was exercised through Shopify's WebAssembly runner. Browser tests with a simulated Shopify host are separate from a paid checkout in the store.

Live Admin API checks on the development store verified the paid EUR order context, fulfillment-order read access and creation of two native single-use QA discounts. Both QA codes were deactivated with zero redemptions. On November 19 the shop denied access to protected order email and status-link fields. The sender was unconfigured. Seeing the wheel after a new payment still requires checking the placement of both blocks in the merchant's active configuration.
