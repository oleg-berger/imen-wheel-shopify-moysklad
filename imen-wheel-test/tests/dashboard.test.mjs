import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {Script} from 'node:vm';
import {dashboardRpc,handleDashboard} from '../worker/dashboard.mjs';

const admin='director@example.test', viewer='reviewer@example.test';
const origin='https://dashboard.example.test', issuer='https://demo.cloudflareaccess.com';
const now=Date.now(), epoch=Math.floor(now/1000);
const env={
  ENVIRONMENT:'dev', SHOP_DOMAIN:'shop.example.test', ACCESS_TEAM_DOMAIN:issuer, ACCESS_AUD:'application-id',
  DASHBOARD_ADMIN:admin, DASHBOARD_VIEWERS:[viewer,'team2@example.test','team3@example.test','team4@example.test'].join(', '),
};
const keys=generateKeyPairSync('rsa',{modulusLength:2048});
const other=generateKeyPairSync('rsa',{modulusLength:2048});
const jwk=(key,kid)=>({...key.export({format:'jwk'}),kid,use:'sig',alg:'RS256'});
const encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
function jwt(claims={},header={},key=keys.privateKey) {
  const text=encode({typ:'JWT',alg:'RS256',kid:'test',...header})+'.'+encode({
    email:admin,iss:issuer,aud:[env.ACCESS_AUD],type:'app',sub:'user',iat:epoch-60,nbf:epoch-60,exp:epoch+900,...claims,
  });
  return text+'.'+sign('sha256',Buffer.from(text),key).toString('base64url');
}
const token=jwt(), staff=jwt({email:viewer.toUpperCase()});
const originalFetch=globalThis.fetch, fetched=[];
before(()=>{
  globalThis.fetch=async (url,init)=>{
    fetched.push(url);
    assert.equal(url,issuer+'/cdn-cgi/access/certs');
    assert.equal(init.redirect,'manual');
    return Response.json({keys:[jwk(keys.publicKey,'test'),jwk(other.publicKey,'rotated')]});
  };
});
after(()=>{ globalThis.fetch=originalFetch; });

const reason='Подтверждено менеджером';
const orderId='gid://shopify/Order/54321', jobId='delivery/'+orderId+'/wheel-spin-1';
function sample() {
  const p={sector:0,limit:2,remaining:1,won:1,drawn:1,label:'Лампа IMÉN',skus:['12345678'],
    disabled:false,baseChance:1.31579,chance:1.31579};
  const prizes=[p,{...p,sector:1,label:'Бафы',reason:'disabled',disabled:true,chance:0}];
  const history=[
    {id:'wheel-spin-1',kind:'gift',label:'Лампа IMÉN',sku:'12345678',mode:'manual',status:'current',createdAt:now},
    {id:'wheel-spin-2',kind:'card',label:'Карта 25 €',amount:25,mode:'auto',status:'issued',
      code:'FAKE-DO-NOT-EXPOSE-ABCD',createdAt:now,expiresAt:now+7200000},
  ];
  return {
    timezone:'Europe/Berlin',start:now-3600000,close:now+3600000,
    pool:{free:1,reserved:1,paused:false,closed:false,prizes},
    groups:{DE:prizes,SI:[{...p,chance:6.94444}],IL:[{...p,chance:9.12345}],GB:[{...p,reason:'shipping-restricted',chance:0}]},
    orders:[{orderId,name:'#54321',history,country:'SI',currency:'USD',amount:'216.00',cents:18000,simulated:true,
      entitled:3,allocated:3,remaining:1,paidAt:now,dueAt:now+180000,remindAt:now+60000,reminder:'queued',
      email:'buyer@example.test',checkoutToken:'SECRET',address:'Home address'}],
    jobs:[{id:jobId,type:'delivery',orderId,awardId:'wheel-spin-1',status:'failed',tries:2,error:'VARIANT_MISSING',
      events:[{at:now,status:'queued',error:'SHOPIFY_UNAVAILABLE',message:'SECRET'},{at:now,status:'failed',error:'VARIANT_MISSING'}],
      payload:{token:'SECRET'}},
    {id:'mail',type:'summary',orderId,status:'uncertain',error:'DELIVERY_UNCONFIRMED',events:[]}],
  };
}

