import {isShortCode,isWheelCode,newCardCode} from './card-code.mjs';
import {refill,stockDetails,reserve, reduce, spin, state, updateAward, releaseAward, poolState, configure} from './campaign.mjs';
import {cost, paid, cancelled, countryOf, fault} from './shopify.mjs';
import {wheelLanguage} from '../wheel-language.mjs';
import {wheelOrder} from '../shared/wheel-layout.mjs';

export const batchKey = id => 'giftBatch:'+id;
export const batchMode = meta => meta?.giftDeliveryMode === 'batch-v1';
export const giftList = snapshot => snapshot.history.filter(a=>a.kind==='gift' && !a.released)
  .map(({id,sku})=>({id,sku}));
export const metaKey = id => 'payment:' + id;
export const ref = (id,awardId) => id + '/' + awardId;
export const completeAward = a => ['current','issued','redeemed','revoked','cancelled'].includes(a.status);
const codeKey = code => 'redeem:' + code.toUpperCase();
const mask = code => code ? '••••-' + code.slice(isShortCode(code) ? -2 : -4) : null;

export function present(snapshot,meta,now,manualOnly=false) {
  if (!snapshot.allocated && !snapshot.history.length) return {attempts:0};
  return {
    ...(batchMode(meta) ? {giftDeliveryMode:'batch-v1'} : {}),
    allocated:snapshot.allocated, remaining:snapshot.cancelled ? 0 : snapshot.remaining,
    conflict:snapshot.conflict, automatic:!manualOnly && now >= meta.dueAt,
    // Omit the timestamp: the existing client treats null as already expired.
    automaticAt:manualOnly ? undefined : meta.dueAt, language:meta.language,
    prizes:wheelOrder.map(i=>snapshot.prizes[i]),
    history:snapshot.history.map(a=>({
      id:a.id, sector:a.sector, prizeId:a.prizeId, kind:a.kind, label:a.label, sku:a.sku,
      amount:a.amount, variantLabel:a.variantLabel, mode:a.mode, status:a.status,
      ...(a.status === 'issued' && !snapshot.cancelled && a.expiresAt > now ? {code:a.code} : {}),
      expiresAt:a.expiresAt,
    })),
  };
}

