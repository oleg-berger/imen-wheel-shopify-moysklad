import {fault, mailContact, paid} from './shopify.mjs';
import {flowQueries, optedIn, testRecipient} from './mail.mjs';
import {listPrizes} from './campaign.mjs';

// Fixed catalog order shared with notifications/gift-summary.liquid.
// One symbol per free physical item, including color/variant. No codes or email addresses.
export const giftCatalog = listPrizes().filter(p=>p.kind==='gift').flatMap(p=>
  p.skus.map((sku,i)=>({sku,sector:p.sector,variantLabel:p.variants[i]??null})));
const abc='abcdefghijklmnopq';

function giftList(history) {
  if (!history.length || history.length>50 || !history.some(a=>a.mode==='auto')) return null;
  let list='';
  for (const a of history) {
    if (a.kind!=='gift'||a.code||a.status!=='current') return null;
    const i=giftCatalog.findIndex(p=>p.sku===a.sku && p.sector===a.sector && p.variantLabel===(a.variantLabel??null));
    if (!abc[i]) return null;
    list+=abc[i];
  }
  return list;
}

export async function routeGiftSummary(runner,order,contact,snapshot,meta) {
  const {env,kv,admin}=runner;
  const key='gift-mail:'+order.id;
  const prior=kv.get(key);
  if (prior?.provider==='gmail') return null;
  const gmail=()=>{
    // Never switch providers after a potentially accepted Shopify mutation.
    if (prior) throw fault('FLOW_CONFIG');
    kv.put(key,{provider:'gmail'});
    return null;
  };
  if (env.GIFT_SUMMARY_PROVIDER!=='shopify' || env.FLOW_ENABLED!=='true') return prior?gmail():null;
  const symbols=giftList(snapshot.history);
  if (!symbols || !order.customer?.id) return gmail();
  let buyer;
  try { buyer=await mailContact(admin,env,order.id,true); }
  catch(e) {
    if (e.code==='SHOPIFY_ACCESS' && !prior) return gmail();
    throw e;
  }
  if (!buyer || !paid(buyer) || !buyer.email) return 'skipped';
  runner.requireActive(order.id);
  if (buyer.email.trim().toLowerCase()!==contact.email.trim().toLowerCase()) throw fault('ORDER_MISMATCH');
  if (!optedIn(buyer) || buyer.customer.id!==order.customer.id) return gmail();
  testRecipient(env,buyer.email);
  const customer=/^gid:\/\/shopify\/Customer\/([1-9]\d*)$/.exec(buyer.customer.id)?.[1];
  const number=/^gid:\/\/shopify\/Order\/([1-9]\d*)$/.exec(order.id)?.[1];
  if (!customer || !number || !['ru','en','es','de','fr','he'].includes(meta.language)) return gmail();
  const details=customer+'_'+meta.language+'_'+symbols;
  if (prior && prior.details!==details) throw fault('ORDER_MISMATCH');
  // Serialize rendering windows across two different orders by the same customer.
  const slot='gift-window:'+customer;
  const other=kv.get(slot);
  if (other && other.id!==order.id && other.until>Date.now()) return {retryAt:other.until};
  runner.transaction(()=>{
    kv.put(slot,{id:order.id,until:Date.now()+180000});
    kv.put(key,{provider:'shopify',details});
  });
  // Only entry creation triggers Flow. Retrying this deterministic handle updates it.
  const {metaobjectUpsert:result}=await admin(flowQueries.trigger,{
    handle:{type:'$app:imen_wheel_gifts',handle:'gifts-26-'+number},
    entry:{fields:[{key:'order_number',value:number},{key:'details',value:details}]},
  });
  if (!result?.metaobject?.id || result.userErrors.length) throw fault('FLOW_CONFIG');
  return 'handed_off';
}
