import {state} from './campaign.mjs';

export function initMail(sql) {
  sql.exec("CREATE TABLE IF NOT EXISTS wheel_mail (id TEXT PRIMARY KEY, order_id TEXT NOT NULL, award_id TEXT, due INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'queued')");
}
export function queueMail(sql, orderId, awardId, due) {
  sql.exec('INSERT OR IGNORE INTO wheel_mail(id,order_id,award_id,due) VALUES(?,?,?,?)',
    orderId + (awardId ? '/award/' + awardId : '/reminder'), orderId, awardId, due);
}
function escapeHtml(text) {
  return text.replace(/[<>&"']/g, c => ({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&#39;'}[c]));
}
export function mailContent(snapshot, awardId, url) {
  if (new URL(url).protocol !== 'https:') throw Error('Invalid order status URL');
  const award = snapshot.history.find(item => item.id === awardId);
  if (awardId ? !award?.code || award.status !== 'issued' : !snapshot.remaining) return null;
  const subject = award ? 'Ваш выигрыш IMÉN — ' + award.amount + ' €' : 'Вас ждёт колесо IMÉN';
  const line = award ? 'Ваш код на ' + award.amount + ' €: ' + award.code + '. Код действует на товары в одном заказе. Неиспользованный остаток сгорает. Доставка оплачивается отдельно.' :
    'Осталось прокруток: ' + snapshot.remaining + '. Вы можете сыграть до 7 января 2027 года включительно.';
  const link = award ? 'Открыть заказ' : 'Вернуться к колесу';
  return {subject, text:line + '\n' + link + ': ' + url,
    html:'<p>' + escapeHtml(line) + '</p><p><a href="' + escapeHtml(url) + '">' + link + '</a></p>'};
}

export async function sendDueMail({sql,kv,env,admin}) {
  if (!env.EMAIL || !env.MAIL_FROM) return;
  const rows = sql.exec("SELECT * FROM wheel_mail WHERE status='queued' AND due<=? ORDER BY due LIMIT 12", Date.now()).toArray();
  for (const job of rows) {
    // Claim before any await so overlapping scheduler invocations cannot send twice.
    if (!sql.exec("UPDATE wheel_mail SET status='preparing' WHERE id=? AND status='queued' RETURNING id", job.id).toArray().length) continue;
    let sending = false;
    try {
      const {order} = await admin('query WheelEmail($id: ID!) { order(id:$id) { test cancelledAt displayFinancialStatus email statusPageUrl } }',{id:job.order_id});
      const content = order?.test && !order.cancelledAt && order.displayFinancialStatus === 'PAID' && order.email && order.statusPageUrl &&
        mailContent(state(kv,job.order_id),job.award_id,order.statusPageUrl);
      if (!content) { sql.exec("UPDATE wheel_mail SET status='skipped' WHERE id=?",job.id); continue; }
      sql.exec("UPDATE wheel_mail SET status='sending' WHERE id=?",job.id);
      sending = true;
      await env.EMAIL.send({...content,from:env.MAIL_FROM,to:order.email});
      sql.exec("UPDATE wheel_mail SET status='sent' WHERE id=?",job.id);
    } catch (error) {
      // A crash or network error after hand-off has unknown delivery status.
      // Leave it for reconciliation rather than sending a second customer email.
      const status = !sending || error?.code?.startsWith('E_') ? 'queued' : 'uncertain';
      sql.exec('UPDATE wheel_mail SET status=?, due=? WHERE id=?',status,Date.now()+15*60_000,job.id);
      console.warn('Wheel mail delivery deferred', status);
    }
  }
}
