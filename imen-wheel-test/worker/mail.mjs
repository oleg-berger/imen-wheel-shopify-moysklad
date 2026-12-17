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

export async function writeCounter(admin,meta,remaining) {
  const fields = Object.entries({
    remaining:['number_integer',String(remaining)],
    deadline:['number_integer',String(Math.floor(meta.dueAt/1000))],
    locale:['single_line_text_field',meta.language],
  }).map(([key,[type,value]])=>({ownerId:meta.orderId,namespace:'imen_wheel',key,type,value}));
  const {metafieldsSet:r} = await admin(flowQueries.counter,{fields});
  if (!r?.metafields?.length || r.userErrors.length) throw fault('FLOW_CONFIG');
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
  ru:['Ваши подарки IMÉN','Ваш промокод IMÉN','Открыть заказ','Действует до','Код действует один раз на товары. Остаток сгорает. Доставка оплачивается отдельно. С другими скидками не суммируется.','Добавлено за 0 €','Использован','Недействителен'],
  en:['Your IMÉN gifts','Your IMÉN discount code','View order','Valid until','Use once on products. Any unused balance is lost. Shipping is separate. Cannot be combined with other discounts.','Added for €0','Used','Inactive'],
  de:['Deine IMÉN Geschenke','Dein IMÉN Rabattcode','Bestellung ansehen','Gültig bis','Einmalig für Produkte einlösbar. Restguthaben verfällt. Versand wird separat berechnet. Nicht mit anderen Rabatten kombinierbar.','Für 0 € hinzugefügt','Eingelöst','Ungültig'],
  fr:['Vos cadeaux IMÉN','Votre code promo IMÉN','Voir la commande','Valable jusqu’au','Une seule utilisation sur les produits. Le solde non utilisé est perdu. Frais de livraison en sus. Non cumulable avec d’autres réductions.','Ajouté à 0 €','Utilisé','Inactif'],
  es:['Tus regalos IMÉN','Tu código de descuento IMÉN','Ver pedido','Válido hasta','Un solo uso en productos. El saldo restante se pierde. El envío se paga aparte. No se acumula con otros descuentos.','Añadido por 0 €','Usado','Inactivo'],
  he:['המתנות שלך מ־IMÉN','קוד ההנחה שלך מ־IMÉN','לצפייה בהזמנה','בתוקף עד','לשימוש חד־פעמי על מוצרים. היתרה שלא נוצלה תתבטל. דמי משלוח בנפרד. אין כפל הנחות.','נוסף ב־0 €','מומש','לא בתוקף'],
};
const escape = s=>String(s).replace(/[<>&"']/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&#39;'}[c]));
export function mailContent(snapshot,awardId,url,language='en',now=Date.now()) {
  if (new URL(url).protocol !== 'https:') throw fault('INVALID_ORDER_LINK');
  const lang = Object.hasOwn(copy,language) ? language : 'en';
  const [summary,receipt,cta,until,rules,gift,used,inactive] = copy[lang];
  const items = awardId ? snapshot.history.filter(a=>a.id === awardId && a.mode === 'manual' &&
    a.status === 'issued' && a.expiresAt > now) : snapshot.history;
  if (!items.length || snapshot.cancelled || (!awardId && !items.some(a=>a.mode === 'auto'))) return null;
  const subject = awardId ? receipt : summary;
  let withCode = false;
  const lines = items.map(a=>{
    const name = prizeName(a,lang);
    if (a.kind === 'gift') return name + ' · ' + (a.status === 'current' ? gift : inactive);
    if (a.status === 'redeemed') return name + ' · ' + used;
    if (a.status !== 'issued' || !a.code || a.expiresAt <= now) return name + ' · ' + inactive;
    withCode = true;
    const expiry = new Intl.DateTimeFormat(lang,{dateStyle:'long',timeStyle:'short',timeZone:'UTC'}).format(a.expiresAt);
    return name + ' · \u2066' + a.code + '\u2069 · ' + until + ' ' + expiry + ' UTC';
  });
  if (withCode) lines.push(rules);
  return {subject,text:[...lines,cta,url].join('\n'),
    html:`<main lang="${lang}" dir="${lang==='he'?'rtl':'ltr'}" style="font:16px/1.55 Arial;color:#202a25;max-width:560px;margin:auto">
    <p style="font-size:24px;letter-spacing:3px;color:#147650">IMÉN</p><h1>${escape(subject)}</h1>
    ${lines.map(line=>'<p>'+escape(line)+'</p>').join('')}
    <a style="display:inline-block;padding:14px 25px;background:#126646;color:white;border-radius:8px" href="${escape(url)}">${escape(cta)}</a></main>`};
}