function fixture(overrides={},shared=new Map()) {
  const config={...env,...overrides},data=sample(),writes=[],calls=[];
  const kv={get:key=>structuredClone(shared.get(key)),put:(key,value)=>shared.set(key,structuredClone(value))};
  function mutate(action) {
    writes.push(action);
    if (action.type==='retry') {
      data.jobs[0].status='queued';
      return {before:'failed',after:'queued'};
    }
    if (action.type==='pause' || action.type==='resume') {
      const before=data.pool.paused;
      data.pool.paused=action.type==='pause';
      return {before,after:data.pool.paused};
    }
    return {before:1,after:action.remaining ?? 0};
  }
  const rpc=(identity,action={type:'view'})=>dashboardRpc({kv,env:config,identity,action,view:()=>data,mutate});
  const campaign={dashboard:(identity,action)=>{calls.push(identity);return rpc(identity,action);}};
  const request=(path,assertion=token,options={})=>handleDashboard(new Request(origin+path,{
    ...options,headers:{'Cf-Access-Jwt-Assertion':assertion,...options.headers},
  }),config,campaign);
  const api=(assertion=token)=>request('/dashboard/api',assertion);
  const write=(body,assertion=token,headers={})=>request('/dashboard/api',assertion,{
    method:'POST',headers:{Origin:origin,'Content-Type':'application/json',...headers},
    body:typeof body==='string' ? body : JSON.stringify(body),
  });
  return {data,calls,writes,rpc,request,api,write};
}

test('Access verifies real RS256 signatures and selects the correct published key',async()=>{
  const app=fixture({ACCESS_TEAM_DOMAIN:'demo.cloudflareaccess.com'});
  const result=await app.api();
  assert.equal(result.status,200);
  assert.equal((await result.json()).role,'admin');
  assert.equal((await app.api(jwt({aud:env.ACCESS_AUD,email:viewer},{kid:'rotated'},other.privateKey))).status,200);
  assert.deepEqual(app.calls,[admin,viewer]);
  assert.deepEqual(fetched,[issuer+'/cdn-cgi/access/certs']);
});

test('mail checks use a failed job, return safe field names only and never retry',async t=>{
  const app=fixture({ENVIRONMENT:'production'});
  const path='/dashboard?view=errors&check=mail';
  const mock=t.mock.method(globalThis,'fetch',async (url,options)=>{
    if (url===issuer+'/cdn-cgi/access/certs') return Response.json({keys:[jwk(keys.publicKey,'test')]});
    if (url.endsWith('/oauth/access_token')) return Response.json({access_token:'mock',expires_in:3600});
    assert.equal(url,'https://shop.example.test/admin/api/2026-10/graphql.json');
    const {query,variables}=JSON.parse(options.body);
    assert.equal(variables.id,orderId);
    assert.match(query,/^query /);
    assert.doesNotMatch(query,/statusPageUrl/);
    if (query.includes('marketingState')) return Response.json({errors:[
      {extensions:{code:'ACCESS_DENIED'},message:'SECRET',path:['order','customer']}]});
    return Response.json({data:{shop:{id:'gid://shopify/Shop/1',myshopifyDomain:env.SHOP_DOMAIN},
      order:{id:orderId,email:'buyer@example.test',displayFinancialStatus:'PAID'}}});
  });
  await app.request(path);
  app.data.jobs.push({type:'reminder',orderId,status:'failed',error:'SHOPIFY_ACCESS',events:[]});
  await app.request(path,staff);
  assert.equal(mock.mock.calls.filter(c=>c.arguments[0].includes('shop.example.test')).length,0);
  const html=await (await app.request(path)).text();
  assert.match(html,/Напоминание — отказано/);
  assert.match(html,/Промокод и итоги — доступно/);
  assert.doesNotMatch(html,/buyer@|SECRET/);
  assert.deepEqual(app.writes,[]);
});

