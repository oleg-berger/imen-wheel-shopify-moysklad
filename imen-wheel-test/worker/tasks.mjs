import {Engine, completeAward, ref, present, batchMode, batchKey, giftList} from './engine.mjs';
import {orderQuery,mailContact,fault,paid,cancelled,checkShop,Shopify} from './shopify.mjs';
import {customerOwnsOrder} from './checkout-context.mjs';
import {checkoutKey, CheckoutHints} from './checkout-preflight.mjs';
import {readInventory} from './inventory.mjs';
import {stockDetails,reconcileSupply,updateAward,releaseAward} from './campaign.mjs';
import {deliverBatch,inspectBatch} from './gift-batch.mjs';
import {deliverGift,issueCard,revokeCard,verifyGiftReturn} from './rewards.mjs';
import {mailContent,writeCounter,handoff,optedIn,testRecipient,claimReminder} from './mail.mjs';
import {telegram,telegramText} from './telegram.mjs';
import {Jobs} from './jobs.mjs';
import {routeGiftSummary} from './summary-flow.mjs';
import {canSendOrderNotice,orderNotice} from './order-notice.mjs';
import {gmail,reminderContent} from './gmail.mjs';

export class Runner {
  constructor(storage,env) {
    this.storage = storage;
    this.env = env;
    this.kv = storage.kv;
    this.jobs = new Jobs(storage.sql);
    this.engine = new Engine(this.kv,this.jobs,env);
    this.hints = new CheckoutHints(this.kv,env);
    const shopify = new Shopify(env);
    this.admin = shopify.query.bind(shopify);
    this.locks = new Map();
  }
  transaction(fn) { return this.storage.transactionSync(fn); }

  // Serialize network edits per purchase. Other buyers can continue to reserve and draw.
  async serial(id,callback) {
    const previous = this.locks.get(id);
    let release;
    const lock = new Promise(resolve=>{ release = resolve; });
    this.locks.set(id,lock);
    try {
      if (previous) await previous;
      return await callback();
    } finally {
      if (this.locks.get(id) === lock) this.locks.delete(id);
      release();
    }
  }

  async refreshStock() {
    if (!this.env.INVENTORY_LOCATION_ID) return;
    return this.serial('inventory',async()=>{
      const revision = stockDetails(this.kv,0).revision;
      const rows = await readInventory(this.admin,this.env.INVENTORY_LOCATION_ID);
      return this.transaction(()=>{
        if (stockDetails(this.kv,0).revision!==revision) throw fault('INVENTORY_CHANGED');
        this.accountPending(rows);
        const result = reconcileSupply(this.kv,rows);
        this.kv.delete('inventoryError');
        if (result.cuts.length) this.engine.notify('stock-'+result.revision,'inventory',null,{
          ...result, pendingEdits:this.pendingStockEdits(result.cuts,rows),
        });
        return result;
      });
    });
  }

  // Capture the evidence for Telegram now. The original edit may be confirmed
  // by the time the stock notice is sent.
  pendingStockEdits(cuts,rows) {
    const skus=new Map(cuts.filter(c=>rows[c.sku]?.pending && rows[c.sku].variantId)
      .map(c=>[rows[c.sku].variantId,c.sku]));
    if (!skus.size) return [];
    const edits=[];
    for (const {orderId,awardId} of this.jobs.rows(
      "SELECT orderId,awardId FROM work WHERE type='delivery' AND status IN ('queued','running','failed')")) {
      const edit=this.kv.get('edit:'+ref(orderId,awardId));
      if (edit?.phase!=='committing' && edit?.phase!=='done') continue;
      const sku=skus.get(edit.variantId);
      if (sku) edits.push({orderId,sku});
    }
    return edits;
  }

  accountPending(rows,except) {
    // A prize leaves the wheel immediately, but Shopify deducts it only at order edit commit.
    for (const id of this.jobs.purchases()) {
      if (id===except) continue;
      const phase=this.kv.get(batchKey(id))?.phase;
      for (const a of this.kv.get('wheel:v4:order:'+id)?.history ?? []) {
        if (a.kind==='gift' && !completeAward(a) && rows[a.sku]) {
          // An ambiguous commit can already be reflected in Shopify stock. Keep
          // the obligation for other orders, but don't make an irreversible cut.
          if (phase==='committing' || phase==='reconciling') {
            rows[a.sku].uncertainUnits=(rows[a.sku].uncertainUnits ?? 0)+1;
          }
          rows[a.sku].pending = (rows[a.sku].pending ?? 0)+1;
        }
      }
    }
  }

