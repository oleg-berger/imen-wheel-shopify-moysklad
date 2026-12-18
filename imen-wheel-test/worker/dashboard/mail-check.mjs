import {Shopify,orderQuery} from '../shopify.mjs';

// Restrict diagnostics to one failed mail job already visible to this admin.
// Never accept an order ID from the URL, or return actual values or GraphQL messages.
export function failedMail(data) {
  if (data.role !== 'admin') return;
  return data.jobs.find(j=>j.status==='failed' && j.error==='SHOPIFY_ACCESS' &&
    ['reminder','receipt','summary'].includes(j.type) &&
    data.orders.some(o=>o.orderId===j.orderId && !o.cancelled));
}

export async function checkMailAccess(env,job) {
  const shopify = new Shopify(env);
  const id = job.orderId;
  const checks = {
    WheelOrder:orderQuery,
    'order.email':`query WheelOrderEmail($id:ID!) { order(id:$id) { id email cancelledAt displayFinancialStatus } }`,
    'order.statusPageUrl':`query WheelOrderLink($id:ID!) { order(id:$id) { id statusPageUrl } }`,
    'order.statusPageUrl (CUSTOMERVIEW)':`query WheelCustomerLink($id:ID!) { order(id:$id) { id statusPageUrl(audience:CUSTOMERVIEW,notificationUsage:WEB) } }`,
  };
  if (job.type==='reminder') {
    checks['customer.defaultEmailAddress (emailAddress, marketingState)'] =
      `query WheelConsent($id:ID!) { order(id:$id) { id customer { defaultEmailAddress { emailAddress marketingState } } } }`;
  }
  return Promise.all(Object.entries(checks).map(async ([label,query])=>{
    try {
      const {order}=await shopify.query(query,{id});
      return [label,order?.id===id?'доступно':'заказ недоступен'];
    } catch (error) {
      return [label,error.code==='SHOPIFY_ACCESS'?'отказано':'проверка не удалась'];
    }
  }));
}