test('unsigned headers, forged signatures and wrong claims cannot reach a campaign',async()=>{
  const app=fixture();
  const bogus=['','bad','not.a.jwt','...','{}.{}.',token+'.',token.slice(0,-6)+'AAAAAA',jwt({},{},other.privateKey),
    jwt({},{kid:'unknown',jku:'https://invalid.example.test/'}),jwt({},{alg:'HS256'}),jwt({},{alg:'none'}),
    jwt({type:'org'}),jwt({sub:''}),jwt({email:undefined}),jwt({aud:['wrong-app']}),jwt({iss:'https://invalid.example.test'}),
    jwt({exp:epoch}),jwt({exp:String(epoch+600)}),jwt({nbf:epoch+600}),jwt({iat:epoch+600}),jwt({nbf:undefined})];
  for (const assertion of bogus) {
    const result=await app.request('/dashboard',assertion,{headers:{'Cf-Access-Authenticated-User-Email':admin}});
    assert.equal(result.status,401);
    assert.equal(result.headers.has('Access-Control-Allow-Origin'),false);
  }
  for (const config of [{ACCESS_AUD:''},{ACCESS_TEAM_DOMAIN:''},{ACCESS_TEAM_DOMAIN:issuer+'.example.test'}]) {
    assert.equal((await fixture(config).api()).status,401);
  }
  assert.equal((await app.write({type:'pause',reason},'bogus')).status,401);
  assert.equal(app.calls.length,0);
  assert.ok(fetched.every(url=>url===issuer+'/cdn-cgi/access/certs'));
});

test('signed identity overrides an injected email and JSON excludes codes and customer information',async()=>{
  const app=fixture();
  const response=await app.request('/dashboard/api',staff,{headers:{'Cf-Access-Authenticated-User-Email':admin}});
  assert.equal(response.status,200);
  assert.match(response.headers.get('Cache-Control'),/no-store/);
  const text=await response.text(), data=JSON.parse(text);
  assert.equal(data.identity,viewer);
  assert.equal(data.role,'viewer');
  assert.equal(data.orders[0].history[1].code,'•••• ABCD');
  assert.doesNotMatch(text,/DO-NOT-EXPOSE|buyer@|checkoutToken|Home address|SECRET|payload|viewers|audit/);
  assert.equal((await app.api(jwt({email:'outsider@example.test'}))).status,403);
  for (const config of [{ENVIRONMENT:'unknown'},{DASHBOARD_ADMIN:''},{DASHBOARD_VIEWERS:env.DASHBOARD_VIEWERS+',fifth@example.test'}]) {
    assert.equal(fixture(config).rpc(viewer).status,403);
  }
});

test('only admin can mutate, and even admin cannot reset production',async()=>{
  const app=fixture();
  for (const action of [{type:'stock',sector:0,remaining:0},{type:'stock',sector:0,disabled:true},{type:'retry',jobId},
    {type:'pause'},{type:'resume'},{type:'reset'},{type:'access',email:viewer,enabled:false}]) {
    assert.equal((await app.write({...action,reason},staff)).status,403);
  }
  assert.deepEqual(app.writes,[]);
  assert.equal(app.rpc(admin).audit.total,0);
  assert.equal((await app.write({type:'stock',reason,sector:0,remaining:0,disabled:true})).status,200);
  assert.equal(app.writes.length,1);
  assert.equal(app.rpc(admin).audit.entries[0].sector,0);
  assert.equal((await app.write({type:'reset',reason})).status,200);
  const production=fixture({ENVIRONMENT:'production'});
  assert.equal((await production.write({type:'reset',reason})).status,403);
  assert.equal(production.writes.length,0);
  const html=await (await production.request('/dashboard?view=settings')).text();
  assert.match(html,/Основной магазин/);
  assert.doesNotMatch(html,/Сбросить|type&quot;:&quot;reset/);
});

