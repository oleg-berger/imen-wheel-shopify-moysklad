export function cartLinesDiscountsGenerateRun(input) {
  const empty = { operations:[] };
  const config = input.discount?.metafield?.jsonValue;
  const cart = input.cart;
  if (!cart?.lines?.length || !config || cart.cost.subtotalAmount.currencyCode !== 'EUR') return empty;
  const merchandise = cart.lines.filter(line => line.merchandise?.__typename === 'ProductVariant' &&
    !line.merchandise.product.isGiftCard && Number(line.cost.totalAmount.amount) > 0);

  if (config.kind === 'card') {
    if (!Number.isSafeInteger(config.amount) || config.amount <= 0) return empty;
    const eligible = merchandise.filter(line => !line.reward?.value);
    const eligibleIds = new Set(eligible.map(line => line.id));
    const cents = eligible.reduce((sum, line) => sum + Math.round(Number(line.cost.totalAmount.amount) * 100), 0);
    const applied = Math.min(config.amount * 100, cents);
    if (!(applied > 0)) return empty;
    return { operations:[{ orderDiscountsAdd:{ selectionStrategy:'FIRST', candidates:[{
      message:'IMEN',
      targets:[{ orderSubtotal:{ excludedCartLineIds:cart.lines.filter(line => !eligibleIds.has(line.id)).map(line => line.id) } }],
      value:{ fixedAmount:{ amount:(applied / 100).toFixed(2) } },
    }] } }] };
  }

  if (config.kind !== 'gift' || !config.variantId) return empty;
  const matches = merchandise.filter(line => line.merchandise.id === config.variantId);
  const gift = matches.find(line => line.reward?.value === config.code) || matches.find(line => !line.reward?.value);
  if (!gift) return empty;
  const paidUnits = merchandise.reduce((count, line) => {
    if (line.reward?.value) return count;
    return count + line.quantity - (line.id === gift.id ? 1 : 0);
  }, 0);
  if (paidUnits < 1) return empty;
  return { operations:[{ productDiscountsAdd:{ selectionStrategy:'FIRST', candidates:[{
    message:'IMEN', targets:[{ cartLine:{ id:gift.id, quantity:1 } }], value:{ percentage:{ value:100 } },
  }] } }] };
}
