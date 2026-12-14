import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {campaignDates,customerOwnsOrder,sessionClaims,validSignature} from '../worker/checkout-context.mjs';
import {initMail,queueMail,sendDueMail} from '../worker/mail.mjs';
import {reserve,spin,updateAward} from '../worker/campaign.mjs';
import {cartPage} from '../worker/cart-page.mjs';

const shop='demo.myshopify.com', env={SHOP_DOMAIN:shop,SHOPIFY_API_KEY:'test',SHOPIFY_API_SECRET:'fixture'};
const hmac=(data,encoding)=>createHmac('sha256','fixture').update(data).digest(encoding);
function sqlWrapper(db) {
  return {exec(query,...args) { const rows=db.prepare(query).all(...args);return {toArray:()=>rows}; }};
}
test('signed sessions are scoped to this app, shop and checkout or customer',async()=>{
  const encoded=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
  const payload=encoded({alg:'HS256'})+'.'+encoded({dest:shop,aud:'test',sub:'gid://shopify/Customer/3',exp:Date.now()/1000+60});
  const request=new Request('https://app',{headers:{Authorization:'Bearer '+payload+'.'+hmac(payload,'base64url')}});
  const claims=await sessionClaims(request,env);
  assert.ok(claims);
  assert.equal(await sessionClaims(request,{...env,SHOPIFY_API_KEY:'different'}),null);
  const order={checkoutToken:'secret',customer:{id:claims.sub}};
  assert.equal(customerOwnsOrder(order,'secret',undefined),true);
  assert.equal(customerOwnsOrder(order,null,claims.sub),true);
  assert.equal(customerOwnsOrder(order,'other',claims.sub),false);
  assert.equal(customerOwnsOrder(order,null,null),false);
  assert.equal(await validSignature('fixture',hmac('webhook','base64'),Buffer.from('changed')),false);
  assert.equal(campaignDates('Europe/Berlin').deadline,Date.parse('2027-01-07T23:00:00Z'));
});
test('the storefront cart handler accepts only Shopify proxy requests and preserves existing lines',async()=>{
  const ts=Math.floor(Date.now()/1000);
  const query=new URLSearchParams({imen_reward:'IMEN-ABCD-1234',imen_variant:'123',shop,timestamp:String(ts)});
  const unsigned=[...query].sort().map(([k,v])=>k+'='+v).join('');
  query.set('signature',hmac(unsigned,'hex'));
  const request=new Request('https://worker/storefront/cart?'+query);
  const response=await cartPage(request,env);
  assert.equal(response.status,200);
  const html=await response.text();
  assert.ok(html.includes('cart/add.js') && html.includes('_imen_reward'));
  query.set('imen_variant','999');
  assert.equal((await cartPage(new Request('https://worker/storefront/cart?'+query),env)).status,403);
});
test('payment schedules exactly one reminder, uses latest attempts, and issues an independent card receipt',async()=>{
  const db=new DatabaseSync(':memory:');const sql=sqlWrapper(db);
  const map=new Map(),kv={get:k=>structuredClone(map.get(k)),put:(k,v)=>map.set(k,structuredClone(v))};
  const id='order1';
  initMail(sql);reserve(kv,id,2,{fixture:true});
  queueMail(sql,id,null,0);queueMail(sql,id,null,0);
  spin(kv,id,'first-spin');
  const messages=[];
  const config={env:{EMAIL:{send:async m=>messages.push(m)},MAIL_FROM:'test@example.com'},kv,sql,
    admin:async()=>({order:{test:true,displayFinancialStatus:'PAID',email:'buyer@example.test',statusPageUrl:'https://shop.test/orders/test'}})};
  await Promise.all([sendDueMail(config),sendDueMail(config)]);
  assert.equal(messages.length,1);
  assert.match(messages[0].text,/прокруток: 1/);
  spin(kv,id,'second-spin');updateAward(kv,id,'second-spin',{status:'issued',code:'IMEN-TEST'});
  queueMail(sql,id,'second-spin',0);await sendDueMail(config);
  assert.equal(messages.length,2);assert.match(messages[1].text,/25 €: IMEN-TEST/);
  queueMail(sql,'empty',null,0);await sendDueMail(config);assert.equal(messages.length,2);
  db.close();
});
