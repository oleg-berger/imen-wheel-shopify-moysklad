import test from 'node:test';
import assert from 'node:assert/strict';
import {gmail,reminderContent,mime} from '../worker/gmail.mjs';
import {fixture,worker} from './fixtures/winter-runtime.mjs';
import art from '../notifications/holiday.json' with {type:'json'};
const from='sender@example.test',to='buyer@example.test';
const credentials={MAIL_PROVIDER:'gmail',MAIL_FROM:from,GMAIL_CLIENT_ID:'id',GMAIL_CLIENT_SECRET:'secret',GMAIL_REFRESH_TOKEN:'refresh'};
test('Gmail dev restricts recipients and identity, no sends past deadline',async t=>{
  const env={...credentials,ENVIRONMENT:'dev',DEV_EMAILS:to};
  let email='other@example.test';
  t.mock.method(globalThis,'fetch',async url=>Response.json(url.includes('userinfo')?{email,email_verified:true}:{access_token:'test'}));
  const msg=reminderContent(2,'https://example.test/order','he',from);
  assert.match(msg.html,/dir="rtl"/);
  assert.throws(()=>mime(from,to+'\r\nBcc: x@y.z',msg));
  await assert.rejects(gmail(env,'someone@example.test',msg,assert.fail),/EMAIL_CONFIG/);
  await assert.rejects(gmail(env,to,msg,assert.fail),/EMAIL_CONFIG/);
  email=from;
  assert.equal(await gmail(env,to,msg,assert.fail,1),'skipped');
});
test('Gmail replaces both Flow and transactional transport, only opted-in reminder and one automatic summary',async t=>{
  const f=fixture(t);
  Object.assign(f.env,credentials);
  const messages=[];
  globalThis.fetch.mock.mockImplementation(async (url,opts)=>{
    if(url.includes('userinfo'))return Response.json({email:from,email_verified:true});
    if(url.includes('/token'))return Response.json({access_token:'test'});
    assert.equal(url,'https://gmail.googleapis.com/gmail/v1/users/me/messages/send');
    messages.push(Buffer.from(JSON.parse(opts.body).raw,'base64url').toString());
    return Response.json({id:'sent'});
  });
  const order=f.create(180);
  await f.event(order);
  f.advance(60000);await f.drain();
  assert.equal(messages.length,1);
  assert.match(messages[0],/List-Unsubscribe/);
  f.advance(120000);await f.drain();
  assert.equal(messages.length,2);
  assert.doesNotMatch(messages[1],/List-Unsubscribe/);
  assert.equal(f.reminders.size+f.mail.length,0);
  for(const m of messages)assert.ok(m.includes('To: '+to));
});

