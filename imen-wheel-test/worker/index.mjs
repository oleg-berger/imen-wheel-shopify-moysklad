import {DurableObject} from 'cloudflare:workers';
import {readInventory} from './inventory.mjs';
import {listPrizes,stockDetails} from './campaign.mjs';
import {canonicalOrderId, readBody, sessionClaims, validSignature, campaignDates} from './checkout-context.mjs';
import {Runner} from './tasks.mjs';
import {checkoutKey} from './checkout-preflight.mjs';
import {handleDashboard,dashboardRpc} from './dashboard.mjs';
import {wheelSvg,spinControlSvg} from '../wheel-svg.mjs';
import {mailPaths} from '../shared/public-assets.mjs';
import artwork from '../notifications/holiday.json' with {type:'json'};

const mailAssets = new Map(Object.entries(mailPaths).map(([name,path])=>[path,name]));

const cors = {'Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'POST, OPTIONS',
  'Access-Control-Allow-Headers':'Authorization, Content-Type','Cache-Control':'no-store'};
const json = (data,status=200)=>Response.json(data,{status,headers:cors});
const topicPaths = new Map([
  ['/webhooks/inventory-levels-update','inventory_levels/update'],
  ['/webhooks/checkouts-create','checkouts/create'],['/webhooks/checkouts-update','checkouts/update'],
  ['/webhooks/orders-paid','orders/paid'],['/webhooks/orders-updated','orders/updated'],
  ['/webhooks/orders-cancelled','orders/cancelled'],['/webhooks/refunds-create','refunds/create'],
]);
const campaignName = env=>[env.ENVIRONMENT,env.SHOP_DOMAIN,'winter-2026-v4'].join(':');
const object = env=>env.WHEEL.getByName(campaignName(env));
const direct = new Set(['sync','auto']);

