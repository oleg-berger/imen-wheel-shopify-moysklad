import {Shopify,orderQuery,mailContact,paid} from '../shopify.mjs';
import {optedIn} from '../mail.mjs';

// Restrict diagnostics to one failed mail job already visible to this admin.
// Never accept an order ID from the URL, or return actual values or GraphQL messages.
export function failedMail(data) {
  if (data.role !== 'admin') return;
  return data.jobs.find(j=>j.status==='failed' && j.error==='SHOPIFY_ACCESS' &&
    ['reminder','receipt','summary'].includes(j.type) &&
    data.orders.some(o=>o.orderId===j.orderId && !o.cancelled));
}

export async function checkMailAccess(env,job,snapshot) {
  const shopify = new Shopify(env);
  const id = job.orderId;
  const admin = shopify.query.bind(shopify);
  async function check(label,read) {
    try { return [label,await read()]; }
    catch (error) {
      return [label,error.code==='SHOPIFY_ACCESS'?'отказано':'проверка не удалась'];
    }
  }
  const checks = [
    check('WheelOrder',async()=> (await admin(orderQuery,{id})).order?.id===id?'доступно':'заказ недоступен'),
    check('Промокод и итоги',async()=>{
      const contact=await mailContact(admin,env,id,false);
      return contact && paid(contact) && contact.email && contact.statusPageUrl?'доступно':'нет получателя';
    }),
  ];
  if (job.type==='reminder') checks.push(check('Напоминание',async()=>{
    const contact=await mailContact(admin,env,id,true);
    return contact && optedIn(contact) && contact.statusPageUrl && snapshot.remaining>0 &&
      !snapshot.conflict && snapshot.dueAt>Date.now()?'условия выполнены':'условия не выполнены';
  }));
  return Promise.all(checks);
}