  async checkDelivery(sku,variantId,sector) {
    if (!this.env.INVENTORY_LOCATION_ID) return;
    const rows = await readInventory(this.admin,this.env.INVENTORY_LOCATION_ID);
    const safety = stockDetails(this.kv,sector).lines.find(line=>line.sku===sku)?.safety;
    if (rows[sku]?.variantId!==variantId || !((rows[sku]?.available ?? 0)>safety)) throw fault('INVENTORY_SHORTAGE');
  }

  async inspect(id) {
    const {order,shop} = await this.admin(orderQuery,{id});
    if (!order) throw fault('ORDER_UNAVAILABLE');
    if (order.id !== id) throw fault('ORDER_MISMATCH');
    return {order,dates:checkShop(this.env,shop,order)};
  }
  async play(input,sub,action) {
    const {orderId:id,checkoutToken,requestId} = input;
    if (this.cancellationRecorded(id)) return {attempts:0};
    if (action === 'state' && checkoutToken && !this.engine.meta(id)) {
      const key = await checkoutKey(checkoutToken);
      const job = this.jobs.get('sync/paid/'+id);
      if (!job) {
        const pending = this.hints.pending(key);
        if (pending) return pending;
      }
    }
    return this.serial(id,async()=>{
      let current;
      try { current = await this.inspect(id); }
      catch (error) {
        // Thank you can receive an OrderIdentity before Admin can read the order.
        if (action === 'state' && checkoutToken && error.code === 'ORDER_UNAVAILABLE') return {pending:true};
        throw error;
      }
      const {order,dates} = current;
      if (!customerOwnsOrder(order,checkoutToken,sub)) return {attempts:0};
      const now = Date.now();
      // Only a recorded orders/paid event can create a reservation, never a page view.
      const meta = this.engine.meta(id);
      if (!meta) {
        const pending = this.jobs.rows(`SELECT id FROM work WHERE type='sync' AND orderId=?
          AND status IN ('queued','running') LIMIT 1`,id).length;
        const recent = Date.parse(order.createdAt) >= Math.max(dates.start,now-120000) && now < dates.close;
        return pending || (recent && !this.jobs.get('sync/paid/'+id)) ? {pending:true} : {attempts:0};
      }
      if (action==='spin' && !this.engine.award(id,requestId)) await this.refreshStock();
      return this.transaction(()=>{
        if (this.cancellationRecorded(id)) return {attempts:0};
        let snapshot = this.engine.sync(order,dates,null,now);
        if (snapshot.pending) return {pending:true};
        if (action === 'spin') snapshot = this.engine.draw(id,requestId,'manual',now);
        return present(snapshot,this.engine.meta(id),now,this.engine.manualOnly(id));
      });
    });
  }
  record({id,event,paidAt}) {
    // A stable key keeps the first payment timestamp even if Shopify redelivers with a new event ID.
    // A signed cancellation can precede the first delivery of orders/paid.
    // Keep its durable job even if there is no reservation to unwind yet.
    if (!paidAt && !event.startsWith('orders/cancelled/') && !this.engine.meta(id) && !this.jobs.get('sync/paid/'+id)) return;
    const key = paidAt ? 'paid/'+id : event+'/'+id;
    const from=Date.parse(this.env.GIFT_BATCH_FROM);
    const until=this.env.GIFT_BATCH_UNTIL ? Date.parse(this.env.GIFT_BATCH_UNTIL) : Infinity;
    const giftDeliveryMode=paidAt && paidAt>=from && paidAt<until ? 'batch-v1' : undefined;
    this.jobs.add('sync',id,{key,data:{paidAt,giftDeliveryMode}});
    if (!paidAt && event.startsWith('orders/cancelled/')) {
      const stages=this.jobs.rows(`SELECT DISTINCT type FROM work WHERE orderId=?
        AND status IN ('running','sending') AND type IN ('delivery','giftBatch','reminder','receipt','summary')`,id);
      if (stages.length) this.engine.notify('cancel-active-'+id,'cancelActive',id,{stages:stages.map(j=>j.type)});
    }
  }
  cancellationRecorded(id) {
    // A signed cancellation may be queued behind this job while Shopify reads
    // still show the pre-cancellation order.
    return !!this.jobs.rows("SELECT 1 FROM work WHERE orderId=? AND type='sync' AND id LIKE 'sync/orders/cancelled/%' LIMIT 1",id).length;
  }
  requireActive(id) {
    if (this.cancellationRecorded(id)) throw fault('CANCELLATION_PENDING');
  }
  lastOrderChange(id) {
    // INSERT OR IGNORE preserves rowid on redelivery. A new order/refund
    // webhook can arrive while a serial job is awaiting Shopify.
    return this.jobs.rows("SELECT max(rowid) AS revision FROM work WHERE orderId=? AND type='sync'",id)[0].revision;
  }
  async run(id) {
    const job = this.jobs.claim(id,Date.now());
    if (!job) return;
    const work = async()=>{
      try {
        const result = await this.execute(job);
        this.transaction(()=>{
          if (result?.retryAt) this.jobs.change(job,'queued',null,result.retryAt);
          else if (result === 'wait') this.jobs.change(job,'queued',null,Date.now()+2000);
          else if (result === 'blocked') this.jobs.change(job,'queued','WAITING_FOR_DELIVERY',Date.now()+300000);
          else {
            this.jobs.change(job,result || 'done');
            if (job.type === 'delivery' || job.type==='giftBatch') this.jobs.wake(job.orderId);
          }
        });
      } catch (error) {
        this.transaction(()=>{
          const status = this.jobs.fail(job,error);
          if (status === 'queued') return;
          const {orderId,awardId,type} = job;
          const award = awardId && this.engine.award(orderId,awardId);
          if (type === 'delivery' && award && !completeAward(award)) updateAward(this.kv,orderId,awardId,{status:'failed'});
          if (type==='giftBatch' && this.kv.get(batchKey(orderId))?.phase!=='done') {
            for (const a of this.engine.read(orderId).history) {
              if (a.kind==='gift' && !completeAward(a)) updateAward(this.kv,orderId,a.id,{status:'failed'});
            }
          }
          // sync() already reports this address conflict once per order and country.
          if (error.code==='COUNTRY_CONFLICT' && orderId && this.engine.read(orderId).conflict) return;
          if (type !== 'telegram') {
            const review={stage:type,awardId,prize:award?.label,error:this.jobs.get(job.id).error};
            if (type==='giftBatch') {
              const saved=this.kv.get(batchKey(orderId)), current=this.engine.read(orderId);
              review.cancelled=current.cancelled;
              review.rejected=JSON.parse(job.events).some(e=>e.error==='SHOPIFY_REJECTED');
              if (saved?.country && saved.country!==current.shippingCountry) {
                review.previousCountry=saved.country;
                review.country=current.shippingCountry;
              }
            }
            this.engine.notify('error-'+job.id,'review',orderId,review);
          }
        });
      }
    };
    if (job.type === 'telegram' && job.id!=='telegram/gift-summary-'+job.orderId) await work();
    else await this.serial(job.orderId,work);
  }
  async execute(job) {
    const {orderId:id,type,awardId} = job;
    const {engine,admin,kv,env} = this;
    if (type === 'auto' && engine.manualOnly(id)) return 'skipped';
    const sending = ()=>{
      if (type!=='telegram' || job.id==='telegram/gift-summary-'+id) this.requireActive(id);
      this.jobs.change(job,'sending');
    };
    if (type === 'telegram') {
      const meta = id && (engine.meta(id) || {orderId:id});
      const event=JSON.parse(job.payload);
      if (event.type==='giftSummary') {
        const gifts=await this.summaryGifts(id);
        if (!gifts) return 'skipped';
        event.gifts=gifts;
      }
      await telegram(env,telegramText(env,event,meta),sending);
      return 'sent';
    }
    // A failed earlier edit may need a manager. Wait for its receipt instead of
    // repeatedly querying Shopify while that order is blocked.
    if (type === 'summary' || type === 'delivery') {
      const snapshot = engine.read(id);
      if (snapshot.cancelled) return 'skipped';
      const index = snapshot.history.findIndex(a=>a.id===awardId);
      if (type === 'summary' && snapshot.history.some(a=>!completeAward(a))) return 'blocked';
      if (snapshot.history[index]?.kind === 'gift' &&
          snapshot.history.slice(0,index).some(a=>a.kind==='gift' && !completeAward(a))) return 'blocked';
    }
    if (type==='sync' && !engine.meta(id) && this.cancellationRecorded(id)) return 'skipped';
    const {order,dates} = await this.inspect(id);
    if (type === 'returnGift') {
      const award=engine.award(id,awardId);
      if (award?.released) return 'skipped';
      if (!engine.read(id).cancelled || award?.status!=='current' || !order.cancelledAt) throw fault('CANCEL_REVIEW');
      await verifyGiftReturn({admin,env,order,award});
      return this.transaction(()=>{
        const latest=engine.award(id,awardId);
        if (latest?.released) return 'skipped';
        if (latest?.status!=='current' || latest.sku!==award.sku || latest.kind!=='gift') throw fault('CANCEL_REVIEW');
        updateAward(kv,id,awardId,{status:'cancelled'});
        releaseAward(kv,id,awardId);
        return 'done';
      });
    }
    const paymentEvent=type==='sync' ? JSON.parse(job.payload) : null;
    const payment=paymentEvent?.paidAt ?? null;
    if (payment && !engine.meta(id)) await this.refreshStock();
    if (!cancelled(order) && this.cancellationRecorded(id)) {
      if (!engine.meta(id)) return 'skipped';
      if (type==='flow') {
        await writeCounter(admin,engine.meta(id),0,kv.get('flow:'+id)?.until);
        return;
      }
      throw fault('CANCELLATION_PENDING');
    }
    let snapshot = this.transaction(()=>engine.sync(order,dates,payment,Date.now(),paymentEvent?.giftDeliveryMode));
    if (!snapshot) return 'skipped';
    const meta = engine.meta(id);
    if (type === 'flow') {
      const remaining = snapshot.cancelled || snapshot.conflict || snapshot.pending || Date.now() >= meta.dueAt ? 0 : snapshot.remaining;
      await writeCounter(admin,meta,remaining,kv.get('flow:'+id)?.until);
      return;
    }
    if (type === 'revoke') {
      const award = engine.award(id,awardId);
      if (!snapshot.cancelled || award.released) return 'skipped';
      const result = await revokeCard({admin,order,award,code:award.code,env});
      this.transaction(()=>{
        const status = engine.award(id,awardId).status === 'redeemed' ? 'redeemed' : result.status;
        updateAward(kv,id,awardId,{status});
        if (status === 'redeemed') engine.notify('used-'+ref(id,awardId),'review',id,{awardId,error:'CANCEL_REVIEW'});
        else releaseAward(kv,id,awardId);
      });
      return;
    }
    if (type==='giftBatch' && snapshot.cancelled) {
      const state=kv.get(batchKey(id));
      if (!['committing','reconciling'].includes(state?.phase)) return state?.phase==='done' ? 'done' : 'skipped';
      return this.batch(job,snapshot,order);
    }
    if (snapshot.cancelled) return 'skipped';
    if (snapshot.pending) throw fault('COUNTRY_UNKNOWN');
    if (snapshot.conflict && type !== 'sync') throw fault('COUNTRY_CONFLICT');
    if (type === 'sync') return;
    if (type === 'auto') {
      if (Date.now() < meta.dueAt) return 'wait';
      if (!snapshot.remaining) return 'skipped';
      // Bound each invocation and recheck the shipping address before EVERY selection.
      for (let i=0;i<6 && snapshot.remaining;i++) {
        if (i) {
          const current = await this.inspect(id);
          snapshot = this.transaction(()=>engine.sync(current.order,current.dates,null));
          if (snapshot.pending || snapshot.conflict) throw fault(snapshot.pending?'COUNTRY_UNKNOWN':'COUNTRY_CONFLICT');
          if (!snapshot.remaining || snapshot.cancelled) break;
        }
        await this.refreshStock();
        this.requireActive(id);
        snapshot = this.transaction(()=>engine.draw(id,'wheel-spin-'+(snapshot.history.length+1),'auto'));
      }
      return snapshot.remaining ? 'wait' : 'done';
    }
    if (type==='giftBatch') return this.batch(job,snapshot,order);
    if (type === 'delivery') return env.INVENTORY_LOCATION_ID ?
      this.serial('inventory',()=>this.deliver(job,order,snapshot)) : this.deliver(job,order,snapshot);
    if (type === 'reminder' && (!snapshot.remaining || Date.now() >= meta.dueAt)) return 'skipped';
    const contact = await mailContact(admin,env,id,type === 'reminder');
    this.requireActive(id);
    if (!contact || !paid(contact) || !contact.email) return 'skipped';
    if (type === 'reminder') {
      if (!optedIn(contact)) {
        if (!canSendOrderNotice(env,order,contact) || engine.manualOnly(id)) return 'skipped';
        // A previous attempt may already have reached Shopify Flow.
        if (kv.get('flow:'+id)) return 'skipped';
        if (Date.now() < meta.remindAt) return {retryAt:meta.remindAt};
        const notice=orderNotice(snapshot.remaining,contact.statusPageUrl,meta);
        return gmail(env,contact.email,notice,sending,meta.dueAt);
      }
      testRecipient(env,contact.email);
      if (Date.now() < meta.remindAt) return {retryAt:meta.remindAt};
      const provider = env.REMINDER_PROVIDER ?? (env.MAIL_PROVIDER === 'gmail' ? 'gmail' : 'shopify');
      if (provider === 'shopify') {
        if (env.FLOW_ENABLED !== 'true') throw fault('FLOW_CONFIG');
        if (contact.customer.id !== order.customer?.id) throw fault('ORDER_MISMATCH');
        const slot = this.transaction(()=>claimReminder(kv,this.jobs,meta,contact.customer.id,env));
        if (slot.retryAt) return slot;
        await writeCounter(admin,meta,snapshot.remaining,slot.until);
        if (Date.now() >= meta.dueAt) return 'skipped';
        // An upsert is idempotent even if the first response was lost. It
        // confirms only the handoff, never a send or a successful delivery.
        this.requireActive(id);
        await handoff(admin,meta,snapshot.remaining);
        return 'handed_off';
      }
      // A rollback must not resend a possibly accepted Flow reminder via Gmail.
      if (kv.get('flow:'+id) || provider !== 'gmail' || env.MAIL_PROVIDER !== 'gmail') throw fault('FLOW_CONFIG');
      const reminder = reminderContent(snapshot.remaining,contact.statusPageUrl,meta.language,env.MAIL_FROM);
      return gmail(env,contact.email,reminder,sending,meta.dueAt);
    }
    if (!['receipt','summary'].includes(type)) throw fault('INVALID_JOB');
    const message = mailContent(snapshot,awardId,contact.statusPageUrl,meta.language);
    if (!message) return 'skipped';
    if (type === 'summary') {
      const result = await routeGiftSummary(this,order,contact,snapshot,meta);
      if (result) return result;
    }
    if (env.MAIL_PROVIDER === 'gmail') return gmail(env,contact.email,message,sending);
    testRecipient(env,contact.email);
    if (!env.MAIL_FROM || !env.EMAIL) throw fault('EMAIL_CONFIG');
    sending();
    try { await env.EMAIL.send({...message,from:env.MAIL_FROM,to:contact.email}); }
    catch (error) {
      throw Object.assign(fault('EMAIL_REJECTED'),{rejected:error?.code?.startsWith('E_') === true});
    }
    return 'sent';
  }
  async checkBatchStock(id,items,snapshot) {
    if (!this.env.INVENTORY_LOCATION_ID) return;
    const rows=await readInventory(this.admin,this.env.INVENTORY_LOCATION_ID);
    this.accountPending(rows,id);
    const needed=new Map();
    for (const item of items) needed.set(item.sku,(needed.get(item.sku)||0)+1);
    for (const [sku,count] of needed) {
      const row=rows[sku];
      const sector=snapshot.history.find(a=>a.sku===sku).sector;
      const safety=stockDetails(this.kv,sector).lines.find(l=>l.sku===sku)?.safety;
      if (!row || row.variantId!==items.find(i=>i.sku===sku).variantId ||
          !Number.isSafeInteger(row.available) || !(row.available-safety-(row.pending||0)>=count))
        throw fault('INVENTORY_SHORTAGE');
    }
  }
  async batch(job,snapshot,order) {
    const {engine,kv,env,admin,jobs}=this;
    const id=job.orderId, key=batchKey(id), state=kv.get(key);
    const revision=this.lastOrderChange(id);
    const expected=JSON.parse(job.payload).items;
    const checkCurrent=()=>{
      const current=engine.read(id);
      if (!current.cancelled && this.cancellationRecorded(id)) throw fault('CANCELLATION_PENDING');
      if (!batchMode(engine.meta(id)) || current.remaining || current.cancelled!==snapshot.cancelled ||
          (!current.cancelled && (current.conflict || current.pending)) || !expected?.length ||
          JSON.stringify(giftList(current))!==JSON.stringify(expected)) throw fault('STATE_MISMATCH');
    };
    checkCurrent();
    if (state?.phase==='done') return 'done';
    this.transaction(()=>{
      for (const item of expected) {
        const a=engine.award(id,item.id);
        if (completeAward(a)) throw fault('STATE_MISMATCH');
        updateAward(kv,id,item.id,{status:'adding'});
      }
    });
    return deliverBatch({
      admin,env,orderId:id,items:structuredClone(expected),state,cancelled:snapshot.cancelled,
      country:snapshot.cancelled ? state.country : snapshot.shippingCountry,
      checkCurrent:()=>{
        checkCurrent();
        if (revision!==this.lastOrderChange(id)) throw fault('ORDER_CHANGED');
      },checkpoint:next=>kv.put(key,next),
      checkStock:items=>this.checkBatchStock(id,items,snapshot),
      withInventory:fn=>env.INVENTORY_LOCATION_ID ? this.serial('inventory',fn) : fn(),
      confirm:({receipts,count},progress)=>this.transaction(()=>{
        checkCurrent();
        for (const {id:awardId,variantId,lineId} of receipts) {
          updateAward(kv,id,awardId,{status:'current',variantId,lineId});
        }
        kv.put(key,{phase:'done',receipts,editId:progress.editId,orderId:id});
        if (snapshot.cancelled) {
          if (order.cancelledAt) engine.queueGiftReturns(id,engine.read(id));
          else engine.notify('batch-refund-'+id,'review',id,{stage:'giftBatch',error:'CANCEL_REVIEW'});
        } else {
          if (receipts.length>=2) engine.notify('gift-summary-'+id,'giftSummary',id);
          if (count>250) engine.notify('long-order-'+id,'longOrder',id);
          jobs.wake(id);
        }
        return 'done';
      }),
    });
  }
  async summaryGifts(id) {
    const {engine,kv,admin,env}=this;
    const state=kv.get(batchKey(id));
    if (!batchMode(engine.meta(id)) || state?.phase!=='done' || state.receipts.length<2 ||
        engine.read(id).cancelled) return null;
    const {order,dates}=await this.inspect(id);
    const snapshot=this.transaction(()=>engine.sync(order,dates,null));
    if (snapshot.cancelled) return null;
    if (snapshot.conflict || snapshot.pending || snapshot.remaining) throw fault('RECONCILE_REQUIRED');
    const gifts=snapshot.history.filter(a=>a.kind==='gift');
    const lines=gifts.map(({id,sku,variantId,lineId})=>({id,sku,variantId,lineId}));
    if (gifts.some(a=>a.status!=='current' || a.released) ||
        JSON.stringify(lines)!==JSON.stringify(state.receipts)) throw fault('RECONCILE_REQUIRED');
    const check=await inspectBatch({admin,env,orderId:id,country:snapshot.shippingCountry},lines);
    if (JSON.stringify(check.receipts)!==JSON.stringify(lines)) throw fault('RECONCILE_REQUIRED');
    if (this.cancellationRecorded(id)) return null;
    return gifts.map(a=>({sku:a.sku,label:a.label,variantId:a.variantId,
      variantLabel:a.variantLabel || check.versions.get(a.id)}));
  }
  async deliver(job,order,snapshot) {
    const {orderId:id,awardId} = job;
    const {env,kv,engine,jobs} = this;
    // Recheck before each external operation, including after a slow lookup.
    const admin=(query,variables)=>{
      this.requireActive(id);
      return this.admin(query,variables);
    };
    const award = engine.award(id,awardId);
    if (!award || completeAward(award)) return 'skipped';
    updateAward(kv,id,awardId,{status:'adding'});
    if (award.kind === 'gift') {
      if (batchMode(engine.meta(id))) throw fault('STATE_MISMATCH');
      const key = 'edit:'+ref(id,awardId);
      const {variantId} = await deliverGift({admin,orderId:id,env,award,country:snapshot.shippingCountry,
        checkInventory:variantId=>this.checkDelivery(award.sku,variantId,award.sector),
        state:kv.get(key),checkpoint:async state=>{ kv.put(key,state); }});
      this.transaction(()=>{
        updateAward(kv,id,awardId,{status:'current',variantId});
        kv.delete(key);
      });
    } else {
      const {discountId} = await issueCard({admin,order,award,code:award.code,env});
      this.transaction(()=>{
        const redeemed = engine.award(id,awardId).status === 'redeemed';
        updateAward(kv,id,awardId,{status:redeemed ? 'redeemed' : 'issued',discountId});
        if (!redeemed && award.mode === 'manual') jobs.add('receipt',id,{key:ref(id,awardId),awardId});
      });
    }
  }
}