export class WheelCampaign extends DurableObject {
  constructor(ctx,env) {
    super(ctx,env);
    this.runner = new Runner(ctx.storage,env);
    this.jobs = this.runner.jobs;
    this.engine = this.runner.engine;
    this.kv = ctx.storage.kv;
    if (!this.kv.get('dates') && (env.ENVIRONMENT === 'dev' || env.SHOP_TIMEZONE)) {
      this.kv.put('dates',campaignDates(env.SHOP_TIMEZONE || 'UTC',env));
    }
  }
  async schedule() {
    // Re-evaluate after awaiting the storage operation so concurrent callers cannot postpone earlier work.
    const alarm = await this.ctx.storage.getAlarm();
    const next = this.jobs.next();
    if (next != null && (alarm == null || alarm > next)) await this.ctx.storage.setAlarm(Math.max(Date.now()+20,next));
  }
  async record(event) {
    this.runner.record(event);
    await this.schedule();
  }
  async preflight(hint) {
    this.runner.hints.remember(hint);
  }
  async play(input,sub,action) {
    try { return await this.runner.play(input,sub,action); }
    finally { await this.schedule(); }
  }
  async inventoryNotice() {
    if (!this.env.INVENTORY_LOCATION_ID) return;
    this.kv.put('inventoryDirty',true);
    const alarm = await this.ctx.storage.getAlarm();
    if (!alarm || alarm>Date.now()+1000) await this.ctx.storage.setAlarm(Date.now()+1000);
  }
  async dashboard(identity,action) {
    if (action?.type==='refill' || action?.type==='stockQuote') {
      const context={kv:this.kv,env:this.env,identity,action,authorizeOnly:true};
      const auth=dashboardRpc(context);
      if (!auth.ok) return auth;
      return this.runner.serial('inventory',async()=>{
        const {sector}=action;
        let supply;
        if (listPrizes()[sector].kind==='gift') {
          if (!this.env.INVENTORY_LOCATION_ID) return {error:'inventory_config',status:409};
          try {
            supply=await readInventory(this.runner.admin,this.env.INVENTORY_LOCATION_ID);
            this.runner.accountPending(supply);
          } catch { return {error:'inventory_unavailable',status:409}; }
        }
        const current=dashboardRpc(context);
        if (!current.ok) return current;
        if (action.type==='stockQuote') {
          const quote=stockDetails(this.kv,sector);
          for (const line of quote.lines) {
            line.available=supply[line.sku].available;
            line.pending=supply[line.sku].pending ?? 0;
          }
          return {ok:true,quote,location:this.env.INVENTORY_LOCATION_ID};
        }
        return this.saveAction(identity,action,supply);
      });
    }
    return this.saveAction(identity,action);
  }
  async saveAction(identity,action,supply) {
    let result;
    try {
      result = this.runner.transaction(()=>dashboardRpc({
        kv:this.kv,env:this.env,identity,action,view:()=>this.engine.view(),mutate:a=>this.engine.mutate(a,supply),
      }));
    } catch { return {error:'conflict',status:409}; }
    if (result.ok) await this.schedule();
    return result;
  }
  async consume(id) {
    try { await this.runner.run(id); this.engine.final(); }
    finally { await this.schedule(); }
  }
  async dispatch(job) {
    // Paid events and the draw boundary run locally. Delivery and notifications use Queues.
    const now = Date.now();
    if (direct.has(job.type) || !this.env.TASKS || job.notified) return this.runner.run(job.id);
    this.jobs.sql.exec("UPDATE work SET notified=? WHERE id=? AND status='queued'",now+60_000,job.id);
    try { await this.env.TASKS.send({campaign:campaignName(this.env),id:job.id}); }
    catch { await this.runner.run(job.id); }
  }
  async alarm() { await this.tick(); }
  async tick() {
    try {
      if (this.env.INVENTORY_LOCATION_ID && (this.kv.get('inventoryDirty') ||
          Date.now()-(this.kv.get('inventoryChecked') ?? 0)>=60000)) {
        this.kv.delete('inventoryDirty');
        this.kv.put('inventoryChecked',Date.now());
        try {
          await this.runner.refreshStock();
        } catch {
          if (!this.kv.get('inventoryError')) this.engine.notify('inventory-error-'+Date.now(),'inventoryError',null);
          this.kv.put('inventoryError',true);
        }
      }
      const jobs = this.jobs.due(Date.now());
      // No long tail of network calls for one order in a single Worker invocation.
      const active = new Set();
      const batch = jobs.filter(job=>{
        if (job.type === 'telegram') return true;
        if (active.has(job.orderId)) return false;
        active.add(job.orderId);
        return true;
      }).slice(0,8);
      await Promise.all(batch.map(job=>this.dispatch(job)));
      this.engine.final();
    } finally { await this.schedule(); }
  }
}

export async function webhook(request,env,topic) {
  const h = key=>request.headers.get('X-Shopify-'+key);
  if (h('Shop-Domain') !== env.SHOP_DOMAIN || h('Topic') !== topic) return json({error:'Unauthorized'},401);
  const body = await readBody(request,2*1024*1024);
  if (!await validSignature(env.SHOPIFY_API_SECRET,h('Hmac-Sha256'),body)) return json({error:'Unauthorized'},401);
  const data = JSON.parse(new TextDecoder().decode(body));
  if (topic==='inventory_levels/update') {
    if (env.INVENTORY_LOCATION_ID && String(data.location_id)===env.INVENTORY_LOCATION_ID)
      await object(env).inventoryNotice();
    return json({ok:true});
  }
  if (topic === 'checkouts/create' || topic === 'checkouts/update') {
    const key = await checkoutKey(data?.token);
    if (key) await object(env).preflight({key,amount:data.subtotal_price,
      currency:data.currency,updatedAt:Date.parse(data.updated_at)});
    return json({ok:true});
  }
  const refund = topic === 'refunds/create';
  if (!refund && data?.test !== (env.ENVIRONMENT==='dev')) return json({ok:true});
  const id = refund && (Number.isSafeInteger(data?.order_id) || typeof data?.order_id === 'string') ?
    canonicalOrderId('gid://shopify/Order/'+data.order_id) : canonicalOrderId(data?.admin_graphql_api_id);
  const event = h('Event-Id') || h('Webhook-Id');
  const paidAt = topic === 'orders/paid' ? Date.parse(h('Triggered-At')) : null;
  if (!id || !event || !/^[a-zA-Z0-9-]{1,128}$/.test(event) ||
      (paidAt !== null && (!Number.isSafeInteger(paidAt) || paidAt > Date.now()+60000))) return json({error:'Invalid event'},400);
  await object(env).record({id,event:topic+'/'+event,paidAt});
  return json({ok:true});
}

