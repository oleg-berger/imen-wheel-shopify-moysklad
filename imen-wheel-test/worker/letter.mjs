import {mailImage} from '../shared/public-assets.mjs';

// Inline styles and presentation tables keep the order information usable without CSS or images.
const greetings = {
  ru:['Рождественское колесо','Спасибо за заказ!','К Рождеству мы приготовили для вас подарки. Откройте свой заказ и прокрутите колесо. Каждая попытка принесёт подарок!','Поздравляем!','Вы выиграли сертификат IMÉN! Скопируйте промокод и введите его при оформлении следующего заказа.','Ваши подарки','Мы разыграли оставшиеся попытки за вас. Вот все подарки, которые вы получили за этот заказ.','С Рождеством!','Команда IMÉN','Промокод'],
  en:['Christmas wheel','Thank you for your order!','We’ve prepared a Christmas surprise for you. Open your order and spin the wheel. Every spin brings a gift!','Congratulations!','You won an IMÉN gift card. Copy the code and enter it at checkout on your next order.','Your gifts','We spun the wheel for you. Here are all your gifts, including any you won yourself.','Merry Christmas!','The IMÉN team','Discount code'],
  de:['Weihnachtsglücksrad','Danke für deine Bestellung!','Zu Weihnachten haben wir eine Überraschung für dich. Öffne deine Bestellung und drehe am Glücksrad. Bei jeder Drehung gewinnst du ein Geschenk!','Herzlichen Glückwunsch!','Du hast eine IMÉN Geschenkkarte gewonnen. Kopiere den Code und gib ihn bei deiner nächsten Bestellung an der Kasse ein.','Deine Geschenke','Wir haben für dich gedreht. Hier findest du alle Geschenke, auch die, die du selbst gewonnen hast.','Frohe Weihnachten!','Dein IMÉN Team','Rabattcode'],
  fr:['Roue de Noël','Merci pour votre commande !','Pour Noël, nous vous avons préparé une surprise. Ouvrez votre commande et faites tourner la roue. Un cadeau vous attend à chaque tour !','Félicitations !','Vous avez gagné une carte cadeau IMÉN. Copiez le code et saisissez-le au moment de payer votre prochaine commande.','Vos cadeaux','Nous avons tourné la roue pour vous. Voici tous vos cadeaux, y compris ceux que vous avez gagnés vous-même.','Joyeux Noël !','L’équipe IMÉN','Code promo'],
  es:['Ruleta de Navidad','¡Gracias por tu pedido!','Esta Navidad tenemos una sorpresa para ti. Abre tu pedido y gira la ruleta. ¡Cada giro tiene regalo!','¡Enhorabuena!','Has ganado una tarjeta regalo IMÉN. Copia el código e introdúcelo al pagar tu próximo pedido.','Tus regalos','Hemos girado la ruleta por ti. Aquí tienes todos los regalos de tu pedido, incluidos los que ganaste al jugar.','¡Feliz Navidad!','El equipo de IMÉN','Código de descuento'],
  he:['גלגל חג המולד','תודה על ההזמנה!','הכנו לך הפתעה לחג המולד. אפשר לפתוח את ההזמנה ולסובב את הגלגל. בכל סיבוב מחכה לך מתנה!','מזל טוב!','זכית בכרטיס מתנה של IMÉN. אפשר להעתיק את הקוד ולהזין אותו בקופה בהזמנה הבאה.','המתנות שלך','סובבנו עבורך את הגלגל. כאן מופיעות כל המתנות בהזמנה, כולל אלו שכבר זכית בהן.','חג מולד שמח!','צוות IMÉN','קוד הנחה'],
};
const esc = text=>String(text).replace(/[<>&"']/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&#39;'}[c]));
const table = 'role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0"';
const dark = '#101e1c';
const green = '#126345';
const muted = '#53635c';

export function letter({kind,lang,subject,cta,url,lines,items=[],rules}) {
  const words = greetings[lang];
  const index = {wheel:1,card:3,gift:5}[kind];
  const [title,intro] = words.slice(index,index+2);
  const dir = lang==='he'?'rtl':'ltr';
  const align = dir==='rtl'?'right':'left';
  const signature = words.slice(7,9);
  const preheader = kind==='wheel' ? lines[0] : kind==='card' ? items[0].name : intro;
  const row = (content,style='')=>`<tr><td style="${style}">${content}</td></tr>`;
  const list = items.map(({name,status,code,expiry})=>{
    if (code) return row(`<table ${table} bgcolor="#e9f5ee" style="border-radius:24px;color:${dark}">
      ${row(esc(name),'padding:18px 16px 12px;font-size:21px;font-weight:bold;text-align:center')}
      ${row(esc(words[9]),'border-top:1px dashed #94b7a6;padding:14px 8px 4px;text-align:center;color:'+green+';font-size:13px')}
      ${row('<span class="voucher" dir="ltr" style="display:block;margin:auto;user-select:all;word-break:break-all;overflow-wrap:anywhere">'+esc(code)+'</span>','padding:0 12px;text-align:center;font:bold 15px/23px Courier New,monospace;color:'+green)}
      ${row(esc(expiry),'padding:9px 12px 18px;text-align:center;font-size:13px;color:'+muted)}
    </table>`,'padding-top:14px');
    return row(`<b>${esc(name)}</b><br><span style="color:${muted};font-size:14px">${esc(status)}</span>`,
      'padding:14px 0;border-bottom:1px solid #dce6df;font-size:16px;line-height:23px');
  }).join('');
  const content = kind==='wheel'
    ? row(esc(lines[0]),'padding:14px 10px;background:#e9f5ee;color:'+green+';font-weight:bold;font-size:18px;text-align:center;border-radius:22px')
    : list;
  const text=[words[0],title,intro,...lines,cta,url,...signature].join('\n\n');
  const html=`<!doctype html><html lang="${lang}" dir="${dir}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <style>@media(max-width:480px){.pad{padding:22px 16px!important}.headline{font-size:29px!important}.outer{padding:10px 7px!important}.brand{width:82px!important}.art{padding:0 10px!important}.banner{border-radius:19px!important}.panel{border-radius:26px!important}.voucher{font-size:13px}}@media(max-width:360px){.voucher{max-width:21ch;font-size:15px}}</style></head>
  <body style="margin:0;background:#eef1ee;color:${dark};font-family:Arial,sans-serif">
  <div style="display:none;max-height:0;overflow:hidden;mso-hide:all">${esc(preheader)}</div>
  <table ${table} bgcolor="#eef1ee"><tr><td align="center" class="outer" style="padding:24px 10px">
  <!--[if mso]><table width="600" align="center"><tr><td><![endif]-->
  <table ${table} bgcolor="#ffffff" class="panel" style="border-radius:34px;overflow:hidden;width:100%;max-width:600px;font-family:Arial,sans-serif;color:${dark};table-layout:fixed">
  ${row('<img class="brand" src="'+mailImage('wordmark')+'" width="96" alt="IMÉN Nails" style="display:block;margin:0 auto;width:96px;height:auto;border:0">','padding:19px 0 16px;text-align:center')}
  <tr><td class="art" style="padding:0 16px">
    <img class="banner" alt="" src="${mailImage(kind)}" width="568" style="display:block;border:0;border-radius:24px;width:100%;height:auto;max-width:568px">
  </td></tr>
  <tr><td class="pad" dir="${dir}" align="${align}" style="padding:25px 7% 30px">
  <table ${table} style="table-layout:fixed;color:${dark};font:16px/25px Arial,sans-serif;text-align:${align}">
  ${row('<span style="color:#9c6d2a">✦</span>&nbsp; '+esc(words[0]),'font:bold 11px/18px Arial,sans-serif;letter-spacing:1.7px;text-transform:uppercase;color:'+green+';padding-bottom:9px')}
  ${row('<h1 class="headline" style="margin:0;font:normal 36px/1.14 Georgia,serif;color:'+dark+'">'+esc(title)+'</h1>','padding-bottom:12px')}
  ${row(esc(intro),'padding-bottom:16px')}
  ${content}
  ${rules?row(esc(rules),'font:14px/21px Arial;color:'+muted+';padding-top:13px'):''}
  ${row('<table '+table+'><tr><td align="center" bgcolor="'+green+'" style="border-radius:40px;mso-padding-alt:16px"><a href="'+esc(url)+'" style="display:block;border-radius:40px;padding:15px 10px;color:white;text-decoration:none;font:bold 16px/21px Arial">'+esc(cta)+'</a></td></tr></table>','padding:22px 0')}
  ${row(esc(signature[0])+'<br><b>'+esc(signature[1])+'</b>','font-size:15px;line-height:23px;color:#355347')}
  </table></td></tr>
  </table><!--[if mso]></td></tr></table><![endif]--></td></tr></table></body></html>`;
  return {subject,html,text,art:kind};
}