test('each localized letter opens with one holiday banner and has no separate logo or attachment', async()=>{
  const {mailContent}=await import('../worker/mail.mjs');
  const url='https://example.test/order?key=abc&b=2';
  const history=[{id:'1',kind:'card',sector:11,mode:'manual',status:'issued',code:'IMEN-TEST',expiresAt:Date.now()+90000},
    {kind:'gift',sector:8,mode:'auto',status:'current'}];
  for(const lang of ['ru','en','de','fr','es','he']){
    for(const message of [reminderContent(2,url,lang,from),mailContent({history},'1',url,lang),mailContent({history},null,url,lang)]){
      const raw=Buffer.from(mime(from,to,message),'base64url').toString();
      const images = [...message.html.matchAll(/<img [^>]*src="([^"]+)"/g)].map(m=>new URL(m[1]));
      assert.equal(images.length,1);
      assert.equal(images[0].pathname,'/mail/v1/'+message.art+'.jpg');
      assert.ok(message.html.indexOf('<img ') < message.html.indexOf('<h1 '));
      assert.match(message.html,/<img class="banner" alt="IMÉN · [^"]+"/);
      assert.doesNotMatch(message.html,/wordmark|class="brand"/);
      assert.ok(images.every(u=>u.protocol==='https:' && !u.search && !u.hash));
      assert.ok(message.html.includes('key=abc&amp;b=2'));
      assert.doesNotMatch(raw,/Content-ID:|Content-Disposition:|Content-Type: image\/|multipart\/related/i);
      assert.doesNotMatch(message.html,/cid:/);
      assert.equal(raw.match(/Content-Type: text\//g).length,2);
      const html=raw.split('Content-Type: text/html;')[1].split('\r\n\r\n')[1].split('\r\n--')[0];
      assert.equal(Buffer.from(html,'base64').toString(),message.html);
      assert.match(raw,/multipart\/alternative/);
      assert.ok(!message.html.includes('data:image/'));
      assert.ok(message.text.includes(url));
      assert.equal(raw.includes('List-Unsubscribe:'),message.art==='wheel');
    }
  }
});

test('public mail artwork serves only the four approved images without customer data',async()=>{
  for(const name of ['wordmark','wheel','card','gift']){
    const logo=name==='wordmark';
    const src='https://test/mail/v1/'+name+(logo?'.png':'.jpg');
    for(const method of ['GET','HEAD']){
      const res=await worker.fetch(new Request(src,{method}),{});
      assert.equal(res.status,200);
      assert.equal(res.headers.get('Content-Type'),logo?'image/png':'image/jpeg');
      assert.match(res.headers.get('Cache-Control'),/public/);
      assert.equal(res.headers.has('Set-Cookie'),false);
      const bytes=Buffer.from(await res.arrayBuffer());
      assert.equal(bytes.toString('base64'),method==='GET'?art[name]:'');
    }
    assert.equal((await worker.fetch(new Request(src,{method:'POST'}),{})).status,404);
  }
  for(const name of ['constructor.jpg','wordmark.jpg','gift.png','holiday.json','unknown.jpg']){
    assert.equal((await worker.fetch(new Request('https://test/mail/v1/'+name),{})).status,404);
  }
});

test('Christmas copy, rounded layout and readable content with images disabled',async()=>{
  const {mailContent}=await import('../worker/mail.mjs');
  const url='https://example.test/orders/1';
  const oldCopy=/Новогод|Нового года|Если не успеете|If you miss a turn|Übrige Drehungen|Nous jouerons|Si te quedan giros|אם יישארו סיבובים|mailto:|Отписаться|Unsubscribe/i;
  for(const sample of ['Новогоднее колесо','Если не успеете сыграть','mailto:demo@example.test?subject=Unsubscribe']) assert.match(sample,oldCopy);
  const history=[{id:'x',kind:'card',sector:11,status:'issued',mode:'manual',expiresAt:Date.now()+90000,code:'TEST'},
    {kind:'gift',mode:'auto',sector:8,status:'current'}];
  const names={ru:'Рождественское колесо',en:'Christmas wheel',de:'Weihnachtsglücksrad',fr:'Roue de Noël',es:'Ruleta de Navidad',he:'גלגל חג המולד'};
  for(const [lang,name] of Object.entries(names)) {
    for(const message of [reminderContent(3,url,lang,from),mailContent({history},'x',url,lang),mailContent({history},null,url,lang)]){
      for(const part of [message.html,message.text]){
        assert.ok(part.includes(name));
        assert.doesNotMatch(part,oldCopy);
      }
      const withoutArtwork=message.html.replace(/<img[^>]*>/g,'');
      assert.ok(withoutArtwork.includes(url));
      if (message.art!=='wheel') assert.ok(withoutArtwork.includes('TEST'));
      assert.match(message.html,/border-radius:34px/);
      assert.match(message.html,/border-radius:40px/);
      const raw=Buffer.from(mime(from,to,message),'base64url').toString();
      assert.ok(!raw.replaceAll('\r\n','').includes(art.wordmark));
      const chunks=raw.match(/Subject: (.*?)\r\nDate:/s)[1].split('\r\n ');
      assert.ok(chunks.every(s=>s.length<=75));
      assert.equal(chunks.map(s=>Buffer.from(s.slice(10,-2),'base64').toString()).join(''),message.subject);
    }
  }
});
