import {fault} from './shopify.mjs';

const problems = {
  CANCEL_REVIEW:'Проверьте уже выданный приз после отмены',
  COUNTRY_CONFLICT:'Изменён адрес доставки', COUNTRY_UNKNOWN:'Нет страны доставки',
  ORDER_NOT_EDITABLE:'Правка заказа недоступна', FULFILLMENT_STARTED:'Сборка уже началась',
  VARIANT_MISSING:'Вариант подарка не найден', SHOPIFY_ACCESS:'Проверьте права приложения',
  DELIVERY_UNCONFIRMED:'Подтверждение отправки потеряно', RECONCILE_REQUIRED:'Сверьте результат с Shopify',
  EMAIL_CONFIG:'Проверьте отправителя и тестовый адрес', FLOW_CONFIG:'Проверьте настройки Shopify Flow',
};

const activeStages = {
  delivery:'выдачи приза',giftBatch:'добавления набора подарков',
  reminder:'подготовки напоминания',receipt:'подготовки письма с кодом',summary:'подготовки итогового письма',
};

function reviewText(event) {
  const {stage,error,previousCountry,country}=event;
  if (stage==='revoke' && error==='RECONCILE_REQUIRED')
    return 'Не подтверждён отзыв промокода. Проверьте в Shopify, был ли код создан, использован или отключён. Сверьте остаток карт в колесе.';
  if (stage==='delivery' && error==='CANCEL_REVIEW')
    return 'Не подтверждён возврат подарка в фонд. Сверьте бесплатную строку в Shopify и отгрузку в МойСклад GR.';
  if (stage==='giftBatch') {
    if (event.cancelled && error==='RECONCILE_REQUIRED')
      return (event.rejected ? 'Shopify отклонил правку заказа. ' : '') +
        'Не подтверждён возврат набора подарков в фонд после отмены. Сверьте каждую бесплатную строку в Shopify и отгрузку в МойСклад GR.';
    if (error==='RECONCILE_REQUIRED')
      return 'Не удалось подтвердить набор подарков. Сверьте бесплатные и оплаченные строки, скидки и итоговую сумму в Shopify.';
    if (error==='STATE_MISMATCH' && /^[A-Z]{2}$/.test(previousCountry) && /^[A-Z]{2}$/.test(country))
      return 'Страна доставки изменилась при подготовке подарков ('+previousCountry+' → '+country+'). Сверьте адрес, ограничения и состав заказа. Выдача остановлена.';
    if (error==='SHOPIFY_REJECTED')
      return 'Shopify отклонил правку заказа. Перед повтором сверьте все подарки и сумму заказа.';
  }
  return null;
}

export function telegramText(env,event,meta) {
  const lines = [(env.ENVIRONMENT === 'dev' ? '[DEV] ' : '') + 'IMÉN · Колесо'];
  if (meta) {
    const id = meta.orderId.split('/').pop();
    lines.push('Заказ ' + (/^#?[\w-]{1,30}$/.test(meta.name) ? meta.name : id),
      'https://' + env.SHOP_DOMAIN + '/admin/orders/' + id);
  }
  switch (event.type) {
    case 'cancelActive': {
      const stages=event.stages.map(stage=>activeStages[stage]).filter(Boolean);
      lines.push('Отмена во время '+stages.join(', ')+'.');
      if (event.stages.some(s=>s==='delivery' || s==='giftBatch'))
        lines.push('Проверьте, успел ли Shopify добавить подарки или выпустить промокод. Сверьте заказ до отгрузки.');
      if (event.stages.some(s=>s==='reminder' || s==='receipt' || s==='summary'))
        lines.push('Проверьте в Shopify Flow или Gmail, ушло ли письмо покупателю. Не отправляйте повторно без сверки.');
      break;
    }
    case 'longOrder':
      lines.push('Более 250 строк в Shopify. Сверьте все позиции и подарки в МойСклад GR вручную.');
      break;
    case 'giftSummary': {
      const groups=new Map();
      for (const gift of event.gifts) {
        const key=gift.variantId;
        const row=groups.get(key) ?? {title:[gift.label,gift.variantLabel,gift.sku].filter(Boolean).join(' · '),count:0};
        row.count++;
        groups.set(key,row);
      }
      lines.push('Выиграно товаров — '+event.gifts.length,'Подтверждено в Shopify — '+event.gifts.length,'',
        ...Array.from(groups.values(),row=>'• '+row.title+' × '+row.count),
        '','Проверьте комплектацию в МойСклад GR.');
      if (lines.join('\n').length>4096) throw fault('TELEGRAM_CONFIG');
      break;
    }
    case 'inventoryError':
      lines.push('Не удалось проверить склад Shopify. Проверьте подключение и право read_inventory.');
      break;
    case 'inventory':
      lines.push('Остаток призов уменьшен по данным Shopify',
        ...event.cuts.map(c=>c.sku+' · −'+c.removed),
        event.blocked ? 'Не хватает призов для резервов. Приём и розыгрыш приостановлены. Пополните фонд.' : 'Проверьте остатки в разделе «Призы».');
      if (event.pendingEdits?.length) {
        lines.push('Возможно двойное списание. До пополнения сверьте остатки и незавершённые выдачи в Shopify.');
        for (const {orderId,sku} of event.pendingEdits.slice(0,10))
          lines.push(sku+' · https://'+env.SHOP_DOMAIN+'/admin/orders/'+orderId.split('/').pop());
        if (event.pendingEdits.length>10) lines.push('Ещё выдач для проверки — '+(event.pendingEdits.length-10));
      }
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
    default: {
      const review=reviewText(event);
      lines.push(review || problems[event.error] || 'Нужна проверка',
        [event.stage,event.awardId,event.prize,event.error].filter(Boolean).join(' · '),
        review ? 'Не разыгрывайте приз повторно.' :
        event.error === 'COUNTRY_CONFLICT' ? 'Сверьте адрес и ограничения приза. Выдача остановлена.' :
        'Сверьте заказ в Shopify и откройте раздел ошибок. Не разыгрывайте приз повторно.');
    }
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
  const result=await response.json();
  if (result?.ok===false) throw Object.assign(fault('TELEGRAM_REJECTED'),{rejected:true});
  if (result?.ok!==true) throw fault('DELIVERY_UNCONFIRMED');
}
