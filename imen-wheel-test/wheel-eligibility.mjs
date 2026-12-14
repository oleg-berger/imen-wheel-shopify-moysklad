export function getWheelEligibility(order, checkoutToken) {
  if (!order) return { pending: true };
  if (!checkoutToken || order.checkoutToken !== checkoutToken || !order.test || order.cancelledAt) {
    return { attempts: 0 };
  }

  const subtotal = order.subtotalPriceSet.presentmentMoney;
  const cents = Math.round(Number(subtotal.amount) * 100);
  if (subtotal.currencyCode !== "EUR" || !Number.isSafeInteger(cents) || cents < 5000) {
    return { attempts: 0 };
  }

  if (order.displayFinancialStatus === "PENDING" || order.displayFinancialStatus === "AUTHORIZED") {
    return { pending: true };
  }

  return { attempts: order.displayFinancialStatus === "PAID" ? Math.floor(cents / 5000) : 0 };
}