test('revocation survives reset, including with an existing JWT, and is isolated by shop and environment',async()=>{
  const db=new Map(),app=fixture({},db);
  const revoke={type:'access',email:viewer,enabled:false,reason};
  assert.equal((await app.api(staff)).status,200);
  assert.equal((await app.write(revoke)).status,200);
  assert.equal((await app.api(staff)).status,403);
  assert.equal((await app.request('/dashboard?view=orders',staff)).status,403);
  assert.equal((await app.write({type:'reset',reason})).status,200);
  assert.equal(fixture({},db).rpc(viewer).status,403);
  assert.equal(fixture({ENVIRONMENT:'production'},db).rpc(viewer).role,'viewer');
  assert.equal(fixture({SHOP_DOMAIN:'another.example.test'},db).rpc(viewer).role,'viewer');
  assert.equal((await app.write({...revoke,enabled:true})).status,200);
  assert.equal((await app.api(staff)).status,200);
  assert.equal((await app.write({...revoke,email:admin})).status,403);
  assert.equal((await app.write({...revoke,email:'outsider@example.test',enabled:true})).status,403);
  assert.equal(fixture({},db).rpc(admin).audit.total,3);
  assert.equal((await fixture({ACCESS_AUD:'prod-app'},db).api(token)).status,401);
});

test('writes need valid JSON, a matching origin, allowed fields and an explicit reason',async()=>{
  const app=fixture();
  const pause={type:'pause',reason};
  assert.equal((await app.write(pause,token,{Origin:'https://other.example.test'})).status,403);
  assert.equal((await app.write(pause,token,{'Content-Type':'text/plain'})).status,403);
  assert.equal((await app.request('/dashboard/api',token,{method:'POST',body:'{}',headers:{'Content-Type':'application/json'}})).status,403);
  assert.equal((await app.request('/dashboard/api',token,{method:'DELETE'})).status,405);
  assert.equal((await app.request('/dashboard/unknown')).status,404);
  for (const body of ['{','x'.repeat(5000),null,[],{type:'view'},{type:'pause'},{type:'pause',reason:'  '},
    {...pause,role:'admin'},{type:'spin',reason},{type:'stock',reason,sector:16,remaining:1},
    {type:'stock',reason,sector:0,disabled:'false'},{type:'stock',reason,sector:0,remaining:-1},
    {type:'stock',reason,sector:0,remaining:0.5},{type:'retry',jobId,reason:'a'.repeat(281)}]) {
    assert.equal((await app.write(body)).status,400);
  }
  assert.deepEqual(app.writes,[]);
});

test('only failed jobs can be retried once, and end dates or permanent closure block resuming',()=>{
  const app=fixture();
  const retry={type:'retry',reason,jobId};
  assert.equal(app.rpc(admin,{...retry,jobId:'missing'}).status,409);
  assert.equal(app.rpc(admin,{...retry,jobId:'mail'}).status,409);
  assert.equal(app.rpc(admin,retry).ok,true);
  assert.equal(app.rpc(admin,retry).status,409);
  assert.deepEqual(app.writes,[retry]);
  assert.equal(app.rpc(admin,{type:'pause',reason}).ok,true);
  const resume={type:'resume',reason};
  app.data.pool.closed=true;
  assert.equal(app.rpc(admin,resume).status,409);
  app.data.pool.closed=false;
  app.data.close=now;
  assert.equal(app.rpc(admin,resume).status,409);
  app.data.close=now+7200000;
  app.data.start=now+3600000;
  assert.equal(app.rpc(admin,resume).status,409);
  app.data.start=now-3600000;
  assert.equal(app.rpc(admin,resume).ok,true);
});

