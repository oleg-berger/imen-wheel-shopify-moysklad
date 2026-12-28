import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {registerHooks} from 'node:module';
import {shopify} from './winter-shopify.mjs';
import {operations} from '../../worker/rewards.mjs';
import {flowQueries} from '../../worker/mail.mjs';
import {contactQuery,reminderQuery,devContactQuery,devReminderQuery,orderQuery} from '../../worker/shopify.mjs';

const hooks = registerHooks({resolve(name,context,next) {
  if (name !== 'cloudflare:workers') return next(name,context);
  return {shortCircuit:true,url:'data:text/javascript,export class DurableObject { constructor(ctx,env){this.ctx=ctx;this.env=env} }'};
}});
export const {default:worker,WheelCampaign} = await import('../../worker/index.mjs');
hooks.deregister();

function sqlite(t) {
  const db = new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec('CREATE TABLE kv(k TEXT PRIMARY KEY,v TEXT)');
  let alarm = null;
  const sql = {exec(query,...params) {
    const rows = db.prepare(query).all(...params);
    return {toArray:()=>rows};
  }};
  return {
    sql, kv:{
      get(key) { const row = db.prepare('SELECT v FROM kv WHERE k=?').get(key); return row && JSON.parse(row.v); },
      put(key,value) { db.prepare('INSERT OR REPLACE INTO kv VALUES(?,?)').run(key,JSON.stringify(value)); },
      delete(key) { db.prepare('DELETE FROM kv WHERE k=?').run(key); },
    },
    transactionSync(fn) {
      db.exec('BEGIN');
      try { const result = fn(); db.exec('COMMIT'); return result; }
      catch (error) { db.exec('ROLLBACK'); throw error; }
    },
    async getAlarm() { return alarm; },
    async setAlarm(time) { alarm = time; },
  };
}

export const start = Date.parse('2026-12-22T13:05:00Z');
export function fixture(t,{production=false,now=start}={}) {
  const storage = sqlite(t);
  const variantIds=new Map(), shops = new Map(), mail = [], notices = [], reminders = new Map(), fields = new Map();
  const env = {
    ENVIRONMENT:production?'production':'dev',SHOP_DOMAIN:'test-shop.myshopify.com',
    DEV_START:'2026-12-01T00:00:00Z',DEV_CLOSE:'2026-12-31T24:00:00Z',RELEASE_AT:'2026-12-01T00:00:00Z',
    SHOPIFY_API_SECRET:'test-secret',SHOPIFY_API_KEY:'dev-client',TELEGRAM_BOT_TOKEN:'fake',TELEGRAM_CHAT_ID:'-1',
    MAIL_FROM:'fixture@example.test',EMAIL:{async send(message){mail.push(message);}},
    FLOW_ENABLED:'true',DEV_EMAILS:'buyer@example.test',WHEEL:{getByName(){return app;}},
  };
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    assert.equal(url,'https://api.telegram.org/botfake/sendMessage');
    notices.push(JSON.parse(options.body).text);
    return Response.json({ok:true});
  });
  t.mock.method(Date,'now',()=>now);
  function create(euros=180,country='DE',number=shops.size+1) {
    const id = 'gid://shopify/Order/'+number;
    const record = shopify(id);
    const {data} = record;
    data.shop.ianaTimezone = 'Europe/Berlin';
    data.shop.id = 'gid://shopify/Shop/12345';
    data.shop.plan.partnerDevelopment = !production;
    const money = {amount:euros.toFixed(2),currencyCode:'EUR'};
    Object.assign(data.order,{name:'#'+number,createdAt:new Date(now-1000).toISOString(),
      test:!production,checkoutToken:'checkout'+number,customerLocale:'ru',
      customer:{id:'gid://shopify/Customer/'+number,defaultEmailAddress:{emailAddress:'buyer@example.test',marketingState:'SUBSCRIBED'}},
      email:'buyer@example.test',statusPageUrl:production?'https://shopify.com/12345/account/orders/'+number:'https://test-shop.myshopify.com/orders/'+number,
      shippingAddress:{countryCodeV2:country},currentSubtotalPriceSet:{shopMoney:money,presentmentMoney:{...money}}});
    shops.set(id,record);
    return data.order;
  }
  function restart() {
    app = new WheelCampaign({storage},env);
    const edits = new Map(), codes = new Map();
    app.runner.admin = async(query,variables)=>{
      if (query === flowQueries.counter) {
        fields.set(variables.fields[0].ownerId,variables.fields);
        return {metafieldsSet:{userErrors:[],metafields:variables.fields}};
      }
      if (query === flowQueries.trigger) {
        reminders.set(variables.handle.handle,variables.entry);
        return {metaobjectUpsert:{userErrors:[],metaobject:{id:'entry'}}};
      }
      if (query === operations.variants) {
        const sku = variables.query.match(/sku:"(\d+)"/)[1];
        return {productVariants:{nodes:[{sku,id:variantIds.get(sku) ?? 'gid://shopify/ProductVariant/100',product:{status:'ACTIVE'}}],pageInfo:{hasNextPage:false}}};
      }
      const id = variables.win?.ownerId || edits.get(variables.id) || [...shops].find(([,r])=>r.data.drafts.has(variables.id))?.[0] || codes.get(variables.id) ||
        codes.get(variables.discount?.code) || variables.id;
      const record = shops.get(id) ?? (shops.size === 1 && [...shops.values()][0]);
      assert.ok(record,'fixture does not recognize operation '+query.slice(0,32));
      if ([orderQuery,contactQuery,reminderQuery,devContactQuery,devReminderQuery].includes(query)) {
        const result = structuredClone({shop:record.data.shop,order:record.data.order});
        if (!query.includes('statusPageUrl')) delete result.order.statusPageUrl;
        return result;
      }
      if (query === operations.existingCode) codes.set(variables.code,id);
      const result = await record.args.admin(query,variables);
      if (query === operations.begin) {
        const draft = result.orderEditBegin.calculatedOrder;
        const entry = record.data.drafts.get(draft.id);
        record.data.drafts.delete(draft.id);
        draft.id = entry.id = id+'-'+draft.id;
        record.data.drafts.set(draft.id,entry);
        edits.set(draft.id,id);
      }
      if (query === operations.issue) codes.set(result.discountCodeBasicCreate.codeDiscountNode.id,id);
      return result;
    };
    return app;
  }
  let app;
  restart();
  async function event(order,key='paid',paidAt=now) {
    await app.record({id:order.id,paidAt:key==='paid'?paidAt:null,event:key});
    await app.runner.run('sync/'+key+'/'+order.id);
  }
  async function drain(limit=300) {
    for (let i=0;i<limit;i++) {
      if (!app.jobs.due(now).length) return;
      await app.alarm();
    }
    assert.fail('Unbounded queue');
  }
  const play = (order,n)=>app.play({orderId:order.id,checkoutToken:order.checkoutToken,requestId:'wheel-spin-'+n},null,n?'spin':'state');
  return {get app(){return app;},env,shops,variantIds,storage,create,restart,event,drain,mail,notices,reminders,fields,play,
    time:()=>now,advance:ms=>{ now += ms; },status:id=>app.engine.read(id)};
}
