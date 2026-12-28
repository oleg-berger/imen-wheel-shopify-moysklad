import {styles} from './styles.mjs';
import {client} from './client.mjs';
import {failedMail} from './mail-check.mjs';

const tabs = {
  overview:['Обзор','M3 3h7v9H3zM14 3h7v5h-7zM3 16h7v5H3zM14 12h7v9h-7z'],
  prizes:['Призы','M3 8h18v4H3zM5 12v9h14v-9M12 8v13M12 8C5 8 4 3 7 3s5 5 5 5 2-5 5-5 2 5-5 5Z'],
  orders:['Заказы','M4 7h16l1 14H3zM8 9V6a4 4 0 0 1 8 0v3'],
  schedule:['Автопрокрутка','M21 12a9 9 0 1 1-9-9 9 9 0 0 1 9 9ZM12 7v5l3 2'],
  codes:['Промокоды','M2 5h20v5a2 2 0 0 0 0 4v5H2v-5a2 2 0 0 0 0-4zM9 8v2m0 4v2'],
  errors:['Ошибки','M10.3 4a2 2 0 0 1 3.4 0l8 14a2 2 0 0 1-1.7 3H4a2 2 0 0 1-1.7-3ZM12 9v4m0 3v.3'],
  settings:['Настройки и журнал','M3 7h5m5 0h8M3 17h9m5 0h4M8 4h5v6H8zM12 14h5v6h-5z'],
};
const groups = {DE:'Остальные страны',SI:'Словения',IL:'Израиль',GB:'22 страны без лампы для педикюра'};
const reasons = {
  'shipping-restricted':'Ограничение доставки',disabled:'Отключён','sold-out':'Закончился',reserved:'В резерве',
};
const statuses = {
  returned:'Возвращено в фонд',
  waiting:'Выиграно, ждём завершения игры',confirmed:'Подтверждено в Shopify',review:'Требуется проверка',
  won:'Выигрыш сохранён',adding:'Добавляем в заказ',current:'Добавлено за 0 €',issued:'Код выдан',
  redeemed:'Использован',revoked:'Аннулирован',cancelled:'Отменено',expired:'Срок истёк',
  queued:'В очереди',running:'В процессе',sent:'Отправлено',done:'Выполнено',skipped:'Пропущено',
  sending:'Отправляется',handed_off:'Передано в Shopify Flow',
  failed:'Ошибка',uncertain:'Нужна сверка',pending:'Ожидает',scheduled:'Запланировано',absent:'Не выпущен',
};
const jobs = {
  returnGift:'Проверка возврата подарка',
  sync:'Сверка заказа',auto:'Авторозыгрыш',reminder:'Напоминание',delivery:'Выдача приза',giftBatch:'Выдача набора подарков',revoke:'Отзыв кода',
  receipt:'Письмо с кодом',summary:'Письмо с итогами',telegram:'Telegram',flow:'Shopify Flow',
};
const problems = {
  CANCELLATION_PENDING:'Shopify сообщил об отмене, ждём подтверждения статуса',
  INVENTORY_SHORTAGE:'Недостаточно доступных единиц для выдачи',
  CARD_ISSUE_APPLIESONSUBSCRIPTION_INVALID:'При создании скидки Shopify отклонил параметр подписки',
  GIFT_REMOVAL_PENDING:'В отменённом заказе Shopify ещё есть активная строка подарка',
  SHOPIFY_UNAVAILABLE:'Shopify временно недоступен',FULFILLMENT_STARTED:'Сборка заказа уже началась',
  VARIANT_MISSING:'Вариант товара не найден',RECONCILE_REQUIRED:'Нужна сверка результата в Shopify',
  COUNTRY_CONFLICT:'Адрес несовместим с призом или резервом',COUNTRY_UNKNOWN:'Страна доставки неизвестна',
  TELEGRAM_CONFIG:'Проверьте настройки Telegram',EMAIL_CONFIG:'Проверьте настройки почты',
  DELIVERY_UNCONFIRMED:'Выдача не подтверждена',CURRENCY_UNSUPPORTED:'Валюта заказа не поддерживается',
  SHOP_MISMATCH:'Не совпадают магазин или среда',SHOPIFY_ACCESS:'Shopify отклонил доступ',
  SHOPIFY_AUTH:'Не удалось авторизоваться в Shopify',SHOPIFY_REJECTED:'Shopify отклонил запрос',
  SHOPIFY_RESPONSE:'Неожиданный ответ Shopify',THROTTLED:'Достигнут лимит запросов',
  CODE_COLLISION:'Код уже существует',CODE_UNAVAILABLE:'Промокод недоступен',
  INVALID_AMOUNT:'Некорректная сумма заказа',PAYMENT_UNCONFIRMED:'Нет подтверждения оплаты',
  CANCEL_REVIEW:'Нужна сверка приза после отмены',ORDER_MISMATCH:'Не совпадает заказ',
  ORDER_NOT_EDITABLE:'Заказ нельзя изменить',ORDER_UNAVAILABLE:'Заказ недоступен',
  ORDER_NOT_PAID:'Заказ не оплачен',NOT_PAID:'Заказ не оплачен',ORDER_NOT_CANCELLED:'Заказ не отменён',
  EDIT_CONFLICT:'Конфликт изменений заказа',FULFILLMENT_UNVERIFIED:'Не удалось проверить состояние сборки',
  EMAIL_REJECTED:'Письмо отклонено',TELEGRAM_REJECTED:'Telegram отклонил сообщение',
  FLOW_CONFIG:'Проверьте настройки Shopify Flow',INVALID_ORDER_LINK:'Некорректная ссылка на заказ',
  WAITING_FOR_DELIVERY:'Ожидает подтверждения предыдущего приза',
  INVALID_REWARD:'Неверные данные приза',DRAW_MISMATCH:'Не совпадает результат розыгрыша',
  SHOP_CURRENCY:'Проверьте валюту магазина',STATE_MISMATCH:'Данные изменились, нужна сверка',
  INVALID_JOB:'Неизвестное задание',RETRY_DENIED:'Повтор отклонён',BUSY:'Уже выполняется другое задание',
};
const changes = {
  confirmCancellation:'Ручное подтверждение отмены подарка',
  checkGift:'Проверка возврата подарка',
  refill:'Пополнение фонда',restoreOdds:'Восстановление шансов',stock:'Изменение сектора',pause:'Пауза',resume:'Возобновление',access:'Доступ',retry:'Повтор задания',reset:'Сброс статистики',
};