test('audit keeps actor, time, reason and before/after, including older pages in reverse order',()=>{
  const app=fixture();
  for (let i=0;i<26;i++) {
    assert.equal(app.rpc(admin,{type:i%2?'resume':'pause',reason:reason+' '+i}).ok,true);
  }
  const recent=app.rpc(admin).audit;
  assert.equal(recent.total,26);
  assert.equal(recent.entries.length,25);
  assert.equal(recent.pages,2);
  const old=app.rpc(admin,{type:'view',page:2}).audit.entries;
  assert.equal(old.length,1);
  assert.ok(old[0].at>=now);
  assert.deepEqual(old[0],{at:old[0].at,actor:admin,reason:reason+' 0',type:'pause',before:false,after:true});
  assert.equal(recent.entries[0].reason,reason+' 25');
  assert.equal(app.rpc(admin,{type:'view',page:3}).status,400);
  assert.equal(app.rpc(viewer).audit,undefined);
  assert.throws(()=>dashboardRpc({kv:{get(){}},env,identity:admin,action:{type:'reset',reason},mutate(){ throw Error('rollback'); }}),/rollback/);
});

test('cards distinguish individual receipts from the automatic summary and show the rejected stage',async()=>{
  const {data,request}=fixture();
  const history=data.orders[0].history;
  history.push({...history[1],id:'wheel-spin-3',mode:'manual'});
  data.jobs.push({type:'receipt',orderId,awardId:'wheel-spin-3',status:'sent',events:[]});
  data.jobs[0].error='CARD_ISSUE_TAGS_TOO_LONG';
  const codes=await (await request('/dashboard?view=codes')).text();
  assert.match(codes,/Письмо.*Нужна сверка.*Отправлено/s);
  assert.doesNotMatch(codes,/FAKE-DO-NOT-EXPOSE/);
  assert.match(await (await request('/dashboard?view=errors')).text(),/Создание скидки · TAGS_TOO_LONG/);
});

test('HTML renders all seven Russian sections with CSP, scoped controls and country groups',async()=>{
  const app=fixture();
  const cases=[
    ['overview','Фонд попыток','Ближайшие автопрокрутки','Результаты'],
    ['prizes','Сектор и SKU','Отключённые позиции','12345678','1,31579'],
    ['prizes&group=SI','6,94444','Словения'],
    ['prizes&group=IL','9,12345','Израиль'],
    ['prizes&group=GB','Ограничение доставки','0 %'],
    ['orders','216.00 USD','180,00','Имитация','Добавлено за 0 €','Вручную','Автоматически','id="search"'],
    ['schedule','Напоминание','План розыгрыша','В очереди'],
    ['codes','•••• ABCD','Код выдан','Действует до'],
    ['errors','Вариант товара не найден','Shopify временно недоступен','Нужна сверка','Повторить'],
    ['settings','Сбросить статистику','Доступ сотрудников','Журнал изменений','Приостановить приём'],
  ];
  for (const [view,...markers] of cases) {
    const response=await app.request('/dashboard?view='+view);
    assert.equal(response.status,200,view);
    const html=await response.text();
    for (const marker of markers) assert.ok(html.includes(marker),view+' / '+marker);
    assert.match(html,/<html lang="ru">/);
    assert.doesNotMatch(html,/DO-NOT-EXPOSE|buyer@|Home address|SECRET/);
    assert.match(response.headers.get('Cache-Control'),/no-store/);
    const [,nonce,script]=html.match(/<script nonce="([^"]+)">([\s\S]*?)<\/script>/);
    const policy=response.headers.get('Content-Security-Policy');
    assert.ok(policy.includes("script-src 'nonce-"+nonce+"'") && policy.includes("frame-ancestors 'none'"));
    new Script(script);
    if (view==='errors') assert.equal(html.match(/>Повторить<\/button>/g).length,1);
    const readOnly=await (await app.request('/dashboard?view='+view,staff)).text();
    assert.match(readOnly,/Только просмотр/);
    assert.doesNotMatch(readOnly,/data-change=|<dialog|Журнал изменений|Приостановить приём|Сбросить статистику/);
  }
});

