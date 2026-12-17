// Generate an offline review page directly from the shipping Gmail templates.
import {writeFileSync} from 'node:fs';
import {reminderContent} from '../worker/gmail.mjs';
import {mailContent} from '../worker/mail.mjs';
import artwork from '../notifications/holiday.json' with {type:'json'};
import {mailImage} from '../shared/public-assets.mjs';

const now=Date.parse('2026-12-20T14:00:00Z');
const url='https://example.test/order';
const history=[
  {id:'1',kind:'card',sector:11,mode:'manual',status:'issued',code:'IMEN-DEMO0123456789ABCDEF0123456789AB',expiresAt:now+90*86400000},
  {id:'2',kind:'gift',sector:2,variantLabel:'Bengal',mode:'auto',status:'current'},
  {id:'3',kind:'gift',sector:8,mode:'auto',status:'current'},
];
const samples={};
for(const lang of ['ru','en','de','fr','es','he']){
  samples[lang]=[reminderContent(2,url,lang,'demo@example.test'),mailContent({history},'1',url,lang,now),mailContent({history},null,url,lang,now)];
}
const {wheel,card,gift}=artwork;
const art={wheel,card,gift};
const images=Object.fromEntries(Object.keys(art).map(name=>[name,mailImage(name)]));
const data=JSON.stringify({samples,art,images}).replaceAll('<','\\u003c');
const page=`<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>IMÉN · Рождественские письма</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#eef1ee;font:15px Arial;color:#15251e}
header,nav,.bar{display:flex;align-items:center;gap:10px;flex-wrap:wrap;justify-content:center}
header{background:#101e1c;color:white;padding:18px 12px;gap:22px}

button,select{border:1px solid #496155;border-radius:28px;background:none;color:inherit;font:inherit;cursor:pointer;padding:9px 13px}
select{background:white;color:#173028}button.on{background:#b6ebd1;color:#10291d;border-color:#b6ebd1}
.bar{padding:16px 8px 0;font-size:13px}.bar button.on{background:#175a41;color:white}
main{margin:auto;max-width:620px}main.mobile{max-width:375px}
h1{font-size:16px;margin:20px 12px 0;text-align:center}p{text-align:center;font-size:13px;color:#53635c;margin:6px 10px 14px}
iframe{border:none;width:100%;display:block}
@media(max-width:550px){header{gap:10px}nav{font-size:13px;gap:5px}nav button{padding:8px}}
</style>
<header><strong>IMÉN</strong><nav><button>Напоминание</button><button>Промокод</button><button>Итоги</button></nav>
<select aria-label="Язык"><option value="ru">Русский</option><option value="en">English</option><option value="fr">Français</option><option value="de">Deutsch</option><option value="es">Español</option><option value="he">עברית</option></select></header>
<div class="bar"><button>Компьютер</button><button>Телефон</button><label><input id="hide" type="checkbox"> Без картинок</label></div>
<main><h1></h1><p>Предпросмотр · Пример заказа · Ссылки отключены</p><iframe title="Письмо"></iframe></main>
<script>
const {samples,art,images}=${data};
let id=1;
const q=s=>document.querySelector(s),frame=q('iframe');
function size(){frame.style.height=frame.contentDocument.body.offsetHeight+15+'px'}
function show(){
const msg=samples[q('select').value][id];
q('h1').textContent=msg.subject;
document.querySelectorAll('nav button').forEach((b,i)=>{b.classList.toggle('on',i===id);b.onclick=()=>{id=i;show()}});
frame.onload=()=>{frame.contentDocument.addEventListener('click',e=>e.preventDefault());size()};
frame.srcdoc=q('#hide').checked
  ? msg.html.replace(/<img [^>]+>/g,'')
  : msg.html.replace(images[msg.art],'data:image/jpeg;base64,'+art[msg.art]);
}
document.querySelectorAll('.bar button').forEach((b,i)=>{b.classList.toggle('on',!i);b.onclick=()=>{q('.bar .on').classList.remove('on');b.classList.add('on');q('main').classList.toggle('mobile',!!i);requestAnimationFrame(size)}});
q('select').onchange=show;q('#hide').onchange=show;window.onresize=size;show();
</script></html>`;
writeFileSync(process.argv[2] || 'imen-mail-preview.html',page);