const entities = {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'};
const esc = text => String(text ?? '—').replace(/[&<>"']/g, c => entities[c]);
const label = (dictionary,key) => esc(Object.hasOwn(dictionary,key) ? dictionary[key] : key);
function problem(job) {
  const code = job.error || job.events?.findLast(e=>e.error)?.error;
  if (Object.hasOwn(problems,code)) return label(problems,code);
  if (code?.startsWith('CARD_ISSUE_')) return 'Создание скидки · '+esc(code.slice(11));
  if (code?.startsWith('CARD_RECORD_')) return 'Запись выигрыша · '+esc(code.slice(12));
  return esc(code);
}
const percent = value => Number.isFinite(value) ?
  `<span class="percent">${value.toLocaleString('ru-RU',{maximumFractionDigits:5})} %</span>` : '—';
const euro = n => Number.isFinite(n) ? n.toLocaleString('ru-RU',{style:'currency',currency:'EUR'}) : '—';
const small = html => `<small>${html}</small>`;
const badge = (html,tone='') => `<span class="badge ${tone}">${html}</span>`;
const icon = path => `<svg class="icon" aria-hidden="true" viewBox="0 0 24 24"><path d="${path}"/></svg>`;
const link = (view,text) => `<a class="more" href="?view=${view}">${text} <span aria-hidden="true">→</span></a>`;
const title = (text,right='') => `<div class="title"><h2>${text}</h2>${right}</div>`;
const empty = text => `<p class="empty">${text}</p>`;
const action = (text,heading,hint,data,tone='') =>
  `<button class="${tone}" type="button" data-change="${esc(JSON.stringify(data))}" data-heading="${esc(heading)}" data-hint="${esc(hint)}">${text}</button>`;
function status(value) {
  const tone = ['failed','uncertain','review'].includes(value) ? 'red' :
    ['current','confirmed','issued','redeemed','sent','done'].includes(value) ? 'green' :
    ['adding','won','running','queued','pending','scheduled'].includes(value) ? 'gold' : '';
  return badge(label(statuses,value),tone);
}

function table(columns,rows,noRows,search=false) {
  if (!rows.length) return empty(noRows);
  return `<div class="scroll" tabindex="0"><table>
    <thead><tr>${columns.map(c=>`<th scope="col">${c}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(cells=>`<tr${search ? ' data-order' : ''}>${cells.map(cell=>`<td>${cell}</td>`).join('')}</tr>`).join('')}</tbody>
    </table></div>${search ? '<p hidden id="no-results" class="empty">Заказ с таким номером не найден</p>' : ''}`;
}

function calendar(timezone) {
  const format = new Intl.DateTimeFormat('ru-RU',{timeZone:timezone,day:'2-digit',month:'2-digit',year:'2-digit',
    hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
  return value => Number.isFinite(value) ? `<time datetime="${new Date(value).toISOString()}">${format.format(value)}</time>` : '—';
}

function campaign(d) {
  if (d.pool.closed || d.now >= d.close) return badge('Приём завершён');
  if (!Number.isFinite(d.start) || !Number.isFinite(d.close)) return badge('Период не задан','gold');
  if (d.now < d.start) return badge('До старта','gold');
  if (d.pool.paused) return badge('Приём на паузе','gold');
  return badge('Приём открыт','green');
}

function distribution(pool) {
  const total = pool.prizes.reduce((sum,p) => sum + Number(p.limit),0);
  const used = pool.prizes.reduce((sum,p) => sum + Number(p.won ?? 0),0);
  const unavailable = Math.max(0,total-used-pool.reserved-pool.free);
  const items = [
    ['Свободно',Number(pool.free),'mint'],['В резерве',Number(pool.reserved),'amber'],
    ['Разыграно',used,'silver'],['Недоступно',unavailable,'grey'],
  ];
  let offset = 0;
  const arcs = items.map(([,size,tone]) => {
    const start = offset;
    offset += size;
    return size ? `<circle cx="80" cy="80" r="70" class="${tone}" pathLength="${total}"
      stroke-dasharray="${size} ${total}" stroke-dashoffset="-${start}"/>` : '';
  }).join('');
  return `<div class="distribution"><div class="ring">
    <svg viewBox="0 0 160 160" aria-hidden="true">${arcs}</svg>
    <div><strong>${esc(pool.free)}</strong>из ${total}</div></div>
    <dl>${items.map(([name,count,tone])=>`<div><dt><i class="${tone}"></i>${name}</dt><dd>${count}</dd></div>`).join('')}</dl></div>`;
}

function overview(d) {
  const all = d.orders.flatMap(o=>o.history);
  const manual = all.filter(a=>a.mode==='manual').length;
  const auto = all.filter(a=>a.mode==='auto').length;
  const delivered = all.filter(a=>['current','issued','redeemed'].includes(a.status)).length;
  const waiting = d.orders.filter(o=>!o.cancelled && o.remaining > 0 && !o.manualOnly).sort((a,b)=>a.dueAt-b.dueAt);
  const stats = [['Вручную',manual,'orders'],['Автоматически',auto,'schedule'],
    ['Призы выданы',delivered,'orders'],['Требуют внимания',d.issues.length,'errors']];
  return `<div class="summary">
    <section>${title('Фонд попыток',link('prizes','К призам'))}${distribution(d.pool)}</section>
    <section>${title('Результаты',link('orders','Заказы · '+d.orders.length))}
      <div class="stats">${stats.map(([name,count,view])=>
        `<a href="?view=${view}"><span>${name}</span><strong class="${view==='errors' && count ? 'danger' : ''}">${count}</strong></a>`).join('')}</div></section>
    </div>
    <section>${title('Ближайшие автопрокрутки',link('schedule','Весь план'))}
      ${table(['Заказ','Доставка','Осталось','Авторозыгрыш','Напоминание'],waiting.slice(0,5).map(o=>[
        d.order(o),esc(o.country),esc(o.remaining),d.time(o.dueAt),reminder(d,o),
      ]),'Нет запланированных автопрокруток')}</section>
    <section>${title('Ошибки и конфликты',link('errors','Все ошибки'))}
      ${table(['Заказ','Этап','Причина'],d.issues.slice(0,4).map(j=>[
        d.name(j.orderId),label(jobs,j.type),problem(j),
      ]),'Открытых ошибок нет')}</section>`;
}

function prizes(d,params) {
  const group = Object.hasOwn(groups,params.get('group')) ? params.get('group') : 'DE';
  const selector = `<div class="groups" aria-label="Группа стран">${Object.entries(groups).map(([id,text])=>
    `<a href="?view=prizes&amp;group=${id}" ${group===id ? 'aria-current="true"' : ''}>${text}</a>`).join('')}</div>`;
  const rows = d.groups[group];
  function list(subset,emptyText) {
    return table(['Сектор и SKU','Лимит','Остаток','Выигрыши','Базовый шанс','Сейчас','Статус',...(d.admin?['Действие']:[])],
      subset.map(p=>[
        `<b class="prize-name">${esc(p.sector+1)}. ${esc(p.label)}</b>${small(p.skus?.length ? p.skus.map(esc).join(' · ') : euro(p.amount))}`,
        esc(p.limit),esc(p.remaining),esc(p.drawn ?? p.won),percent(p.baseChance)+(p.locked ? small('Закреплён') : ''),percent(p.chance),
        p.reason ? badge(label(reasons,p.reason)) : badge('Доступен','green'),
        ...(d.admin?[action('Изменить',p.label,'Лимит сектора — '+p.limit+'. Для увеличения используйте «Пополнить». Изменение действует для всех стран.',{
          type:'stock',sector:p.sector,remaining:p.remaining,disabled:p.disabled,limit:p.limit,
        })+' '+action('Пополнить',p.label,'Базовые шансы сохранятся. Изменение не резервирует товар в Shopify.',{
          type:'refill',sector:p.sector,
        })]:[]),
      ]),emptyText);
  }
  const active = rows.filter(p=>!p.disabled);
  const disabled = rows.filter(p=>p.disabled);
  const restore = d.admin ? action('Восстановить исходные проценты','Восстановить исходные проценты?',
    'Вернутся стартовые шансы всех секторов. Все фиксации снимутся. Остатки и выигрыши сохранятся.',
    {type:'restoreOdds',oddsRevision:d.pool.oddsRevision}) : '';
  const odds = d.pool.prizes.map(({sector,label,baseChance,locked})=>({sector,label,baseChance,locked}));
  return `<section ${d.admin ? 'data-odds="'+esc(JSON.stringify(odds))+'" data-revision="'+d.pool.oddsRevision+'"' : ''}>${title('Шансы по направлениям',restore)}${selector}
    ${d.pool.inventoryError ? '<p role="alert">Нет подтверждения остатков Shopify. Проверьте склад, варианты и доступ к остаткам.</p>' : ''}
    ${d.pool.shortage ? '<p role="alert">Недостаточно призов для выданных попыток. Приём и розыгрыш приостановлены до пополнения.</p>' : ''}
    <p class="note">Остаток общий для всех стран. Выигрыши включают отозванные призы. Шансы округлены до пяти знаков.</p>
    ${list(active,'Все секторы отключены')}</section>
    <section>${title('Отключённые позиции · '+disabled.length)}${list(disabled,'Отключённых позиций нет')}</section>`;
}

function orders(d) {
  const completed = new Map(d.jobs.filter(j=>j.type==='delivery' && j.status==='done')
    .map(j=>[j.orderId+'/'+j.awardId,j.id]));
  const batches = new Map(d.jobs.filter(j=>j.type==='giftBatch' && j.status==='done').map(j=>[j.orderId,j.id]));
  function deliveryStatus(o,a) {
    if (a.kind!=='gift') return a.status;
    if (a.released) return 'returned';
    if (o.giftDeliveryMode!=='batch-v1') return a.status;
    if (a.status==='current') return 'confirmed';
    if (a.status==='failed' || o.conflict) return 'review';
    if (a.status==='won') return o.remaining ? 'waiting' : 'adding';
    return a.status;
  }
  const checked = new Set(d.jobs.filter(j=>j.type==='returnGift').map(j=>j.orderId+'/'+j.awardId));
  function returnControl(o,a) {
    const key=o.orderId+'/'+a.id;
    if (!d.admin || !o.cancelled || a.kind!=='gift' || a.status!=='current' ||
        a.released || (!completed.has(key) && !batches.has(o.orderId)) || checked.has(key)) return '';
    return action('Проверить возврат','Проверить возврат подарка',
      d.plainName(o.orderId)+' · '+a.label+'. В фонд вернётся только подтверждённый неотгруженный подарок.',
      completed.has(key) ? {type:'checkGift',jobId:completed.get(key)} :
        {type:'checkGift',jobId:batches.get(o.orderId),awardId:a.id});
  }
  const search = d.orders.length ? `<input type="search" id="search" autocomplete="off" aria-label="Номер заказа Shopify" placeholder="Номер заказа Shopify">` : '';
  return `<section>${title('Заказы · '+d.orders.length,search)}
    ${table(['Заказ','Оплата','Доставка','Положено','Выделено','Сыграно','Выигрыши и выдача'],d.orders.map(o=>{
      const wins = o.history.map((a,i)=>`<div class="win"><b>${i+1}. ${esc(a.label)}</b> ${status(deliveryStatus(o,a))}${returnControl(o,a)}
        ${small([a.sku,a.variantLabel,a.mode==='auto' ? 'Автоматически' : 'Вручную'].filter(Boolean).map(esc).join(' · ')+' · '+d.time(a.createdAt))}</div>`);
      return [
        d.order(o)+small(d.time(o.paidAt)),esc(o.amount)+' '+esc(o.currency)+small(euro(o.cents == null ? null : o.cents/100)+
          (o.simulated ? ' · Имитация' : ''))+(o.currentCents!=null ? small('После возврата · '+euro(o.currentCents/100)) : ''),
        esc(o.country),esc(o.entitled),esc(o.allocated),esc(o.history.length),
        wins.length ? `<details><summary>История · ${wins.length}</summary>${wins.join('')}</details>` : '—',
      ];
    }),'Пока нет оплаченных заказов',true)}</section>`;
}

function reminder(d,o) {
  const job = d.byJob.get(o.orderId+'|reminder');
  return status(job?.status || o.reminder) + small(d.time(o.remindAt));
}

function schedule(d) {
  const sorted = [...d.orders].sort((a,b)=>Number(!a.remaining)-Number(!b.remaining) || Number(!!a.manualOnly)-Number(!!b.manualOnly) || a.dueAt-b.dueAt);
  return `<section>${title('План и выполнение')}
    ${table(['Заказ','Оплата','Осталось','Напоминание','План розыгрыша','Задание и последняя отметка'],sorted.map(o=>{
      const job = d.byJob.get(o.orderId+'|auto');
      return [d.order(o),d.time(o.paidAt),esc(o.remaining),reminder(d,o),o.manualOnly ? 'Без срока' : d.time(o.dueAt),
        status(job?.status || (o.cancelled ? 'cancelled' : o.remaining ? 'scheduled' : 'skipped'))+small(d.time(job?.events.at(-1)?.at))];
    }),'План появится после первой оплаты')}</section>`;
}

function codes(d) {
  const receipts = new Map(d.jobs.filter(j=>j.type==='receipt').map(j=>[j.orderId+'/'+j.awardId,j.status]));
  const rows = d.orders.flatMap(o=>o.history.flatMap((a,i)=>a.kind==='card' ? [[
    d.order(o),String(i+1),euro(a.amount),`<code>${esc(a.code)}</code>`,d.time(a.expiresAt),
    status(a.status==='issued' && a.expiresAt && a.expiresAt<=d.now ? 'expired' : a.status),
    status(a.mode==='auto' ? d.byJob.get(o.orderId+'|summary')?.status : receipts.get(o.orderId+'/'+a.id)),
  ]] : []));
  return `<section>${title('Промокоды · '+rows.length)}
    ${table(['Заказ','Попытка','Номинал','Код','Действует до','Состояние','Письмо'],rows,'Пока нет выигрышей с промокодом')}</section>`;
}

function problemsTable(d) {
  const log = d.jobs.filter(j=>['sent','done','skipped','handed_off'].includes(j.status) && j.events.some(e=>e.error));
  function controls(j) {
    if (j.status!=='failed') return '—';
    const name = d.plainName(j.orderId);
    const retry = action('Повторить','Повторить задание',jobs[j.type]+' · '+name+
      '. Сохранённый выигрыш не изменится.',{type:'retry',jobId:j.id});
    if (j.type!=='returnGift' || j.error!=='CANCEL_REVIEW') return retry;
    const order = d.orders.find(o=>o.orderId===j.orderId);
    const gift = order?.history.find(a=>a.id===j.awardId);
    if (!order?.cancelled || gift?.kind!=='gift' || gift.status!=='current' || gift.released) return retry;
    const hint = [name,gift.label,gift.sku].filter(Boolean).join(' · ')+
      '. Подтвердите только после сверки со складом, что подарок не отгружен и не будет отправлен. '+
      'Одна единица вернётся в фонд, ошибка закроется. Заказ в Shopify не изменится.';
    return retry+' '+action('Подтвердить отмену','Подтвердить отмену подарка',hint,
      {type:'confirmCancellation',jobId:j.id});
  }
  function list(rows,message) {
    return table(['Заказ','Этап и попытка','Причина','Статус','История повторов',...(d.admin?['Действие']:[])],rows.map(j=>{
      const history = j.events.map(e=>`<div class="win">${d.time(e.at)} ${status(e.status)}${e.error ? small(problem(e)) : ''}</div>`);
      const attempt = j.awardId ? small(esc(String(j.awardId).replace(/^wheel-spin-/,'№ '))) : '';
      const next = j.status==='queued' && j.due ? small('Следующий запуск · '+d.time(j.due)) : '';
      return [d.name(j.orderId),label(jobs,j.type)+attempt,problem(j),status(j.status)+next,
        history.length ? `<details><summary>События · ${history.length}</summary>${history.join('')}</details>` : '—',
        ...(d.admin?[controls(j)]:[])];
    }),message);
  }
  const mail = failedMail(d);
  const check = mail ? `<section>${title('Доступ Shopify для писем · '+d.name(mail.orderId),
    link('errors&amp;check=mail','Проверить без отправки'))}
    ${(d.mailChecks || []).map(([field,result])=>`<p>${esc(field)} — ${esc(result)}</p>`).join('')}</section>` : '';
  return `${check}<section>${title('Требуют внимания · '+d.issues.length)}
    ${list(d.issues,'Открытых ошибок нет')}</section>
    <section>${title('История устранённых ошибок')}${list(log,'История пока пуста')}</section>`;
}

function auditValue(value) {
  if (typeof value === 'boolean') return value ? 'Да' : 'Нет';
  if (value && typeof value === 'object') {
    const captions = {limit:'Лимит',stockLines:'Остатки по SKU',odds:'Базовые шансы',paused:'Пауза',disabled:'Отключён',remaining:'Остаток',status:'Статус',sector:'Сектор',orders:'Заказы',
      jobs:'Задания',free:'Свободно',reserved:'В резерве',closed:'Закрыто',tries:'Попытки'};
    return Object.entries(value).map(([key,v])=>label(captions,key)+' · '+auditValue(key==='sector' ? v+1 : v)).join('<br>');
  }
  return label(statuses,value);
}

function settings(d) {
  const active = !d.pool.closed && d.now >= d.start && d.now < d.close;
  const pause = d.pool.paused ? action('Возобновить приём','Возобновить приём','Новые заказы смогут участвовать в акции.',{type:'resume'},'primary') :
    action('Приостановить приём','Приостановить приём','Уже выданные резервы сохранятся.',{type:'pause'});
  const reset = d.environment === 'dev' ? action('Сбросить статистику','Сбросить тестовую статистику',
    'Тестовые резервы, выигрыши и задания будут удалены. Изменения в магазине сохранятся.',{type:'reset'},'danger') : '';
  const controls = `<section>${title('Приём заказов',campaign(d))}
    <div class="actions">${active ? pause : ''}${reset}</div></section>`;
  const access = `<section>${title('Доступ сотрудников')}
    ${table(['Адрес','Роль','Статус','Действие'],[
      [esc(d.identity),'Администратор',badge('Активен','green'),'—'],
      ...[...(d.admins || []).map(v=>({...v,admin:true})),...d.viewers].map(v=>[esc(v.email),v.admin?'Администратор':'Просмотр',v.enabled ? badge('Активен','green') : badge('Отключён'),
        action(v.enabled?'Отозвать':'Разрешить',v.enabled?'Отозвать доступ':'Разрешить доступ',v.email,
          {type:'access',email:v.email,enabled:!v.enabled})]),
    ])}</section>`;
  const {page,pages,entries,total} = d.audit;
  const pager = pages > 1 ? `<div class="actions">
    ${page>1?`<a href="?view=settings&amp;page=${page-1}">Новее</a>`:''}
    ${page} / ${pages}
    ${page<pages?`<a href="?view=settings&amp;page=${page+1}">Ранее</a>`:''}</div>` : '';
  const journal = `<section>${title('Журнал изменений · '+total,pager)}
    ${table(['Дата и автор','Действие','Причина','Было','Стало'],entries.map(e=>[
      d.time(e.at)+small(esc(e.actor)),label(changes,e.type)+small(esc(e.email ?? e.jobId ?? (e.sector!=null ? '№ '+(e.sector+1) : ''))),
      esc(e.reason),auditValue(e.before),auditValue(e.after),
    ]),'Изменений пока нет')}</section>`;
  return controls + access + journal;
}

const views = {overview,prizes,orders,schedule,codes,errors:problemsTable,settings};
function prepare(data) {
  const admin = data.role === 'admin';
  const time = calendar(data.timezone || 'UTC');
  const orders = [...data.orders].sort((a,b)=>b.paidAt-a.paidAt);
  const names = new Map(orders.map(o=>[o.orderId,o.name]));
  const plainName = id => names.get(id) || id?.split('/').at(-1) || '—';
  const name = id => `<b>${esc(plainName(id))}</b>`;
  const order = o => name(o.orderId)+(o.cancelled?small(badge('Отменён')):'')+(o.conflict?small(badge('Конфликт адреса','red')):'');
  const byJob = new Map(data.jobs.map(j=>[j.orderId+'|'+j.type,j]));
  const issues = data.jobs.filter(j=>['failed','uncertain'].includes(j.status) ||
    (['queued','running','sending'].includes(j.status) && (j.error || j.events.some(e=>e.error))));
  for (const o of orders) {
    if (o.conflict && !issues.some(j=>j.orderId===o.orderId && j.error==='COUNTRY_CONFLICT')) {
      issues.push({orderId:o.orderId,type:'sync',status:'uncertain',error:'COUNTRY_CONFLICT',events:[]});
    }
  }
  return {...data,orders,admin,time,name,plainName,order,byJob,issues};
}

export function renderDashboard(data,params,nonce) {
  const d = prepare(data);
  const valid = key => Object.hasOwn(views,key) && (key !== 'settings' || d.admin);
  const view = valid(params.get('view')) ? params.get('view') : 'overview';
  const navigation = Object.entries(tabs).filter(([id])=>valid(id)).map(([id,[text,path]])=>
    `<a href="?view=${id}" ${view===id?'aria-current="page"':''}>${icon(path)}${text}
      ${id==='errors' && d.issues.length ? `<span class="count">${d.issues.length}</span>` : ''}</a>`).join('');
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <title>${tabs[view][0]} · IMÉN Wheel Dashboard</title>
    <style nonce="${nonce}">${styles}</style></head>
    <body><div class="layout"><aside><div class="brand"><strong>IM<span>É</span>N</strong><span>Рождественское колесо</span></div>
    <nav aria-label="Разделы панели">${navigation}</nav>
    <div class="identity">${esc(d.identity)}${small(d.admin?'Администратор':'Только просмотр')}
      <a href="/cdn-cgi/access/logout" title="Выйти из Cloudflare Access">Выйти</a></div></aside>
    <main><header><div class="topline">
      <div class="heading"><h1>${tabs[view][0]}</h1>${d.environment==='dev' ? badge('DEV','gold') : badge('Основной магазин')}</div>
      <div class="refresh"><span>Обновлено ${d.time(d.now)}<small>${esc(d.timezone || 'UTC')}</small></span>
        <button id="reload" type="button" title="Обновить данные" aria-label="Обновить данные">${icon('M20 12a8 8 0 1 1-2-5l2 2M20 3v6h-6')}</button></div>
    </div><div class="period">${campaign(d)} <span>${d.time(d.start)} — ${d.time(d.close)}</span>
      <span class="mobile-zone">${esc(d.timezone || 'UTC')}</span></div></header>
      ${views[view](d,params)}</main></div>
    ${d.admin ? dialog : ''}<script nonce="${nonce}">${client}</script></body></html>`;
}

const dialog = `<dialog aria-labelledby="change-title">
  <form id="confirm" autocomplete="off">
    <h2 id="change-title"></h2><p id="hint"></p>
    <fieldset id="refill" hidden disabled></fieldset>
    <fieldset id="stock" hidden disabled>
      <label>Остаток после уменьшения<input type="number" min="0" step="1" name="remaining" required></label>
      <label>Базовый шанс, %<input type="number" min="0.00001" max="99.99999" step="0.00001" name="percent" required></label>
      <label class="check"><input type="checkbox" name="locked"> Зафиксировать базовый шанс</label>
      <p class="note">Разница распределяется пропорционально между всеми незакреплёнными призами, включая промокоды. Новые шансы действуют со следующей прокрутки, в том числе для оплаченных заказов. Страна и наличие влияют на итоговый шанс.</p>
      <p id="delta" aria-live="polite"></p>
      <details id="preview"><summary>Изменения базовых шансов</summary>
        <table><thead><tr><th>Приз</th><th>Было, %</th><th>Станет, %</th><th>Δ, п. п.</th></tr></thead><tbody></tbody></table>
      </details>
      <label class="check"><input type="checkbox" name="disabled"> Отключить сектор</label>
    </fieldset>
    <label>Причина изменения<input name="reason" required maxlength="280" placeholder="Для журнала изменений"></label>
    <p role="alert" hidden></p>
    <div class="actions"><button type="button" id="cancel">Отмена</button><button class="primary">Подтвердить</button></div>
  </form></dialog>`;
