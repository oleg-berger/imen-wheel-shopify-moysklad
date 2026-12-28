import {accessIdentity,mailbox} from './dashboard/access.mjs';
import {renderDashboard} from './dashboard/page.mjs';
import {failedMail,checkMailAccess} from './dashboard/mail-check.mjs';

const denied = {error:'forbidden',status:403};
const invalid = {error:'invalid',status:400};
const conflict = {error:'conflict',status:409};
const pageSize = 25;
const requestLimit = 4096;
const headers = {
  'Cache-Control':'private, no-store, no-transform',
  'Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
  'Referrer-Policy':'same-origin',
  'X-Content-Type-Options':'nosniff',
  'X-Frame-Options':'DENY',
  'Cross-Origin-Resource-Policy':'same-origin',
};

function json(data,status=200) {
  return Response.json(data,{status,headers});
}

async function readAction(request) {
  if (!request.body || Number(request.headers.get('Content-Length')) > requestLimit) return null;
  const reader = request.body.getReader();
  const raw = new Uint8Array(requestLimit);
  let offset = 0;
  try {
    while (true) {
      const {value,done} = await reader.read();
      if (done) break;
      if (offset + value.length > raw.length) {
        await reader.cancel();
        return null;
      }
      raw.set(value,offset);
      offset += value.length;
    }
    return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw.subarray(0,offset)));
  } catch { return null; }
}

