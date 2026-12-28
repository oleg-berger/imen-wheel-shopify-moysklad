const dialog = document.querySelector('dialog');
function explain(text) {
  dialog.querySelector('p').textContent = text;
  dialog.showModal();
}
dialog.querySelector('button').onclick = () => dialog.close();
for (const button of document.querySelectorAll('[data-info], [data-card], .remember .link, footer button')) {
  button.onclick = () => explain(button.dataset.info ||
    'This is a local preview. Payment details are disabled. Choose Pay now to try the wheel without placing an order.');
}

// Show sample values without accepting, saving or forwarding personal details.
for (const field of document.querySelectorAll('[data-sample]')) {
  const label = field.textContent;
  field.onclick = () => {
    if (field.classList.toggle('filled')) {
      const caption = document.createElement('small');
      caption.textContent = label;
      field.replaceChildren(caption, field.dataset.sample);
    } else {
      field.textContent = label;
    }
  };
}

const summary = document.querySelector('#summary');
const toggle = document.querySelector('#summary-toggle');
const discount = summary.querySelector('input');
const apply = summary.querySelector('.discount button');
const note = summary.querySelector('.discount-note');
toggle.onclick = () => toggle.setAttribute('aria-expanded', toggle.getAttribute('aria-expanded') !== 'true');
function showSummary(target) {
  toggle.setAttribute('aria-expanded', 'true');
  target.focus({preventScroll: true});
  document.querySelector('aside').scrollIntoView({block: 'nearest'});
}
document.querySelector('#cart').onclick = () => showSummary(summary);
document.querySelector('#bottom-total').onclick = () => showSummary(summary);
document.querySelector('#add-discount').onclick = () => showSummary(discount);
discount.oninput = () => {
  apply.disabled = !discount.value.trim();
  note.hidden = true;
};
apply.onclick = () => { note.hidden = false; };
discount.onkeydown = event => { if (event.key === 'Enter') apply.click(); };

const pay = document.querySelector('.pay');
const preview = document.querySelector('#wallet-preview');
const methods = document.querySelectorAll('.choices button');
for (const method of methods) {
  method.onclick = () => {
    for (const item of methods) item.setAttribute('aria-pressed', item === method);
    preview.hidden = method === methods[0];
    document.querySelector('#card-preview').hidden = !preview.hidden;
    preview.textContent = method.textContent + ' · Demo only. No payment will be taken.';
  };
}
for (const wallet of document.querySelectorAll('.wallets button')) {
  wallet.onclick = () => { location.href = pay.href; };
}
document.querySelector('.billing input').onchange = event => {
  document.querySelector('#billing-note').hidden = event.target.checked;
};
document.querySelector('#skip').onclick = () => {
  document.querySelector('.remember').hidden = true;
  pay.focus();
};
