// Offline only. Export committed sources to a new private directory, never deploy or read credentials.
import {execFileSync} from 'node:child_process';
import {mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync} from 'node:fs';
import {dirname, join, resolve, basename} from 'node:path';
import {fileURLToPath} from 'node:url';
import {campaignDates} from '../worker/checkout-context.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const extension = 'extensions/imen-wheel-thank-you';
const git = (...args) => execFileSync('git',args,{cwd:root,maxBuffer:32*1024*1024});
const verify = (ok,field) => { if (!ok) throw Error('Check production ' + field); };

export function productionConfig(target, source) {
  const {account,worker,queue,shop,subdomain,timezone,releaseAt,clientId} = target;
  const label = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
  verify([account,worker,queue,shop,subdomain,timezone,releaseAt].every(s=>typeof s === 'string'),'required fields');
  verify(/^[a-f0-9]{32}$/.test(account) && !/^0+$/.test(account),'account');
  verify(label.test(worker) && worker !== source.name && label.test(subdomain),'Worker');
  verify(label.test(queue) && queue !== source.queues.producers[0].queue,'queue');
  verify(shop.endsWith('.myshopify.com') &&
    label.test(shop.split('.')[0]) && shop.split('.').length === 3 && shop !== source.vars.SHOP_DOMAIN,'shop');
  verify(timezone === 'Europe/Madrid', 'timezone');
  verify(clientId === null || (typeof clientId === 'string' && /^[a-f0-9]{32}$/.test(clientId) &&
    !/^0+$/.test(clientId) && clientId !== source.vars.SHOPIFY_API_KEY), 'client ID');
  verify([undefined,'gmail','shopify'].includes(target.reminders),'reminder provider');
  verify(target.giftSummaries===undefined ||
    (target.giftSummaries==='shopify' && target.reminders==='shopify'),'gift summary provider');
  const vars = {ENVIRONMENT:'production',SHOP_DOMAIN:shop,SHOP_TIMEZONE:timezone,
    RELEASE_AT:releaseAt,MAIL_PROVIDER:'gmail',REMINDER_PROVIDER:target.reminders ?? 'gmail',
    FLOW_ENABLED:String(target.reminders==='shopify')};
  if (target.inventoryLocationId!==undefined) {
    verify(typeof target.inventoryLocationId==='string' && /^[1-9]\d{0,19}$/.test(target.inventoryLocationId),'inventory location');
    vars.INVENTORY_LOCATION_ID=target.inventoryLocationId;
  }
  if (target.giftSummaries==='shopify') vars.GIFT_SUMMARY_PROVIDER='shopify';
  verify(target.orderNotice===undefined ||
    (target.orderNotice==='gmail' && target.reminders==='shopify'),'order notice provider');
  if (target.orderNotice==='gmail') vars.ORDER_NOTICE_PROVIDER='gmail';
  const dates = campaignDates(timezone,vars);
  verify(/^2026-12-(1[89]|2\d|3[01])T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d\+01:00$/.test(releaseAt) &&
    Date.parse(releaseAt)===dates.start && dates.start<dates.close,'release time');
  // No date is inherited from DEV. Only an explicit, time-zoned window enables
  // new grouped orders. Existing payments keep their own mode after it closes.
  if (target.giftBatchFrom!==undefined || target.giftBatchUntil!==undefined) {
    const instant=s=>typeof s==='string' && /T\d{2}:\d{2}:\d{2}(?:\.\d{3})?(?:Z|[+-]\d{2}:\d{2})$/.test(s) && Date.parse(s);
    const from=instant(target.giftBatchFrom);
    const until=target.giftBatchUntil===undefined ? dates.close : instant(target.giftBatchUntil);
    verify(from>=dates.start && from<until && until<=dates.close,'gift batch window');
    vars.GIFT_BATCH_FROM=target.giftBatchFrom;
    if (target.giftBatchUntil!==undefined) vars.GIFT_BATCH_UNTIL=target.giftBatchUntil;
  }
  const required = ['SHOPIFY_API_SECRET','MAIL_FROM','GMAIL_CLIENT_ID','GMAIL_CLIENT_SECRET',
    'GMAIL_REFRESH_TOKEN','TELEGRAM_BOT_TOKEN','TELEGRAM_CHAT_ID','ACCESS_TEAM_DOMAIN','ACCESS_AUD','DASHBOARD_ADMIN'];
  if (clientId) vars.SHOPIFY_API_KEY = clientId;
  else required.push('SHOPIFY_API_KEY'); // Never fall back to the dev app.
  return {name:worker,account_id:account,main:'index.mjs',compatibility_date:source.compatibility_date,
    workers_dev:true,preview_urls:false,observability:{enabled:true},triggers:{crons:['* * * * *']},
    queues:{producers:[{binding:'TASKS',queue}],consumers:[{...source.queues.consumers[0],queue}]},
    durable_objects:source.durable_objects,migrations:source.migrations,vars,secrets:{required}};
}