export default {
  async scheduled(_event,env,ctx) { ctx.waitUntil(object(env).tick()); },
  async queue(batch,env) {
    for (const message of batch.messages) {
      try {
        if (message.body?.campaign === campaignName(env) && typeof message.body.id === 'string') {
          await object(env).consume(message.body.id);
        }
        message.ack();
      } catch { message.retry({delaySeconds:10}); }
    }
  },
  async fetch(request,env) {
    const url = new URL(request.url);
    const path = url.pathname;
    const asset = mailAssets.get(path);
    if (asset && (request.method === 'GET' || request.method === 'HEAD')) {
      const body = request.method === 'HEAD' ? null : Uint8Array.from(atob(artwork[asset]), c=>c.charCodeAt(0));
      return new Response(body,{headers:{
        'Content-Type': asset === 'wordmark' ? 'image/png' : 'image/jpeg',
        'Cache-Control':'public, max-age=86400',
        'X-Content-Type-Options':'nosniff',
      }});
    }
    if (path === '/dashboard' || path.startsWith('/dashboard/')) return handleDashboard(request,env,object(env));
    if (request.method === 'GET' && ['/wheel-control.svg','/wheel.svg'].includes(path)) {
      const p = url.searchParams;
      const target = Number(p.get('sector'));
      const svg = path === '/wheel.svg'
        ? wheelSvg(Number.isInteger(target) && target>=0 && target<16 ? target : 0,listPrizes(),p.get('motion'),Number(p.get('from')),p.get('lang'))
        : spinControlSvg(p.get('state'),p.get('lang'),listPrizes());
      return new Response(svg,{headers:{
        'Content-Type':'image/svg+xml','Cache-Control':'public,max-age=300',
        'Access-Control-Allow-Origin':'*',
      }});
    }
    const topic = topicPaths.get(path);
    const match = /^\/api\/wheel-(state|spin)$/.exec(path);
    if (!topic && !match) return json({error:'Not found'},404);
    if (request.method === 'OPTIONS' && match) return new Response(null,{status:204,headers:cors});
    if (request.method !== 'POST') return json({error:'Method not allowed'},405);
    try {
      if (topic) return await webhook(request,env,topic);
      const claims = await sessionClaims(request,env);
      if (!claims) return json({error:'Unauthorized'},401);
      const input = JSON.parse(new TextDecoder().decode(await readBody(request,4096)));
      const orderId = canonicalOrderId(input?.orderId);
      const {checkoutToken,requestId} = input || {};
      if (!orderId || (checkoutToken!=null && (typeof checkoutToken!=='string' || checkoutToken.length>512)) ||
          (match[1] === 'spin' && !/^wheel-spin-[1-9]\d{0,2}$/.test(requestId))) return json({error:'Invalid request'},400);
      return json(await object(env).play({orderId,checkoutToken,requestId},claims.sub,match[1]));
    } catch (error) {
      if (error instanceof SyntaxError || error instanceof RangeError) return json({error:'Invalid body'},error instanceof RangeError?413:400);
      return json({error:'Shopify unavailable'},503);
    }
  },
};
