import {redistribute} from '../odds.mjs';
// Server-rendered pages have no cached data store. Even browser history restores
// need a fresh authorized request before redisplaying a snapshot.
export const client = `
'use strict';
addEventListener('pagehide',()=>{ document.body.hidden=true; });
addEventListener('pageshow',e=>{ if (e.persisted) location.reload(); });
document.querySelector('#reload').onclick = () => location.reload();
const nav = document.querySelector('nav');
if (nav.scrollWidth > nav.clientWidth) {
  nav.querySelector('[aria-current]').scrollIntoView({inline:'nearest',block:'nearest'});
}
const search = document.querySelector('#search');
if (search && document.querySelector('#no-results')) {
  const rows = [...document.querySelectorAll('tr[data-order]')];
  const normalize = value => value.toLowerCase().replaceAll('#','').trim();
  search.oninput = () => {
    const term = normalize(search.value);
    let shown = 0;
    for (const row of rows) {
      row.hidden = !normalize(row.querySelector('b').textContent).includes(term);
      if (!row.hidden) shown++;
    }
    document.querySelector('#no-results').hidden = shown>0;
  };
  search.oninput();
}
const dialog = document.querySelector('dialog');
if (dialog) {
  const form = dialog.querySelector('form');
  const stock = form.querySelector('#stock');
  const fields = form.elements;
  const message = form.querySelector('[role="alert"]');
  const alertUser = text => { message.textContent=text; message.hidden=false; };
  const source = document.querySelector('[data-odds]');
  const rows = source && JSON.parse(source.dataset.odds);
  const redistribute = ${redistribute.toString()};
  const delta = form.querySelector('#delta');
  const preview = form.querySelector('#preview');
  const format = n => Number(n.toFixed(5)).toLocaleString('ru-RU',{maximumFractionDigits:5});
  let change;
  function updatePreview() {
    const i = change.sector;
    const value = fields.percent.valueAsNumber;
    const original = rows[i].baseChance;
    const edited = value !== Number(original.toFixed(5));
    const next = edited ? redistribute(rows,i,value) : rows.map(p=>p.baseChance);
    const body = preview.querySelector('tbody');
    body.replaceChildren();
    preview.hidden = !next;
    if (!next) {
      delta.textContent = 'Проверьте процент и фиксации. Для каждого приза должно оставаться минимум 0,00001 %.';
      return false;
    }
    delta.textContent = format(original)+' % → '+format(next[i])+' % ('+format(next[i]-original)+' п. п.)';
    for (const row of rows) {
      const tr = body.insertRow();
      const n = next[row.sector];
      const locked = row.sector === i ? fields.locked.checked : row.locked;
      for (const text of [row.label+(locked?' 🔒':''),format(row.baseChance),format(n),format(n-row.baseChance)]) {
        tr.insertCell().textContent = text;
      }
    }
    return true;
  }
  fields.percent.oninput = fields.locked.onchange = updatePreview;
  const refill = form.querySelector('#refill');
  const confirmButton = form.querySelector('button.primary');
  let refillFields;
  async function loadQuote(selection) {
    confirmButton.disabled=true;
    refill.textContent='Проверяем доступный остаток…';
    try {
      const response=await fetch('/dashboard/api',{method:'POST',redirect:'manual',
        headers:{'Content-Type':'application/json','X-Requested-With':'XMLHttpRequest'},
        body:JSON.stringify({type:'stockQuote',sector:selection.sector})});
      const data=await response.json();
      if (change!==selection) return;
      if (!data.ok) {
        refill.textContent=data.error==='inventory_config' ? 'Склад не подключён. Пополнение товаров недоступно.' :
          'Нет подтверждения от Shopify. Проверьте доступ к остаткам и повторите попытку.';
        return;
      }
      const q=data.quote;
      selection.revision=q.revision;
      const goods=q.lines.length>0;
      refill.textContent=goods ? 'Склад Shopify № '+data.location+' · доступно для продажи' : 'Промокоды · без складского учёта';
      const summary=document.createElement('strong');
      function input(parent,text,value) {
        const label=document.createElement('label');
        const field=document.createElement('input');
        field.type='number';
        field.required=true;
        field.min=0;
        field.max=100000;
        field.value=value;
        label.textContent=text;
        label.append(field);
        parent.append(label);
        return field;
      }
      refillFields=(goods?q.lines:[{sku:null,safety:0}]).map(line=>{
        const box=document.createElement('div');
        box.className='supply';
        if (goods) {
          const title=document.createElement('b');
          title.textContent=line.label+' · '+line.sku;
          const status=document.createElement('span');
          status.textContent='Shopify: '+(line.available ?? 'нет данных')+' · В фонде: '+line.allocated+' · Ожидают выдачи: '+line.pending;
          box.append(title,status);
        }
        const add=input(box,'Добавить',0);
        const safety=goods ? input(box,'Страховой запас',line.safety) : null;
        const note=document.createElement('span');
        box.append(note);
        refill.append(box);
        return {line,add,safety,note};
      });
      refill.append(summary);
      refill.oninput=()=>{
        let total=0,changed=false;
        for (const {line,add,safety,note} of refillFields) {
          if (safety) {
            const spare=(line.available ?? 0)-line.pending-line.allocated;
            const max=Math.max(0,spare-(safety.valueAsNumber || 0));
            safety.max=Math.max(0,spare,line.safety);
            add.max=Math.min(100000,max);
            note.textContent='Можно добавить до '+max+' шт.';
            changed ||= safety.valueAsNumber!==line.safety;
          }
          total+=add.valueAsNumber || 0;
        }
        summary.textContent='Остаток: '+q.remaining+' → '+(q.remaining+total)+' · Лимит: '+q.limit+' → '+Math.max(q.limit,q.remaining+total+q.won);
        confirmButton.disabled=!changed && !total;
      };
      refill.oninput();
    } catch {
      if (selection===change) refill.textContent='Склад недоступен. Обновите страницу.';
    }
  }
  let busy = false;
  for (const button of document.querySelectorAll('[data-change]')) {
    button.onclick = () => {
      change = JSON.parse(button.dataset.change);
      form.reset();
      confirmButton.disabled=false;
      refill.hidden=refill.disabled=change.type!=='refill';
      if (!refill.hidden) loadQuote(change);
      message.hidden = true;
      form.querySelector('h2').textContent = button.dataset.heading;
      form.querySelector('#hint').textContent = button.dataset.hint;
      stock.hidden = stock.disabled = change.type !== 'stock';
      if (!stock.hidden) {
        fields.remaining.max = change.remaining;
        fields.remaining.value = change.remaining;
        fields.disabled.checked = change.disabled;
        fields.percent.value = Number(rows[change.sector].baseChance.toFixed(5));
        fields.locked.checked = !!rows[change.sector].locked;
        preview.open = false;
        updatePreview();
      }
      dialog.showModal();
      (stock.hidden ? fields.reason : fields.remaining).focus();
    };
  }
  document.querySelector('#cancel').onclick = () => dialog.close();
  dialog.oncancel = e => { if (busy) e.preventDefault(); };
  form.onsubmit = async e => {
    e.preventDefault();
    if (busy) return;
    const reason = fields.reason.value.trim();
    if (!reason) return alertUser('Укажите причину изменения.');
    const action = {...change,reason};
    if (change.type==='refill') {
      if (confirmButton.disabled || !refillFields) return;

      action.items=refillFields.map(({line,add,safety})=>({sku:line.sku,add:add.valueAsNumber,safety:safety?.valueAsNumber ?? 0}));
    }
    if (change.type === 'stock') {
      delete action.limit;
      const n = fields.remaining.valueAsNumber;
      const disabled = fields.disabled.checked;
      if (!updatePreview()) return;
      const row = rows[change.sector];
      if (fields.percent.valueAsNumber !== Number(row.baseChance.toFixed(5))) action.percent = fields.percent.valueAsNumber;
      if (action.percent !== undefined || fields.locked.checked !== !!row.locked) {
        action.oddsRevision = Number(source.dataset.revision);
        action.locked = fields.locked.checked;
      } else if (n===change.remaining && disabled===change.disabled) return alertUser('Измените шанс, фиксацию, остаток или доступность.');
      if (n===change.remaining) delete action.remaining;
      else action.remaining=n;
      if (disabled===change.disabled) delete action.disabled;
      else action.disabled=disabled;
    }
    const buttons = form.querySelectorAll('button');
    busy=true;
    for (const button of buttons) button.disabled=true;
    message.hidden=true;
    try {
      const response = await fetch('/dashboard/api',{
        method:'POST',headers:{'Content-Type':'application/json','X-Requested-With':'XMLHttpRequest'},
        body:JSON.stringify(action),redirect:'manual',
      });
      if ([0,401,403].includes(response.status)) {
        location.reload();
        return;
      }
      if (change.type==='refill' && response.status===409) {
        return alertUser('Пополнение отклонено. Откройте форму заново и проверьте актуальный остаток и страховой запас.');
      }
      if (response.status>=500) throw Error('No confirmation');
      if (response.ok && (await response.json()).ok) {
        location.reload();
        return;
      }
      alertUser(response.status===409 ?
        'Изменение отклонено. Обновите данные и проверьте склад, шансы, лимиты, резервы или состояние задания.' :
        'Не удалось сохранить изменения. Проверьте введённые данные.');
    } catch {
      alertUser('Нет подтверждения от сервера. Обновите данные перед повтором.');
    } finally {
      busy=false;
      for (const button of buttons) button.disabled=false;
    }
  };
}
`;