export function appSettings(original,worker,{target,source,oldUrl,origin,title}) {
  const messaging = target.reminders === 'shopify';
  let toml = original
    .replace(/(?:# Preserve the installed dev proxy.*\n(?:#.*\n)?)?\[app_proxy\][\s\S]*?(?=\[access_scopes\])/,'')
    .replace(',write_app_proxy','')
    .replace('IMEN Wheel Test',title).replace('automatically_update_urls_on_dev = true','automatically_update_urls_on_dev = false')
    .replace(source.vars.SHOPIFY_API_KEY,target.clientId || 'CLIENT_ID_REQUIRED').replaceAll(oldUrl,origin);
  if (!messaging) toml = toml.split('[metaobjects.')[0].trimEnd().replace(',write_metaobjects','');
  verify(!/app_proxy|direct-beauty|0{32}/.test(toml) &&
    toml.includes('write_metaobjects')===messaging &&
    toml.includes('[metaobjects.app.imen_wheel_reminder]')===messaging &&
    toml.includes('client_id = "'+(target.clientId || 'CLIENT_ID_REQUIRED')+'"'),'Shopify settings');
  const hooks = [...toml.matchAll(/topics = \["([^"]+)"\]\s+uri = "([^"]+)"/g)];
  const required = new Set(['inventory_levels/update','orders/paid','orders/updated','orders/cancelled','refunds/create','checkouts/create','checkouts/update']);
  verify(hooks.length===required.size && hooks.every(([,topic,uri])=> required.delete(topic) &&
    uri.startsWith(origin+'/webhooks/') && worker.includes("['"+uri.slice(origin.length)+"','"+topic+"']")),'webhooks');
  return toml;
}

function prepare(configPath,output) {
  const outside = path => verify(!path.startsWith(realpathSync(join(root,'..'))+'/'),'directory outside Git');
  outside(realpathSync(configPath));
  const dest = join(realpathSync(dirname(resolve(output))),basename(output));
  outside(dest);
  const target = JSON.parse(readFileSync(configPath,'utf8'));
  const commit = git('rev-parse','HEAD').toString().trim();
  const paths = ['worker','shared',extension,'notifications/holiday.json',
    'wheel-language.mjs','wheel-showcase.mjs','wheel-svg.mjs','wheel-artwork.json','wheel-photos.json',
    'wheel-gemini.json','wheel-presentation.json','package.json','package-lock.json'];
  // The script runs from disk, but archive and show read HEAD. Never combine
  // new release flags with an older Worker or silently omit an untracked module.
  const inputs = [...paths,'notifications/gifts.toml','notifications/gift-summary.liquid',
    'notifications/reminder.liquid','shopify.app.toml','scripts/prepare-production.mjs'];
  verify(!git('status','--porcelain','--untracked-files=all','--',...inputs).length,
    'sources: uncommitted release inputs would be omitted from HEAD');
  const get = path => git('show',commit+':imen-wheel-test/'+path).toString();
  const source = JSON.parse(get('worker/wrangler.jsonc'));
  const config = productionConfig(target,source);
  const origin = 'https://'+target.worker+'.'+target.subdomain+'.workers.dev';
  const oldUrl = get('shared/public-assets.mjs').match(/export const appUrl = '([^']+)'/)[1];
  const title = 'IMÉN Christmas Wheel';
  const toml = appSettings(get('shopify.app.toml'),get('worker/index.mjs'),{target,source,oldUrl,origin,title});
  const jsx = get(extension+'/src/Wheel.jsx').replace(source.vars.SHOP_DOMAIN,target.shop);
  verify(jsx.includes("'"+target.shop+"'"),'extension domain');
  const checkout = get(extension+'/src/Checkout.jsx');
  const devDates = "'"+source.vars.RELEASE_AT+"', '"+source.vars.DEV_CLOSE+"'";
  verify(checkout.includes(devDates),'checkout preview window');
  const archive = git('archive',commit,'--',...paths);
  mkdirSync(dest,{mode:0o700});
  execFileSync('tar',['-xf','-','-C',dest],{input:archive});
  const write = (path,value)=>writeFileSync(join(dest,path),value+'\n',{mode:0o600});
  // Nothing from a draft should be auto-discovered by either deployment CLI.
  if (!target.clientId) {
    renameSync(join(dest,'worker/wrangler.jsonc'),join(dest,'worker/draft.jsonc'));
  }
  write(target.clientId?'worker/wrangler.jsonc':'worker/draft.jsonc',JSON.stringify(config,null,2));
  const gifts=target.giftSummaries==='shopify';
  write('shopify.app.toml'+(target.clientId?'':'.in'),gifts ? toml.trimEnd()+'\n'+get('notifications/gifts.toml').trimEnd() : toml);
  if (gifts) write('notifications/gift-summary.liquid',get('notifications/gift-summary.liquid').replaceAll(oldUrl,origin).trimEnd());
  write(extension+'/src/Wheel.jsx',jsx.trimEnd());
  write(extension+'/src/Checkout.jsx',checkout.replace(devDates,"'"+target.releaseAt+"', '2027-01-01T00:00:00+01:00'").trimEnd());
  write(extension+'/shopify.extension.toml',get(extension+'/shopify.extension.toml').replace('IMEN Wheel Test',title).trimEnd());
  write('shared/public-assets.mjs',get('shared/public-assets.mjs').replace(oldUrl,origin).replace('Direct Beauty test',title).trimEnd());
  const lock = JSON.parse(get('package-lock.json'));
  for (const name of ['extensions/imen-wheel-reward','node_modules/imen-wheel-reward','node_modules/@shopify/shopify_function']) delete lock.packages[name];
  write('package-lock.json',JSON.stringify(lock,null,2));
  write('SOURCE_COMMIT',commit);
  if (target.reminders==='shopify') write('notifications/reminder.liquid',get('notifications/reminder.liquid').replaceAll(oldUrl,origin));
  console.log(commit,target.clientId?'Production files prepared':'Draft only. Missing Shopify Client ID.');
}
if (import.meta.main) prepare(process.argv[2],process.argv[3]);
