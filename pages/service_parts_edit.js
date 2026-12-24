// Add / edit / delete for Service Parts. Loaded after service_parts.js
const spCanEdit = () => ['admin', 'accounts', 'service_manager', 'inventory_manager'].includes(spRole());
const spCanDelete = () => spRole() === 'admin';
const spList = v => String(v || '').split(/[\n,]+/).map(s => s.trim()).filter(Boolean);
const spToday = () => new Date().toLocaleDateString('en-CA');

function spForm({ title, fields, save, onSave, extra }) {
  const c = openModal(`${modalHead(spEsc(title))}
    ${fields.map(f => {
      const [id, label, value = '', type = 'text', options] = f;
      const input = type === 'select' ? `<select id="f_${id}">${options.map(([v, t]) => `<option value="${v}"${v === value ? ' selected' : ''}>${t}</option>`).join('')}</select>`
        : type === 'area' ? `<textarea id="f_${id}" rows="2" placeholder="One per line or comma separated"></textarea>`
          : `<input id="f_${id}" type="${type}" value="${spEsc(value)}">`;
      return `<div class="sp-fld"><label>${label}</label>${input}</div>`;
    }).join('')}${extra || ''}
    <div class="sp-err" id="f_err"></div>
    <div class="sp-btns"><button type="button" class="sp-cancel sp-close">Cancel</button><button type="button" class="sp-go" id="f_go">${save}</button></div>`);
  const btn = c.querySelector('#f_go');
  btn.addEventListener('click', async () => {
    const v = {};
    fields.forEach(([id]) => { v[id] = c.querySelector(`#f_${id}`).value.trim(); });
    btn.disabled = true;
    try {
      const msg = await onSave(v, c);
      closeModal();
      showResponseModal('Saved', msg, true);
      await Promise.all([loadParts(), loadActivity()]);
    } catch (e) {
      c.querySelector('#f_err').textContent = e.message;
      btn.disabled = false;
    }
  });
}

function spNeed(v, ids) {
  const missing = ids.filter(([k]) => !v[k]).map(([, label]) => label);
  if (missing.length) throw new Error(`Please fill: ${missing.join(', ')}.`);
}

function spWhole(value, label, min) {
  const n = Number(value);
  if (value === '' || !Number.isInteger(n) || n < min) throw new Error(`${label} must be a whole number, ${min} or more.`);
  return n;
}

// lot given = add stock into that existing part
function openAddPart(lot) {
  const identity = lot ? [] : [
    ['type', 'Category', 'service_parts', 'select', [['service_parts', 'Service part'], ['accessories', 'Accessory']]],
    ['name', 'Part name *'], ['parent', 'Belongs to product (service part)'], ['model', 'Model no. (accessory)'],
    ['pid', 'Product ID (accessory)'], ['category', 'Part type (service part)', 'purchase', 'select', [['purchase', 'Purchase'], ['warranty', 'Warranty']]]];
  spForm({
    title: lot ? `Add stock: ${lot.product_name}` : 'Add part', save: lot ? 'Add stock' : 'Add part',
    fields: [...identity, ['qty', 'Quantity received *', '1', 'number'], ['date', 'Received date *', spToday(), 'date'],
      ['supplier', 'Company *'], ['invoice', 'Invoice no. *'], ['price', 'Price per unit', '', 'number'], ['tax', 'Tax % (whole number)', '0', 'number'],
      ['lotNo', 'Lot no.'], ['warranty', 'Warranty until', '', 'date'], ['units', 'Hologram / serial numbers', '', 'area'],
      ['pay', 'Payment (adds to the company ledger)', '', 'select', [['', 'Do not record'], ['paid', 'Paid'], ['partial', 'Partial'], ['credit', 'Credit']]],
      ['paid', 'Amount paid now (partial)', '', 'number'], ['days', 'Credit days (partial or credit)', '', 'number']],
    onSave: async v => {
      const type = lot ? lot.product_type : v.type;
      const acc = type === 'accessories';
      if (!lot) spNeed(v, [['name', 'Part name'], ...(acc ? [] : [['parent', 'Belongs to product']])]);
      spNeed(v, [['date', 'Received date'], ['supplier', 'Company'], ['invoice', 'Invoice no.']]);
      const qty = spWhole(v.qty, 'Quantity', 1);
      const units = spList(v.units);
      await postJson('/inventory/create', {
        existing_id: lot ? lot._id : '', product_type: type,
        product_name: lot ? lot.product_name : v.name,
        parent_product_name: lot ? (lot.parent_product_name || '') : (acc ? '' : v.parent),
        model_no: lot ? (lot.model_no || '') : (acc ? v.model : ''),
        product_id: lot ? (lot.product_id || '') : (acc ? v.pid : ''),
        part_category: lot ? (lot.part_category || '') : (acc ? '' : v.category),
        quantity: qty, purchase_date: v.date, supplier: v.supplier, invoice_no: v.invoice, price: v.price || '0',
        tax_rate: spWhole(v.tax || '0', 'Tax %', 0), lot_no: v.lotNo, warranty_until: v.warranty,
        serial_numbers: acc ? units : [], hologram_numbers: acc ? [] : units,
        payment_mode: v.pay, paid_amount: Number(v.paid) || 0, credit_days: Number(v.days) || 0
      });
      return `${qty} unit(s) added.`;
    }
  });
}

