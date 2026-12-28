import {listPrizes} from './campaign.mjs';
import {fault} from './shopify.mjs';

export const inventoryQuery = `query WheelInventory($filter:String!, $location:ID!) {
  productVariants(first:32,query:$filter) {
    pageInfo { hasNextPage }
    nodes {
      id sku barcodes(first:10) { nodes { value } }
      product { status }
      inventoryItem {
        tracked
        inventoryLevel(locationId:$location) { quantities(names:["available"]) { name quantity } }
      }
    }
  }
}`;

const codes = listPrizes().flatMap(p=>p.skus);
const filter = codes.map(s=>'sku:"'+s+'" OR barcode:"'+s+'"').join(' OR ');

// Use one location, one exact active variant per code. A missing level cannot fund a prize.
export async function readInventory(admin,locationId) {
  if (!/^[1-9]\d{0,19}$/.test(locationId)) throw fault('INVENTORY_CONFIG');
  const {productVariants:variants} = await admin(inventoryQuery,{filter,location:'gid://shopify/Location/'+locationId});
  if (variants?.pageInfo?.hasNextPage !== false || !Array.isArray(variants.nodes)) throw fault('INVENTORY_INCOMPLETE');
  const rows = {};
  const seen = new Set();
  for (const code of codes) {
    const matches = variants.nodes.filter(v=>v.product?.status==='ACTIVE' &&
      (v.sku===code || v.barcodes?.nodes?.some(b=>b.value===code)));
    if (matches.length>1) throw fault('INVENTORY_AMBIGUOUS');
    const v = matches[0];
    const item = v?.inventoryItem;
    const count = item?.inventoryLevel?.quantities?.find(q=>q.name==='available')?.quantity;
    if (v?.id && seen.has(v.id)) throw fault('INVENTORY_AMBIGUOUS');
    if (v?.id) seen.add(v.id);
    rows[code] = {variantId:v?.id, available:v?.id && item?.tracked && Number.isSafeInteger(count) ? Math.max(0,count) : null};
  }
  if (codes.every(code=>rows[code].available===null)) throw fault('INVENTORY_INCOMPLETE');
  return rows;
}
