import {mailImage} from '../shared/public-assets.mjs';
import {fault} from './shopify.mjs';

// An order-specific status update, separate from the promotional wheel invitation.
const copy = {
  ru:['Попытки в колесе по вашему заказу IMÉN','Осталось попыток','Неиспользованные попытки по этому заказу будут разыграны автоматически','по времени Мадрида','Ничего делать не нужно.','Открыть заказ'],
  en:['Wheel spins for your IMÉN order','Spins remaining','Unused spins for this order will be drawn automatically on','Madrid time','No action is required.','View order'],
  de:['Glücksrad-Drehungen zu deiner IMÉN-Bestellung','Verbleibende Drehungen','Die übrigen Drehungen für diese Bestellung erfolgen automatisch am','Ortszeit Madrid','Du musst nichts tun.','Bestellung ansehen'],
  fr:['Tours de roue liés à votre commande IMÉN','Tours restants','Les tours inutilisés pour cette commande seront effectués automatiquement le','heure de Madrid','Vous n’avez rien à faire.','Voir la commande'],
  es:['Giros de la ruleta de tu pedido de IMÉN','Giros restantes','Los giros pendientes de este pedido se realizarán automáticamente el','hora de Madrid','No tienes que hacer nada.','Ver pedido'],
  he:['סיבובי הגלגל בהזמנת IMÉN שלך','סיבובים שנותרו','הסיבובים שנותרו בהזמנה זו יבוצעו אוטומטית בתאריך','שעון מדריד','אין צורך בפעולה נוספת.','הצגת ההזמנה'],
};

export function canSendOrderNotice(env,order,contact) {
  const address=contact.customer?.defaultEmailAddress;
  return env.ENVIRONMENT==='production' && env.ORDER_NOTICE_PROVIDER==='gmail' &&
    env.MAIL_PROVIDER==='gmail' && address?.marketingState==='NOT_SUBSCRIBED' &&
    !!order.customer?.id && order.customer.id===contact.customer.id &&
    !!contact.email?.trim() && address.emailAddress?.trim().toLowerCase()===contact.email.trim().toLowerCase();
}

export function orderNotice(count,url,meta) {
  const id=/^gid:\/\/shopify\/Order\/([1-9]\d*)$/.exec(meta.orderId)?.[1];
  const link=/^https:\/\/shopify\.com\/[1-9]\d*\/account\/orders\/([1-9]\d*)$/.exec(url);
  if (!id || link?.[1]!==id || !Number.isSafeInteger(count) || count<1 ||
      !Number.isFinite(meta.dueAt)) throw fault('EMAIL_CONFIG');
  const lang=Object.hasOwn(copy,meta.language)?meta.language:'en';
  const [subject,label,automatic,zone,note,cta]=copy[lang];
  const when=new Intl.DateTimeFormat(lang,{timeZone:'Europe/Madrid',day:'numeric',month:'long',
    year:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(meta.dueAt);
  const status=label+' — '+count;
  const details=automatic+' '+when+' ('+zone+').';
  const text=[subject,status,details,note,cta,url].join('\n\n');
  // Only fixed translations, formatted date, integer count and a validated Shopify link.
  const html=`<!doctype html><html lang="${lang}" dir="${lang==='he'?'rtl':'ltr'}">
  <head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
  <body style="margin:0;background:#eef1ee;color:#101e1c;font:16px/1.55 Arial,sans-serif">
  <div style="max-width:520px;margin:20px auto;background:white;border-radius:24px;padding:26px">
  <div style="text-align:center;padding:6px"><img src="${mailImage('wordmark')}" width="116" alt="IMÉN" style="color:#101e1c"></div>
  <h1 style="font:normal 28px/1.2 Georgia,serif">${subject}</h1>
  <p style="background:#e9f5ee;color:#126345;padding:14px;border-radius:16px;text-align:center"><b>${status}</b></p>
  <p>${details}</p><p>${note}</p>
  <a href="${url}" style="display:block;text-align:center;padding:14px;color:white;background:#126345;border-radius:28px;font-weight:bold;text-decoration:none">${cta}</a>
  </div></body></html>`;
  return {subject,text,html};
}
