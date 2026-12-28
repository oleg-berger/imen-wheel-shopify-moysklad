// Run on a Wrangler dry-run bundle. All outbound requests terminate in this test process.
import {createRequire} from 'node:module';
import {createHmac} from 'node:crypto';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {shopify} from './fixtures/winter-shopify.mjs';
import {operations} from '../worker/rewards.mjs';
const {Miniflare,Response,convertV4MiniflareOptions} = createRequire(import.meta.url)('miniflare');
const id = 'gid://shopify/Order/10';
const {data,args} = shopify(id);
const now = Date.now();
Object.assign(data.shop,{ianaTimezone:'UTC'});
const bag = {currencyCode:'EUR',amount:'180.00'};
Object.assign(data.order,{
  name:'#10',createdAt:new Date(now-300000).toISOString(),checkoutToken:'fixture',discountCodes:[],
  currentSubtotalPriceSet:{shopMoney:bag,presentmentMoney:bag},email:null,
});
const secret = 'local-test-key';
const shop = data.shop.myshopifyDomain;
const notices=[];
const actor='local@example.test';
const mf = new Miniflare(convertV4MiniflareOptions({
  modules:true,script:readFileSync(process.argv[2],'utf8'),compatibilityDate:'2026-11-19',
  durableObjects:{WHEEL:{className:'WheelCampaign',useSQLite:true}},
  queueProducers:{TASKS:'test-jobs'},queueConsumers:{'test-jobs':{maxBatchSize:1,maxBatchTimeout:1}},
  bindings:{...args.env,DASHBOARD_ADMIN:actor,GIFT_BATCH_FROM:new Date(now-300000).toISOString(),
    TELEGRAM_BOT_TOKEN:'fake',TELEGRAM_CHAT_ID:'-1',SHOPIFY_API_SECRET:secret,SHOPIFY_API_KEY:'abc',SHOPIFY_ADMIN_TOKEN:'test',
    DEV_START:'2026-01-01T00:00:00Z',DEV_CLOSE:'2027-12-31T00:00:00Z',RELEASE_AT:'2026-01-01T00:00:00Z'},
  outboundService:async request=>{
    if(request.url==='https://api.telegram.org/botfake/sendMessage') {
      notices.push((await request.json()).text);
      return Response.json({ok:true});
    }
    assert.equal(new URL(request.url).host,shop);
    const {query,variables} = await request.json();
    if (/query Wheel(Order|Contact|ReminderContact)\(/.test(query)) return Response.json({data:{order:data.order,shop:data.shop}});
    if (query===operations.variants) data.variants[1].sku = variables.query.match(/sku:"(\d+)"/)[1];
    return Response.json({data:await args.admin(query,variables)});
  },
}));
const hmac = (s,encoding)=>createHmac('sha256',secret).update(s).digest(encoding);
const encoded = x=>Buffer.from(JSON.stringify(x)).toString('base64url');
const payload = encoded({alg:'HS256'}) + '.' + encoded({dest:shop,aud:'abc',exp:now/1000+600});
const headers = {Authorization:'Bearer '+payload+'.'+hmac(payload,'base64url')};
const base = 'https://worker.test';
try {
  // Only the local test object is addressed. Leave Shine as the sole enabled
  // sector so this exercises repeated units without changing the compiled code.
  const namespace=await mf.getDurableObjectNamespace('WHEEL');
  const campaign=namespace.get(namespace.idFromName('dev:'+shop+':winter-2026-v4'));
  for(let sector=0;sector<16;sector++) {
    if (sector===5) continue;
    const change=await campaign.dashboard(actor,{type:'stock',sector,disabled:true,reason:'smoke test'});
    assert.equal(change.ok,true);
  }
  const body = JSON.stringify({admin_graphql_api_id:id,test:true});
  const hook = await mf.dispatchFetch(base+'/webhooks/orders-paid',{method:'POST',body,headers:{
    'X-Shopify-Topic':'orders/paid','X-Shopify-Shop-Domain':shop,'X-Shopify-Event-Id':'event1',
    'X-Shopify-Triggered-At':new Date(now-181000).toISOString(),'X-Shopify-Hmac-Sha256':hmac(body,'base64'),
  }});
  assert.equal(hook.status,200,await hook.text());
  let status;
  for (let i=0;i<35;i++) {
    await new Promise(resolve=>setTimeout(resolve,300));
    const r = await mf.dispatchFetch(base+'/api/wheel-state',{method:'POST',headers,body:JSON.stringify({orderId:id,checkoutToken:'fixture'})});
    assert.equal(r.status,200);
    status = await r.json();
    if (status.history?.length===3 && status.history.every(a=>a.status==='current') && notices.some(n=>n.includes('× 3'))) break;
  }
  assert.equal(status.remaining,0);
  assert.equal(status.history.length,3);
  assert.ok(status.history.every(a=>a.mode==='auto' && ['current','issued'].includes(a.status)),JSON.stringify(status.history.map(a=>a.status)));
  assert.equal(data.lines.length-1,3);
  assert.equal(data.applied.length,1);
  assert.equal(data.calls.filter(k=>k==='commit').length,1);
  assert.equal(notices.filter(n=>n.includes('6961136578143 × 3')).length,1);
  const api = await mf.dispatchFetch(base+'/dashboard/api');
  assert.ok([401,403].includes(api.status));
  console.log('workerd verified: signed payment, SQLite, alarm, Queue, 3 automatic gifts, one commit, one mock Telegram summary, dashboard denial');
} finally {await mf.dispose();}
