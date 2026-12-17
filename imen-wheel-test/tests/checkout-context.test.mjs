import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {campaignDates,customerOwnsOrder,sessionClaims,validSignature} from '../worker/checkout-context.mjs';
const shop='demo.myshopify.com', env={SHOP_DOMAIN:shop,SHOPIFY_API_KEY:'test',SHOPIFY_API_SECRET:'fixture'};
const hmac=(data,encoding)=>createHmac('sha256','fixture').update(data).digest(encoding);
test('signed sessions are scoped to this app, shop and checkout or customer',async()=>{
  const encoded=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
  const payload=encoded({alg:'HS256'})+'.'+encoded({dest:shop,aud:'test',sub:'gid://shopify/Customer/3',exp:Date.now()/1000+60});
  const request=new Request('https://app',{headers:{Authorization:'Bearer '+payload+'.'+hmac(payload,'base64url')}});
  const claims=await sessionClaims(request,env);
  assert.ok(claims);
  assert.equal(await sessionClaims(request,{...env,SHOPIFY_API_KEY:'different'}),null);
  const order={checkoutToken:'secret',customer:{id:claims.sub}};
  assert.equal(customerOwnsOrder(order,'secret',undefined),true);
  assert.equal(customerOwnsOrder(order,null,claims.sub),true);
  assert.equal(customerOwnsOrder(order,'other',claims.sub),false);
  assert.equal(customerOwnsOrder(order,null,null),false);
  assert.equal(await validSignature('fixture',hmac('webhook','base64'),Buffer.from('changed')),false);
});

test('campaign includes December 18 through December 31 in shop time',()=>{
  for (const [zone,offset] of [['Europe/Berlin','+01:00'],['Asia/Kolkata','+05:30'],['America/New_York','-05:00']]) {
    const {start,close} = campaignDates(zone);
    assert.equal(start,Date.parse('2026-12-18T00:00:00'+offset));
    assert.equal(close-1,Date.parse('2026-12-31T23:59:59.999'+offset));
  }
});
