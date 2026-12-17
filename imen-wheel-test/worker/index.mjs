import { DurableObject } from 'cloudflare:workers';
import { listPrizes, reserve, spin, state, updateAward } from './campaign.mjs';
import { campaignDates, canonicalOrderId, customerOwnsOrder, readBody, sessionClaims, validSignature } from './checkout-context.mjs';
import { initMail, queueMail, sendDueMail } from './mail.mjs';
import { cartPage } from './cart-page.mjs';
import { deliverGift, issueCard, issueDeferredGift } from './rewards.mjs';
import { wheelOrder } from '../shared/wheel-layout.mjs';
import { wheelSvg, spinControlSvg } from '../wheel-svg.mjs';

const cors = {'Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'Authorization, Content-Type','Cache-Control':'no-store'};
const json = (data,status=200) => Response.json(data,{status,headers:cors});
const validOrderId = id => typeof id === 'string' && /^gid:\/\/shopify\/Order\/\d+$/.test(id);
const validId = id => typeof id === 'string' && /^[A-Za-z0-9-]{8,128}$/.test(id);
const deliveryKey = (orderId,id) => 'delivery:v3:' + orderId + '/' + id;
const orderQuery = `query DemoOrder($id: ID!) {
  shop { ianaTimezone plan { partnerDevelopment } }
  order(id:$id) {
    id test checkoutToken customer { id } processedAt cancelledAt displayFinancialStatus
    shippingAddress { countryCodeV2 }
    subtotalPriceSet { presentmentMoney { amount currencyCode } }
  }
}`;
function present(snapshot, kv, orderId, domain) {
  return {...snapshot, mode:'shopify-test', prizes:wheelOrder.map(id => snapshot.prizes[id]), history:snapshot.history.map(award =>
    {
      if (award.kind !== 'gift' || !['won','cart'].includes(award.status)) return award;
      if (Date.now() >= award.expiresAt) return {...award,status:'expired',cartUrl:null};
      const key = 'cart-claim:' + orderId + '/' + award.id;
      const ticket = kv.get(key) || crypto.randomUUID();
      kv.put(key,ticket);
      const link = new URL('/apps/imen-wheel/cart','https://' + domain);
      link.search = new URLSearchParams({order:orderId,award:award.id,ticket}).toString();
      return {...award,cartUrl:link.href};
    })};
}

export class WheelCampaign extends DurableObject {
  constructor(ctx,env) {
    super(ctx,env);
    this.kv=ctx.storage.kv;
    this.sql=ctx.storage.sql;
    this.active=new Set();
    initMail(this.sql);
    this.sql.exec("UPDATE wheel_mail SET status='queued' WHERE status='preparing'");
  }
  async adminToken() {
    if (this.access?.until > Date.now()) return this.access.token;
    const response=await fetch('https://'+this.env.SHOP_DOMAIN+'/admin/oauth/access_token',{
      method:'POST',body:new URLSearchParams({grant_type:'client_credentials',client_id:this.env.SHOPIFY_API_KEY,client_secret:this.env.SHOPIFY_API_SECRET}),signal:AbortSignal.timeout(10000)});
    if (!response.ok) throw Error('Shopify app authorization unavailable');
    const {access_token,expires_in}=await response.json();
    if (!access_token) throw Error('Missing app access token');
    this.access={token:access_token,until:Date.now()+(expires_in-60)*1000};
    return access_token;
  }
  async admin(query,variables) {
    const response=await fetch('https://'+this.env.SHOP_DOMAIN+'/admin/api/2026-10/graphql.json',{
      method:'POST',headers:{'Content-Type':'application/json','X-Shopify-Access-Token':await this.adminToken()},
      body:JSON.stringify({query,variables}),signal:AbortSignal.timeout(15000)});
    if (!response.ok) throw Error('Shopify admin unavailable');
    const {data,errors}=await response.json();
    if (!data || errors?.length) throw Error('Shopify admin query rejected');
    return data;
  }
  enroll(order,shop,paidAt) {
    const dates=campaignDates(shop.ianaTimezone);
    const id=order.id;
    const existing=state(this.kv,id);
    const shippingCountry=order.shippingAddress?.countryCodeV2?.trim();
    if (!shippingCountry) return {pending:true};
    if (existing.deadline!==null) {
      return this.ctx.storage.transactionSync(()=>reserve(this.kv,id,0,{shippingCountry}));
    }
    const money=order.subtotalPriceSet?.presentmentMoney;
    const cents=Math.round(Number(money?.amount)*100);
    if (!order.test || !shop.plan.partnerDevelopment || order.cancelledAt || order.displayFinancialStatus!=='PAID' ||
        money?.currencyCode!=='EUR' || !Number.isSafeInteger(cents) || cents<5000 || !Number.isFinite(paidAt) ||
        paidAt<dates.testStart || paidAt>=dates.close) return existing;
    return this.ctx.storage.transactionSync(()=>{
      const snapshot=reserve(this.kv,id,Math.floor(cents/5000),{fixture:cents===12000,deadline:dates.deadline,shippingCountry});
      if (snapshot.allocated) queueMail(this.sql,id,null,paidAt+3600000);
      return snapshot;
    });
  }
  async paid(payload,triggeredAt) {
    if (!payload.test || !validOrderId(payload.admin_graphql_api_id)) return;
    const id=payload.admin_graphql_api_id;
    const {order,shop}=await this.admin(orderQuery,{id});
    if (!order?.test || !shop.plan.partnerDevelopment || order.cancelledAt || order.displayFinancialStatus!=='PAID') return;
    this.enroll(order,shop,Date.parse(triggeredAt || order.processedAt));
    for (const discount of payload.discount_codes ?? []) {
      const key='redeem:v3:' + String(discount.code).toUpperCase();
      const source=this.kv.get(key);
      if (!source || source.orderId===id) continue;
      this.ctx.storage.transactionSync(()=>{
        updateAward(this.kv,source.orderId,source.id,{status:'redeemed',cartUrl:null});
        this.kv.delete(key);
      });
    }
  }
  async play(input,sub,action) {
    const {orderId,checkoutToken,requestId,awardId,choice}=input;
    const {order,shop}=await this.admin(orderQuery,{id:orderId});
    if (!order) return {pending:true};
    if (!shop.plan.partnerDevelopment || !order.test || order.cancelledAt || !customerOwnsOrder(order,checkoutToken,sub)) return {attempts:0};
    if (['PENDING','AUTHORIZED'].includes(order.displayFinancialStatus)) return {pending:true};
    if (order.displayFinancialStatus!=='PAID') return {attempts:0};
    let snapshot=this.enroll(order,shop,Date.parse(order.processedAt));
    if (snapshot.pending) return snapshot;
    if (action==='state') return present(snapshot,this.kv,orderId,this.env.SHOP_DOMAIN);
    if (action==='spin') {
      snapshot=this.ctx.storage.transactionSync(()=>spin(this.kv,orderId,requestId));
      const award=snapshot.history.find(a=>a.id===requestId);
      if (award?.kind==='card' && award.status==='won') {
        try { await this.fulfill(order,award,'card'); }
        catch(error) { console.warn('Wheel card pending',String(error.code||'UPSTREAM')); }
        return present(state(this.kv,orderId),this.kv,orderId,this.env.SHOP_DOMAIN);
      }
      return present(snapshot,this.kv,orderId,this.env.SHOP_DOMAIN);
    }
    const award=snapshot.history.find(a=>a.id===awardId);
    if (!award) return {error:'Этот выигрыш не найден.',http:404};
    try { await this.fulfill(order,award,choice); }
    catch(error) {
      if (error.code==='FULFILLMENT_STARTED') return {error:'Сборка заказа уже началась. Вы можете оставить подарок для следующей покупки.',code:error.code,http:409};
      if (error.code==='CHOICE') return {error:'Обновите список выигрышей. Выбранный способ получения уже изменился.',code:error.code,http:409};
      console.warn('Prize delivery pending',String(error.code||'UPSTREAM'));
      return {error:'Выигрыш сохранён. Не удалось завершить выдачу. Откройте его снова и повторите.',code:'RETRY',http:503};
    }
    return present(state(this.kv,orderId),this.kv,orderId,this.env.SHOP_DOMAIN);
  }
  async fulfill(order,award,choice) {
    const key=deliveryKey(order.id,award.id);
    if (this.active.has(key)) throw Error('Delivery in progress');
    this.active.add(key);
    try {
      const target={current:'current',cart:'cart',card:'issued'}[choice];
      if (award.status===target) return;
      const invalid=()=>Object.assign(Error('Invalid choice'),{code:'CHOICE'});
      if (award.status!=='won' || !target || ((choice==='card')!==(award.kind==='card')) ||
          (choice==='current' && award.currentUnavailable) || (award.expiresAt && Date.now()>=award.expiresAt)) throw invalid();
      const job=this.kv.get(key) ?? {choice,code:'IMEN-'+crypto.randomUUID().replaceAll('-','').toUpperCase(),checkpoint:null};
      if (job.choice!==choice) throw invalid();
      const editKey='order-edit:v3:'+order.id;
      if (choice==='current') {
        const owner=this.kv.get(editKey);
        if (owner && owner!==award.id) throw Error('Another order edit must finish first');
        this.kv.put(editKey,award.id);
      }
      this.kv.put(key,job);
      const admin=(query,variables)=>this.admin(query,variables);
      let result;
      try {
        if (choice==='current') result=await deliverGift({admin,orderId:order.id,award,state:job.checkpoint,
          checkpoint:async next=>{job.checkpoint=next;this.kv.put(key,job);}});
        else result=await (choice==='card'?issueCard:issueDeferredGift)({admin,order,award,code:job.code});
      } catch(error) {
        if (choice==='current' && error.code==='FULFILLMENT_STARTED') {
          this.ctx.storage.transactionSync(()=>{this.kv.delete(key);this.kv.delete(editKey);updateAward(this.kv,order.id,award.id,{currentUnavailable:true});});
        }
        if (choice==='current' && !job.checkpoint) {
          // No staged gift or commit exists yet. The buyer may still choose the cart.
          this.ctx.storage.transactionSync(()=>{this.kv.delete(editKey);this.kv.delete(key);});
        }
        throw error;
      }
      this.ctx.storage.transactionSync(()=>{
        const patch={status:target};
        if (choice!=='current') {
          patch.code=job.code;
          patch.cartUrl=result.cartUrl || result.redeemUrl;
          this.kv.put('redeem:v3:'+job.code,{orderId:order.id,id:award.id});
        }
        updateAward(this.kv,order.id,award.id,patch);
        if (choice==='current') this.kv.delete(editKey);
        if (choice==='card') queueMail(this.sql,order.id,award.id,Date.now());
        this.kv.delete(key);
      });
    } finally { this.active.delete(key); }
  }
  async claimCart(orderId, awardId, ticket) {
    if (!validOrderId(orderId) || !validId(awardId) || !ticket ||
        this.kv.get('cart-claim:'+orderId+'/'+awardId)!==ticket) throw Error('Invalid gift link');
    const lookup=()=>state(this.kv,orderId).history.find(a=>a.id===awardId);
    const award=lookup();
    if (!award || award.kind!=='gift' || !['won','cart'].includes(award.status) || Date.now()>=award.expiresAt) throw Error('Gift unavailable');
    const {order,shop}=await this.admin(orderQuery,{id:orderId});
    if (!shop.plan.partnerDevelopment || !order?.test || order.cancelledAt || order.displayFinancialStatus!=='PAID') throw Error('Order unavailable');
    await this.fulfill(order,award,'cart');
    const saved=lookup();
    const url=new URL(saved.cartUrl);
    const target=new URL(url.searchParams.get('redirect') || url.href,url.origin);
    return {code:saved.code,variant:target.searchParams.get('imen_variant')};
  }
  async flushMail() {
    await sendDueMail({sql:this.sql,kv:this.kv,env:this.env,admin:(q,v)=>this.admin(q,v)});
  }
}

export default {
  async scheduled(_event,env,ctx) { ctx.waitUntil(env.WHEEL.getByName(env.SHOP_DOMAIN).flushMail()); },
  async fetch(request,env) {
    const url=new URL(request.url);
    if (request.method === 'GET' && url.pathname === '/wheel-control.svg') {
      return new Response(spinControlSvg(url.searchParams.get('state'), url.searchParams.get('lang'), listPrizes()), {
        headers: {'Content-Type': 'image/svg+xml', 'Cache-Control': 'public,max-age=300'},
      });
    }
    if (request.method === 'GET' && url.pathname === '/wheel.svg') {
      const sector = Number(url.searchParams.get('sector'));
      const from = Number(url.searchParams.get('from'));
      const motion = url.searchParams.get('motion');
      const target = Number.isInteger(sector) && sector >= 0 && sector < 16 ? sector : 0;
      return new Response(wheelSvg(target, listPrizes(), motion, from, url.searchParams.get('lang')), {
        headers: {'Content-Type': 'image/svg+xml', 'Cache-Control': 'public,max-age=300'},
      });
    }
    if (['GET','POST'].includes(request.method) && url.pathname==='/storefront/cart') return cartPage(request,env);
    const paid=url.pathname==='/webhooks/orders-paid';
    const match=/^\/api\/wheel-(state|spin|claim)$/.exec(url.pathname);
    if (!paid && !match) return json({error:'Not found'},404);
    if (request.method==='OPTIONS' && !paid) return new Response(null,{status:204,headers:cors});
    if (request.method!=='POST') return json({error:'Method not allowed'},405);
    const claims=paid?null:await sessionClaims(request,env);
    if (!paid && !claims) return json({error:'Unauthorized'},401);
    let input;
    try {
      const body=await readBody(request,paid?2*1024*1024:4096);
      if (paid && (request.headers.get('X-Shopify-Shop-Domain')!==env.SHOP_DOMAIN || request.headers.get('X-Shopify-Topic')!=='orders/paid' ||
          !await validSignature(env.SHOPIFY_API_SECRET,request.headers.get('X-Shopify-Hmac-Sha256'),body))) return json({error:'Unauthorized'},401);
      input=JSON.parse(new TextDecoder().decode(body));
    } catch(error) { return json({error:'Invalid request body'},error instanceof RangeError?413:400); }
    const campaign=env.WHEEL.getByName(env.SHOP_DOMAIN);
    try {
      if (paid) { await campaign.paid(input,request.headers.get('X-Shopify-Triggered-At')); return json({ok:true}); }
      const orderId=canonicalOrderId(input?.orderId);
      if (!orderId || (input.checkoutToken!=null && (typeof input.checkoutToken!=='string'||input.checkoutToken.length>512)) ||
          (match[1]==='spin' && !validId(input.requestId)) || (match[1]==='claim' && (!validId(input.awardId)||!['current','cart','card'].includes(input.choice)))) return json({error:'Invalid request'},400);
      const result=await campaign.play({...input,orderId},claims.sub,match[1]);
      return result.exhausted?json({error:'Все попытки использованы.'},409):json(result,result.http||200);
    } catch { return json({error:'Не удалось проверить заказ в Shopify. Повторите попытку.'},503); }
  },
};