// All changes to stock, holds, awards and scheduled jobs run synchronously inside one storage transaction.
export class Engine {
  constructor(kv,jobs,env) {
    this.kv = kv;
    this.jobs = jobs;
    this.env = env;
  }
  meta(id) { return this.kv.get(metaKey(id)); }
  // Only a server-side marker on this specific timer can waive its deadline.
  // Never infer an exception from a skipped job (also used after a draw/refund).
  manualOnly(id) {
    if (this.env.ENVIRONMENT !== 'production') return false;
    const job = this.jobs.get('auto/'+id);
    return job?.type === 'auto' && job.orderId === id &&
      job.payload === JSON.stringify({manualOnly:id});
  }
  read(id) { return state(this.kv,id); }
  award(id,awardId) { return this.read(id).history.find(a=>a.id === awardId); }
  notify(key,type,id,data={}) {
    this.jobs.add('telegram',id,{key,data:{type,...data}});
  }
  thresholds(before,after) {
    for (const threshold of [38,15,5,0]) {
      if (before > threshold && after <= threshold) this.notify('limit-'+threshold,'limit',null,{threshold,left:after});
    }
  }
  redeem(order) {
    for (const code of order.discountCodes || []) {
      if (!isWheelCode(code)) continue;
      const source = this.kv.get(codeKey(code));
      if (!source || source.id === order.id) continue;
      const {id,awardId} = source;
      const award = this.award(id,awardId);
      if (award?.status === 'issued' || award?.status === 'adding') {
        updateAward(this.kv,id,awardId,{status:'redeemed'});
        if (this.read(id).cancelled) this.notify('used-'+ref(id,awardId),'review',id,{awardId,error:'CANCEL_REVIEW'});
      }
    }
  }
  sync(order,dates,paidAt,now=Date.now(),giftDeliveryMode) {
    const id = order.id;
    let meta = this.meta(id);
    const first = !meta;
    if (paidAt && paid(order)) this.redeem(order);
    if (first) {
      const start = Math.max(dates.start,this.kv.get('resetAt') || 0);
      if (!(paidAt >= start && paidAt < dates.close) || !(Date.parse(order.createdAt) >= Math.max(Date.parse(this.env.RELEASE_AT),this.kv.get('resetAt') || 0)) ||
          cancelled(order) || poolState(this.kv).closed) return null;
      if (!paid(order)) throw fault('NOT_PAID');
      const money = cost(order,this.env);
      if (!money.entitled) return null;
      meta = {...money,orderId:id,name:order.name,paidAt,remindAt:paidAt+dates.remindAfter,
        dueAt:paidAt+dates.automaticAfter, language:wheelLanguage(order.customerLocale).lang};
      if (giftDeliveryMode==='batch-v1') meta.giftDeliveryMode=giftDeliveryMode;
      this.kv.put('dates',dates);
      this.jobs.sql.exec('INSERT INTO purchases(id,paidAt) VALUES (?,?)',id,paidAt);
      this.kv.put(metaKey(id),meta);
    }
    const before = this.read(id);
    if (before.cancelled) {
      // A refund webhook may have arrived before Shopify confirmed cancellation.
      if (order.cancelledAt && meta.awaitingCancellation) {
        this.queueGiftReturns(id,before);
        this.kv.put(metaKey(id),{...meta,awaitingCancellation:false});
      }
      return before;
    }
    if (cancelled(order)) return this.cancel(id,before,order.cancelledAt);
    if (!paid(order)) throw fault('PAYMENT_UNCONFIRMED');

    if (!first && order.displayFinancialStatus === 'PARTIALLY_REFUNDED') {
      const revised = cost(order,this.env);
      if (revised.cents < (meta.currentCents ?? meta.cents)) {
        meta.currentCents = revised.cents;
        meta.entitled = Math.min(meta.entitled,revised.entitled);
        reduce(this.kv,id,meta.entitled);
      }
    }
    const country = countryOf(order);
    const pool = poolState(this.kv);
    const next = reserve(this.kv,id,meta.entitled,{shippingCountry:country,now,deadline:meta.dueAt});
    meta.country = country;
    if (country && meta.initial == null) {
      meta.initial = next.allocated;
      if (next.allocated) {
        this.jobs.add('reminder',id,{due:meta.remindAt});
        this.jobs.add('auto',id,{due:meta.dueAt});
      }
      if (!pool.paused && !pool.closed && next.allocated < meta.entitled) {
        this.notify('short-'+id,next.allocated ? 'partial' : 'unavailable',id,
          {entitled:meta.entitled,allocated:next.allocated,country,cents:meta.cents});
      }
      this.thresholds(pool.free,poolState(this.kv).free);
    }
    this.kv.put(metaKey(id),meta);
    this.finishAttempts(id,next,before.remaining>0);
    if (next.conflict) this.notify('conflict-'+id+'-'+country,'review',id,{
      error:'COUNTRY_CONFLICT',stage:this.jobs.get('giftBatch/'+id) ? 'giftBatch' : 'sync',
    });
    if (!next.conflict && !next.pending && (before.conflict || before.pending)) {
      this.jobs.wake(id);
      for (const job of this.jobs.rows("SELECT id FROM work WHERE orderId=? AND status='failed' AND error IN ('COUNTRY_CONFLICT','COUNTRY_UNKNOWN')",id)) this.jobs.retry(job.id);
    }
    if (before.remaining !== next.remaining || before.conflict !== next.conflict || before.pending !== next.pending) this.refreshFlow(id);
    return next;
  }
  queueGiftReturns(id,snapshot) {
    for (const award of snapshot.history) {
      if (award.kind==='gift' && !award.released && award.status==='current') {
        this.jobs.add('returnGift',id,{key:ref(id,award.id),awardId:award.id});
      }
    }
  }
  cancel(id,before,cancelledAt) {
    reduce(this.kv,id,0,true);
    const batch=this.kv.get(batchKey(id));
    const uncertain=batch?.phase==='committing' || batch?.phase==='reconciling';
    this.jobs.stop(id,uncertain || batch?.phase==='done');
    this.refreshFlow(id);
    if (cancelledAt) this.queueGiftReturns(id,before);
    else this.kv.put(metaKey(id),{...this.meta(id),awaitingCancellation:true});
    for (const award of before.history) {
      const key = ref(id,award.id);
      const phase = this.kv.get('edit:'+key)?.phase;
      if (award.kind === 'card' && award.status !== 'redeemed') {
        this.jobs.add('revoke',id,{key,awardId:award.id});
      } else if (award.kind === 'gift' && award.status !== 'current' && !uncertain && !['committing','done'].includes(phase)) {
        updateAward(this.kv,id,award.id,{status:'cancelled'});
        releaseAward(this.kv,id,award.id);
      } else if (uncertain && award.kind==='gift') {
        // The original batch task must reconcile the whole order before any unit is released.
        continue;
      } else if (!cancelledAt || award.kind!=='gift' || award.status!=='current') {
        this.notify('review-'+key,'review',id,{awardId:award.id,error:'CANCEL_REVIEW',
          ...(award.kind==='gift' && phase==='committing' ? {stage:'delivery',prize:award.label} : {})});
      }
    }
    return this.read(id);
  }
  refreshFlow(id) {
    // The marketing workflow is triggered once. Keep the live counter current until its deadline.
    if (this.kv.get('flow:'+id)) this.jobs.add('flow',id,{key:id+'/'+crypto.randomUUID()});
  }
  finishAttempts(id,next,justFinished) {
    if (next.remaining || next.cancelled) return;
    // A refund can consume the last unused attempt between chunks of automatic draws.
    // Do not manufacture an email for an old, already completed order during a later sync.
    if (justFinished && next.history.some(a=>a.mode==='auto')) this.jobs.add('summary',id);
    if (next.pending) return;
    this.jobs.sql.exec("UPDATE work SET status='skipped' WHERE orderId=? AND status='queued' AND type IN ('auto','reminder')",id);
    if (next.conflict || !batchMode(this.meta(id)) || this.jobs.get('giftBatch/'+id)) return;
    const items=giftList(next);
    if (items.length) this.jobs.add('giftBatch',id,{data:{items}});
  }
  draw(id,requestId,mode,now=Date.now()) {
    const before = this.read(id);
    const expected = 'wheel-spin-' + (before.history.length+1);
    if (before.history.some(a=>a.id===requestId)) return before;
    if (before.conflict || before.cancelled || before.pending || !before.remaining ||
        requestId !== expected || (mode === 'auto') !== (now >= before.deadline && !this.manualOnly(id))) return before;
    // The private migration persisted both the payment and the order-specific
    // timer in one transaction. No customer identifier belongs in the bundle.
    const next = spin(this.kv,id,requestId,now,mode,orderId=>{
      const payment = this.meta(orderId);
      return payment?.orderId === orderId && Number.isSafeInteger(payment.bonusGrantedAt) &&
        this.manualOnly(orderId);
    });
    const award = next.history.at(-1);
    if (award?.id !== requestId) throw fault('DRAW_MISMATCH');
    if (award.kind === 'card') {
      const code = newCardCode(candidate => this.kv.get(codeKey(candidate)));
      updateAward(this.kv,id,requestId,{code});
      this.kv.put(codeKey(code),{id,awardId:requestId});
    }
    if (award.kind==='card' || !batchMode(this.meta(id))) {
      this.jobs.add('delivery',id,{key:ref(id,requestId),awardId:requestId});
    }
    this.finishAttempts(id,next,true);
    this.refreshFlow(id);
    return this.read(id);
  }
  view() {
    const jobs = this.jobs.report();
    const orders = this.jobs.purchases().map(id=>{
      const meta = this.meta(id);
      const {remaining,allocated,cancelled,conflict,history} = this.read(id);
      return {...meta,...(this.manualOnly(id) ? {manualOnly:true} : {}),
        remaining,allocated,cancelled,conflict,reminder:this.jobs.get('reminder/'+id)?.status || 'skipped',
        history:history.map(a=>({...a,code:mask(a.code)}))};
    });
    const pool = poolState(this.kv);
    const dates = this.kv.get('dates') ?? {};
    return {...dates,jobs,orders,pool:{...pool,inventoryError:!!this.kv.get('inventoryError'),closed:pool.closed || Date.now() >= dates.close},
      groups:{DE:pool.prizes,SI:poolState(this.kv,'SI').prizes,IL:poolState(this.kv,'IL').prizes,GB:poolState(this.kv,'GB').prizes}};
  }
  final(now=Date.now()) {
    const pool = poolState(this.kv);
    if (pool.reserved || this.jobs.get('telegram/final') || !(pool.closed || now >= this.kv.get('dates')?.close)) return;
    if (!this.jobs.rows('SELECT id FROM purchases LIMIT 1').length) return;
    if (this.jobs.rows(`SELECT id FROM work WHERE type IN ('delivery','giftBatch','auto','sync','revoke','returnGift')
        AND status NOT IN ('done','skipped') LIMIT 1`).length) return;
    const {orders,jobs} = this.view();
    const awards = orders.flatMap(o=>o.history);
    if (orders.some(o=>o.conflict) || awards.some(a=>!completeAward(a))) return;
    this.notify('final','final',null,{orders:orders.length,cancelled:orders.filter(o=>o.cancelled).length,
      manual:awards.filter(a=>a.mode==='manual').length,auto:awards.filter(a=>a.mode==='auto').length,
      gifts:awards.filter(a=>a.kind==='gift' && !a.released).length,cards:awards.filter(a=>a.kind==='card').length,
      errors:jobs.filter(j=>j.error || j.tries).length});
  }
  mutate(action,supply) {
    const {type,sector,remaining,disabled,jobId} = action;
    if (type === 'refill') {
      if (Date.now() >= this.kv.get('dates')?.close) throw fault('CAMPAIGN_CLOSED');
      const before = stockDetails(this.kv,sector);
      const after = refill(this.kv,action,supply);
      const summary = row=>({sector,remaining:row.remaining,limit:row.limit,
        stockLines:row.lines.map(l=>l.sku+' × '+l.allocated+' (запас '+l.safety+')').join(', ') || '—'});
      return {before:summary(before),after:summary(after)};
    }
    if (type==='stock' && this.env.INVENTORY_LOCATION_ID && remaining>stockDetails(this.kv,sector).remaining)
      throw fault('STOCK_LIMIT');
    if (type === 'confirmCancellation') {
      const job=this.jobs.get(jobId);
      if (job?.type!=='returnGift' || job.status!=='failed' || job.error!=='CANCEL_REVIEW') throw fault('RETRY_DENIED');
      const {orderId:id,awardId}=job;
      const award=this.award(id,awardId);
      if (!this.read(id).cancelled || award?.kind!=='gift' || award.status!=='current' || award.released)
        throw fault('RETRY_DENIED');
      updateAward(this.kv,id,awardId,{status:'cancelled'});
      releaseAward(this.kv,id,awardId);
      this.jobs.change(job,'done');
      return {before:'current',after:'returned'};
    }
    if (type === 'checkGift') {
      const job=this.jobs.get(jobId);
      if (job?.status!=='done' || !['delivery','giftBatch'].includes(job.type)) throw fault('RETRY_DENIED');
      const id=job.orderId;
      const awardId=job.type==='giftBatch' ? action.awardId : job.awardId;
      if (job.type==='giftBatch' && !this.kv.get(batchKey(id))?.receipts?.some(r=>r.id===awardId))
        throw fault('RETRY_DENIED');
      const award=this.award(id,awardId);
      const key=ref(id,awardId);
      if (!this.read(id).cancelled || award?.kind!=='gift' || award.status!=='current' ||
          award.released || this.jobs.get('returnGift/'+key)) throw fault('RETRY_DENIED');
      this.jobs.add('returnGift',id,{key,awardId});
      return {before:'current',after:'queued'};
    }
    if (type === 'retry') {
      this.jobs.retry(jobId);
      return {before:'failed',after:'queued'};
    }
    const pool = poolState(this.kv);
    if (type === 'reset') {
      if (this.env.ENVIRONMENT !== 'dev') throw fault('FORBIDDEN');
      for (const id of this.jobs.purchases()) {
        for (const a of this.read(id).history) {
          if (a.code) this.kv.delete(codeKey(a.code));
          this.kv.delete('edit:'+ref(id,a.id));
        }
        for (const k of [metaKey(id),batchKey(id),'wheel:v4:order:'+id,'flow:'+id]) this.kv.delete(k);
      }
      this.jobs.reset();
      this.kv.delete('wheel:v4:inventory');
      this.kv.put('resetAt',Date.now());
      return {before:pool.free,after:poolState(this.kv).free};
    }
    if (type === 'resume' && Date.now() >= this.kv.get('dates')?.close) throw fault('CAMPAIGN_CLOSED');
    if (!['pause','resume','stock','restoreOdds'].includes(type)) throw fault('FORBIDDEN');
    const {oddsRevision,locked,percent} = action;
    const summarize = p => {
      if (type === 'pause' || type === 'resume') return p.paused;
      const result = {};
      if (type === 'stock') {
        const row = p.prizes[sector];
        Object.assign(result,{sector,remaining:row.remaining,disabled:row.disabled});
      }
      if (oddsRevision !== undefined) {
        result.odds = p.prizes.map(row =>
          (row.sector+1)+'. '+row.baseChance.toFixed(5)+'%'+(row.locked?' 🔒':'')).join(' · ');
      }
      return result;
    };
    let change = {paused:type==='pause'};
    if (type === 'restoreOdds') change = {restoreOdds:true,oddsRevision};
    if (type === 'stock') {
      change = {sector};
      if (remaining !== undefined) change.remaining = remaining;
      if (disabled !== undefined) change.disabled = disabled;
      if (oddsRevision !== undefined) Object.assign(change,{oddsRevision,locked,percent});
    }
    configure(this.kv,change);
    const after = poolState(this.kv);
    this.thresholds(pool.free,after.free);
    return {before:summarize(pool),after:summarize(after)};
  }
}
