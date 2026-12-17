import artwork from '../notifications/holiday.json' with {type:'json'};
import {letter} from './letter.mjs';
import {fault} from './shopify.mjs';
import {testRecipient} from './mail.mjs';

const base64 = text => {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i=0; i<bytes.length; i+=8192) binary += String.fromCharCode(...bytes.subarray(i,i+8192));
  return btoa(binary);
};
const mailbox = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+$/i;
const encoded = text => base64(text).match(/.{1,76}/g).join('\r\n');

// Fold long subjects between Unicode characters, never in the middle of an encoded word.
function subjectHeader(subject) {
  const parts = [''];
  for (const char of subject) {
    if (base64(parts.at(-1)+char).length > 56) parts.push('');
    parts[parts.length-1] += char;
  }
  return parts.map(part=>'=?UTF-8?B?'+base64(part)+'?=').join('\r\n ');
}

export function mime(from,to,message) {
  if (!mailbox.test(from) || !mailbox.test(to)) throw fault('EMAIL_CONFIG');
  const boundary = 'imen-' + crypto.randomUUID();
  const image = Object.hasOwn(artwork,message.art) && artwork[message.art];
  const related = 'related-'+boundary;
  const lines = [
    'From: =?UTF-8?B?SU3DiU4=?= <'+from+'>','To: '+to,
    'Subject: '+subjectHeader(message.subject),
    'Date: '+new Date().toUTCString(),'MIME-Version: 1.0',
    ...(message.reminder ? ['List-Unsubscribe: <mailto:'+from+'?subject=Unsubscribe>'] : []),
    ...(image?['Content-Type: multipart/related; boundary="'+related+'"','','--'+related]:[]),
    'Content-Type: multipart/alternative; boundary="'+boundary+'"','',
  ];
  for (const [type,body] of [['plain',message.text],['html',message.html]]) {
    lines.push('--'+boundary,'Content-Type: text/'+type+'; charset=UTF-8','Content-Transfer-Encoding: base64','',encoded(body));
  }
  lines.push('--'+boundary+'--','');
  if (image) {
    for (const [cid,type,content] of [[message.art,'jpeg',image],['wordmark','png',artwork.wordmark]]) {
      lines.push('--'+related,'Content-Type: image/'+type,'Content-Disposition: inline',
        'Content-ID: <'+cid+'@imen>','Content-Transfer-Encoding: base64','',
        content.match(/.{1,76}/g).join('\r\n'),'');
    }
    lines.push('--'+related+'--','');
  }
  return base64(lines.join('\r\n')).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
}

export function reminderContent(count,url,lang,from) {
  if (!Number.isInteger(count) || count<1 || new URL(url).protocol!=='https:' || !mailbox.test(from)) throw fault('EMAIL_CONFIG');
  const copy = {
    ru:['Рождественское колесо IMÉN','Осталось попыток','Сыграть'],
    en:['Your IMÉN Christmas wheel','Spins left','Spin now'],
    de:['Dein IMÉN Weihnachtsglücksrad','Verbleibende Drehungen','Jetzt drehen'],
    fr:['La roue de Noël IMÉN','Tours restants','Jouer'],
    es:['Tu ruleta de Navidad IMÉN','Giros disponibles','Jugar'],
    he:['גלגל חג המולד של IMÉN','סיבובים שנותרו','לסובב את הגלגל'],
  };
  if (!Object.hasOwn(copy,lang)) lang='en';
  const [subject,label,cta] = copy[lang];
  return {...letter({kind:'wheel',lang,subject,cta,url,lines:[label+' — '+count]}),reminder:true};
}

export async function gmail(env,to,message,sending,until=Infinity) {
  testRecipient(env,to);
  const {MAIL_FROM:from,GMAIL_CLIENT_ID:client_id,GMAIL_CLIENT_SECRET:client_secret,GMAIL_REFRESH_TOKEN:refresh_token} = env;
  if (!client_id || !client_secret || !refresh_token || !from) throw fault('EMAIL_CONFIG');
  const raw = mime(from,to,message);
  const opts = ()=>({signal:AbortSignal.timeout(12000),redirect:'manual'});
  const auth = await fetch('https://oauth2.googleapis.com/token',{...opts(),method:'POST',
    body:new URLSearchParams({client_id,client_secret,refresh_token,grant_type:'refresh_token'})});
  if (!auth.ok) throw fault(auth.status===400?'EMAIL_CONFIG':'EMAIL_REJECTED');
  const {access_token} = await auth.json();
  if (!access_token) throw fault('EMAIL_CONFIG');
  const headers = {Authorization:'Bearer '+access_token};
  const user = await fetch('https://www.googleapis.com/oauth2/v3/userinfo',{...opts(),headers});
  if (!user.ok) throw fault('EMAIL_REJECTED');
  const identity = await user.json();
  if (!identity.email_verified || identity.email?.toLowerCase()!==from.toLowerCase()) throw fault('EMAIL_CONFIG');
  if (Date.now()>=until) return 'skipped';
  sending();
  const response = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send',{
    ...opts(),method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({raw})});
  if (!response.ok || !(await response.json()).id) {
    throw Object.assign(fault('EMAIL_REJECTED'),{rejected:response.status>=400 && response.status<500 && response.status!==408});
  }
  return 'sent';
}
