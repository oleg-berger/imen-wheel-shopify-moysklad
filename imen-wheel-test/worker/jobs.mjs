import {fault} from './shopify.mjs';

const permanent = new Set(['SHOP_MISMATCH','SHOPIFY_ACCESS','COUNTRY_CONFLICT','CURRENCY_UNSUPPORTED',
  'CODE_COLLISION','FULFILLMENT_STARTED','VARIANT_MISSING','RECONCILE_REQUIRED','INVALID_AMOUNT',
  'EMAIL_CONFIG','TELEGRAM_CONFIG','FLOW_CONFIG','ORDER_MISMATCH','PAYMENT_UNCONFIRMED','CANCEL_REVIEW','ORDER_NOT_EDITABLE','STATE_MISMATCH','INVALID_REWARD','SHOP_CURRENCY','EDIT_CONFLICT']);
const safeCode = error => /^[A-Z][A-Z_]{1,48}$/.test(error?.code) ? error.code : 'SHOPIFY_UNAVAILABLE';

// SQLite is the source of truth. A Queue message is only a wake-up for an opaque job id.
// A failed send, duplicate message or interrupted consumer cannot drop the job.
export class Jobs {
  constructor(sql) {
    this.sql = sql;
    sql.exec(`CREATE TABLE IF NOT EXISTS work(
      id TEXT PRIMARY KEY, type TEXT NOT NULL, orderId TEXT, awardId TEXT, payload TEXT,
      status TEXT NOT NULL, due INTEGER NOT NULL, tries INTEGER DEFAULT 0, error TEXT,
      notified INTEGER DEFAULT 0, events TEXT DEFAULT '[]')`);
    sql.exec('CREATE INDEX IF NOT EXISTS work_due ON work(status,due)');
    sql.exec('CREATE INDEX IF NOT EXISTS work_order ON work(orderId,type)');
    sql.exec('CREATE TABLE IF NOT EXISTS purchases(id TEXT PRIMARY KEY, paidAt INTEGER NOT NULL)');
    sql.exec("UPDATE work SET status='queued', notified=0 WHERE status='running'");
    // A process may die after the remote server accepted a message. Never blindly resend.
    sql.exec("UPDATE work SET status='uncertain', error='DELIVERY_UNCONFIRMED' WHERE status='sending'");
  }
  rows(query,...params) { return this.sql.exec(query,...params).toArray(); }
  get(id) { return this.rows('SELECT * FROM work WHERE id=?',id)[0]; }
  add(type,orderId=null,{key=orderId,awardId=null,due=Date.now(),data=null}={}) {
    const id = type + '/' + key;
    this.sql.exec(`INSERT OR IGNORE INTO work(id,type,orderId,awardId,payload,status,due)
      VALUES (?,?,?,?,?,'queued',?)`,id,type,orderId,awardId,JSON.stringify(data),due);
    return id;
  }
  next() {
    return this.rows("SELECT min(max(due,notified)) AS due FROM work WHERE status='queued'")[0]?.due;
  }
  due(now) {
    return this.rows(`SELECT id,type,orderId,notified FROM work WHERE status='queued' AND due<=? AND notified<=?
      ORDER BY CASE type WHEN 'sync' THEN 0 WHEN 'auto' THEN 1 WHEN 'delivery' THEN 2 WHEN 'giftBatch' THEN 2 ELSE 3 END,due,rowid LIMIT 24`,now,now);
  }
  claim(id,now) {
    return this.rows(`UPDATE work SET status='running',notified=0
      WHERE id=? AND status='queued' AND due<=? RETURNING *`,id,now)[0];
  }
  change(job,status,error=null,due=job.due,tries=job.tries) {
    const events = JSON.parse(job.events);
    events.push({at:Date.now(),status,error});
    this.sql.exec('UPDATE work SET status=?,error=?,due=?,tries=?,events=?,notified=0 WHERE id=?',
      status,error,due,tries,JSON.stringify(events.slice(-32)),job.id);
  }
  retry(id) {
    const job = this.get(id);
    if (job?.status !== 'failed') throw fault('RETRY_DENIED');
    this.change(job,'queued',null,Date.now(),0);
    return job;
  }
  wake(orderId) {
    this.sql.exec(`UPDATE work SET due=?,notified=0 WHERE status='queued' AND orderId=?
      AND type IN ('delivery','summary') AND error='WAITING_FOR_DELIVERY'`,Date.now(),orderId);
  }
  fail(job,error) {
    const code = safeCode(error);
    const tries = job.tries + 1;
    const uncertain = this.get(job.id).status === 'sending' && !error?.rejected;
    // Replaying an unchanged, invalid discount input cannot repair a validation failure.
    const invalidCard = /^CARD_(ISSUE|RECORD)_/.test(code) && !/_(TAKEN|STALE_OBJECT|INTERNAL_ERROR)$/.test(code);
    const status = uncertain ? 'uncertain' : permanent.has(code) || invalidCard || tries >= 8 ? 'failed' : 'queued';
    this.change(job,status,uncertain ? 'DELIVERY_UNCONFIRMED' : code,
      Date.now() + Math.min(300_000, 2_000 * 2**job.tries),tries);
    return status;
  }
  stop(id,keepBatch=false) {
    if (!keepBatch) this.sql.exec("UPDATE work SET status='skipped' WHERE orderId=? AND type='giftBatch' AND status IN ('queued','failed')",id);
    this.sql.exec("UPDATE work SET status='skipped' WHERE id=? AND status='queued'",'telegram/gift-summary-'+id);
    this.sql.exec("UPDATE work SET status='skipped' WHERE orderId=? AND status IN ('queued','failed') AND type IN ('auto','reminder','receipt','summary','delivery','sync')",id);
  }
  report() {
    return this.rows(`SELECT id,type,orderId,awardId,status,due,tries,error,events FROM work
      WHERE type!='sync' OR status NOT IN ('done','skipped') OR tries>0 ORDER BY rowid DESC`)
      .map(job=>({...job,events:JSON.parse(job.events)}));
  }
  purchases() { return this.rows('SELECT id FROM purchases ORDER BY paidAt DESC').map(r=>r.id); }
  reset() {
    if (this.rows("SELECT id FROM work WHERE status IN ('running','sending') LIMIT 1").length) throw fault('BUSY');
    this.sql.exec('DELETE FROM work');
    this.sql.exec('DELETE FROM purchases');
  }
}