// name / product / model apply to every stock entry of this part
function openEditPart(lots) {
  const p = lots[0];
  const acc = spIsAcc(p);
  spForm({
    title: 'Edit part', save: 'Save changes',
    fields: [['product_name', 'Part name *', p.product_name],
      acc ? ['model_no', 'Model no.', p.model_no || ''] : ['parent_product_name', 'Belongs to product *', p.parent_product_name || ''],
      ...(acc ? [] : [['part_category', 'Part type', p.part_category || 'purchase', 'select', [['purchase', 'Purchase'], ['warranty', 'Warranty']]]])],
    onSave: async v => {
      spNeed(v, [['product_name', 'Part name'], ...(acc ? [] : [['parent_product_name', 'Belongs to product']])]);
      for (const lot of lots) await postJson(`/inventory/update/${lot._id}`, { updated_values: v });
      spState.path = { model: null, part: null, date: null };
      return 'Part details updated.';
    }
  });
}

function openEditStock(lot, full) {
  const acc = spIsAcc(lot);
  const units = (acc ? full.serial_numbers : full.hologram_numbers) || [];
  spForm({
    title: `Edit stock: ${lot.product_name}`, save: 'Save changes',
    fields: [['qty', 'Quantity in stock *', String(spQty(lot)), 'number'],
      ['added', 'Date the extra units arrived (only if you increase quantity)', '', 'date'],
      ['warranty', 'Warranty until', spBucket(full.warranty_until, 'day') === 'unknown' ? '' : spBucket(full.warranty_until, 'day'), 'date'],
      ['add', `Add ${acc ? 'serial' : 'hologram'} numbers`, '', 'area']],
    extra: units.length ? `<div class="sp-fld"><label>Tick numbers to remove</label><div class="sp-units">${units.map(u => `<label><input type="checkbox" class="f_rm" value="${spEsc(u)}"> ${spEsc(u)}</label>`).join('')}</div></div>` : '',
    onSave: async (v, c) => {
      const qty = spWhole(v.qty, 'Quantity', 1);
      const more = qty > spQty(lot);
      if (more && !v.added) throw new Error('Enter the date the extra units arrived.');
      const removed = [...c.querySelectorAll('.f_rm:checked')].map(x => x.value);
      const res = await postJson(`/inventory/update/${lot._id}`, {
        updated_values: { quantity: qty, warranty_until: v.warranty },
        batch_received_date: more ? v.added : null,
        [acc ? 'new_serial_numbers' : 'new_hologram_numbers']: spList(v.add),
        [acc ? 'remove_serial_numbers' : 'remove_hologram_numbers']: removed
      });
      const extra = (res.hologram_leftover || []).join(', ');
      return extra ? `Saved. These numbers did not fit in the quantity and were not added: ${extra}` : 'Stock updated.';
    }
  });
}

function openEditReceipt(r) {
  spForm({
    title: `Edit receiving: ${r.lot.product_name}`, save: 'Save changes',
    fields: [['received_date', 'Received date *', r.day === 'unknown' ? '' : r.day, 'date'],
      ['quantity', 'Quantity received *', String(r.received ?? r.left), 'number'],
      ['supplier', 'Company', r.supplier || ''], ['invoice_no', 'Invoice no.', r.invoice || ''],
      ['price', 'Price per unit', r.price ?? '', 'number'], ['tax_rate', 'Tax %', r.tax ?? '0', 'number'], ['lot_no', 'Lot no.', r.lotNo || '']],
    onSave: async v => {
      spNeed(v, [['received_date', 'Received date']]);
      await postJson(`/inventory/batch/${r.lot._id}/${r.batchId}`, { ...v, quantity: spWhole(v.quantity, 'Quantity', 1), tax_rate: Number(v.tax_rate) || 0 });
      spState.path.date = v.received_date;
      return 'Receiving entry updated.';
    }
  });
}

function openDeleteStock(lot) {
  spForm({
    title: 'Delete stock entry', save: 'Delete entry', fields: [],
    extra: `<div class="sp-note">This permanently deletes the entry for <strong>${spEsc(lot.product_name)}</strong>: ${spQty(lot)} unit(s) and all its receiving history.</div>`,
    onSave: async () => {
      await postJson(`/inventory/delete/${lot._id}`, {});
      return 'Stock entry deleted.';
    }
  });
}

document.addEventListener('DOMContentLoaded', () => {
  const b = document.getElementById('addPartBtn');
  b.hidden = !spCanEdit();
  b.addEventListener('click', () => openAddPart());
});