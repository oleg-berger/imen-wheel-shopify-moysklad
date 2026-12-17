import test from 'node:test';
import assert from 'node:assert/strict';
import {groupFromUpdate} from '../scripts/telegram-group.mjs';
import {telegramText} from '../worker/telegram.mjs';

test('only the private group with the local challenge can be selected',()=>{
  const command = '/wheel@demo_bot 1234';
  const example = (id,type='supergroup',text=command,username)=>({message:{chat:{id,type,username},text}});
  const wrong = [example(-5,'channel'),example(3,'private'),example(-4,'group','other'),example(-2,'group',command,'public')];
  assert.throws(()=>groupFromUpdate(wrong,command));
  assert.equal(groupFromUpdate([...wrong,example(-124)],command),'-124');
  assert.throws(()=>groupFromUpdate([example(-3),example(-4)],command));
});
test('T15 manager messages never append raw order or event properties',()=>{
  const contact = {email:'buyer@example.test',name:'Sensitive name',code:'IMEN-HIDDEN',street:'Address A'};
  const text = telegramText({ENVIRONMENT:'dev',SHOP_DOMAIN:'test.myshopify.com'},
    {type:'review',...contact,error:'ORDER_NOT_EDITABLE'},{...contact,orderId:'gid://shopify/Order/42'});
  assert.match(text,/\[DEV\]/);
  assert.match(text,/admin\/orders\/42/);
  for (const value of Object.values(contact)) assert.ok(!text.includes(value));
});