export async function handleDashboard(request,env,campaign) {
  const url = new URL(request.url);
  const page = url.pathname === '/dashboard' || url.pathname === '/dashboard/';
  if (!page && url.pathname !== '/dashboard/api') return json({error:'not_found'},404);
  const write = !page && request.method === 'POST';
  if (!write && request.method !== 'GET') return json({error:'method'},405);
  if (write && (request.headers.get('Origin') !== url.origin ||
      !/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type') || ''))) {
    return json(denied,403);
  }
  let identity;
  try { identity = await accessIdentity(request,env); }
  catch { return json({error:'unavailable'},503); }
  if (!identity) return json({error:'unauthorized'},401);
  try {
    const action = write ? await readAction(request) :
      {type:'view',page:Number(url.searchParams.get('page') || 1)};
    if (!action || (write && action.type === 'view')) return json(invalid,400);
    const data = await campaign.dashboard(identity,action);
    if (data?.error) return json({error:data.error},data.status || 409);
    if (!page) return json(data);
    if (url.searchParams.get('view')==='errors' && url.searchParams.get('check')==='mail') {
      const job = failedMail(data);
      if (job) data.mailChecks = await checkMailAccess(env,job,data.orders.find(o=>o.orderId===job.orderId));
    }
    const nonce = crypto.randomUUID();
    return new Response(renderDashboard(data,url.searchParams,nonce),{headers:{
      ...headers,
      'Content-Type':'text/html; charset=utf-8',
      'Content-Security-Policy':headers['Content-Security-Policy'] +
        "; form-action 'none'; connect-src 'self'; script-src 'nonce-" + nonce + "'; style-src 'nonce-" + nonce + "'",
    }});
  } catch {
    // Only domain conflicts explicitly returned by the transaction get a 409.
    // A transport failure can occur after commit and must not invite a blind retry.
    return json({error:'unavailable'},503);
  }
}

function only(object,...keys) {
  return Object.fromEntries(keys.filter(key => Object.hasOwn(object,key)).map(key => [key,object[key]]));
}

function masked(code) {
  return code ? '•••• ' + (String(code).length > 4 ? String(code).slice(-4) : '') : null;
}

// Whitelist the presentation fields here, including for direct JSON readers.
function snapshot({pool,groups,start,close,timezone,orders,jobs}) {
  const prizes = rows => rows.map(p => only(p,'sector','label','kind','skus','amount','remaining','limit',
    'disabled','reason','locked','baseChance','chance','won','drawn'));
  return {
    start,close,timezone,
    pool:{...only(pool,'inventoryError','shortage','stockRevision','oddsRevision','free','reserved','paused','closed'),prizes:prizes(pool.prizes)},
    groups:{DE:prizes(groups.DE),SI:prizes(groups.SI),IL:prizes(groups.IL),GB:prizes(groups.GB)},
    orders:orders.map(order => ({
      ...only(order,'orderId','name','country','currency','amount','cents','currentCents','entitled','paidAt','dueAt','manualOnly','giftDeliveryMode',
        'remindAt','reminder','remaining','allocated','cancelled','conflict','simulated'),
      history:order.history.map(award => ({
        ...only(award,'id','label','kind','amount','sku','status','mode','createdAt','expiresAt','variantLabel','released'),
        code:masked(award.code),
      })),
    })),
    jobs:jobs.map(job => ({
      ...only(job,'id','orderId','awardId','type','status','due','tries','error'),
      events:(job.events || []).map(event => only(event,'at','status','error')),
    })),
  };
}

function validChange(action) {
  const {type,reason,sector,remaining,disabled,jobId,email,enabled} = action;
  if (typeof reason !== 'string' || !reason.trim() || reason.length > 280 || /[\x00-\x1f\x7f]/.test(reason)) return false;
  const fields = (...keys) => Object.keys(action).every(key => ['type','reason',...keys].includes(key));
  switch (type) {
    case 'pause': case 'resume': case 'reset':
      return fields();
    case 'checkGift':
      return fields('jobId','awardId') && typeof jobId==='string' && !!jobId && jobId.length<=512 &&
        (action.awardId===undefined || /^wheel-spin-[1-9]\d{0,15}$/.test(action.awardId));
    case 'confirmCancellation': case 'retry':
      return fields('jobId') && typeof jobId === 'string' && !!jobId && jobId.length <= 512;
    case 'refill':
      return fields('sector','revision','items') && Number.isSafeInteger(action.revision) &&
        Number.isInteger(sector) && sector>=0 && sector<16 && Array.isArray(action.items) &&
        action.items.length<=5 && action.items.every(item=>item && Object.keys(item).every(k=>['sku','add','safety'].includes(k)));
    case 'restoreOdds':
      return fields('oddsRevision') && Number.isSafeInteger(action.oddsRevision);
    case 'stock': {
      const edit = 'oddsRevision' in action;
      return fields('sector','remaining','disabled',...(edit ? ['oddsRevision','locked','percent'] : [])) &&
        (!edit || (Number.isSafeInteger(action.oddsRevision) && typeof action.locked === 'boolean' &&
          (!('percent' in action) || Number.isFinite(action.percent)))) && Number.isInteger(sector) && sector >= 0 && sector < 16 &&
        (edit || remaining !== undefined || disabled !== undefined) &&
        (disabled === undefined || typeof disabled === 'boolean') &&
        (remaining === undefined || (Number.isInteger(remaining) && remaining >= 0 && remaining <= 100000));
    }
    case 'access':
      return fields('email','enabled') && !!mailbox(email) && typeof enabled === 'boolean';
    default:
      return false;
  }
}

// Called synchronously inside the campaign's transactionSync. Validation returns
// before any writes. Exceptions after that point must escape for SQLite rollback.
export function dashboardRpc({kv,env,identity,action,view,mutate,authorizeOnly=false}) {
  const environment = env.ENVIRONMENT;
  const admins = [...new Set((env.DASHBOARD_ADMIN || '').split(',').map(mailbox))];
  const actor = mailbox(identity);
  const viewers = [...new Set((env.DASHBOARD_VIEWERS || '').split(',').filter(s => s.trim()).map(mailbox))];
  if (!['dev','production'].includes(environment) || !actor || admins.includes(null) ||
      admins.length + viewers.length > 5 || viewers.includes(null) || viewers.some(v=>admins.includes(v))) return denied;
  const prefix = 'dashboard:' + environment + ':' + env.SHOP_DOMAIN + ':';
  const disabled = kv.get(prefix + 'disabled') ?? [];
  const isAdmin = admins.includes(actor);
  if (disabled.includes(actor) || (!isAdmin && !viewers.includes(actor))) return denied;
  if (!action || typeof action !== 'object' || Array.isArray(action)) return invalid;
  const total = isAdmin ? kv.get(prefix + 'count') ?? 0 : 0;
  if (action.type === 'view') {
    const page = action.page ?? 1;
    if (!Number.isSafeInteger(page) || page < 1 || page > Math.max(1,Math.ceil(total/pageSize))) return invalid;
    const data = {...snapshot(view()),environment,identity:actor,role:isAdmin ? 'admin' : 'viewer',now:Date.now()};
    if (isAdmin) {
      data.admins = admins.filter(email=>email!==actor).map(email=>({email,enabled:!disabled.includes(email)}));
      data.viewers = viewers.map(email => ({email,enabled:!disabled.includes(email)}));
      const last = total - (page-1)*pageSize;
      data.audit = {total,page,pages:Math.ceil(total/pageSize),entries:[]};
      for (let id = last; id > Math.max(0,last-pageSize); id--) {
        data.audit.entries.push(kv.get(prefix + 'audit:' + id));
      }
    }
    return data;
  }
  if (!isAdmin || (action.type === 'reset' && environment !== 'dev')) return denied;
  if (authorizeOnly && action.type==='stockQuote') return Number.isInteger(action.sector) && action.sector>=0 && action.sector<16 ? {ok:true} : invalid;
  if (!validChange(action)) return invalid;
  if (authorizeOnly) return {ok:true};
  const {type,reason} = action;
  const entry = {actor,at:Date.now(),type,reason:reason.trim()};
  let change;
  if (type === 'access') {
    const email = mailbox(action.email);
    if (email === actor || (!admins.includes(email) && !viewers.includes(email))) return denied;
    const before = !disabled.includes(email);
    if (before === action.enabled) return conflict;
    entry.email = email;
    change = {before,after:action.enabled};
    kv.put(prefix + 'disabled',action.enabled ? disabled.filter(v => v !== email) : [...disabled,email]);
  } else {
    if (type==='checkGift' && action.awardId) entry.awardId=action.awardId;
    if (type === 'checkGift' || type === 'confirmCancellation') entry.jobId = action.jobId;
    if (type === 'retry') {
      const job = view().jobs.find(job => job.id === action.jobId);
      if (job?.status !== 'failed') return conflict;
      entry.jobId = action.jobId;
    }
    if (type === 'stock' || type === 'refill') entry.sector = action.sector;
    if (type === 'pause' || type === 'resume') {
      const {pool,start,close} = view();
      if (pool.closed || !(entry.at >= start && entry.at < close) || Boolean(pool.paused) === (type === 'pause')) return conflict;
    }
    change = mutate(action);
  }
  if (change?.before === undefined || change.after === undefined) throw Error('Missing dashboard audit values');
  kv.put(prefix + 'audit:' + (total+1),{...entry,before:change.before,after:change.after});
  kv.put(prefix + 'count',total+1);
  return {ok:true};
}
