(function () { if (typeof A4Print === 'undefined' && !document.getElementById('a4printjs')) { const s = document.createElement('script'); s.id = 'a4printjs'; s.src = 'print_a4.js'; document.head.appendChild(s); } })();
const a4Intercept = (head, rows, name) => typeof A4Print !== 'undefined' && A4Print.intercept(head, rows, name);
const spState = { rows: [], filter: 'all', search: '', page: 1, distributors: [], technicians: [], companies: [], orders: [], demos: [], path: { model: null, part: null, date: null } };
const SP_PAGE_SIZES = [10, 20, 50, 100, 0]; // 0 = All
const SP_PAGE_KEY = 'spPageSize';

function spSavedPageSize() {
  try {
    const raw = localStorage.getItem(SP_PAGE_KEY);
    if (raw !== null && SP_PAGE_SIZES.includes(Number(raw))) return Number(raw);
  } catch (e) { /* storage blocked */ }
  return 20;
}
spState.pageSize = spSavedPageSize();
const SP_TYPES = ['service_parts', 'accessories'];
const SP_PAY_MODES = ['Cash', 'UPI', 'NetBanking', 'Cheque', 'DemandDraft', 'Credit', 'Partial'];

const spEsc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const spQty = p => Number(p.quantity) || 0;
const spIsAcc = p => p.product_type === 'accessories';
const spRole = () => getRole() || '';
const spCanDemo = () => ['admin', 'accounts', 'service_manager'].includes(spRole());
const spCanOrder = () => ['admin', 'accounts', 'service_manager'].includes(spRole());
const spMoney = n => '₹' + (Number(n) || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const spDate = d => { if (!d) return '—'; const x = new Date(d); return isNaN(x) ? spEsc(d) : x.toLocaleDateString('en-GB'); };
const spStockClass = q => (q > 50 ? 'high' : q > 10 ? 'medium' : 'low');

document.addEventListener('DOMContentLoaded', () => {
  wireControls();
  loadParts();
  loadPeople();
  loadActivity();
});

function wireControls() {
  const sizeSelect = document.getElementById('spPageSize');
  sizeSelect.value = String(spState.pageSize);
  sizeSelect.addEventListener('change', () => {
    spState.pageSize = Number(sizeSelect.value);
    spState.page = 1;
    try { localStorage.setItem(SP_PAGE_KEY, sizeSelect.value); } catch (e) { /* storage blocked */ }
    renderTable();
  });
  document.getElementById('spSearch').addEventListener('input', e => {
    spState.search = e.target.value.trim().toLowerCase();
    spState.page = 1;
    spState.path = { model: null, part: null, date: null };
    renderTable();
  });
  document.querySelectorAll('#spCards .cat-card[data-filter]').forEach(c => {
    const go = () => setFilter(spState.filter === c.dataset.filter ? 'all' : c.dataset.filter);
    c.addEventListener('click', go);
    c.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
  });
  document.querySelectorAll('#spCards .cat-card[data-view]').forEach(c => {
    const go = () => openActivity(c.dataset.view);
    c.addEventListener('click', go);
    c.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
  });
  document.getElementById('historyBtn').addEventListener('click', openHistory);
  document.getElementById('invHistoryBtn').addEventListener('click', () => openInventoryHistory());
  document.getElementById('exportBtn').addEventListener('click', openMainExport);
  document.getElementById('spModal').addEventListener('mousedown', e => { if (e.target.id === 'spModal') closeModal(); });
}

function setFilter(f) {
  spState.filter = f;
  spState.page = 1;
  spState.path = { model: null, part: null, date: null };
  renderAll();
}

async function loadParts() {
  try {
    const res = await apiFetch('/inventory/');
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || 'failed to load stock');
    spState.rows = (data.dataset || []).filter(p => SP_TYPES.includes(p.product_type)).reverse();
    renderAll();
  } catch (err) {
    if (err.message !== 'unauthorized' && err.message !== 'forbidden') showResponseModal('Could not load', err.message, false);
  }
}

async function loadActivity() {
  try {
    const [o, d] = await Promise.all([apiFetch('/service_parts/orders'), apiFetch('/service_parts/demos')]);
    spState.orders = o.ok ? ((await o.json()).dataset || []) : [];
    spState.demos = d.ok ? ((await d.json()).dataset || []) : [];
  } catch (err) {
    spState.orders = [];
    spState.demos = [];
  }
  const sum = l => l.filter(r => r.active).reduce((n, r) => n + (Number(r.quantity) || 0), 0);
  const set = (id, v) => { document.getElementById(id).textContent = v; };
  set('cardOrders', spState.orders.length);
  set('cardOrdersSub', `${sum(spState.orders)} units active`);
  set('cardDemos', spState.demos.length);
  set('cardDemosSub', `${sum(spState.demos)} units with users`);
}

async function loadPeople() {
  try {
    const [d, t] = await Promise.all([apiFetch('/account/distributors'), apiFetch('/account/technicians')]);
    spState.distributors = d.ok ? ((await d.json()).dataset || []) : [];
    spState.technicians = t.ok ? ((await t.json()).dataset || []) : [];
  } catch (err) {
    spState.distributors = [];
    spState.technicians = [];
  }
}

async function loadCompanies() {
  if (spState.companies.length) return;
  try {
    const res = await apiFetch('/customer/company_list');
    if (res.ok) spState.companies = (await res.json()).dataset || [];
  } catch (err) {
    spState.companies = [];
  }
}

function visibleRows() {
  return spState.rows.filter(p => {
    if (spState.filter !== 'all' && p.product_type !== spState.filter) return false;
    if (!spState.search) return true;
    return [p.product_name, p.parent_product_name, p.model_no, p.supplier, p.lot_no].join(' ').toLowerCase().includes(spState.search);
  });
}

function renderAll() {
  renderCards();
  renderChips();
  renderTable();
}

function renderCards() {
  const sp = spState.rows.filter(p => p.product_type === 'service_parts');
  const ac = spState.rows.filter(p => p.product_type === 'accessories');
  const set = (id, v) => { document.getElementById(id).textContent = v; };
  set('cardSP', sp.length);
  set('cardSPSub', `${sp.reduce((n, p) => n + spQty(p), 0)} units`);
  set('cardAcc', ac.length);
  set('cardAccSub', `${ac.reduce((n, p) => n + spQty(p), 0)} units`);
  set('cardUnits', spState.rows.reduce((n, p) => n + spQty(p), 0));
  set('cardLow', spState.rows.filter(p => spQty(p) <= 10).length);
  document.querySelectorAll('#spCards .cat-card[data-filter]').forEach(c => c.classList.toggle('active', c.dataset.filter === spState.filter));
}

function renderChips() {
  const chips = [['all', 'All'], ['service_parts', 'Service Parts'], ['accessories', 'Accessories']];
  const box = document.getElementById('typeChips');
  box.innerHTML = chips.map(([k, label]) => {
    const n = k === 'all' ? spState.rows.length : spState.rows.filter(p => p.product_type === k).length;
    return `<button type="button" class="chip${spState.filter === k ? ' active' : ''}" data-k="${k}">${label} (${n})</button>`;
  }).join('');
  box.querySelectorAll('.chip').forEach(c => c.addEventListener('click', () => setFilter(c.dataset.k)));
}

function typeCell(p) {
  if (spIsAcc(p)) return '<span class="stock medium">Accessories</span>';
  const cat = p.part_category ? `<span class="stock medium" style="margin-left:4px;">${p.part_category === 'warranty' ? 'Warranty' : 'Purchase'}</span>` : '';
  return `<span class="stock medium">Service Parts</span>${cat}`;
}

function warrantyCell(p) {
  if (!p.warranty_until) return '—';
  const over = p.warranty_status === 'over warranty';
  return `<span class="stock ${over ? 'low' : 'high'}">${over ? 'Over Warranty' : 'Under Warranty'}</span>`;
}

function actionsCell(p) {
  const out = spQty(p) <= 0;
  const dis = out ? 'disabled style="opacity:.5;cursor:default;"' : '';
  return `${spCanDemo() ? `<button type="button" class="sp-act demo" data-act="demo" ${dis}><i class="fa-solid fa-handshake"></i> Demo</button>` : ''}
    ${spCanOrder() ? `<button type="button" class="sp-act order" data-act="order" ${dis}><i class="fa-solid fa-cart-shopping"></i> Order</button>` : ''}
    <button type="button" class="sp-act abm" data-act="abm"><i class="fa-solid fa-right-left"></i> Stock Transfer to ABM</button>`;
}

const spKey = v => String(v || '').trim();
// Step 1 ka group: model no., warna jis product ka part hai uska naam
const spModelOf = p => spKey(p.model_no) || spKey(p.parent_product_name) || spKey(p.product_name) || 'No model number';
const spPartOf = p => [p.product_type, spKey(p.product_name), spKey(p.parent_product_name)].join('|');
const spDayLabel = d => (d === 'unknown' ? 'Date not entered' : spDate(d));
const spSum = l => l.reduce((n, p) => n + spQty(p), 0);
const spCount = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

