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
  let change;
  let busy = false;
  for (const button of document.querySelectorAll('[data-change]')) {
    button.onclick = () => {
      change = JSON.parse(button.dataset.change);
      form.reset();
      message.hidden = true;
      form.querySelector('h2').textContent = button.dataset.heading;
      form.querySelector('#hint').textContent = button.dataset.hint;
      stock.hidden = stock.disabled = change.type !== 'stock';
      if (!stock.hidden) {
        fields.remaining.max = change.limit;
        fields.remaining.value = change.remaining;
        fields.disabled.checked = change.disabled;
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
    if (change.type === 'stock') {
      delete action.limit;
      const n = fields.remaining.valueAsNumber;
      const disabled = fields.disabled.checked;
      if (n===change.remaining && disabled===change.disabled) return alertUser('Измените остаток или доступность.');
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
      if (response.status>=500) throw Error('No confirmation');
      if (response.ok && (await response.json()).ok) {
        location.reload();
        return;
      }
      alertUser(response.status===409 ?
        'Изменение отклонено. Обновите данные и проверьте лимиты, резервы или состояние задания.' :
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