test('order names, labels and audit reasons are escaped before rendering',async()=>{
  const app=fixture();
  const hostile='<img src=x onerror="alert(1)">';
  app.data.orders[0].name=hostile;
  app.data.groups.DE[0].label=hostile;
  assert.equal((await app.write({type:'pause',reason:hostile})).status,200);
  for (const section of ['settings','orders','prizes','errors','overview']) {
    const html=await (await app.request('/dashboard?view='+section)).text();
    assert.ok(!html.includes(hostile) && html.includes('&lt;img'));
  }
});

test('new key ids refresh the trusted issuer and a key service outage discloses no data',async()=>{
  const mock=globalThis.fetch;
  const app=fixture();
  try {
    globalThis.fetch=async ()=>{ throw Error('SECRET'); };
    const assertion=jwt({},{kid:'next'},other.privateKey);
    const unavailable=await app.api(assertion);
    assert.equal(unavailable.status,503);
    assert.doesNotMatch(await unavailable.text(),/SECRET|54321/);
    assert.equal(app.calls.length,0);
    globalThis.fetch=async ()=>Response.json({keys:[jwk(other.publicKey,'next')]});
    assert.equal((await app.api(assertion)).status,200);
    assert.deepEqual(app.calls,[admin]);
  } finally {
    globalThis.fetch=mock;
  }
});

test('uninitialized campaign, pending retries, refunds, cancellations and address conflicts are represented honestly',async()=>{
  const app=fixture();
  app.data.start=app.data.close=undefined;
  app.data.pool.paused=true;
  assert.equal(app.rpc(admin,{type:'resume',reason}).status,409);
  const order=app.data.orders[0];
  order.conflict=true;
  order.currentCents=6000;
  order.cancelled=true;
  Object.assign(app.data.jobs[0],{error:null,status:'queued',due:now+60000});
  const overview=await (await app.request('/dashboard')).text();
  assert.match(overview,/Период не задан/);
  assert.doesNotMatch(overview,/Приём открыт/);
  assert.match(overview,/Адрес несовместим с призом/);
  assert.match(overview,/Вариант товара не найден/);
  const errors=await (await app.request('/dashboard?view=errors')).text();
  assert.match(errors,/Следующий запуск/);
  assert.doesNotMatch(errors,/>Повторить<\/button>/);
  const orders=await (await app.request('/dashboard?view=orders')).text();
  assert.match(orders,/После возврата · 60,00/);
  assert.match(orders,/Отменён/);
  assert.match(orders,/Конфликт адреса/);
  app.data.orders=[];
  const empty=await (await app.request('/dashboard?view=orders')).text();
  assert.match(empty,/Пока нет оплаченных заказов/);
  assert.doesNotMatch(empty,/id="search"/);
});

test('four equal admins, one vacant slot, immediate peer revocation and no self-lockout',()=>{
  const users=[admin,viewer,'third@example.test','fourth@example.test'];
  const config={DASHBOARD_ADMIN:users.join(', '),DASHBOARD_VIEWERS:''};
  const app=fixture(config);
  for(const email of users){
    assert.equal(app.rpc(email).role,'admin');
    assert.equal(app.rpc(email).admins.length,3);
    assert.equal(app.rpc(email,{type:'stock',sector:0,remaining:1,reason}).ok,true);
  }
  const change={type:'access',email:admin,enabled:false,reason};
  assert.equal(app.rpc('fifth@example.test').status,403);
  assert.equal(app.rpc(admin,change).status,403);
  assert.equal(app.rpc(viewer,change).ok,true);
  assert.equal(app.rpc(admin).status,403);
  assert.equal(app.rpc(users[2],{...change,enabled:true}).ok,true);
  assert.equal(app.rpc(admin).role,'admin');
  assert.equal(fixture({...config,DASHBOARD_VIEWERS:viewer}).rpc(admin).status,403);
});
