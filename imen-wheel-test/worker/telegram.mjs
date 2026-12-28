import {fault} from './shopify.mjs';

const problems = {
  CANCEL_REVIEW:'Проверьте уже выданный приз после отмены',
  COUNTRY_CONFLICT:'Изменён адрес доставки', COUNTRY_UNKNOWN:'Нет страны доставки',
  ORDER_NOT_EDITABLE:'Правка заказа недоступна', FULFILLMENT_STARTED:'Сборка уже началась',
  VARIANT_MISSING:'Вариант подарка не найден', SHOPIFY_ACCESS:'Проверьте права приложения',
  DELIVERY_UNCONFIRMED:'Подтверждение отправки потеряно', RECONCILE_REQUIRED:'Сверьте результат с Shopify',
  EMAIL_CONFIG:'Проверьте отправителя и тестовый адрес', FLOW_CONFIG:'Проверьте настройки Shopify Flow',
};

export function telegramText(env,event,meta) {
  const lines = [(env.ENVIRONMENT === 'dev' ? '[DEV] ' : '') + 'IMÉN · Колесо'];
  if (meta) {
    const id = meta.orderId.split('/').pop();
    lines.push('Заказ ' + (/^#?[\w-]{1,30}$/.test(meta.name) ? meta.name : id),
      'https://' + env.SHOP_DOMAIN + '/admin/orders/' + id);
  }
  switch (event.type) {
    case 'inventoryError':
      lines.push('Не удалось проверить склад Shopify. Проверьте подключение и право read_inventory.');
      break;
    case 'inventory':
      lines.push('Остаток призов уменьшен по данным Shopify',
        ...event.cuts.map(c=>c.sku+' · −'+c.removed),
        event.blocked ? 'Не хватает призов для резервов. Приём и розыгрыш приостановлены. Пополните фонд.' : 'Проверьте остатки в разделе «Призы».');
      break;
    case 'limit':
      lines.push(({38:'Осталось около 25%',15:'Осталось около 10%',5:'Последние 5 попыток',0:'Свободных попыток больше нет'})[event.threshold],
        'Свободно сейчас — ' + event.left);
      break;
    case 'partial': case 'unavailable':
      lines.push(event.type === 'partial' ? 'Частичный резерв' : 'Для страны нет доступных призов',
        event.country + ' · ' + (event.cents/100).toFixed(2) + ' €',
        'Положено ' + event.entitled + ', выделено ' + event.allocated + ', не хватило ' + (event.entitled-event.allocated));
      break;
    case 'final':
      lines.push('Розыгрыш завершён','Заказов ' + event.orders + ', отмен ' + event.cancelled,
        'Вручную ' + event.manual + ', автоматически ' + event.auto,
        'Товаров ' + event.gifts + ', кодов ' + event.cards + ', заданий с ошибками ' + event.errors);
      break;
    default:
      lines.push(problems[event.error] || 'Нужна проверка', [event.stage,event.awardId,event.prize,event.error].filter(Boolean).join(' · '),
        event.error === 'COUNTRY_CONFLICT' ? 'Сверьте адрес и ограничения приза. Выдача остановлена.' :
        'Сверьте заказ в Shopify и откройте раздел ошибок. Не разыгрывайте приз повторно.');
  }
  return lines.join('\n');
}

export async function telegram(env,text,markSending) {
  if (!env.TELEGRAM_BOT_TOKEN || !/^-\d+$/.test(env.TELEGRAM_CHAT_ID)) throw fault('TELEGRAM_CONFIG');
  markSending();
  const response = await fetch('https://api.telegram.org/bot'+env.TELEGRAM_BOT_TOKEN+'/sendMessage',{
    method:'POST',headers:{'Content-Type':'application/json'},redirect:'manual',signal:AbortSignal.timeout(10000),
    body:JSON.stringify({chat_id:env.TELEGRAM_CHAT_ID,text,link_preview_options:{is_disabled:true}}),
  });
  if (!(await response.json()).ok) throw Object.assign(fault('TELEGRAM_REJECTED'),{rejected:true});
}