function spGroup(list, keyOf) {
  const m = new Map();
  list.forEach(p => { const k = keyOf(p); if (!m.has(k)) m.set(k, []); m.get(k).push(p); });
  return [...m.entries()];
}

function spStockPill(q) {
  return `<span class="stock ${spStockClass(q)}">${q}</span>`;
}

function spOptions(entries, step) {
  return entries.map(([key, title, sub, qty]) => `<button type="button" class="wf-item" data-step="${step}" data-key="${spEsc(key)}">
    <span><strong>${title}</strong><small>${sub}</small></span>${spStockPill(qty)}<i class="fa-solid fa-chevron-right"></i></button>`).join('');
}

function spDone(n, label, value) {
  return `<button type="button" class="wf-done wf-l${n}" data-back="${n}"><i class="fa-solid fa-check"></i>
    <span>${label}: <strong>${value}</strong></span><em>Change</em></button>`;
}

function spStep(n, title, inner) {
  return `<div class="wf-step wf-l${n}"><h4><b>${n}</b> ${title}</h4>${inner}</div>`;
}

function renderTable() {
  const box = document.getElementById('waterfall');
  const path = spState.path;
  const models = spGroup(visibleRows(), spModelOf).sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }));
  const modelRows = (models.find(([k]) => k === path.model) || [])[1];
  if (!modelRows) path.model = path.part = path.date = null;
  const parts = modelRows ? spGroup(modelRows, spPartOf) : [];
  const partRows = (parts.find(([k]) => k === path.part) || [])[1];
  if (!partRows) path.part = path.date = null;
  if (!partRows) path.date = null;

  document.getElementById('viewInfo').textContent = `${spCount(models.length, 'model')} shown`;
  document.getElementById('spPageSizeBox').hidden = !!modelRows;
  let html = '';
  let totalPages = 1;

  if (!modelRows) {
    const size = spState.pageSize || models.length || 1;
    totalPages = Math.max(1, Math.ceil(models.length / size));
    spState.page = Math.min(Math.max(1, spState.page), totalPages);
    const start = (spState.page - 1) * size;
    const page = models.slice(start, start + size);
    if (page.length) document.getElementById('viewInfo').textContent = `Showing ${start + 1}–${start + page.length} of ${spCount(models.length, 'model')}`;
    html = spStep(1, 'Select a model number', page.length ? spOptions(page.map(([k, l]) => {
      const names = [...new Set(l.map(p => spKey(p.parent_product_name)).filter(n => n && n !== k))];
      return [k, spEsc(k), `${names.length ? spEsc(names.join(', ')) + ', ' : ''}${spCount(spGroup(l, spPartOf).length, 'part')}`, spSum(l)];
    }), 'model') : '<p class="wf-empty">No service parts or accessories found.</p>');
  } else {
    html = spDone(1, 'Model', spEsc(path.model));
    if (!partRows) {
      html += spStep(2, 'Select a part', spOptions(parts.map(([k, l]) => [k, spEsc(l[0].product_name), spTypeName(l[0].product_type), spSum(l)]), 'part'));
    } else {
      html += spDone(2, 'Part', spEsc(partRows[0].product_name)) + '<div id="wfPart"><p class="wf-empty">Loading...</p></div>';
    }
  }

  box.innerHTML = html;
  spBindSteps(box);
  if (partRows) renderPart(partRows);
  renderPagination(totalPages);
}

function spBindSteps(root) {
  root.querySelectorAll('[data-step]').forEach(b => b.addEventListener('click', () => {
    spState.path[b.dataset.step] = b.dataset.key;
    renderTable();
  }));
  root.querySelectorAll('[data-back]').forEach(b => b.addEventListener('click', () => {
    ['model', 'part', 'date'].slice(Number(b.dataset.back) - 1).forEach(k => { spState.path[k] = null; });
    renderTable();
  }));
}

// one entry per receiving (batch) of a lot
function spReceipts(lot, full) {
  const view = full.batches_view && full.batches_view.length ? full.batches_view
    : [{ batch_id: 'initial', received_date: lot.purchase_date, in_stock: spQty(lot) }];
  return view.map(b => {
    // lot-level details only belong to a batch that arrived on the lot's own date
    const own = b.batch_id === 'initial' || (b.received_date && b.received_date === spBucket(full.purchase_date, 'day'));
    const get = k => b[k] ?? (own ? full[k] : undefined);
    return {
      lot, full, batchId: b.batch_id, day: b.received_date || 'unknown',
      // 'initial' without a saved batch only knows what is left, not what arrived
      received: b.batch_id === 'initial' ? null : b.quantity,
      left: Number(b.in_stock) || 0,
      supplier: get('supplier'), invoice: get('invoice_no'), price: get('price'), tax: get('tax_rate'), lotNo: get('lot_no'),
      units: (spIsAcc(lot) ? get('serial_numbers') : get('hologram_numbers')) || [],
      warranty: b.warranty_until ? { warranty_until: b.warranty_until, warranty_status: b.warranty_status } : {}
    };
  });
}

const spReceivedText = list => {
  const known = list.filter(r => r.received != null);
  if (!known.length) return 'Received quantity not recorded';
  const n = known.reduce((t, r) => t + Number(r.received), 0);
  return `${n} received${known.length < list.length ? ' (some not recorded)' : ''}`;
};

const spFacts = list => `<dl class="wf-facts">${list.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>`;

async function renderPart(lots) {
  const target = document.getElementById('wfPart');
  const full = await Promise.all(lots.map(spFetchDetail));
  if (!target.isConnected) return;
  const receipts = lots.flatMap((lot, i) => spReceipts(lot, full[i]));
  const dates = spGroup(receipts, r => r.day).sort((a, b) => (a[0] === 'unknown') - (b[0] === 'unknown') || b[0].localeCompare(a[0]));
  const chosen = (dates.find(([k]) => k === spState.path.date) || [])[1];

  if (!chosen) {
    spState.path.date = null;
    const p = lots[0];
    const info = spFacts([['Category', typeCell(p)], ['Belongs to', spEsc(p.parent_product_name || '—')], ['Model no.', spEsc(p.model_no || '—')],
      ['Product ID', spEsc(spKey(p.product_id) || '—')], ['In stock now', spStockPill(spSum(lots))]]);
    const acts = spCanEdit() ? `<div class="wf-acts" style="margin-bottom:8px;"><button type="button" class="sp-act demo" id="wfAdd"><i class="fa-solid fa-plus"></i> Add stock</button><button type="button" class="sp-act abm" id="wfEdit"><i class="fa-solid fa-pen"></i> Edit part</button></div>` : '';
    target.innerHTML = spStep(3, 'Part details and receiving dates', info + '<div class="wf-acts" style="margin-bottom:8px;"><button type="button" class="sp-act order" id="wfHistory"><i class="fa-solid fa-clock-rotate-left"></i> Full history</button></div>' + acts + spOptions(dates.map(([k, l]) => {
      const who = [...new Set(l.map(r => r.supplier).filter(Boolean))].join(', ') || 'Supplier not recorded';
      return [k, spDayLabel(k), `${spReceivedText(l)}, from ${spEsc(who)}. In stock:`, l.reduce((t, r) => t + r.left, 0)];
    }), 'date'));
    target.querySelector('#wfHistory').addEventListener('click', () => openPartHistory(lots, receipts));
    target.querySelector('#wfAdd')?.addEventListener('click', () => openAddPart(lots[lots.length - 1]));
    target.querySelector('#wfEdit')?.addEventListener('click', () => openEditPart(lots));
  } else {
    const cards = chosen.map((r, i) => `<div class="wf-lot" data-i="${i}">${spFacts([
      ['Company', spEsc(r.supplier || '—')], ['Invoice no.', spEsc(r.invoice || '—')],
      ['Price per unit', r.price === '' || r.price == null ? '—' : spMoney(r.price)],
      ['Quantity received', spEsc(r.received ?? 'Not recorded')], ['Still in stock', spStockPill(r.left)],
      ['Tax %', spEsc(r.tax ?? '—')], ['Lot no.', spEsc(r.lotNo || '—')], ['Warranty', warrantyCell(r.warranty)]])}
      ${r.units.length ? `<p class="wf-note">Numbers received in this entry</p><div class="sp-units">${r.units.map(u => `<label>${spEsc(u)}</label>`).join('')}</div>` : ''}
      <p class="wf-note">These actions use the whole stock entry (${spQty(r.lot)} in stock).</p>
      <div class="wf-acts">${actionsCell(r.lot)}
      ${spCanEdit() && r.batchId !== 'untracked' ? '<button type="button" class="sp-act demo" data-edit="receipt"><i class="fa-solid fa-pen"></i> Edit receiving</button>' : ''}
      ${spCanEdit() ? '<button type="button" class="sp-act abm" data-edit="stock"><i class="fa-solid fa-pen-to-square"></i> Edit stock</button>' : ''}
      ${spCanDelete() ? '<button type="button" class="sp-act abm" style="color:#d62828;" data-edit="delete"><i class="fa-solid fa-trash"></i> Delete entry</button>' : ''}</div></div>`).join('');
    target.innerHTML = spDone(3, 'Received on', spDayLabel(spState.path.date)) + spStep(4, 'Purchase details', cards);
    target.querySelectorAll('.wf-lot').forEach(el => {
      const r = chosen[Number(el.dataset.i)];
      const p = r.lot;
      el.querySelectorAll('[data-edit]').forEach(b => b.addEventListener('click', () => {
        if (b.dataset.edit === 'receipt') openEditReceipt(r);
        else if (b.dataset.edit === 'stock') openEditStock(p, r.full);
        else openDeleteStock(p);
      }));
      el.querySelectorAll('[data-act]').forEach(b => b.addEventListener('click', () => {
        if (b.disabled) return;
        if (b.dataset.act === 'demo') openDemo(p);
        else if (b.dataset.act === 'order') openOrder(p);
        else openTransfer(p);
      }));
    });
  }
  spBindSteps(target);
}

