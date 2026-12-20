import {letter} from './letter.mjs';
import {prizeName} from './locales.mjs';
import {fault,paid} from './shopify.mjs';

export const flowQueries = {
  counter:`mutation WheelCounter($fields:[MetafieldsSetInput!]!) {
    metafieldsSet(metafields:$fields) { metafields { key } userErrors { field message } }
  }`,
  trigger:`mutation WheelReminder($handle:MetaobjectHandleInput!, $entry:MetaobjectUpsertInput!) {
    metaobjectUpsert(handle:$handle,metaobject:$entry) { metaobject { id } userErrors { field message } }
  }`,
};

export function optedIn(order) {
  const contact = order.customer?.defaultEmailAddress;
  return paid(order) && !!order.email && contact?.marketingState === 'SUBSCRIBED' &&
    contact.emailAddress?.trim().toLowerCase() === order.email.trim().toLowerCase();
}
export function testRecipient(env,email) {
  if (env.ENVIRONMENT === 'production') return;
  const allowed = (env.DEV_EMAILS || '').toLowerCase().split(',').map(s=>s.trim()).filter(Boolean);
  if (!allowed.includes(email.trim().toLowerCase())) throw fault('EMAIL_CONFIG');
}

// Messaging exposes customer.orders rather than Flow's triggering order. Keep
// just one order visible per customer while a reminder is being rendered.
// The check and write are synchronous inside the single campaign object.
export function claimReminder(kv, jobs, meta, customerId, env) {
  if (!/^gid:\/\/shopify\/Customer\/[1-9]\d*$/.test(customerId)) throw fault('FLOW_CONFIG');
  const now = Date.now();
  const key = 'flow:'+meta.orderId;
  const previous = kv.get(key);
  if (previous?.customerId && previous.customerId !== customerId) throw fault('FLOW_CONFIG');
  for (const id of jobs.purchases()) {
    if (id === meta.orderId) continue;
    const other = kv.get('flow:'+id);
    if (other?.customerId === customerId && other.until > now) return {retryAt:other.until};
  }
  const until = Math.min(meta.dueAt,now+(env.ENVIRONMENT==='dev'?30_000:120_000));
  kv.put(key,{customerId,until});
  return {until};
}

export async function writeCounter(admin,meta,remaining,until) {
  const fields = Object.entries({
    remaining:['number_integer',String(remaining)],
    deadline:['number_integer',String(Math.floor(meta.dueAt/1000))],
    notice_until:['number_integer',String(Math.floor((until || 0)/1000))],
    locale:['single_line_text_field',meta.language],
  }).map(([key,[type,value]])=>({ownerId:meta.orderId,namespace:'imen_wheel',key,type,value}));
  const {metafieldsSet:r} = await admin(flowQueries.counter,{fields});
  if (r?.metafields?.length !== fields.length || r.userErrors.length ||
      fields.some(field=>!r.metafields.some(m=>m.key===field.key))) throw fault('FLOW_CONFIG');
}

// Shopify Flow's built-in "Metaobject entry created" runs only on creation.
// A retry upserts the same handle, even after losing the response to the first request.
export async function handoff(admin,meta,remaining) {
  const orderNumber = meta.orderId.split('/').pop();
  const handle = {type:'$app:imen_wheel_reminder',handle:'winter-26-'+orderNumber};
  const entry = {fields:[
    {key:'order_number',value:orderNumber},
    {key:'attempts',value:String(remaining)},
    {key:'locale',value:meta.language},
  ]};
  const {metaobjectUpsert:r} = await admin(flowQueries.trigger,{handle,entry});
  if (!r?.metaobject?.id || r.userErrors.length) throw fault('FLOW_CONFIG');
}

const copy = {
  ru:['Ваши подарки IMÉN','Ваш промокод IMÉN','Открыть заказ','Действует до','Промокод можно использовать один раз. Если стоимость товаров меньше номинала сертификата, остаток сгорит. Код не суммируется с другими скидками и не действует на доставку.','Добавлено за 0 €','Использован','Недействителен'],
  en:['Your IMÉN gifts','Your IMÉN discount code','View order','Valid until','Use once on products. Any unused balance is lost. Shipping is separate. Cannot be combined with other discounts.','Added for €0','Used','Inactive'],
  de:['Deine IMÉN Geschenke','Dein IMÉN Rabattcode','Bestellung ansehen','Gültig bis','Einmalig für Produkte einlösbar. Restguthaben verfällt. Versand wird separat berechnet. Nicht mit anderen Rabatten kombinierbar.','Für 0 € hinzugefügt','Eingelöst','Ungültig'],
  fr:['Vos cadeaux IMÉN','Votre code promo IMÉN','Voir la commande','Valable jusqu’au','Une seule utilisation sur les produits. Le solde non utilisé est perdu. Frais de livraison en sus. Non cumulable avec d’autres réductions.','Ajouté à 0 €','Utilisé','Inactif'],
  es:['Tus regalos IMÉN','Tu código de descuento IMÉN','Ver pedido','Válido hasta','Un solo uso en productos. El saldo restante se pierde. El envío se paga aparte. No se acumula con otros descuentos.','Añadido por 0 €','Usado','Inactivo'],
  he:['המתנות שלך מ־IMÉN','קוד ההנחה שלך מ־IMÉN','לצפייה בהזמנה','בתוקף עד','לשימוש חד־פעמי על מוצרים. היתרה שלא נוצלה תתבטל. דמי משלוח בנפרד. אין כפל הנחות.','נוסף ב־0 €','מומש','לא בתוקף'],
};
export function mailContent(snapshot,awardId,url,language='en',now=Date.now()) {
  if (new URL(url).protocol !== 'https:') throw fault('INVALID_ORDER_LINK');
  const lang = Object.hasOwn(copy,language) ? language : 'en';
  const [summary,receipt,cta,until,rules,gift,used,inactive] = copy[lang];
  const items = awardId ? snapshot.history.filter(a=>a.id === awardId && a.mode === 'manual' &&
    a.status === 'issued' && a.expiresAt > now) : snapshot.history;
  if (!items.length || snapshot.cancelled || (!awardId && !items.some(a=>a.mode === 'auto'))) return null;
  const subject = awardId ? receipt : summary;
  const entries = items.map(a=>{
    const name = prizeName(a,lang);
    if (a.kind === 'gift') return {name,status:a.status === 'current' ? gift : inactive};
    if (a.status === 'redeemed') return {name,status:used};
    if (a.status !== 'issued' || !a.code || a.expiresAt <= now) return {name,status:inactive};
    const expiry = new Intl.DateTimeFormat(lang,{dateStyle:'long',timeStyle:'short',timeZone:'UTC'}).format(a.expiresAt);
    return {name,code:a.code,expiry:until+' '+expiry+' UTC'};
  });
  const lines = entries.map(a=>a.name+' · '+(a.code?'\u2066'+a.code+'\u2069 · '+a.expiry:a.status));
  const conditions = entries.some(a=>a.code) ? rules : null;
  if (conditions) lines.push(conditions);
  return letter({kind:awardId?'card':'gift',lang,subject,cta,url,lines,items:entries,rules:conditions});
}
