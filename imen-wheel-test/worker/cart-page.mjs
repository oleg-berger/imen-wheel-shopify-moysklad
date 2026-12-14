import { validSignature } from './checkout-context.mjs';

export async function cartPage(request, env) {
  const query = new URL(request.url).searchParams;
  const grouped = new Map();
  for (const [key, value] of query) {
    if (key !== 'signature') grouped.set(key, [...(grouped.get(key) ?? []), value]);
  }
  const signed = [...grouped].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([k,v]) => k + '=' + v.join(',')).join('');
  const signature = query.get('signature') ?? '';
  if (!/^[0-9a-f]{64}$/.test(signature) || query.get('shop') !== env.SHOP_DOMAIN ||
      Math.abs(Date.now()/1000 - Number(query.get('timestamp'))) > 300 ||
      !await validSignature(env.SHOPIFY_API_SECRET, btoa(String.fromCharCode(...signature.match(/../g).map(v => parseInt(v,16)))), new TextEncoder().encode(signed))) {
    return new Response('Invalid storefront request', {status: 403});
  }
  const code = query.get('imen_reward') ?? '';
  const variant = query.get('imen_variant') ?? '';
  const ticket=query.get('ticket');
  if (ticket && request.method==='POST') {
    try {
      const gift=await env.WHEEL.getByName(env.SHOP_DOMAIN).claimCart(query.get('order'),query.get('award'),ticket);
      return Response.json(gift,{headers:{'Cache-Control':'no-store'}});
    } catch { return new Response('Gift unavailable',{status:409}); }
  }
  if (!ticket && (!/^[A-Za-z0-9-]{8,100}$/.test(code) || !/^[1-9][0-9]{0,19}$/.test(variant))) return new Response('Invalid gift', {status:400});
  return new Response([
    '<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Ваш подарок IMÉN</title>',
    '<main><h1>Ваш подарок IMÉN</h1><p id="status" role="status">Добавляем подарок в вашу корзину…</p><p><a href="/cart">Открыть корзину</a></p><button hidden id="retry">Повторить</button></main>',
    '<script>let variant=' + JSON.stringify(variant) + ',code=' + JSON.stringify(code) + ';',
    'const root=location.pathname.split("/apps/")[0]+"/";',
    'async function add(){if(!variant){const claim=await fetch(location.href,{method:"POST"});if(!claim.ok)throw Error();({variant,code}=await claim.json())}const marker=code;const cart=await fetch(root+"cart.js",{cache:"no-store"}).then(r=>{if(!r.ok)throw Error();return r.json()});',
    'if(!cart.items.some(item=>String(item.variant_id)===variant&&item.properties?._imen_reward===marker)){',
    'const res=await fetch(root+"cart/add.js",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({items:[{id:variant,quantity:1,properties:{_imen_reward:marker}}]})});if(!res.ok)throw Error()}',
    'location.replace(root+"discount/"+encodeURIComponent(code)+"?redirect="+encodeURIComponent(root+"cart"));}',
    'function run(){const work=navigator.locks?navigator.locks.request("imen-prize-"+(code||location.search),add):add();work.catch(()=>{document.querySelector("#status").textContent="Не удалось добавить подарок. Попробуйте ещё раз.";document.querySelector("#retry").hidden=false})}document.querySelector("#retry").onclick=run;run();</script></html>',
  ].join(''), {headers:{'Content-Type':'text/html;charset=UTF-8','Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'}});
}