function renderPagination(totalPages) {
  const box = document.querySelector('.pagination');
  if (!box) return;
  if (totalPages <= 1) { box.innerHTML = ''; return; }
  let html = '<button class="page-btn" data-page="prev"><i class="fa-solid fa-angle-left"></i></button>';
  for (let i = 1; i <= totalPages; i++) html += `<button class="page${i === spState.page ? ' active-page' : ''}" data-page="${i}">${i}</button>`;
  html += '<button class="page-btn" data-page="next"><i class="fa-solid fa-angle-right"></i></button>';
  box.innerHTML = html;
  box.querySelectorAll('[data-page]').forEach(b => b.addEventListener('click', () => {
    const d = b.dataset.page;
    spState.page = d === 'prev' ? spState.page - 1 : d === 'next' ? spState.page + 1 : Number(d);
    renderTable();
  }));
}

function openModal(html, width) {
  const modal = document.getElementById('spModal');
  modal.querySelector('.modal-content').style.width = width || '520px';
  modal.querySelector('.modal-content').innerHTML = html;
  modal.style.display = 'flex';
  modal.querySelectorAll('.sp-close').forEach(b => b.addEventListener('click', closeModal));
  return modal.querySelector('.modal-content');
}

function closeModal() {
  document.getElementById('spModal').style.display = 'none';
}

function modalHead(title, p) {
  const sub = p ? `<p style="font-size:13px;color:#64748b;margin-top:2px;">${spEsc(p.product_name)}${spIsAcc(p) ? (p.model_no ? ' · ' + spEsc(p.model_no) : '') : ' · ' + spEsc(p.parent_product_name || '—')} — ${spQty(p)} in this entry</p>` : '';
  return `<div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:6px;">
    <div><h3>${title}</h3>${sub}</div>
    <button type="button" class="sp-close" style="border:none;background:none;font-size:22px;cursor:pointer;">&times;</button></div>`;
}

function peopleOptions(list, label) {
  return list.map(u => `<option value="${spEsc(u.username)}">${spEsc(u.name || u.username)} (${spEsc(u.username)}) — ${label}</option>`).join('');
}

async function postJson(url, body) {
  const res = await apiFetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json();
  if (!res.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'action failed');
  return data;
}

function partItem(p, qty, units) {
  const item = {
    product_id: (p.product_id || '').trim(), product_name: p.product_name, quantity: qty, model_no: p.model_no || '',
    product_type: p.product_type, parent_product_name: p.parent_product_name || ''
  };
  if (units && units.length) item[spIsAcc(p) ? 'serial_numbers' : 'hologram_numbers'] = units;
  return item;
}

async function openDemo(p) {
  const c = openModal(`${modalHead('Give as Demo', p)}
    <div class="sp-fld"><label>Give to *</label>
      <select id="dmUser"><option value="">Select sales_person / technician</option>
        ${peopleOptions(spState.distributors, 'Sales')}${peopleOptions(spState.technicians, 'Technician')}</select></div>
    <div class="sp-fld"><label>Quantity *</label><input id="dmQty" type="number" min="1" max="${spQty(p)}" value="1"></div>
    <div class="sp-fld"><label>${spIsAcc(p) ? 'Serial numbers' : 'Hologram numbers'}</label>
      <select id="dmMode"><option value="auto">Pick automatically (oldest first)</option><option value="pick">Choose myself</option></select></div>
    <div id="dmUnitsBox" style="display:none;"></div>
    <div class="sp-fld"><label>Company (optional)</label><input id="dmCompany" placeholder="Company name">
      <input id="dmAddress" placeholder="Company address" style="margin-top:6px;"></div>
    <div class="sp-fld"><label>Remarks</label><textarea id="dmRemarks" rows="2"></textarea></div>
    <div class="sp-err" id="dmErr"></div>
    <div class="sp-btns"><button type="button" class="sp-cancel sp-close">Cancel</button><button type="button" class="sp-go" id="dmGo">Give as Demo</button></div>`);
  const q = s => c.querySelector(s);
  let units = [];
  const paintUnits = async () => {
    const box = q('#dmUnitsBox');
    if (q('#dmMode').value !== 'pick') { box.style.display = 'none'; box.innerHTML = ''; return; }
    box.style.display = 'block';
    box.innerHTML = '<div class="sp-note">Loading...</div>';
    try {
      const params = new URLSearchParams({
        product_id: (p.product_id || '').trim(), product_name: p.product_name || '', model_no: p.model_no || '',
        product_type: p.product_type, parent_product_name: p.parent_product_name || ''
      });
      const res = await apiFetch(`/allocation/demo_stock/units?${params}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || 'could not load units');
      units = data.units || [];
      box.innerHTML = units.length
        ? `<div class="sp-units">${units.map(u => `<label><input type="checkbox" class="dmUnit" value="${spEsc(u)}"> ${spEsc(u)}</label>`).join('')}</div>
           <div style="font-size:12px;color:#64748b;margin-top:4px;">Tick exactly as many as the quantity.</div>`
        : '<div class="sp-note">No individual numbers are on file for this item. It will be picked by quantity.</div>';
    } catch (err) {
      if (err.message !== 'unauthorized' && err.message !== 'forbidden') box.innerHTML = `<div class="sp-note" style="color:#d62828;">${spEsc(err.message)}</div>`;
    }
  };
  q('#dmMode').addEventListener('change', paintUnits);
  q('#dmGo').addEventListener('click', async () => {
    const err = q('#dmErr');
    err.textContent = '';
    const user = q('#dmUser').value;
    const qty = Number(q('#dmQty').value);
    if (!user) { err.textContent = 'Select who to give it to.'; return; }
    if (!Number.isInteger(qty) || qty < 1 || qty > spQty(p)) { err.textContent = `Quantity must be between 1 and ${spQty(p)}.`; return; }
    const picked = [...c.querySelectorAll('.dmUnit:checked')].map(x => x.value);
    if (q('#dmMode').value === 'pick' && units.length && picked.length !== qty) { err.textContent = `Tick ${qty} number(s); ${picked.length} ticked.`; return; }
    const company = q('#dmCompany').value.trim();
    const customer = company ? { company_name: company, company_address: q('#dmAddress').value.trim() } : {};
    const btn = q('#dmGo');
    btn.disabled = true;
    btn.textContent = 'Saving...';
    try {
      await postJson('/allocation/assign_demo', {
        technician_id: user, items: [partItem(p, qty, q('#dmMode').value === 'pick' ? picked : [])],
        customer, remarks: q('#dmRemarks').value.trim()
      });
      closeModal();
      showResponseModal('Demo given', `${p.product_name} x${qty} was given as demo to ${user}.`, true);
      await Promise.all([loadParts(), loadActivity()]);
    } catch (e) {
      err.textContent = e.message;
      btn.disabled = false;
      btn.textContent = 'Give as Demo';
    }
  });
}

async function openOrder(p) {
  await loadCompanies();
  const c = openModal(`${modalHead('Create Order', p)}
    <div class="sp-fld"><label>Order for (sales_person) *</label>
      <select id="orUser"><option value="">Select sales_person</option>${peopleOptions(spState.distributors, 'Sales')}</select></div>
    <div class="sp-fld"><label>Customer company *</label>
      <select id="orCust"><option value="">Select company</option>
        ${spState.companies.map(x => `<option value="${spEsc(x.customer_id)}">${spEsc(x.company_name)}</option>`).join('')}
        <option value="__new__">＋ Enter company manually</option></select></div>
    <div id="orManual" style="display:none;">
      <div class="sp-fld"><input id="orCName" placeholder="Company name"><input id="orCAddr" placeholder="Company address" style="margin-top:6px;"><input id="orCGst" placeholder="GST number" style="margin-top:6px;"></div>
    </div>
    <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:10px;">
      <div class="sp-fld"><label>Quantity *</label><input id="orQty" type="number" min="1" max="${spQty(p)}" value="1"></div>
      <div class="sp-fld"><label>Price / unit *</label><input id="orPrice" type="number" min="0" step="any" value="${spEsc(p.price ?? '')}"></div>
      <div class="sp-fld"><label>Tax %</label><input id="orTax" type="number" min="0" step="any" value="${Number(p.tax_rate) || 0}"></div>
    </div>
    <div class="sp-fld"><label>Discount (₹)</label><input id="orDisc" type="number" min="0" step="any" value="0"></div>
    <div class="sp-fld"><label>Payment *</label>
      <select id="orPay"><option value="">Select payment mode</option>${SP_PAY_MODES.map(m => `<option value="${m}">${m}</option>`).join('')}</select></div>
    <div id="orPayExtra" style="display:none;">
      <div class="sp-fld" id="orPaidWrap" style="display:none;"><label>Amount paid now (₹)</label><input id="orPaid" type="number" min="0" step="any"></div>
      <div class="sp-fld"><label>Credit days (1-60)</label><input id="orDays" type="number" min="1" max="60"></div>
    </div>
    <div class="sp-fld"><label>Remarks</label><textarea id="orRemarks" rows="2"></textarea></div>
    <div class="sp-note" id="orTotal"></div>
    <div class="sp-err" id="orErr"></div>
    <div class="sp-btns"><button type="button" class="sp-cancel sp-close">Cancel</button><button type="button" class="sp-go" id="orGo">Create Order</button></div>`);
  const q = s => c.querySelector(s);
  const total = () => {
    const qty = Number(q('#orQty').value) || 0, price = Number(q('#orPrice').value) || 0, tax = Number(q('#orTax').value) || 0, disc = Number(q('#orDisc').value) || 0;
    return Math.round((price * qty * (1 + tax / 100) - disc) * 100) / 100;
  };
  const paint = () => { q('#orTotal').textContent = `Order total: ${spMoney(total())}`; };
  ['#orQty', '#orPrice', '#orTax', '#orDisc'].forEach(s => q(s).addEventListener('input', paint));
  q('#orCust').addEventListener('change', () => { q('#orManual').style.display = q('#orCust').value === '__new__' ? 'block' : 'none'; });
  q('#orPay').addEventListener('change', () => {
    const m = q('#orPay').value;
    q('#orPayExtra').style.display = (m === 'Credit' || m === 'Partial') ? 'block' : 'none';
    q('#orPaidWrap').style.display = m === 'Partial' ? 'flex' : 'none';
  });
  paint();
  q('#orGo').addEventListener('click', async () => {
    const err = q('#orErr');
    err.textContent = '';
    const recipient = q('#orUser').value;
    const qty = Number(q('#orQty').value);
    const price = Number(q('#orPrice').value);
    const mode = q('#orPay').value;
    const custSel = q('#orCust').value;
    if (!recipient) { err.textContent = 'Select the sales_person.'; return; }
    if (!custSel) { err.textContent = 'Select the customer company.'; return; }
    if (custSel === '__new__' && !q('#orCName').value.trim()) { err.textContent = 'Enter the company name.'; return; }
    if (!Number.isInteger(qty) || qty < 1 || qty > spQty(p)) { err.textContent = `Quantity must be between 1 and ${spQty(p)}.`; return; }
    if (!(price >= 0) || q('#orPrice').value === '') { err.textContent = 'Enter the price per unit.'; return; }
    if (!mode) { err.textContent = 'Select the payment mode.'; return; }
    const details = {};
    if (mode === 'Credit' || mode === 'Partial') {
      details.credit_days = Number(q('#orDays').value) || 0;
      if (mode === 'Partial') details.paid_amount = Number(q('#orPaid').value) || 0;
    }
    const item = { ...partItem(p, qty, []), price, tax_rate: Number(q('#orTax').value) || 0 };
    const btn = q('#orGo');
    btn.disabled = true;
    btn.textContent = 'Saving...';
    try {
      await postJson('/service_parts/order', {
        recipient, items: [item], payment_mode: mode, payment_details: details, discount: Number(q('#orDisc').value) || 0,
        remarks: q('#orRemarks').value.trim(),
        customer_id: custSel === '__new__' ? '' : custSel,
        customer: custSel === '__new__' ? { company_name: q('#orCName').value.trim(), company_address: q('#orCAddr').value.trim(), gst_number: q('#orCGst').value.trim() } : {}
      });
      closeModal();
      showResponseModal('Order created', `${p.product_name} x${qty} ordered for ${recipient}.`, true);
      await Promise.all([loadParts(), loadActivity()]);
    } catch (e) {
      err.textContent = e.message;
      btn.disabled = false;
      btn.textContent = 'Create Order';
    }
  });
}

function openTransfer(p) {
  const kind = spIsAcc(p) ? 'Accessories' : 'Service Parts';
  const c = openModal(`${modalHead('Stock Transfer to ABM', p)}
    <div class="sp-fld"><label>Quantity to transfer * (available: ${spQty(p)})</label>
      <input id="trQty" type="number" min="1" max="${spQty(p)}" value="${spQty(p)}"></div>
    <div class="sp-note" id="trNote"></div>
    <div class="sp-fld"><label>Remarks (optional)</label><textarea id="trRemarks" rows="2"></textarea></div>
    <div class="sp-err" id="trErr"></div>
    <div class="sp-btns"><button type="button" class="sp-cancel sp-close">Cancel</button><button type="button" class="sp-go" id="trGo">Transfer</button></div>`);
  const q = s => c.querySelector(s);
  const paint = () => {
    const n = Number(q('#trQty').value) || 0;
    const rest = spQty(p) - n;
    q('#trNote').innerHTML = `<strong>${n}</strong> unit${n === 1 ? '' : 's'} will move out of ${kind} and become <strong>Spare Parts</strong>. ${rest > 0 ? `<strong>${rest}</strong> will stay in ${kind}.` : 'This whole stock entry will move.'}`;
  };
  q('#trQty').addEventListener('input', paint);
  paint();
  const btn = q('#trGo');
  btn.addEventListener('click', async () => {
    const qty = Number(q('#trQty').value);
    if (!Number.isInteger(qty) || qty < 1 || qty > spQty(p)) { q('#trErr').textContent = `Quantity must be between 1 and ${spQty(p)}.`; return; }
    btn.disabled = true;
    btn.textContent = 'Transferring...';
    try {
      await postJson('/service_parts/transfer_to_abm', { lot_id: p._id, quantity: qty, remarks: q('#trRemarks').value.trim() });
      closeModal();
      showResponseModal('Transferred', `${p.product_name} x${qty} is now a spare part.`, true);
      await Promise.all([loadParts(), loadActivity()]);
    } catch (e) {
      q('#trErr').textContent = e.message;
      btn.disabled = false;
      btn.textContent = 'Transfer';
    }
  });
}

async function openHistory() {
  const c = openModal(`${modalHead('ABM Transfer History')}<div class="sp-note" id="hsBody">Loading...</div>`);
  try {
    const res = await apiFetch('/service_parts/transfers');
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || 'could not load history');
    const rows = data.dataset || [];
    const typeLabel = t => (t === 'accessories' ? 'Accessories' : t === 'service_parts' ? 'Service Parts' : 'Spare Parts');
    c.querySelector('#hsBody').outerHTML = rows.length
      ? `<div style="overflow-x:auto;margin-top:10px;"><table style="width:100%;border-collapse:collapse;font-size:13px;">
          <thead><tr style="text-align:left;color:#64748b;"><th style="padding:8px;">Part</th><th style="padding:8px;">From</th><th style="padding:8px;">Qty</th><th style="padding:8px;">By</th><th style="padding:8px;">On</th></tr></thead>
          <tbody>${rows.map(r => `<tr style="border-top:1px solid #e2e8f0;"><td style="padding:8px;"><strong>${spEsc(r.product_name)}</strong>${r.remarks ? `<div style="color:#94a3b8;font-size:12px;">${spEsc(r.remarks)}</div>` : ''}</td>
            <td style="padding:8px;">${typeLabel(r.from_type)}</td><td style="padding:8px;">${spEsc(r.quantity)}</td><td style="padding:8px;">${spEsc(r.transferred_by)}</td><td style="padding:8px;">${r.transferred_at ? new Date(r.transferred_at).toLocaleString('en-GB') : '—'}</td></tr>`).join('')}</tbody></table></div>`
      : '<p style="color:#94a3b8;text-align:center;padding:20px;">No transfers yet.</p>';
    if (rows.length) {
      c.insertAdjacentHTML('beforeend', `<div class="sp-btns">${spExportBtn('hsExport')}</div>`);
      c.querySelector('#hsExport').addEventListener('click', () => spCsv(['Part', 'Belongs To', 'Model No', 'From', 'Qty', 'Remarks', 'Transferred By', 'Transferred On'],
        rows.map(r => [r.product_name, r.parent_product_name, r.model_no, typeLabel(r.from_type), r.quantity, r.remarks, r.transferred_by, r.transferred_at ? new Date(r.transferred_at).toLocaleString('en-GB') : '']), 'abm_transfer_history.csv'));
    }
  } catch (err) {
    if (err.message !== 'unauthorized' && err.message !== 'forbidden') c.querySelector('#hsBody').textContent = err.message;
  }
}

const spTh = h => `<th style="padding:8px;white-space:nowrap;">${h}</th>`;
const spTd = (v, extra) => `<td style="padding:8px;${extra || ''}">${v}</td>`;
const spTable = (heads, body) => `<div style="overflow-x:auto;margin-top:10px;"><table style="width:100%;border-collapse:collapse;font-size:13px;"><thead><tr style="text-align:left;color:#64748b;">${heads.map(spTh).join('')}</tr></thead><tbody>${body}</tbody></table></div>`;
const spTypeName = t => (t === 'accessories' ? 'Accessories' : 'Service Parts');
const spPlainDate = d => { if (!d) return ''; const x = new Date(d); return isNaN(x) ? String(d) : x.toLocaleDateString('en-GB'); };
const spBucket = (w, g) => String(w || '').slice(0, { year: 4, month: 7 }[g] || 10) || 'unknown';
const spUnitsOf = it => [...((it && it.serial_numbers) || []), ...((it && it.hologram_numbers) || [])];
const spSlug = s => String(s || 'export').replace(/[^\w-]+/g, '_');
const spExportBtn = (id, label) => `<button type="button" class="sp-go" id="${id}" style="padding:8px 12px;border:none;border-radius:8px;cursor:pointer;font-weight:600;"><i class="fa-solid fa-file-export"></i> ${label || 'Export'}</button>`;
const spCloseBtn = '<button type="button" class="sp-close" style="border:none;background:none;font-size:22px;cursor:pointer;">&times;</button>';

function spSave(blob, filename) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
}

function spCsv(header, rows, filename) {
  if (a4Intercept(header, rows, filename)) return;
  const q = v => { const t = String(v ?? ''); return /[",\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
  spSave(new Blob(['\ufeff' + [header, ...rows].map(r => r.map(q).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8;' }), filename);
}

function spExportDialog({ title, rows, statuses, dateOf, onConfirm, back }) {
  const c = openModal(`<div style="display:flex;justify-content:space-between;align-items:flex-start;"><h3>${spEsc(title)}</h3>${spCloseBtn}</div>
    <div class="sp-note">${rows.length} record(s) match the current search. The options below narrow it further.</div>
    ${statuses ? `<div class="sp-fld"><label>Status</label><select id="exSt"><option value="">All Statuses</option>${statuses.map(s => `<option value="${spEsc(s)}">${spEsc(s)}</option>`).join('')}</select></div>` : ''}
    <div class="sp-fld"><label>Date From</label><input type="date" id="exFrom"></div>
    <div class="sp-fld"><label>Date To</label><input type="date" id="exTo"></div>
    <div class="sp-err" id="exErr"></div>
    <div class="sp-btns"><button type="button" class="sp-cancel" id="exBack">Cancel</button>${spExportBtn('exGo')}</div>`, '420px');
  c.querySelector('#exBack').addEventListener('click', () => (back ? back() : closeModal()));
  c.querySelector('#exGo').addEventListener('click', () => {
    const st = statuses ? c.querySelector('#exSt').value : '';
    const from = c.querySelector('#exFrom').value;
    const to = c.querySelector('#exTo').value;
    const out = rows.filter(r => {
      if (st && r.status !== st) return false;
      if (from || to) {
        const d = dateOf(r) ? new Date(dateOf(r)) : null;
        if (!d || isNaN(d)) return false;
        if (from && d < new Date(from)) return false;
        if (to && d > new Date(to + 'T23:59:59')) return false;
      }
      return true;
    });
    if (!out.length) { c.querySelector('#exErr').textContent = 'Nothing to export for these filters.'; return; }
    closeModal();
    onConfirm(out);
  });
}

function spMatchSearch(p) {
  return !spState.search || [p.product_name, p.parent_product_name, p.model_no, p.supplier, p.lot_no].join(' ').toLowerCase().includes(spState.search);
}

function openMainExport() {
  const c = openModal(`<div style="display:flex;justify-content:space-between;align-items:flex-start;"><h3>Export Stock</h3>${spCloseBtn}</div>
    <div class="sp-fld"><label>Category</label><select id="mxCat"><option value="all">All</option><option value="service_parts">Service Parts</option><option value="accessories">Accessories</option></select></div>
    <div class="sp-fld"><label>Format</label><select id="mxFmt"><option value="detailed">Detailed sheet (with serial / hologram numbers)</option><option value="summary">Summary (CSV)</option></select></div>
    <div class="sp-fld"><label>Received Date From</label><input type="date" id="mxFrom"></div>
    <div class="sp-fld"><label>Received Date To</label><input type="date" id="mxTo"></div>
    <div class="sp-note">The search typed on this page is included.</div>
    <div class="sp-err" id="mxErr"></div>
    <div class="sp-btns"><button type="button" class="sp-cancel sp-close">Cancel</button>${spExportBtn('mxGo')}</div>`, '460px');
  c.querySelector('#mxGo').addEventListener('click', async () => {
    const cat = c.querySelector('#mxCat').value, fmt = c.querySelector('#mxFmt').value;
    const from = c.querySelector('#mxFrom').value, to = c.querySelector('#mxTo').value;
    const rows = spState.rows.filter(p => {
      if (cat !== 'all' && p.product_type !== cat) return false;
      if (!spMatchSearch(p)) return false;
      if (from || to) {
        const d = p.purchase_date ? new Date(p.purchase_date) : null;
        if (!d || isNaN(d)) return false;
        if (from && d < new Date(from)) return false;
        if (to && d > new Date(to + 'T23:59:59')) return false;
      }
      return true;
    });
    if (!rows.length) { c.querySelector('#mxErr').textContent = 'Nothing to export for these filters.'; return; }
    const btn = c.querySelector('#mxGo');
    btn.disabled = true;
    btn.textContent = 'Exporting...';
    const tag = cat === 'all' ? 'service_stock' : cat;
    if (fmt === 'summary') {
      spCsv(['Item', 'Belongs To', 'Model No', 'Product ID', 'Category', 'Part Type', 'Supplier', 'Lot No', 'Received Date', 'Warranty Until', 'Warranty Status', 'Price', 'Tax %', 'Quantity'],
        rows.map(p => [p.product_name, p.parent_product_name, p.model_no, (p.product_id || '').trim(), spTypeName(p.product_type), p.part_category, p.supplier, p.lot_no, spPlainDate(p.purchase_date), p.warranty_until, p.warranty_status, p.price, p.tax_rate, spQty(p)]),
        `${tag}_summary.csv`);
    } else {
      await spDetailedXls(rows, `${tag}_detailed`);
    }
    closeModal();
  });
}

async function spFetchDetail(p) {
  try {
    const params = new URLSearchParams({ product_id: p.product_id || '', model_no: p.model_no || '', product_type: p.product_type || '', lot_id: p._id || '' });
    const res = await apiFetch(`/inventory/detail?${params}`);
    if (!res.ok) return p;
    const data = await res.json();
    return { ...p, ...data.product };
  } catch (e) {
    return p;
  }
}

async function spDetailedXls(rows, fileBase) {
  const header = ['S.no', 'Product', 'Part / Model No', 'Type', 'Qty', 'Serial / Hologram Number'];
  const full = await Promise.all(rows.map(spFetchDetail));
  const key = v => String(v || '').trim().toLowerCase();
  const entries = [];
  full.forEach(p => {
    const acc = spIsAcc(p);
    const product = acc ? (p.product_name || '') : (p.parent_product_name || '');
    const second = acc ? (p.model_no || '') : (p.product_name || '');
    const type = spTypeName(p.product_type);
    const units = (acc ? (p.serial_numbers || []) : (p.hologram_numbers || (p.hologram_no ? [p.hologram_no] : []))).map(h => String(h ?? '').trim()).filter(Boolean);
    let e = entries.find(x => key(x.product) === key(product) && key(x.second) === key(second) && x.type === type);
    if (!e) { e = { product, second, type, qty: 0, units: [] }; entries.push(e); }
    e.qty += spQty(p);
    e.units.push(...units);
  });
  entries.sort((x, y) => key(x.product).localeCompare(key(y.product)) || key(x.second).localeCompare(key(y.second)));
  entries.forEach((e, i) => { e.sno = i + 1; });
  const span = {};
  entries.forEach(e => { span[key(e.product)] = (span[key(e.product)] || 0) + Math.max(1, e.units.length); });
  const flat = [];
  entries.forEach(e => (e.units.length ? e.units : ['']).forEach(u => flat.push([e.sno, e.product, e.second, e.type, e.qty, u])));
  if (a4Intercept(header, flat, `${fileBase}.xls`)) return;
  const border = 'border:1px solid #000;padding:4px 8px;';
  const th = header.map(h => `<th style="${border}background:#FFFF00;font-weight:bold;text-align:left;">${spEsc(h)}</th>`).join('');
  const shown = new Set();
  const body = entries.map(e => {
    const us = e.units.length ? e.units : [''];
    const first = !shown.has(key(e.product));
    shown.add(key(e.product));
    return us.map((u, i) => '<tr>' + (i === 0
      ? `<td rowspan="${us.length}" style="${border}vertical-align:top;">${e.sno}</td>` +
        (first ? `<td rowspan="${span[key(e.product)]}" style="${border}vertical-align:top;">${spEsc(e.product)}</td>` : '') +
        `<td rowspan="${us.length}" style="${border}vertical-align:top;">${spEsc(e.second)}</td>` +
        `<td rowspan="${us.length}" style="${border}vertical-align:top;">${spEsc(e.type)}</td>` +
        `<td rowspan="${us.length}" style="${border}vertical-align:top;">${e.qty}</td>`
      : '') + `<td style="${border}mso-number-format:'\\@';">${spEsc(u)}</td></tr>`).join('');
  }).join('');
  const html = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel"><head><meta charset="UTF-8"></head><body><table style="border-collapse:collapse;"><thead><tr>${th}</tr></thead><tbody>${body}</tbody></table></body></html>`;
  spSave(new Blob(['\ufeff', html], { type: 'application/vnd.ms-excel' }), `${fileBase}.xls`);
}

const spLabel = k => k.replace(/_/g, ' ').replace(/\b\w/g, m => m.toUpperCase());
const spMoneyKeys = ['subtotal', 'tax_total', 'discount', 'total_mrp', 'price', 'line_amount', 'line_tax', 'line_total'];
const spDateKeys = ['order_date', 'allotment_date', 'return_due_date', 'returned_on', 'dispatch_date'];

function spVal(k, v) {
  if (v === null || v === undefined || v === '') return '—';
  if (spMoneyKeys.includes(k)) return spMoney(v);
  if (spDateKeys.includes(k) || /_at$|_on$/.test(k)) { const x = new Date(v); return isNaN(x) ? spEsc(v) : x.toLocaleString('en-GB'); }
  if (Array.isArray(v)) return v.length ? v.map(x => `<span style="display:inline-block;background:#f1f5f9;border-radius:6px;padding:2px 8px;margin:2px;font-size:12px;">${spEsc(x)}</span>`).join('') : '—';
  if (typeof v === 'object') return spKv(v);
  return spEsc(v);
}

function spKv(obj) {
  const rows = Object.entries(obj || {}).filter(([, v]) => !(v && typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length));
  if (!rows.length) return '—';
  return `<table style="width:100%;border-collapse:collapse;font-size:13px;">${rows.map(([k, v]) => `<tr style="border-top:1px solid #f1f5f9;"><td style="padding:6px 8px;color:#64748b;width:38%;vertical-align:top;">${spLabel(k)}</td><td style="padding:6px 8px;word-break:break-word;">${spVal(k, v)}</td></tr>`).join('')}</table>`;
}

function spSection(title, obj) {
  if (!obj || (typeof obj === 'object' && !Object.keys(obj).length)) return '';
  return `<h4 style="margin:16px 0 4px;font-size:14px;">${title}</h4><div style="border:1px solid #e2e8f0;border-radius:10px;padding:4px;">${spKv(obj)}</div>`;
}

function spFlat(obj, section, prefix) {
  return Object.entries(obj || {}).flatMap(([k, v]) => {
    const label = prefix ? `${prefix} / ${spLabel(k)}` : spLabel(k);
    if (v && typeof v === 'object' && !Array.isArray(v)) return spFlat(v, section, label);
    return [[section, label, Array.isArray(v) ? v.join('; ') : (v ?? '')]];
  });
}

function openDetailModal({ title, sub, sections, file, back }) {
  const flat = sections.flatMap(([t, o]) => spFlat(o, t, ''));
  const c = openModal(`<div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:6px;">
      <div><h3>${spEsc(title)}</h3><p style="font-size:13px;color:#64748b;margin-top:2px;">${spEsc(sub)}</p></div>${spCloseBtn}</div>
    ${sections.map(([t, o]) => spSection(t, o)).join('')}
    <div class="sp-btns"><button type="button" class="sp-cancel" id="dtBack">Back</button>${spExportBtn('dtExport')}</div>`, '760px');
  c.querySelector('#dtBack').addEventListener('click', back);
  c.querySelector('#dtExport').addEventListener('click', () => spCsv(['Section', 'Field', 'Value'], flat, `${spSlug(file)}.csv`));
}

function activityStatus(r) {
  const color = r.active ? '#15803d' : '#d62828';
  return `<span style="color:${color};font-weight:600;">${spEsc(r.status || '—')}</span>`;
}

function actCsvRow(r, isOrder) {
  const d = r.detail || {}, it = d.item || {};
  const base = [r.ref, spPlainDate(r.date), r.product_name, r.parent_product_name || r.model_no || '', spTypeName(r.product_type), r.quantity, spUnitsOf(it).join('; '), r.party, r.customer];
  return isOrder
    ? [...base, d.payment_mode, r.status, r.price, it.line_total, d.total_mrp, d.reference]
    : [...base, r.status, spPlainDate(d.return_due_date), spPlainDate(d.returned_on), d.remarks];
}

function openActivity(kind) {
  const isOrder = kind === 'orders';
  const all = isOrder ? spState.orders : spState.demos;
  const c = openModal(`<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;"><h3>${isOrder ? 'Service Part Orders' : 'Service Part Demo Units'}</h3>
      <div style="display:flex;gap:8px;align-items:center;">${spExportBtn('acExport')}${spCloseBtn}</div></div>
    <input id="acSearch" placeholder="Search part, user, customer, ID..." style="width:100%;padding:9px 10px;border:1px solid #e2e8f0;border-radius:8px;font-size:13px;margin-top:8px;">
    <div id="acBody"></div>`, '960px');
  const current = () => {
    const term = c.querySelector('#acSearch').value.trim().toLowerCase();
    return all.filter(r => !term || [r.ref, r.product_name, r.parent_product_name, r.model_no, r.party, r.customer, r.status].join(' ').toLowerCase().includes(term));
  };
  const paint = () => {
    const rows = current();
    const heads = [isOrder ? 'Order ID' : 'Allocation ID', 'Date', 'Item', 'Type', 'Qty', isOrder ? 'Ordered For' : 'Given To', 'Customer'].concat(isOrder ? ['Price', 'Status'] : ['Status']);
    const body = rows.length ? rows.map((r, i) => `<tr data-i="${i}" style="border-top:1px solid #e2e8f0;cursor:pointer;">
      ${spTd(spEsc(r.ref))}${spTd(spDate(r.date))}
      ${spTd(`<strong>${spEsc(r.product_name)}</strong><div style="color:#94a3b8;font-size:12px;">${spEsc(r.parent_product_name || r.model_no || '')}</div>`)}
      ${spTd(spTypeName(r.product_type))}${spTd(spEsc(r.quantity))}${spTd(spEsc(r.party || '—'))}${spTd(spEsc(r.customer || '—'))}
      ${isOrder ? spTd(spMoney(r.price)) : ''}${spTd(activityStatus(r))}</tr>`).join('')
      : `<tr><td colspan="${heads.length}" style="text-align:center;color:#94a3b8;padding:24px;">Nothing found.</td></tr>`;
    c.querySelector('#acBody').innerHTML = spTable(heads, body);
    c.querySelectorAll('#acBody tr[data-i]').forEach(tr => {
      tr.addEventListener('mouseenter', () => { tr.style.background = '#f5f9ff'; });
      tr.addEventListener('mouseleave', () => { tr.style.background = ''; });
      tr.addEventListener('click', () => openActivityDetail(rows[Number(tr.dataset.i)], kind));
    });
  };
  c.querySelector('#acSearch').addEventListener('input', paint);
  c.querySelector('#acExport').addEventListener('click', () => spExportDialog({
    title: isOrder ? 'Export Orders' : 'Export Demo Units', rows: current(), dateOf: r => r.date,
    statuses: isOrder ? ['placed', 'processing', 'dispatched', 'delivered', 'cancelled', 'returned'] : ['with user', 'returned'],
    back: () => openActivity(kind),
    onConfirm: out => spCsv(isOrder
      ? ['Order ID', 'Order Date', 'Item', 'Belongs To / Model', 'Type', 'Qty', 'Serial / Hologram Numbers', 'Ordered For', 'Company', 'Payment Mode', 'Status', 'Price', 'Line Total', 'Order Total', 'Reference']
      : ['Allocation ID', 'Allotment Date', 'Item', 'Belongs To / Model', 'Type', 'Qty', 'Serial / Hologram Numbers', 'Given To', 'Company', 'Status', 'Return Due', 'Returned On', 'Remarks'],
      out.map(r => actCsvRow(r, isOrder)), isOrder ? 'service_orders.csv' : 'service_demo_units.csv')
  }));
  paint();
}

function openActivityDetail(r, kind, back) {
  const d = r.detail || {};
  const isOrder = kind === 'orders';
  const { item, customer, creator, sales_person, dispatch, ...main } = d;
  openDetailModal({
    title: isOrder ? 'Order Details' : 'Demo Unit Details',
    sub: `${r.product_name} — ${r.quantity} unit(s)`,
    sections: [[isOrder ? 'Order' : 'Allocation', main], ['Item', item], ['Customer', customer], isOrder ? ['Created By', creator] : ['Sales Person', sales_person], ['Dispatch', dispatch]],
    file: `${isOrder ? 'order' : 'demo'}_${r.ref}_${r.product_name}`,
    back: back || (() => openActivity(kind))
  });
}

async function spLoadMovements() {
  await loadActivity();
  let tr = [];
  try {
    const res = await apiFetch('/service_parts/transfers');
    if (res.ok) tr = (await res.json()).dataset || [];
  } catch (e) {
    tr = [];
  }
  const base = (r, kind) => ({ kind, ref: r.ref, date: r.date, product_name: r.product_name, parent_product_name: r.parent_product_name || '', product_type: r.product_type, quantity: Number(r.quantity) || 0, to: r.party || '', customer: r.customer || '', status: r.status, active: r.active, src: r });
  return [
    ...spState.orders.map(r => base(r, 'Order')),
    ...spState.demos.map(r => base(r, 'Demo')),
    ...tr.map(t => ({ kind: 'ABM', ref: t.transfer_id, date: t.transferred_at, product_name: t.product_name, parent_product_name: t.parent_product_name || '', product_type: t.from_type, quantity: Number(t.quantity) || 0, to: 'ABM Spare Parts', customer: '', status: 'transferred', active: true, src: t }))
  ].sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
}

function openMoveDetail(m, back) {
  if (m.kind === 'Order') return openActivityDetail(m.src, 'orders', back);
  if (m.kind === 'Demo') return openActivityDetail(m.src, 'demos', back);
  return openDetailModal({ title: 'ABM Transfer', sub: `${m.product_name} — ${m.quantity} unit(s)`, sections: [['Transfer', m.src]], file: `abm_transfer_${m.ref}`, back });
}

const spKindColor = { Order: ['#dcfce7', '#15803d'], Demo: ['#eef3fb', '#1665ff'], ABM: ['#fff4e0', '#b45309'] };

function spMoveTable(box, moves, back) {
  const body = moves.length ? moves.map((m, i) => `<tr data-m="${i}" style="border-top:1px solid #e2e8f0;cursor:pointer;${m.active ? '' : 'opacity:.55;'}">
    ${spTd(`<span style="background:${spKindColor[m.kind][0]};color:${spKindColor[m.kind][1]};border-radius:6px;padding:2px 8px;font-weight:600;font-size:12px;">${m.kind}</span>`)}
    ${spTd(spDate(m.date))}${spTd(`<strong>${spEsc(m.product_name)}</strong><div style="color:#94a3b8;font-size:12px;">${spEsc(m.parent_product_name)}</div>`)}
    ${spTd(spEsc(m.quantity))}${spTd(spEsc(m.to || '—'))}${spTd(spEsc(m.customer || '—'))}${spTd(activityStatus(m))}${spTd(spEsc(m.ref))}</tr>`).join('')
    : '<tr><td colspan="8" style="text-align:center;color:#94a3b8;padding:20px;">No movement for this selection.</td></tr>';
  box.innerHTML = spTable(['Type', 'Date', 'Item', 'Qty', 'Given / Sold To', 'Customer', 'Status', 'Reference'], body);
  box.querySelectorAll('tr[data-m]').forEach(tr => {
    tr.addEventListener('mouseenter', () => { tr.style.background = '#f5f9ff'; });
    tr.addEventListener('mouseleave', () => { tr.style.background = ''; });
    tr.addEventListener('click', () => openMoveDetail(moves[Number(tr.dataset.m)], back));
  });
}

const spMoveHead = ['Item', 'Belongs To', 'Type', 'Movement', 'Reference', 'Date', 'Qty', 'Given / Sold To', 'Customer', 'Status', 'Counted In Totals'];
const spMoveRow = m => [m.product_name, m.parent_product_name, spTypeName(m.product_type), m.kind, m.ref, spPlainDate(m.date), m.quantity, m.to, m.customer, m.status, m.active ? 'Yes' : 'No'];

async function openItemHistory(item, group) {
  const c = openModal('<div class="sp-note">Loading...</div>', '1000px');
  const same = x => x.product_name === item.product_name && (x.parent_product_name || '') === (item.parent_product_name || '') && x.product_type === item.product_type;
  const moves = (await spLoadMovements()).filter(same);
  const lots = spState.rows.filter(same);
  const back = () => openInventoryHistory(group);
  const again = () => openItemHistory(item, group);
  const box = (label, v) => `<div style="flex:1;min-width:110px;border:1px solid #e2e8f0;border-radius:10px;padding:10px;"><div style="font-size:12px;color:#64748b;">${label}</div><div style="font-size:20px;font-weight:700;">${v}</div></div>`;
  const lotBody = lots.length ? lots.map(p => `<tr style="border-top:1px solid #e2e8f0;">${spTd(spEsc(p.lot_no || '—'))}${spTd(spEsc(p.supplier || '—'))}${spTd(spDate(p.purchase_date))}${spTd(spQty(p))}${spTd(p.price === '' || p.price == null ? '—' : spMoney(p.price))}${spTd(spEsc(p.tax_rate ?? '—'))}${spTd(p.warranty_until ? `${spDate(p.warranty_until)} (${spEsc(p.warranty_status || '')})` : '—')}${spTd(spEsc(p.part_category || '—'))}</tr>`).join('')
    : '<tr><td colspan="8" style="text-align:center;color:#94a3b8;padding:16px;">No stock left in inventory.</td></tr>';
  c.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;">
      <div><h3>${spEsc(item.product_name)}</h3><p style="font-size:13px;color:#64748b;margin-top:2px;">${spTypeName(item.product_type)}${item.parent_product_name ? ' · Belongs to: ' + spEsc(item.parent_product_name) : ''}</p></div>
      <div style="display:flex;gap:8px;align-items:center;">${spExportBtn('ihiExport')}${spCloseBtn}</div></div>
    <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:12px;">${box('Started With', item.started)}${box('Orders', item.orders)}${box('Demo', item.demos)}${box('To ABM', item.abm)}${box('Current', item.current)}</div>
    <h4 style="margin-top:18px;">Current stock entries</h4>${spTable(['Lot No', 'Supplier', 'Received', 'Qty', 'Price', 'Tax %', 'Warranty', 'Part Type'], lotBody)}
    <h4 style="margin-top:18px;">Where it went</h4><div id="ihiMoves"></div>
    <div class="sp-btns"><button type="button" class="sp-cancel" id="ihiBack">Back</button></div>`;
  c.querySelectorAll('.sp-close').forEach(b => b.addEventListener('click', closeModal));
  c.querySelector('#ihiBack').addEventListener('click', back);
  c.querySelector('#ihiExport').addEventListener('click', () => spCsv(spMoveHead, moves.map(spMoveRow), `history_${spSlug(item.product_name)}.csv`));
  spMoveTable(c.querySelector('#ihiMoves'), moves, again);
}

async function openPeriodHistory(row, group) {
  const c = openModal('<div class="sp-note">Loading...</div>', '1000px');
  const moves = (await spLoadMovements()).filter(m => spBucket(m.date, group) === row.period);
  const back = () => openInventoryHistory(group);
  const again = () => openPeriodHistory(row, group);
  const box = (label, v) => `<div style="flex:1;min-width:110px;border:1px solid #e2e8f0;border-radius:10px;padding:10px;"><div style="font-size:12px;color:#64748b;">${label}</div><div style="font-size:20px;font-weight:700;">${v}</div></div>`;
  c.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;"><h3>Movements — ${spEsc(row.period)}</h3>
      <div style="display:flex;gap:8px;align-items:center;">${spExportBtn('ihpExport')}${spCloseBtn}</div></div>
    <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:12px;">${box('Started With', row.opening)}${box('Orders', row.orders)}${box('Demo', row.demos)}${box('To ABM', row.abm)}${box('Left', row.closing)}</div>
    <div id="ihpMoves"></div><div class="sp-btns"><button type="button" class="sp-cancel" id="ihpBack">Back</button></div>`;
  c.querySelectorAll('.sp-close').forEach(b => b.addEventListener('click', closeModal));
  c.querySelector('#ihpBack').addEventListener('click', back);
  c.querySelector('#ihpExport').addEventListener('click', () => spCsv(spMoveHead, moves.map(spMoveRow), `history_${spSlug(row.period)}.csv`));
  spMoveTable(c.querySelector('#ihpMoves'), moves, again);
}

async function openInventoryHistory(group) {
  const g = group || 'month';
  const c = openModal(`<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;"><h3>Inventory History</h3>${spCloseBtn}</div>
    <div style="display:flex;gap:8px;align-items:center;margin-top:8px;flex-wrap:wrap;">
      <label style="font-size:13px;color:#64748b;">View by</label>
      <select id="ihGroup" style="padding:8px 10px;border:1px solid #e2e8f0;border-radius:8px;font-size:13px;">
        <option value="day">Day</option><option value="month">Month</option><option value="year">Year</option></select>
      ${spExportBtn('ihExpP', 'Periods')}${spExportBtn('ihExpI', 'Items')}${spExportBtn('ihExpM', 'All Movements')}
      <span id="ihNow" style="margin-left:auto;font-size:13px;font-weight:600;"></span>
    </div>
    <div style="font-size:12px;color:#64748b;margin-top:6px;">Click any row to see where the stock went.</div>
    <div id="ihBody"><div class="sp-note">Loading...</div></div>`, '1000px');
  c.querySelector('#ihGroup').value = g;
  const box = c.querySelector('#ihBody');
  let data = null;
  const load = async () => {
    box.innerHTML = '<div class="sp-note">Loading...</div>';
    try {
      const res = await apiFetch(`/service_parts/history?group=${c.querySelector('#ihGroup').value}`);
      data = await res.json();
      if (!res.ok) throw new Error(data.detail || 'could not load history');
      c.querySelector('#ihNow').textContent = `Current inventory: ${data.current_total} units`;
      const periods = data.periods.length
        ? data.periods.map((r, i) => `<tr data-p="${i}" style="border-top:1px solid #e2e8f0;cursor:pointer;">${spTd(`<strong>${spEsc(r.period)}</strong>`)}${spTd(r.opening)}${spTd(r.orders)}${spTd(r.demos)}${spTd(r.abm)}${spTd(`<strong>${r.total_out}</strong>`)}${spTd(r.closing)}</tr>`).join('')
        : '<tr><td colspan="7" style="text-align:center;color:#94a3b8;padding:20px;">No movement yet.</td></tr>';
      const prods = data.products.length
        ? data.products.map((r, i) => `<tr data-k="${i}" style="border-top:1px solid #e2e8f0;cursor:pointer;">
            ${spTd(`<strong>${spEsc(r.product_name)}</strong><div style="color:#94a3b8;font-size:12px;">${spEsc(r.parent_product_name || '')}</div>`)}
            ${spTd(spTypeName(r.product_type))}${spTd(r.started)}${spTd(r.orders)}${spTd(r.demos)}${spTd(r.abm)}${spTd(`<span class="stock ${spStockClass(r.current)}">${r.current}</span>`)}</tr>`).join('')
        : '<tr><td colspan="7" style="text-align:center;color:#94a3b8;padding:20px;">No items.</td></tr>';
      box.innerHTML = `<h4 style="margin-top:16px;">By period</h4>${spTable(['Period', 'Started With', 'Orders', 'Demo', 'To ABM', 'Total Out', 'Left'], periods)}
        <h4 style="margin-top:18px;">By item (all time)</h4>${spTable(['Item', 'Type', 'Started With', 'Orders', 'Demo', 'To ABM', 'Current'], prods)}`;
      box.querySelectorAll('tr[data-p],tr[data-k]').forEach(tr => {
        tr.addEventListener('mouseenter', () => { tr.style.background = '#f5f9ff'; });
        tr.addEventListener('mouseleave', () => { tr.style.background = ''; });
        tr.addEventListener('click', () => (tr.dataset.p !== undefined
          ? openPeriodHistory(data.periods[Number(tr.dataset.p)], data.group)
          : openItemHistory(data.products[Number(tr.dataset.k)], data.group)));
      });
    } catch (err) {
      if (err.message !== 'unauthorized' && err.message !== 'forbidden') box.innerHTML = `<div class="sp-note" style="color:#d62828;">${spEsc(err.message)}</div>`;
    }
  };
  c.querySelector('#ihGroup').addEventListener('change', load);
  c.querySelector('#ihExpP').addEventListener('click', () => data && spCsv(['Period', 'Started With', 'Orders', 'Demo', 'To ABM', 'Total Out', 'Left'], data.periods.map(r => [r.period, r.opening, r.orders, r.demos, r.abm, r.total_out, r.closing]), `inventory_history_by_${data.group}.csv`));
  c.querySelector('#ihExpI').addEventListener('click', () => data && spCsv(['Item', 'Belongs To', 'Type', 'Started With', 'Orders', 'Demo', 'To ABM', 'Current'], data.products.map(r => [r.product_name, r.parent_product_name, spTypeName(r.product_type), r.started, r.orders, r.demos, r.abm, r.current]), 'inventory_history_by_item.csv'));
  c.querySelector('#ihExpM').addEventListener('click', async () => spCsv(spMoveHead, (await spLoadMovements()).map(spMoveRow), 'inventory_history_all_movements.csv'));
  load();
}

// Add / edit / delete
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

// every record for one part, newest first
async function openPartHistory(lots, receipts) {
  const p = lots[0];
  const c = openModal('<div class="sp-note">Loading history...</div>', '1000px');
  const same = x => x.product_name === p.product_name && (x.parent_product_name || '') === (p.parent_product_name || '') && x.product_type === p.product_type;
  const moves = (await spLoadMovements()).filter(same);
  let usage = [], failed = false;
  try {
    const res = await apiFetch(`/service_parts/part_usage?${new URLSearchParams({ name: p.product_name, parent: p.parent_product_name || '' })}`);
    if (res.ok) usage = (await res.json()).dataset || [];
    else failed = true;
  } catch (e) {
    failed = true;
  }
  const listed = new Set(moves.map(m => String(m.ref)));
  const events = [
    ...receipts.map(r => ({ kind: 'Received', date: r.day === 'unknown' ? '' : r.day, qty: r.received ?? '—', to: r.supplier || '', ref: r.invoice || '', status: `${r.left} in stock`,
      detail: { company: r.supplier, invoice_no: r.invoice, price: r.price, tax_rate: r.tax, lot_no: r.lotNo, numbers: r.units } })),
    ...moves.map(m => ({ kind: m.kind === 'ABM' ? 'ABM transfer' : m.kind, date: m.date, qty: m.quantity, to: m.customer ? `${m.to} (${m.customer})` : m.to, ref: m.ref, status: m.status, move: m })),
    // a demo that came back gets its own line
    ...moves.filter(m => m.kind === 'Demo' && m.src.detail && m.src.detail.returned_on).map(m => ({ kind: 'Demo returned', date: m.src.detail.returned_on, qty: m.quantity, to: m.to, ref: m.ref, status: 'returned', move: m })),
    ...usage.filter(u => u.kind !== 'Allocation' || !listed.has(String(u.ref)))
      .map(u => ({ kind: u.kind, date: u.date, qty: u.quantity, to: u.to || '', ref: u.ref, status: u.status, detail: u.detail }))
  ].sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));

  const show = () => {
    c.style.width = '1000px';
    c.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;">
        <div><h3>History: ${spEsc(p.product_name)}</h3><p style="font-size:13px;color:#64748b;">${spEsc(p.parent_product_name || p.model_no || '')}</p></div>
        <div style="display:flex;gap:8px;align-items:center;">${spExportBtn('phExport')}${spCloseBtn}</div></div>
      ${failed ? '<div class="sp-note" style="color:#d62828;">Service, allocation and damaged records could not be loaded. Check that the new app.py is running.</div>' : ''}
      <div class="sp-fld"><label>Show</label><select id="phKind"><option value="">Everything (${events.length})</option>${[...new Set(events.map(e => e.kind))].map(k => `<option>${k}</option>`).join('')}</select></div>
      <div id="phBody"></div>`;
    const current = () => events.filter(e => !c.querySelector('#phKind').value || e.kind === c.querySelector('#phKind').value);
    const paint = () => {
      const rows = current();
      const body = rows.length ? rows.map((e, i) => `<tr data-i="${i}" style="border-top:1px solid #e2e8f0;cursor:pointer;">${spTd(spDate(e.date))}${spTd(`<strong>${e.kind}</strong>`)}${spTd(spEsc(e.qty))}${spTd(spEsc(e.to || '—'))}${spTd(spEsc(e.ref || '—'))}${spTd(spEsc(e.status || '—'))}</tr>`).join('')
        : '<tr><td colspan="6" style="text-align:center;padding:20px;">No history yet.</td></tr>';
      c.querySelector('#phBody').innerHTML = spTable(['Date', 'What happened', 'Qty', 'From / to', 'Reference / invoice', 'Status'], body);
      c.querySelectorAll('#phBody tr[data-i]').forEach(tr => tr.addEventListener('click', () => {
        const e = rows[Number(tr.dataset.i)];
        if (e.move) openMoveDetail(e.move, show);
        else openDetailModal({ title: e.kind, sub: p.product_name, sections: [['Details', e.detail]], file: `${spSlug(e.kind)}_${spSlug(p.product_name)}`, back: show });
      }));
    };
    c.querySelectorAll('.sp-close').forEach(x => x.addEventListener('click', closeModal));
    c.querySelector('#phKind').addEventListener('change', paint);
    c.querySelector('#phExport').addEventListener('click', () => spCsv(['Date', 'What happened', 'Qty', 'From / To', 'Reference / Invoice', 'Status'],
      current().map(e => [spPlainDate(e.date), e.kind, e.qty, e.to, e.ref, e.status]), `history_${spSlug(p.product_name)}.csv`));
    paint();
  };
  show();
}