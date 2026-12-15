(function () { if (typeof A4Print === 'undefined' && !document.getElementById('a4printjs')) { const s = document.createElement('script'); s.id = 'a4printjs'; s.src = 'print_a4.js'; document.head.appendChild(s); } })();
function a4Ready(cb, n) { n = n || 0; if (typeof A4Print !== 'undefined') return cb(); if (n < 50) setTimeout(() => a4Ready(cb, n + 1), 200); }
function a4Intercept(head, rows, name) { return typeof A4Print !== 'undefined' && A4Print.intercept(head, rows, name); }
function a4WizardPrint(modal, title) { if (typeof A4Print !== 'undefined') A4Print.wizardPrint(modal, title); }
function a4Twin(btn, title) { if (btn) a4Ready(() => A4Print.attachTwin(btn, title)); }
let shipments = [];               // list rendered in the table
let shipmentDraft = null;         // wizard state while the modal is open
let shipmentStep = 1;             // 1 = company info, 2 = products, 3 = parts
let editingShipmentId = null;     // set when "Mark Received" targets a row
let deletingShipmentId = null;

const SHIPMENT_MODAL = () => document.querySelector('#shipmentModal .modal-content');

function newId() {
  return 'SH-' + Math.random().toString(36).slice(2, 8).toUpperCase();
}

function todayStr() {
  return new Date().toISOString().slice(0, 10);
}

function money(n) {
  const v = Number(n) || 0;
  return '₹' + v.toLocaleString('en-IN');
}

const PART_STATUS_LABELS = {
  assembly: 'Assembly',
  purchase: 'Purchase',
  warranty: 'Warranty',
};
function partStatusLabel(status) {
  return PART_STATUS_LABELS[status] || PART_STATUS_LABELS.assembly;
}

const CURRENCIES = { INR: '₹', USD: '$', EUR: '€', GBP: '£', CNY: 'CN¥', JPY: 'JP¥', AED: 'AED ', SGD: 'S$' };
let companyList = [];

function esc(v) {
  return String(v ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function curMoney(n, cur) {
  return (CURRENCIES[cur] || cur + ' ') + (Number(n) || 0).toLocaleString('en-IN');
}
function draftTotal(s) {
  return (s.products || []).reduce((t, p) => t + (Number(p.price) || 0) * (Number(p.quantity) || 0), 0);
}
const PAYMENT_LABELS = { paid: 'Paid', partial: 'Partial (part now, rest on credit)', credit: 'Credit' };
function addDays(dateStr, days) {
  const d = new Date(dateStr || todayStr());
  if (isNaN(d)) return '';
  d.setDate(d.getDate() + (Number(days) || 0));
  return d.toISOString().slice(0, 10);
}
function paymentSummaryHtml(s) {
  const total = draftTotal(s);
  const mode = s.paymentMode || 'paid';
  if (mode === 'paid') return '<div class="detail"><small>Payment</small><p>Paid in full</p></div>';
  const paid = mode === 'partial' ? (Number(s.paidAmount) || 0) : 0;
  const due = s.dueDate || addDays(s.dispatchDate, s.creditDays);
  return `
    <div class="detail"><small>Payment</small><p>${mode === 'partial' ? 'Partial — part paid, rest on credit' : 'Credit'}</p></div>
    <div class="detail"><small>Paid now</small><p>${curMoney(paid, s.currency)}</p></div>
    <div class="detail"><small>On credit (balance)</small><p>${curMoney(Math.max(total - paid, 0), s.currency)}</p></div>
    <div class="detail"><small>Credit time</small><p>${s.creditDays} day(s) — due ${due || '—'}<br><small style="color:#94a3b8;">Later payments are tracked in Users → Companies.</small></p></div>`;
}
async function loadCompanyList() {
  try {
    const r = await apiFetch('/customer/company_list');
    if (r.ok) companyList = (await r.json()).dataset || [];
  } catch (e) { companyList = []; }
}

function fromServerShape(s) {
  return {
    id: s.shipment_id || s.id,
    companyName: s.company_name,
    companyAddress: s.company_address,
    invoiceNo: s.invoice_no || '',
    customerId: s.customer_id || '',
    paymentMode: s.payment_mode || 'paid',
    paidAmount: Number(s.paid_amount) || 0,
    creditDays: Number(s.credit_days) || 0,
    dueDate: s.due_date || '',
    currency: s.currency || 'INR',
    exchangeRate: Number(s.exchange_rate) || 1,
    totalInr: s.total_inr,
    dispatchDate: s.dispatch_date,
    receivedDate: s.received_date || '',
    createdAt: s.created_at,
    packing: s.packing || {},
    products: (s.products || []).map(p => ({
      name: p.product_name,
      quantity: p.quantity,
      price: p.price,
      warranty: p.warranty || '',
      parts: (p.parts || []).map(part => ({ name: part.part_name, quantity: part.quantity, status: part.status || 'assembly', price: part.price || 0 })),
    })),
  };
}

function toServerShape(s) {
  return {
    company_name: s.companyName,
    company_address: s.companyAddress,
    invoice_no: s.invoiceNo || '',
    customer_id: s.customerId || '',
    gst_number: s.gstNumber || '',
    contractor_person: s.contactPerson || '',
    contractor_number: s.contactNumber || '',
    contractor_email: s.contactEmail || '',
    payment_mode: s.paymentMode || 'paid',
    paid_amount: s.paymentMode === 'partial' ? (Number(s.paidAmount) || 0) : 0,
    credit_days: s.paymentMode === 'paid' ? 0 : (Number(s.creditDays) || 0),
    currency: s.currency || 'INR',
    exchange_rate: Number(s.exchangeRate) || 1,
    dispatch_date: s.dispatchDate,
    received_date: s.receivedDate || '',
    packing: s.packing || {},
    products: (s.products || []).map(p => ({
      product_name: p.name,
      quantity: Number(p.quantity) || 0,
      price: Number(p.price) || 0,
      warranty: p.warranty || '',
      parts: (p.parts || []).map(part => ({ part_name: part.name, quantity: Number(part.quantity) || 0, status: part.status || 'assembly', price: Number(part.price) || 0 })),
    })),
  };
}

async function loadShipments() {
  try {
    const res = await apiFetch('/shipment/');
    if (res.ok) {
      const data = await res.json();
      shipments = (data.dataset || []).map(fromServerShape);
    }
  } catch (err) {
    console.warn('shipment: using local data, server list unavailable', err.message);
  }
  renderCards();
  renderTable();
}

function shipmentStatus(s) {
  return s.receivedDate ? 'received' : 'pending';
}

function currentFYRange() {
  const now = new Date();
  const y = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
  return { start: new Date(y, 3, 1), end: new Date(y + 1, 2, 31, 23, 59, 59) };
}

function renderCards() {
  const now = new Date();
  const thisMonth = shipments.filter(s => {
    const d = new Date(s.createdAt || s.dispatchDate);
    return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
  }).length;

  const today = shipments.filter(s => (s.createdAt || '').slice(0, 10) === todayStr()).length;
  const received = shipments.filter(s => shipmentStatus(s) === 'received').length;
  const pending = shipments.filter(s => shipmentStatus(s) === 'pending').length;
  const fyRange = currentFYRange();
  const fy = shipments.filter(s => {
    const d = new Date(s.createdAt || s.dispatchDate);
    return d >= fyRange.start && d <= fyRange.end;
  }).length;

  document.getElementById('cardThisMonth').textContent = thisMonth;
  document.getElementById('cardToday').textContent = today;
  document.getElementById('cardReceived').textContent = received;
  document.getElementById('cardPending').textContent = pending;
  document.getElementById('cardFY').textContent = fy;
}

const shipCV = { title: '', base: [], f: {} };

function shipEnsureStyles() {
  if (document.getElementById('shipCvStyles')) return;
  const st = document.createElement('style');
  st.id = 'shipCvStyles';
  st.textContent = `
    #shipmentCardDetailModal{z-index:999}
    #viewShipmentModal{z-index:1100 !important}
    .sh-head{display:flex;justify-content:space-between;align-items:center;margin-bottom:12px}
    .sh-head h3{margin:0}
    .sh-bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:12px}
    .sh-bar select,.sh-bar input{padding:7px 9px;border:1px solid #e2e8f0;border-radius:8px;font-size:12.5px;background:#fff;min-width:0}
    .sh-bar input[type=text]{flex:1;min-width:150px}
    .sh-btn{padding:8px 12px;border:none;border-radius:8px;cursor:pointer;font-size:12.5px;font-weight:600}
    .sh-btn.exp{background:#1665ff;color:#fff}
    .sh-btn.rst{background:#eef1f6;color:#334155}
    .sh-count{font-size:12px;color:#64748b;margin:0 0 8px}
    .sh-wrap{overflow:auto;max-height:58vh;border:1px solid #eef1f6;border-radius:10px}
    .sh-tbl{width:100%;font-size:12.5px;border-collapse:collapse;min-width:900px}
    .sh-tbl th{position:sticky;top:0;background:#f1f5f9 !important;color:#334155 !important;text-align:left;padding:8px 8px;border-bottom:1px solid #e2e8f0;white-space:nowrap}
    .sh-tbl td{color:#1e293b;padding:8px;border-bottom:1px solid #f1f5f9;vertical-align:top}
    .sh-tbl tbody tr{cursor:pointer}
    .sh-tbl tbody tr:hover{background:#f8fbff}
    .sh-sub{display:block;font-size:11px;color:#64748b;margin-top:1px}
    .sh-line{margin-bottom:6px}
    .sh-line:last-child{margin-bottom:0}
    .sh-chip{display:inline-block;font-size:10.5px;padding:1px 7px;border-radius:99px;background:#eef2ff;color:#3730a3;margin-left:4px}
    .sh-chip.purchase{background:#fff7ed;color:#9a3412}
    .sh-chip.warranty{background:#ecfdf5;color:#065f46}
    .sh-pill{padding:2px 9px;border-radius:99px;font-size:11.5px;font-weight:600}
    .sh-pill.received{background:#dcfce7;color:#166534}
    .sh-pill.pending{background:#fef3c7;color:#92400e}
  `;
  document.head.appendChild(st);
}

function shipFmtDate(d) {
  if (!d) return '-';
  const x = new Date(d);
  return isNaN(x) ? String(d) : x.toLocaleDateString('en-GB');
}
function shipTotalInr(s) {
  return Number(s.totalInr) || Math.round(draftTotal(s) * (Number(s.exchangeRate) || 1) * 100) / 100;
}
function shipPaymentText(s) {
  const m = s.paymentMode || 'paid';
  if (m === 'paid') return 'Paid';
  if (m === 'partial') return 'Partial';
  return 'Credit';
}
function shipPartsOf(s) {
  const out = [];
  (s.products || []).forEach(p => (p.parts || []).forEach(pt =>
    out.push({ product: p.name, name: pt.name, qty: pt.quantity, status: pt.status || 'assembly' })));
  return out;
}

function shipFiltered() {
  const f = shipCV.f;
  const q = (f.q || '').toLowerCase();
  return shipCV.base.filter(s => {
    if (f.status && shipmentStatus(s) !== f.status) return false;
    if (f.payment && (s.paymentMode || 'paid') !== f.payment) return false;
    if (f.currency && (s.currency || 'INR') !== f.currency) return false;
    if (f.company && s.companyName !== f.company) return false;
    if (f.partStatus && !shipPartsOf(s).some(p => p.status === f.partStatus)) return false;
    if (f.from && (s.dispatchDate || '') < f.from) return false;
    if (f.to && (s.dispatchDate || '') > f.to) return false;
    if (q) {
      const hay = [s.id, s.companyName, s.companyAddress,
      ...(s.products || []).map(p => p.name),
      ...shipPartsOf(s).map(p => p.name)].join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function shipRowsHtml(list) {
  if (!list.length) return '<tr><td colspan="9" style="text-align:center;color:#94a3b8;padding:20px;">No shipments match these filters.</td></tr>';
  return list.map(s => {
    const st = shipmentStatus(s);
    const prods = (s.products || []).map(p => `
      <div class="sh-line"><b>${esc(p.name)}</b> × ${esc(p.quantity)}
        <span class="sh-sub">${curMoney(p.price, s.currency)} each${p.warranty ? ' · Warranty: ' + esc(p.warranty) : ''}</span></div>`).join('') || '—';
    const parts = shipPartsOf(s).map(pt => `
      <div class="sh-line">${esc(pt.name)} × ${esc(pt.qty)}<span class="sh-chip ${esc(pt.status)}">${esc(partStatusLabel(pt.status))}</span>
        <span class="sh-sub">Belongs to: ${esc(pt.product)}</span></div>`).join('') || '<span style="color:#94a3b8;">—</span>';
    const total = draftTotal(s);
    return `<tr data-id="${esc(s.id)}">
      <td>${esc(s.id)}</td>
      <td><b>${esc(s.companyName)}</b><span class="sh-sub">${esc((s.companyAddress || '').slice(0, 50))}</span></td>
      <td>${prods}</td>
      <td>${parts}</td>
      <td>${shipFmtDate(s.dispatchDate)}</td>
      <td>${shipFmtDate(s.receivedDate)}</td>
      <td>${shipPaymentText(s)}</td>
      <td>${curMoney(total, s.currency)}${s.currency !== 'INR' ? `<span class="sh-sub">≈ ${money(shipTotalInr(s))}</span>` : ''}</td>
      <td><span class="sh-pill ${st}">${st === 'received' ? 'Received' : 'Pending'}</span></td>
    </tr>`;
  }).join('');
}

function shipPaintCard() {
  const list = shipFiltered();
  const body = document.getElementById('shCvBody');
  if (!body) return;
  body.innerHTML = shipRowsHtml(list);
  document.getElementById('shCvCount').textContent = `${list.length} of ${shipCV.base.length} shipment(s)`;
  body.querySelectorAll('tr[data-id]').forEach(tr => tr.addEventListener('click', () => openViewModal(tr.dataset.id)));
}

function shipCsvCell(v) {
  const t = String(v ?? '');
  return /[",\n\r]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
}
function shipExportCsv(list, fileBase) {
  const head = ['Shipment ID', 'Company', 'Address', 'Products (name x qty @ price)', 'Warranty',
    'Parts (name x qty - type - belongs to)', 'Dispatch Date', 'Received Date', 'Status',
    'Payment', 'Currency', 'Total', 'Total (INR)', 'Paid Amount', 'Credit Days', 'Due Date'];
  const rows = list.map(s => [
    s.id, s.companyName, s.companyAddress || '',
    (s.products || []).map(p => `${p.name} x ${p.quantity} @ ${p.price}`).join(' | '),
    (s.products || []).filter(p => p.warranty).map(p => `${p.name}: ${p.warranty}`).join(' | '),
    shipPartsOf(s).map(p => `${p.name} x ${p.qty} - ${partStatusLabel(p.status)} - belongs to ${p.product}`).join(' | '),
    s.dispatchDate || '', s.receivedDate || '', shipmentStatus(s),
    shipPaymentText(s), s.currency || 'INR', draftTotal(s), shipTotalInr(s),
    s.paymentMode === 'partial' ? (s.paidAmount || 0) : (s.paymentMode === 'paid' ? draftTotal(s) : 0),
    s.paymentMode === 'paid' ? '' : (s.creditDays || ''),
    s.paymentMode === 'paid' ? '' : (s.dueDate || addDays(s.dispatchDate, s.creditDays))
  ]);
  if (a4Intercept(head, rows, fileBase)) return;
  const csv = '﻿' + [head, ...rows].map(r => r.map(shipCsvCell).join(',')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = `${fileBase}_${todayStr()}.csv`;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}

function shipCardBase(type) {
  const now = new Date();
  const fy = currentFYRange();
  const inFY = s => { const d = new Date(s.createdAt || s.dispatchDate); return d >= fy.start && d <= fy.end; };
  switch (type) {
    case 'thisMonth': return ['This Month Shipment', shipments.filter(s => {
      const d = new Date(s.createdAt || s.dispatchDate);
      return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
    })];
    case 'today': return ['Today Shipment', shipments.filter(s => (s.createdAt || '').slice(0, 10) === todayStr())];
    case 'received': return ['Received Shipment', shipments.filter(s => shipmentStatus(s) === 'received')];
    case 'pending': return ['Pending Shipment', shipments.filter(s => shipmentStatus(s) === 'pending')];
    case 'fy': return ['Financial Year Shipment', shipments.filter(inFY)];
    default: return ['Shipments', shipments];
  }
}

function openShipmentCardDetailModal(type) {
  const modal = document.getElementById('shipmentCardDetailModal');
  if (!modal) return;
  shipEnsureStyles();
  const [title, base] = shipCardBase(type);
  shipCV.title = title;
  shipCV.base = base;
  shipCV.f = { status: '', payment: '', currency: '', company: '', partStatus: '', from: '', to: '', q: '' };
  const companies = [...new Set(base.map(s => s.companyName).filter(Boolean))].sort();
  const currencies = [...new Set(base.map(s => s.currency || 'INR'))].sort();
  const opt = (arr) => arr.map(v => `<option value="${esc(v)}">${esc(v)}</option>`).join('');

  const content = modal.querySelector('.modal-content');
  content.style.width = 'min(1100px,95vw)';
  content.innerHTML = `
    <div class="sh-head"><h3>${esc(title)}</h3>
      <button class="close" style="border:none;background:none;font-size:20px;cursor:pointer;">&times;</button></div>
    <div class="sh-bar">
      <input type="text" id="shF_q" placeholder="Search company, product, part, ID...">
      ${currencies.length > 1 ? '' : ''}
      <select id="shF_status"><option value="">All Status</option><option value="pending">Pending</option><option value="received">Received</option></select>
      <select id="shF_payment"><option value="">All Payment</option><option value="paid">Paid</option><option value="partial">Partial</option><option value="credit">Credit</option></select>
      <select id="shF_currency"><option value="">All Currency</option>${opt(currencies)}</select>
      <select id="shF_company"><option value="">All Companies</option>${opt(companies)}</select>
      <select id="shF_partStatus"><option value="">All Part Types</option><option value="assembly">Assembly</option><option value="purchase">Purchase</option><option value="warranty">Warranty</option></select>
      <label style="font-size:12px;color:#64748b;">Dispatch</label>
      <input type="date" id="shF_from" title="From"><input type="date" id="shF_to" title="To">
      <button class="sh-btn rst" id="shF_reset">Reset</button>
      <button class="sh-btn exp" id="shF_export"><i class="fa-solid fa-download"></i> Export CSV</button>
    </div>
    <p class="sh-count" id="shCvCount"></p>
    <div class="sh-wrap"><table class="sh-tbl">
      <thead><tr><th>Shipment ID</th><th>Company</th><th>Products</th><th>Parts</th><th>Dispatch</th><th>Received</th><th>Payment</th><th>Total</th><th>Status</th></tr></thead>
      <tbody id="shCvBody"></tbody></table></div>
    <p style="font-size:11.5px;color:#94a3b8;margin-top:8px;">Click a row to see full shipment details.</p>`;

  content.querySelector('.close').addEventListener('click', () => modal.style.display = 'none');
  ['status', 'payment', 'currency', 'company', 'partStatus', 'from', 'to'].forEach(k => {
    content.querySelector('#shF_' + k).addEventListener('change', e => { shipCV.f[k] = e.target.value; shipPaintCard(); });
  });
  content.querySelector('#shF_q').addEventListener('input', e => { shipCV.f.q = e.target.value; shipPaintCard(); });
  content.querySelector('#shF_reset').addEventListener('click', () => {
    shipCV.f = { status: '', payment: '', currency: '', company: '', partStatus: '', from: '', to: '', q: '' };
    content.querySelectorAll('.sh-bar select,.sh-bar input').forEach(el => el.value = '');
    shipPaintCard();
  });
  a4Twin(content.querySelector('#shF_export'), shipCV.title);
  content.querySelector('#shF_export').addEventListener('click', () => {
    shipExportCsv(shipFiltered(), shipCV.title.toLowerCase().replace(/[^a-z0-9]+/g, '_'));
  });
  shipPaintCard();
  modal.style.display = 'flex';
}

function wireShipmentCardClicks() {
  document.querySelectorAll('.cards .card[data-card-filter]').forEach(card => {
    card.addEventListener('click', () => openShipmentCardDetailModal(card.dataset.cardFilter));
  });
}

function productSummary(products) {
  if (!products || !products.length) return '—';
  const first = products[0];
  const extra = products.length > 1 ? ` +${products.length - 1} more` : '';
  return `${first.name} x${first.quantity}${extra}`;
}

function shipTableRows() {
  const statusFilter = document.getElementById('statusFilter').value;
  const dateFilter = document.getElementById('dispatchDateFilter').value;
  const search = (document.getElementById('shipmentSearch').value || '').toLowerCase();
  return shipments.filter(s => {
    if (statusFilter && shipmentStatus(s) !== statusFilter) return false;
    if (dateFilter && s.dispatchDate !== dateFilter) return false;
    if (search) {
      const hay = (s.companyName + ' ' + (s.products || []).map(p => p.name).join(' ')).toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });
}

function renderTable() {
  const tbody = document.getElementById('shipmentTbody');
  const rows = shipTableRows();

  if (!rows.length) {
    tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;color:#94a3b8;padding:24px;">No shipments yet</td></tr>`;
    return;
  }

  tbody.innerHTML = rows.map(s => {
    const status = shipmentStatus(s);
    const pill = status === 'received'
      ? '<span class="status delivered">Received</span>'
      : '<span class="status pending">Pending</span>';
    return `
      <tr>
        <td>${s.companyName}</td>
        <td>${(s.companyAddress || '').slice(0, 40)}${(s.companyAddress || '').length > 40 ? '…' : ''}</td>
        <td>${productSummary(s.products)}</td>
        <td>${s.dispatchDate || '—'}</td>
        <td>${s.receivedDate || '—'}</td>
        <td>${pill}</td>
        <td>
          <button class="icon-btn" data-action="view" data-id="${s.id}" title="View"><i class="fa-solid fa-eye"></i></button>
          <button class="icon-btn" data-action="edit" data-id="${s.id}" title="Edit"><i class="fa-solid fa-pen"></i></button>
          ${status === 'pending' ? `<button class="icon-btn" data-action="receive" data-id="${s.id}" title="Mark Received"><i class="fa-solid fa-truck-ramp-box"></i></button>` : ''}
          <button class="icon-btn" data-action="delete" data-id="${s.id}" title="Delete"><i class="fa-solid fa-trash"></i></button>
        </td>
      </tr>`;
  }).join('');

  tbody.querySelectorAll('[data-action="view"]').forEach(b => b.addEventListener('click', () => openViewModal(b.dataset.id)));
  tbody.querySelectorAll('[data-action="edit"]').forEach(b => b.addEventListener('click', () => openEditShipmentModal(b.dataset.id)));
  tbody.querySelectorAll('[data-action="receive"]').forEach(b => b.addEventListener('click', () => openReceivedModal(b.dataset.id)));
  tbody.querySelectorAll('[data-action="delete"]').forEach(b => b.addEventListener('click', () => openDeleteModal(b.dataset.id)));
}

function openViewModal(id) {
  const s = shipments.find(x => x.id === id);
  if (!s) return;
  const box = document.querySelector('#viewShipmentModal .modal-content');
  box.style.width = 'min(780px,94vw)';
  box.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;">
      <h3>Shipment Details</h3>
      <button class="close" style="border:none;background:none;font-size:20px;cursor:pointer;">&times;</button>
    </div>
    <div class="detail"><small>Shipment ID</small><p>${s.id}</p></div>
    <div class="detail"><small>Company Name</small><p>${s.companyName}</p></div>
    <div class="detail"><small>Company Address</small><p>${s.companyAddress || '—'}</p></div>
    <div class="detail"><small>Invoice No.</small><p>${s.invoiceNo || '—'}</p></div>
    ${paymentSummaryHtml(s)}
    <div class="detail"><small>Total</small><p>${curMoney(draftTotal(s), s.currency)}${s.currency !== 'INR' ? ` ≈ ${money(s.totalInr)} (₹${s.exchangeRate}/${s.currency})` : ''}</p></div>
    <div class="detail"><small>Dispatch Date</small><p>${s.dispatchDate || '—'}</p></div>
    <div class="detail"><small>Received Date</small><p>${s.receivedDate || 'Not received yet'}</p></div>
    ${s.packing && s.packing.cartons ? `<div class="detail"><small>Packing</small><p>${s.packing.cartons} carton(s) · Net ${s.packing.net_weight} kg · Gross ${s.packing.gross_weight} kg · ${s.packing.cbm} CBM</p></div>` : ''}
    <hr style="margin:14px 0;border:none;border-top:1px solid #eef1f6;">
    <h4 style="margin-bottom:10px;">Products</h4>
    ${(s.products || []).map(p => `
      <div style="border:1px solid #e2e8f0;border-radius:10px;padding:12px;margin-bottom:10px;">
        <div style="display:flex;justify-content:space-between;font-weight:600;">
          <span>${p.name}</span>
          <span>${curMoney(p.price, s.currency)} x ${p.quantity} = ${curMoney((Number(p.price) || 0) * (Number(p.quantity) || 0), s.currency)}</span>
        </div>
        ${p.warranty ? `<p style="font-size:12px;color:#64748b;margin-top:4px;">Warranty: ${p.warranty}</p>` : ''}
        ${(p.parts && p.parts.length) ? `
          <p style="font-size:12px;font-weight:600;color:#334155;margin-top:8px;">Parts</p>
          <ul style="margin:4px 0 0 18px;font-size:13px;color:#475569;">
            ${p.parts.map(part => `<li>${part.name} — qty ${part.quantity} <span style="color:#94a3b8;">(${partStatusLabel(part.status)})</span></li>`).join('')}
          </ul>` : `<p style="font-size:12px;color:#94a3b8;margin-top:6px;">No parts added</p>`}
      </div>
    `).join('') || '<p style="color:#94a3b8;">No products added</p>'}
  `;
  box.querySelector('.close').addEventListener('click', () => closeModal('viewShipmentModal'));
  openModal('viewShipmentModal');
}

function openReceivedModal(id) {
  editingShipmentId = id;
  const box = document.querySelector('#receivedModal .modal-content');
  box.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;">
      <h3>Mark as Received</h3>
      <button class="close" style="border:none;background:none;font-size:20px;cursor:pointer;">&times;</button>
    </div>
    <form id="receivedForm" style="display:flex;flex-direction:column;gap:10px;">
      <label style="font-size:13px;color:#64748b;">Shipment Received Date</label>
      <input type="date" id="receivedDateInput" value="${todayStr()}" required>
      <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:10px;">
        <button type="button" class="cancel-btn" style="padding:10px 16px;border:none;border-radius:8px;background:#eee;cursor:pointer;">Cancel</button>
        <button type="submit" style="padding:10px 16px;border:none;border-radius:8px;background:#1665ff;color:#fff;cursor:pointer;">Save</button>
      </div>
    </form>
  `;
  box.querySelector('.close').addEventListener('click', () => closeModal('receivedModal'));
  box.querySelector('.cancel-btn').addEventListener('click', () => closeModal('receivedModal'));
  box.querySelector('#receivedForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const date = document.getElementById('receivedDateInput').value;
    const s = shipments.find(x => x.id === editingShipmentId);
    if (s) s.receivedDate = date;
    let inventoryNote = '';
    try {
      const res = await apiFetch(`/shipment/mark_received/${editingShipmentId}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ received_date: date })
      });
      const data = await res.json().catch(() => null);
      if (data && Array.isArray(data.inventory_sync) && data.inventory_sync.length) {
        inventoryNote = ` ${data.inventory_sync.length} part line(s) synced into Inventory.`;
      } else if (data && typeof data.inventory_sync === 'string' && data.inventory_sync.startsWith('failed')) {
        inventoryNote = ' Note: parts could not be synced into Inventory automatically — please check manually.';
      }
    } catch (err) { /* local-only fallback, ignore */ }
    closeModal('receivedModal');
    renderCards();
    renderTable();
    showResponseModal('Shipment updated', `Received date has been saved.${inventoryNote}`, true);
  });
  openModal('receivedModal');
}

function openDeleteModal(id) {
  deletingShipmentId = id;
  openModal('deleteShipmentModal');
}

document.getElementById('deleteShipmentCancel')?.addEventListener('click', () => closeModal('deleteShipmentModal'));
document.getElementById('deleteShipmentConfirm')?.addEventListener('click', async () => {
  shipments = shipments.filter(s => s.id !== deletingShipmentId);
  try {
    await apiFetch(`/shipment/delete/${deletingShipmentId}`, { method: 'POST' });
  } catch (err) { /* local-only fallback, ignore */ }
  closeModal('deleteShipmentModal');
  renderCards();
  renderTable();
  showResponseModal('Shipment deleted', 'The shipment record has been removed.', true);
});


function openModal(id) {
  const m = document.getElementById(id);
  m.style.display = 'flex';
}
function closeModal(id) {
  const m = document.getElementById(id);
  m.style.display = 'none';
}

function stepDots(active) {
  const labels = ['Company', 'Products', 'Parts & Warranty'];
  return `
    <div style="display:flex;gap:8px;margin-bottom:20px;">
      ${labels.map((label, i) => `
        <div style="flex:1;text-align:center;">
          <div style="height:6px;border-radius:99px;background:${i + 1 <= active ? '#1665ff' : '#e2e8f0'};margin-bottom:6px;"></div>
          <span style="font-size:11px;color:${i + 1 === active ? '#1665ff' : '#94a3b8'};font-weight:${i + 1 === active ? '600' : '400'};">${label}</span>
        </div>
      `).join('')}
    </div>`;
}

async function openAddShipmentModal() {
  await loadCompanyList();
  shipmentDraft = {
    id: newId(),
    companyName: '',
    companyAddress: '',
    invoiceNo: '',
    invoiceNote: '',
    customerId: '',
    gstNumber: '',
    contactPerson: '',
    contactNumber: '',
    contactEmail: '',
    paymentMode: 'paid',
    paidAmount: 0,
    creditDays: '',
    currency: 'INR',
    exchangeRate: 1,
    rateNote: '',
    dispatchDate: todayStr(),
    receivedDate: '',
    products: []
  };
  shipmentStep = 1;
  SHIPMENT_MODAL().style.width = '560px';
  SHIPMENT_MODAL().onclick = SHIPMENT_MODAL().onchange = SHIPMENT_MODAL().oninput = null;
  renderShipmentStep();
  openModal('shipmentModal');
}

async function openEditShipmentModal(id) {
  const s = shipments.find(x => x.id === id);
  if (!s) return;
  await loadCompanyList();
  shipmentDraft = JSON.parse(JSON.stringify(s));
  shipmentDraft.isEdit = true;
  shipmentDraft.rateNote = '';
  if (!shipmentDraft.customerId) {
    const m = companyList.find(c => (c.company_name || '').trim().toLowerCase() === (s.companyName || '').trim().toLowerCase());
    shipmentDraft.customerId = m ? m.customer_id : '';
  }
  shipmentStep = 1;
  SHIPMENT_MODAL().style.width = '560px';
  SHIPMENT_MODAL().onclick = SHIPMENT_MODAL().onchange = SHIPMENT_MODAL().oninput = null;
  renderShipmentStep();
  openModal('shipmentModal');
}

function renderShipmentStep() {
  if (shipmentStep === 1) return renderStep1();
  if (shipmentStep === 2) return renderStep2();
  return renderStep3();
}

function readStep1() {
  const g = id => document.getElementById(id);
  const d = shipmentDraft;
  if (g('s1Invoice')) d.invoiceNo = g('s1Invoice').value.trim();
  if (g('s1Dispatch')) d.dispatchDate = g('s1Dispatch').value;
  if (g('s1ReceivedDate')) d.receivedDate = g('s1ReceivedDate').value;
  if (g('s1Payment')) d.paymentMode = g('s1Payment').value;
  if (g('s1CreditDays')) d.creditDays = g('s1CreditDays').value;
  if (g('s1Rate')) d.exchangeRate = Number(g('s1Rate').value) || 0;
  if (g('s1CompanyName')) {
    d.companyName = g('s1CompanyName').value.trim();
    d.companyAddress = g('s1CompanyAddress').value.trim();
    d.gstNumber = g('s1Gst').value.trim();
    d.contactPerson = g('s1ContactPerson').value.trim();
    d.contactNumber = g('s1ContactNumber').value.trim();
    d.contactEmail = g('s1ContactEmail').value.trim();
  }
}

async function fetchRate() {
  const d = shipmentDraft;
  if (d.currency === 'INR') { d.exchangeRate = 1; d.rateNote = ''; return renderStep1(); }
  d.rateNote = 'Fetching live rate...';
  renderStep1();
  try {
    const r = await apiFetch(`/shipment/fx_rate?currency=${d.currency}`);
    const data = await r.json();
    if (!r.ok) throw new Error(data.detail || 'failed');
    d.exchangeRate = data.rate;
    d.rateNote = `Live rate: 1 ${d.currency} = ₹${data.rate}`;
  } catch (e) {
    d.rateNote = 'Live rate unavailable — enter the rate manually';
  }
  renderStep1();
}

function renderStep1() {
  const d = shipmentDraft;
  const box = SHIPMENT_MODAL();
  const picked = companyList.find(c => c.customer_id === d.customerId);
  const input = (id, ph, val) => `<input id="${id}" placeholder="${ph}" value="${esc(val)}">`;
  box.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
      <h3>${d.isEdit ? 'Edit' : 'Add'} Shipment</h3>
      <button class="close" style="border:none;background:none;font-size:20px;cursor:pointer;">&times;</button>
    </div>
    ${stepDots(1)}
    <form id="shipStep1Form" style="display:flex;flex-direction:column;gap:10px;">
      <label style="font-size:13px;color:#64748b;">Invoice No.</label>
      <input id="s1Invoice" placeholder="Invoice No. (company details autofill from it)" value="${esc(d.invoiceNo)}" ${d.isEdit ? '' : 'required'}>
      ${d.invoiceNote ? `<small style="color:#16a34a;">${esc(d.invoiceNote)}</small>` : ''}
      <label style="font-size:13px;color:#64748b;">Company</label>
      <select id="s1Company">
        <option value="">➕ Create new company manually</option>
        ${companyList.map(c => `<option value="${esc(c.customer_id)}" ${c.customer_id === d.customerId ? 'selected' : ''}>${esc(c.company_name)}</option>`).join('')}
      </select>
      ${picked ? `
        <div style="background:#f8fafc;border-radius:10px;padding:10px;font-size:13px;color:#475569;">
          <div>${esc(picked.company_address) || '—'}</div>
          <div>GST: ${esc(picked.gst_number) || '—'} • ${esc(picked.contractor_person) || ''} ${esc(picked.contractor_number) || ''}</div>
        </div>` : `
        ${input('s1CompanyName', 'Company Name', d.companyName)}
        <textarea id="s1CompanyAddress" placeholder="Company Address" rows="2">${esc(d.companyAddress)}</textarea>
        ${input('s1Gst', 'GST Number (optional)', d.gstNumber)}
        ${input('s1ContactPerson', 'Contact Person (optional)', d.contactPerson)}
        ${input('s1ContactNumber', 'Contact Number (optional)', d.contactNumber)}
        ${input('s1ContactEmail', 'Contact Email (optional)', d.contactEmail)}`}
      <div style="display:flex;gap:10px;">
        <div style="flex:1;display:flex;flex-direction:column;gap:4px;">
          <label style="font-size:13px;color:#64748b;">Payment</label>
          <select id="s1Payment">
            <option value="paid" ${d.paymentMode === 'paid' ? 'selected' : ''}>Paid (full)</option>
            <option value="partial" ${d.paymentMode === 'partial' ? 'selected' : ''}>Partial (part now, rest later)</option>
            <option value="credit" ${d.paymentMode === 'credit' ? 'selected' : ''}>Credit (pay later)</option>
          </select>
        </div>
        <div style="flex:1;display:flex;flex-direction:column;gap:4px;">
          <label style="font-size:13px;color:#64748b;">Price Currency</label>
          <select id="s1Currency">
            ${Object.keys(CURRENCIES).map(c => `<option value="${c}" ${c === d.currency ? 'selected' : ''}>${c}</option>`).join('')}
          </select>
        </div>
      </div>
      ${d.paymentMode !== 'paid' ? `
        <div style="background:#fff7ed;border:1px solid #fed7aa;border-radius:10px;padding:10px;display:flex;flex-direction:column;gap:6px;">
          <label style="font-size:13px;color:#9a3412;font-weight:600;">In how many days will the ${d.paymentMode === 'partial' ? 'remaining' : ''} payment be made?</label>
          <div style="display:flex;gap:8px;align-items:center;">
            <input id="s1CreditDays" type="number" min="1" max="365" step="1" placeholder="Credit time (days)" value="${esc(d.creditDays)}" style="flex:1;">
            <span style="font-size:12px;color:#9a3412;white-space:nowrap;" id="s1DueHint"></span>
          </div>
          ${d.paymentMode === 'partial' ? '<small style="color:#9a3412;">The amount paid now is asked on the next step, once products and prices are added.</small>' : ''}
        </div>` : ''}
      ${d.currency !== 'INR' ? `
        <div style="display:flex;gap:8px;align-items:center;">
          <span style="font-size:13px;color:#64748b;white-space:nowrap;">1 ${d.currency} = ₹</span>
          <input id="s1Rate" type="number" step="any" min="0" value="${d.exchangeRate}" style="flex:1;">
          <button type="button" id="s1RefreshRate" style="padding:8px 12px;border:none;border-radius:8px;background:#e2e8f0;cursor:pointer;">Refresh</button>
        </div>
        <small style="color:#94a3b8;">${esc(d.rateNote)}</small>` : ''}
      <label style="font-size:13px;color:#64748b;">Shipment Dispatch Date</label>
      <input type="date" id="s1Dispatch" value="${esc(d.dispatchDate)}" required>
      ${d.isEdit ? `<input type="hidden" id="s1ReceivedDate" value="${esc(d.receivedDate)}">` : `<label style="font-size:13px;color:#64748b;">Shipment Received Date <span style="color:#94a3b8;">(optional — can be added later)</span></label>
      <input type="date" id="s1ReceivedDate" value="${esc(d.receivedDate)}">`}
      <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:10px;">
        <button type="button" class="cancel-btn" id="shipCancelBtn" style="padding:10px 16px;border:none;border-radius:8px;background:#eee;cursor:pointer;">Cancel</button>
        <button type="submit" style="padding:10px 16px;border:none;border-radius:8px;background:#1665ff;color:#fff;cursor:pointer;">Next: Add Products</button>
      </div>
    </form>
  `;
  box.querySelector('.close').addEventListener('click', () => closeModal('shipmentModal'));
  box.querySelector('#shipCancelBtn').addEventListener('click', () => closeModal('shipmentModal'));
  box.querySelector('#s1Invoice').addEventListener('change', async () => {
    readStep1();
    d.invoiceNote = '';
    if (!d.invoiceNo) return;
    try {
      const r = await apiFetch('/invoice/lookup?invoice_no=' + encodeURIComponent(d.invoiceNo));
      if (!r.ok) return;
      const f = await r.json();
      if (!f.found) return;
      const c = companyList.find(x => (x.company_name || '').trim().toLowerCase() === String(f.company_name).trim().toLowerCase());
      d.customerId = c ? c.customer_id : '';
      d.companyName = c ? c.company_name : f.company_name;
      d.companyAddress = c ? (c.company_address || '') : (f.company_address || '');
      d.gstNumber = c ? (c.gst_number || '') : '';
      d.contactPerson = c ? (c.contractor_person || '') : '';
      d.contactNumber = c ? (c.contractor_number || '') : '';
      d.contactEmail = c ? (c.contractor_email || '') : '';
      d.invoiceNote = 'Company autofilled from this invoice: ' + d.companyName;
      renderStep1();
    } catch (err) { }
  });
  box.querySelector('#s1Company').addEventListener('change', (e) => {
    readStep1();
    const c = companyList.find(x => x.customer_id === e.target.value);
    d.customerId = c ? c.customer_id : '';
    d.companyName = c ? c.company_name : '';
    d.companyAddress = c ? (c.company_address || '') : '';
    d.gstNumber = c ? (c.gst_number || '') : '';
    d.contactPerson = c ? (c.contractor_person || '') : '';
    d.contactNumber = c ? (c.contractor_number || '') : '';
    d.contactEmail = c ? (c.contractor_email || '') : '';
    renderStep1();
  });
  box.querySelector('#s1Payment').addEventListener('change', (e) => {
    readStep1();
    d.paymentMode = e.target.value;
    renderStep1();
  });
  const refreshDueHint = () => {
    const hint = box.querySelector('#s1DueHint');
    if (!hint) return;
    const days = Number(box.querySelector('#s1CreditDays').value) || 0;
    const disp = box.querySelector('#s1Dispatch').value;
    hint.textContent = days > 0 ? `Due on ${addDays(disp, days)}` : '';
  };
  box.querySelector('#s1CreditDays')?.addEventListener('input', refreshDueHint);
  box.querySelector('#s1Dispatch').addEventListener('change', refreshDueHint);
  refreshDueHint();
  box.querySelector('#s1Currency').addEventListener('change', (e) => {
    readStep1();
    d.currency = e.target.value;
    fetchRate();
  });
  box.querySelector('#s1RefreshRate')?.addEventListener('click', () => { readStep1(); fetchRate(); });
  box.querySelector('#shipStep1Form').addEventListener('submit', (e) => {
    e.preventDefault();
    readStep1();
    if (!d.invoiceNo && !d.isEdit) return showResponseModal('Invoice required', 'Enter the invoice number.', false);
    if (!d.companyName) return showResponseModal('Company required', 'Select a company or enter its name.', false);
    if (d.currency !== 'INR' && !(d.exchangeRate > 0)) return showResponseModal('Rate required', 'Enter a valid exchange rate.', false);
    if (d.paymentMode !== 'paid') {
      const days = Number(d.creditDays);
      if (!Number.isInteger(days) || days < 1 || days > 365) return showResponseModal('Credit time required', 'Enter in how many days (1-365) the payment will be made.', false);
      d.creditDays = days;
    }
    shipmentStep = 2;
    renderShipmentStep();
  });
}

function renderStep2() {
  const box = SHIPMENT_MODAL();
  box.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
      <h3>${shipmentDraft.isEdit ? 'Edit' : 'Add'} Shipment</h3>
      <button class="close" style="border:none;background:none;font-size:20px;cursor:pointer;">&times;</button>
    </div>
    ${stepDots(2)}
    <p style="font-size:13px;color:#64748b;margin-bottom:10px;">Add every product going out in this shipment.</p>
    <div id="productRows" style="display:flex;flex-direction:column;gap:10px;"></div>
    <p id="shipTotals" style="margin-top:12px;font-size:13px;font-weight:600;color:#334155;text-align:right;"></p>
    ${shipmentDraft.paymentMode === 'partial' ? `
      <div style="margin-top:10px;background:#fff7ed;border:1px solid #fed7aa;border-radius:10px;padding:10px;">
        <label style="font-size:13px;color:#9a3412;font-weight:600;">Amount paid now (${shipmentDraft.currency})</label>
        <input id="s2PaidAmount" type="number" min="0" step="any" placeholder="e.g. half of the total" value="${shipmentDraft.paidAmount || ''}" style="width:100%;margin-top:4px;">
        <p id="s2PaidHint" style="font-size:12px;color:#9a3412;margin-top:6px;"></p>
      </div>` : ''}
    <button type="button" id="addProductRowBtn" style="margin-top:10px;padding:10px 14px;border:1px dashed #94a3b8;border-radius:8px;background:#f8fafc;cursor:pointer;font-size:13px;color:#334155;">
      <i class="fa-solid fa-plus"></i> Add Product
    </button>
    <div style="display:flex;justify-content:space-between;gap:10px;margin-top:20px;">
      <button type="button" id="shipBackBtn" style="padding:10px 16px;border:none;border-radius:8px;background:#eee;cursor:pointer;">Back</button>
      <button type="button" id="shipNextToPartsBtn" style="padding:10px 16px;border:none;border-radius:8px;background:#1665ff;color:#fff;cursor:pointer;">Next: Add Parts</button>
    </div>
  `;
  box.querySelector('.close').addEventListener('click', () => closeModal('shipmentModal'));
  box.querySelector('#shipBackBtn').addEventListener('click', () => { shipmentStep = 1; renderShipmentStep(); });

  // seed with one row if nothing added yet
  if (!shipmentDraft.products.length) addProductRow();
  else shipmentDraft.products.forEach(() => { }); // rows are rebuilt below from state

  renderProductRows();

  box.querySelector('#addProductRowBtn').addEventListener('click', () => {
    addProductRow();
    renderProductRows();
  });

  box.querySelector('#s2PaidAmount')?.addEventListener('input', updateShipTotals);
  box.querySelector('#shipNextToPartsBtn').addEventListener('click', () => {
    readProductRowsIntoDraft();
    const valid = shipmentDraft.products.filter(p => p.name && p.quantity);
    if (!valid.length) {
      showResponseModal('Add a product', 'Please add at least one product with a name and quantity.', false);
      return;
    }
    if (shipmentDraft.paymentMode === 'partial') {
      const total = draftTotal({ products: valid });
      const paid = Number(shipmentDraft.paidAmount) || 0;
      if (!(paid > 0) || paid >= total) {
        showResponseModal('Check paid amount', 'For a partial payment, the amount paid now must be more than 0 and less than the total (' + curMoney(total, shipmentDraft.currency) + ').', false);
        return;
      }
    }
    shipmentDraft.products = valid.map(p => ({ ...p, warranty: p.warranty || '', parts: p.parts || [] }));
    shipmentStep = 3;
    renderShipmentStep();
  });
}

function addProductRow() {
  shipmentDraft.products.push({ name: '', quantity: '', price: '', warranty: '', parts: [] });
}

function renderProductRows() {
  const wrap = document.getElementById('productRows');
  wrap.innerHTML = shipmentDraft.products.map((p, i) => `
    <div style="display:flex;gap:8px;align-items:center;" data-row="${i}">
      <input type="text" class="prodName" placeholder="Product Name" value="${p.name}" style="flex:2;">
      <input type="number" min="0" class="prodQty" placeholder="Qty" value="${p.quantity}" style="flex:1;">
      <input type="number" min="0" step="any" class="prodPrice" placeholder="Price (${shipmentDraft.currency})" value="${p.price}" style="flex:1;">
      <button type="button" class="removeProdBtn" data-index="${i}" style="border:none;background:#fee2e2;color:#dc2626;border-radius:8px;width:38px;height:38px;cursor:pointer;">
        <i class="fa-solid fa-xmark"></i>
      </button>
    </div>
  `).join('');

  wrap.oninput = updateShipTotals;
  updateShipTotals();
  wrap.querySelectorAll('.removeProdBtn').forEach(btn => {
    btn.addEventListener('click', () => {
      readProductRowsIntoDraft();
      shipmentDraft.products.splice(Number(btn.dataset.index), 1);
      if (!shipmentDraft.products.length) addProductRow();
      renderProductRows();
    });
  });
}

function updateShipTotals() {
  readProductRowsIntoDraft();
  const el = document.getElementById('shipTotals');
  if (!el) return;
  const d = shipmentDraft;
  const t = draftTotal(d);
  el.textContent = d.currency === 'INR'
    ? `Total: ${money(t)}`
    : `Total: ${curMoney(t, d.currency)} ≈ ${money(Math.round(t * d.exchangeRate * 100) / 100)} (at ₹${d.exchangeRate}/${d.currency})`;
  const paidInput = document.getElementById('s2PaidAmount');
  if (paidInput) {
    d.paidAmount = Number(paidInput.value) || 0;
    const hint = document.getElementById('s2PaidHint');
    if (hint) {
      const left = Math.max(t - d.paidAmount, 0);
      hint.textContent = `Balance ${curMoney(left, d.currency)} on credit for ${d.creditDays} day(s) — due ${addDays(d.dispatchDate, d.creditDays)}`;
    }
  }
}

function readProductRowsIntoDraft() {
  const wrap = document.getElementById('productRows');
  if (!wrap) return;
  wrap.querySelectorAll('[data-row]').forEach(row => {
    const i = Number(row.dataset.row);
    shipmentDraft.products[i].name = row.querySelector('.prodName').value.trim();
    shipmentDraft.products[i].quantity = row.querySelector('.prodQty').value;
    shipmentDraft.products[i].price = row.querySelector('.prodPrice').value;
  });
}

function renderStep3() {
  const box = SHIPMENT_MODAL();
  box.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
      <h3>${shipmentDraft.isEdit ? 'Edit' : 'Add'} Shipment</h3>
      <button class="close" style="border:none;background:none;font-size:20px;cursor:pointer;">&times;</button>
    </div>
    ${stepDots(3)}
    <p style="font-size:13px;color:#64748b;margin-bottom:10px;">Add spare parts and warranty for each product (optional, but recommended).</p>
    <div id="partsWizard" style="display:flex;flex-direction:column;gap:16px;"></div>
    <div style="display:flex;justify-content:space-between;gap:10px;margin-top:20px;">
      <button type="button" id="shipBackToProductsBtn" style="padding:10px 16px;border:none;border-radius:8px;background:#eee;cursor:pointer;">Back</button>
      <button type="button" id="saveShipmentBtn" style="padding:10px 16px;border:none;border-radius:8px;background:linear-gradient(135deg,#1665ff,#4c92ff);color:#fff;cursor:pointer;font-weight:600;">
        <i class="fa-solid fa-check"></i> Save Shipment
      </button>
    </div>
  `;
  box.querySelector('.close').addEventListener('click', () => closeModal('shipmentModal'));
  box.querySelector('#shipBackToProductsBtn').addEventListener('click', () => { shipmentStep = 2; renderShipmentStep(); });
  box.querySelector('#saveShipmentBtn').addEventListener('click', finalizeShipment);

  renderPartsWizard();
}

function renderPartsWizard() {
  const wrap = document.getElementById('partsWizard');
  wrap.innerHTML = shipmentDraft.products.map((p, pi) => `
    <div style="border:1px solid #e2e8f0;border-radius:12px;padding:14px;" data-product="${pi}">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
        <strong>${p.name || 'Unnamed product'}</strong>
        <span style="font-size:12px;color:#94a3b8;">Qty ${p.quantity || 0}</span>
      </div>

      <label style="font-size:12px;color:#64748b;">Warranty (for parts)</label>
      <input type="text" class="partWarranty" placeholder="e.g. 12 months" value="${p.warranty}" style="margin-bottom:6px;">
      <p style="font-size:11px;color:#94a3b8;margin:0 0 10px;">Status: <b>Assembly</b> parts go to Inventory's Spare Parts on receive; <b>Purchase</b>/<b>Warranty</b> parts go to Service Parts.</p>

      <div class="partsRows" style="display:flex;flex-direction:column;gap:8px;">
        ${p.parts.map((part, prtIdx) => `
          <div style="display:flex;gap:8px;align-items:center;" data-part="${prtIdx}">
            <input type="text" class="partName" placeholder="Part Name" value="${part.name}" style="flex:2;">
            <input type="number" min="0" class="partQty" placeholder="Qty" value="${part.quantity}" style="flex:1;">
            <select class="partStatus" style="flex:1.2;">
              <option value="assembly" ${part.status === 'assembly' || !part.status ? 'selected' : ''}>Assembly</option>
              <option value="purchase" ${part.status === 'purchase' ? 'selected' : ''}>Purchase</option>
              <option value="warranty" ${part.status === 'warranty' ? 'selected' : ''}>Warranty</option>
            </select>
            <button type="button" class="removePartBtn" data-index="${prtIdx}" style="border:none;background:#fee2e2;color:#dc2626;border-radius:8px;width:34px;height:34px;cursor:pointer;">
              <i class="fa-solid fa-xmark"></i>
            </button>
          </div>
        `).join('')}
      </div>

      <button type="button" class="addPartBtn" style="margin-top:8px;padding:8px 12px;border:1px dashed #94a3b8;border-radius:8px;background:#f8fafc;cursor:pointer;font-size:12px;color:#334155;">
        <i class="fa-solid fa-plus"></i> Add Part
      </button>
    </div>
  `).join('');

  wrap.querySelectorAll('[data-product]').forEach(section => {
    const pi = Number(section.dataset.product);

    section.querySelector('.partWarranty').addEventListener('input', (e) => {
      shipmentDraft.products[pi].warranty = e.target.value;
    });

    section.querySelector('.addPartBtn').addEventListener('click', () => {
      syncPartsFromDom(pi);
      shipmentDraft.products[pi].parts.push({ name: '', quantity: '', status: 'assembly' });
      renderPartsWizard();
    });

    section.querySelectorAll('.removePartBtn').forEach(btn => {
      btn.addEventListener('click', () => {
        syncPartsFromDom(pi);
        shipmentDraft.products[pi].parts.splice(Number(btn.dataset.index), 1);
        renderPartsWizard();
      });
    });
  });
}

function syncPartsFromDom(productIndex) {
  const section = document.querySelector(`#partsWizard [data-product="${productIndex}"]`);
  if (!section) return;
  shipmentDraft.products[productIndex].warranty = section.querySelector('.partWarranty').value;
  section.querySelectorAll('[data-part]').forEach(row => {
    const prtIdx = Number(row.dataset.part);
    shipmentDraft.products[productIndex].parts[prtIdx].name = row.querySelector('.partName').value.trim();
    shipmentDraft.products[productIndex].parts[prtIdx].quantity = row.querySelector('.partQty').value;
    shipmentDraft.products[productIndex].parts[prtIdx].status = row.querySelector('.partStatus').value;
  });
}

function syncAllPartsFromDom() {
  shipmentDraft.products.forEach((_, pi) => syncPartsFromDom(pi));
}

async function finalizeShipment() {
  syncAllPartsFromDom();

  shipmentDraft.products.forEach(p => {
    p.parts = p.parts.filter(part => part.name);
  });

  if (shipmentDraft.isEdit) {
    try {
      const res = await apiFetch(`/shipment/update/${shipmentDraft.id}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ updated_values: toServerShape(shipmentDraft) })
      });
      if (!res.ok) throw new Error('update failed');
    } catch (err) {
      showResponseModal('Update failed', 'The shipment could not be updated.', false);
      return;
    }
    shipmentDraft.totalInr = Math.round(draftTotal(shipmentDraft) * shipmentDraft.exchangeRate * 100) / 100;
    const idx = shipments.findIndex(x => x.id === shipmentDraft.id);
    if (idx !== -1) shipments[idx] = shipmentDraft;
    closeModal('shipmentModal');
    shipmentDraft = null;
    renderCards();
    renderTable();
    showResponseModal('Shipment updated', 'The shipment has been updated successfully.', true);
    return;
  }

  shipmentDraft.createdAt = new Date().toISOString();

  try {
    const res = await apiFetch('/shipment/create', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(toServerShape(shipmentDraft))
    });
    if (res.status === 400 || res.status === 422) {
      const err = await res.json().catch(() => ({}));
      showResponseModal('Shipment not saved', typeof err.detail === 'string' ? err.detail : 'Please check the payment details.', false);
      return;
    }
    if (res.ok) {
      const data = await res.json();
      if (data.shipment_id) shipmentDraft.id = data.shipment_id;
      shipmentDraft.customerId = data.customer_id || shipmentDraft.customerId;
      shipmentDraft.totalInr = Math.round(draftTotal(shipmentDraft) * shipmentDraft.exchangeRate * 100) / 100;
    }
  } catch (err) {
    console.warn('shipment: saved locally only, server unavailable', err.message);
  }

  shipments.unshift(shipmentDraft);

  closeModal('shipmentModal');
  shipmentDraft = null;
  renderCards();
  renderTable();
  showResponseModal('Shipment added', 'The shipment has been saved successfully.', true);
}

document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('addShipmentBtn').addEventListener('click', openAddShipmentModal);
  document.getElementById('applyShipmentFilter').addEventListener('click', renderTable);
  document.getElementById('shipmentSearch').addEventListener('input', renderTable);
  document.querySelector('.top-actions .export')?.addEventListener('click', () => {
    shipExportCsv(shipTableRows(), 'shipments');
  });
  a4Twin(document.querySelector('.top-actions .export'), 'Shipments');
  wireShipmentCardClicks();
  loadShipments();
});

function impVal(id) { const el = document.getElementById(id); return el ? el.value : undefined; }
function impMiss(v) { return (v === '' || v === undefined || v === null || v === 0) ? 'style="border:1px solid #fb923c;background:#fff7ed;"' : ''; }
function impField(id, label, val, type, extra) {
  return `<div style="display:flex;flex-direction:column;gap:3px;flex:1;min-width:140px;"><label style="font-size:12px;color:#64748b;">${label}</label><input id="${id}" type="${type || 'text'}" value="${esc(val)}" ${extra || ''} ${impMiss(val)}></div>`;
}
function impSection(title, body) {
  return `<div style="border:1px solid #e2e8f0;border-radius:12px;padding:14px;margin-bottom:12px;"><div style="font-weight:600;font-size:13px;color:#334155;margin-bottom:10px;">${title}</div><div style="display:flex;flex-wrap:wrap;gap:10px;">${body}</div></div>`;
}
function impNorm(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]/g, ''); }

function openImportInvoiceModal() {
  loadCompanyList().then(() => {
    shipmentDraft = {
      id: newId(), companyName: '', companyAddress: '', invoiceNo: '', invoiceNote: '', customerId: '',
      gstNumber: '', contactPerson: '', contactNumber: '', contactEmail: '', paymentMode: 'paid',
      paidAmount: 0, creditDays: '', currency: 'INR', exchangeRate: 1, rateNote: '', dispatchDate: todayStr(),
      receivedDate: '', packing: {}, invoiceTotal: 0, invParts: [],
      products: [{ name: '', quantity: 1, price: 0, warranty: '', priceManual: false }]
    };
    renderImportUpload();
    openModal('shipmentModal');
  });
}

function renderImportUpload(msg, isErr) {
  const box = SHIPMENT_MODAL();
  box.style.width = '560px';
  box.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;">
      <h3>Import Invoice</h3>
      <button class="close" style="border:none;background:none;font-size:20px;cursor:pointer;">&times;</button>
    </div>
    <label id="impDrop" style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;border:2px dashed #94a3b8;border-radius:12px;padding:34px 16px;cursor:pointer;background:#f8fafc;text-align:center;">
      <i class="fa-solid fa-file-pdf" style="font-size:30px;color:#1665ff;"></i>
      <span style="font-size:14px;color:#334155;font-weight:600;">Click or drop the invoice / packing list PDF here</span>
      <span style="font-size:12px;color:#94a3b8;">Details will be read automatically. You can edit everything afterwards.</span>
      <input type="file" id="impFile" accept="application/pdf,.pdf" style="display:none;">
    </label>
    <p id="impStatus" style="margin-top:12px;font-size:13px;color:${isErr ? '#dc2626' : '#64748b'};min-height:18px;">${esc(msg || '')}</p>
    <div style="display:flex;justify-content:space-between;gap:10px;margin-top:14px;">
      <button type="button" id="impCancel" style="padding:10px 16px;border:none;border-radius:8px;background:#eee;cursor:pointer;">Cancel</button>
      <button type="button" id="impManual" style="padding:10px 16px;border:none;border-radius:8px;background:#e2e8f0;cursor:pointer;">Skip, fill manually</button>
    </div>`;
  box.onclick = box.onchange = box.oninput = null;
  box.querySelector('.close').addEventListener('click', () => closeModal('shipmentModal'));
  box.querySelector('#impCancel').addEventListener('click', () => closeModal('shipmentModal'));
  box.querySelector('#impManual').addEventListener('click', renderImportForm);
  const drop = box.querySelector('#impDrop');
  const input = box.querySelector('#impFile');
  input.addEventListener('change', () => input.files[0] && uploadInvoiceFile(input.files[0]));
  drop.addEventListener('dragover', e => { e.preventDefault(); drop.style.background = '#eef4ff'; });
  drop.addEventListener('dragleave', () => drop.style.background = '#f8fafc');
  drop.addEventListener('drop', e => {
    e.preventDefault();
    const f = e.dataTransfer.files[0];
    if (f) uploadInvoiceFile(f);
  });
}

async function uploadInvoiceFile(file) {
  const st = document.getElementById('impStatus');
  if (!/\.pdf$/i.test(file.name)) return renderImportUpload('Please select a PDF file.', true);
  st.textContent = 'Reading invoice...';
  const fd = new FormData();
  fd.append('file', file);
  try {
    const r = await apiFetch('/shipment/parse_invoice', { method: 'POST', body: fd });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'Could not read this PDF');
    await applyParsedInvoice(data.parsed || {});
    renderImportForm();
  } catch (e) {
    renderImportUpload(e.message + ' — you can skip and fill manually.', true);
  }
}

async function importFetchRate() {
  const d = shipmentDraft;
  if (d.currency === 'INR') { d.exchangeRate = 1; d.rateNote = ''; return; }
  try {
    const r = await apiFetch(`/shipment/fx_rate?currency=${d.currency}`);
    const data = await r.json();
    if (!r.ok) throw new Error();
    d.exchangeRate = data.rate;
    d.rateNote = `Live rate: 1 ${d.currency} = ₹${data.rate}`;
  } catch (e) {
    d.rateNote = 'Live rate unavailable — enter the rate manually';
  }
}

async function applyParsedInvoice(p) {
  const d = shipmentDraft;
  d.invoiceNo = p.invoice_no || '';
  d.dispatchDate = p.dispatch_date || d.dispatchDate;
  d.currency = CURRENCIES[p.currency] ? p.currency : 'INR';
  d.invoiceTotal = Number(p.invoice_total) || 0;
  d.packing = p.packing || {};
  const c = companyList.find(x => impNorm(x.company_name) === impNorm(p.company_name));
  d.customerId = c ? c.customer_id : '';
  d.companyName = c ? c.company_name : (p.company_name || '');
  d.companyAddress = c ? (c.company_address || '') : (p.company_address || '');
  d.gstNumber = c ? (c.gst_number || '') : (p.gst_number || '');
  d.contactPerson = c ? (c.contractor_person || '') : (p.contact_person || '');
  d.contactNumber = c ? (c.contractor_number || '') : (p.contact_number || '');
  d.contactEmail = c ? (c.contractor_email || '') : (p.contact_email || '');
  d.invParts = (p.parts || []).map(x => ({ name: x.name, quantity: x.quantity, price: x.price, status: 'assembly', product: '0' }));
  d.products = [{ name: '', quantity: 1, price: 0, warranty: '', priceManual: false }];
  impRecalc();
  d.invoiceNote = `Auto-filled from PDF: ${d.invParts.length} part(s)${c ? ', existing company matched' : ''}. Enter the product name(s) and assign each part to its product. Orange fields were not found.`;
  await importFetchRate();
}

function readImportForm() {
  const d = shipmentDraft;
  const g = impVal;
  const set = (k, v, fn) => { if (v !== undefined) d[k] = fn ? fn(v) : v; };
  set('invoiceNo', g('impInvoice'), v => v.trim());
  set('dispatchDate', g('impDispatch'));
  set('receivedDate', g('impReceived'));
  set('paymentMode', g('impPayment'));
  set('creditDays', g('impCredit'));
  set('paidAmount', g('impPaid'), v => Number(v) || 0);
  set('exchangeRate', g('impRate'), v => Number(v) || 0);
  if (g('impCompanyName') !== undefined) {
    d.companyName = g('impCompanyName').trim();
    d.companyAddress = g('impCompanyAddress').trim();
    d.gstNumber = g('impGst').trim();
    d.contactPerson = g('impPerson').trim();
    d.contactNumber = g('impNumber').trim();
    d.contactEmail = g('impEmail').trim();
  }
  document.querySelectorAll('#impProducts [data-p]').forEach(card => {
    const p = d.products[Number(card.dataset.p)];
    if (!p) return;
    p.name = card.querySelector('.ip-name').value.trim();
    p.quantity = card.querySelector('.ip-qty').value;
    p.price = card.querySelector('.ip-price').value;
    p.warranty = card.querySelector('.ip-war').value.trim();
  });
  document.querySelectorAll('#impParts [data-pt]').forEach(row => {
    const pt = d.invParts[Number(row.dataset.pt)];
    if (!pt) return;
    pt.name = row.querySelector('.pt-name').value.trim();
    pt.quantity = row.querySelector('.pt-qty').value;
    pt.price = row.querySelector('.pt-price').value;
    pt.status = row.querySelector('.pt-status').value;
    pt.product = row.querySelector('.pt-prod').value;
  });
  if (g('impCartons') !== undefined) {
    const pk = {
      cartons: Number(g('impCartons')) || 0,
      net_weight: Number(g('impNet')) || 0,
      gross_weight: Number(g('impGross')) || 0,
      cbm: Number(g('impCbm')) || 0
    };
    d.packing = (pk.cartons || pk.net_weight || pk.gross_weight || pk.cbm) ? pk : {};
  }
}

function impRecalc() {
  const d = shipmentDraft;
  d.products.forEach((p, i) => {
    if (p.priceManual) return;
    const sum = d.invParts.filter(x => String(x.product) === String(i))
      .reduce((t, x) => t + (Number(x.price) || 0) * (Number(x.quantity) || 0), 0);
    if (sum <= 0) return;
    const q = Number(p.quantity) || 0;
    p.price = Math.round((q > 0 ? sum / q : sum) * 100) / 100;
  });
}

function importProductCard(p, i) {
  const d = shipmentDraft;
  const n = d.invParts.filter(x => String(x.product) === String(i)).length;
  return `
    <div data-p="${i}" style="border:1px solid #e2e8f0;border-radius:10px;padding:10px;margin-bottom:8px;width:100%;">
      <div style="display:flex;gap:6px;align-items:center;">
        <input class="ip-name" placeholder="Product name (e.g. Syringe Pump)" value="${esc(p.name)}" style="flex:3;" ${impMiss(p.name)}>
        <input class="ip-qty" type="number" min="1" placeholder="Qty" value="${esc(p.quantity)}" style="flex:1;" ${impMiss(p.quantity)}>
        <input class="ip-price" type="number" min="0" step="any" placeholder="Price (auto)" value="${esc(p.price)}" style="flex:1.2;">
        <button type="button" data-act="delProd" data-i="${i}" style="border:none;background:#fee2e2;color:#dc2626;border-radius:8px;width:34px;height:34px;cursor:pointer;"><i class="fa-solid fa-xmark"></i></button>
      </div>
      <input class="ip-war" placeholder="Warranty (e.g. 12 months)" value="${esc(p.warranty)}" style="margin-top:6px;width:100%;">
      <small style="color:#64748b;">${n} part(s) assigned · price = parts total ÷ qty (editable)</small>
    </div>`;
}

function importPartRow(pt, j) {
  const d = shipmentDraft;
  const opts = '<option value="">— belongs to —</option>' + d.products.map((p, i) =>
    `<option value="${i}" ${String(pt.product) === String(i) ? 'selected' : ''}>${esc(p.name || 'Product ' + (i + 1))}</option>`).join('');
  return `
    <div data-pt="${j}" style="display:flex;gap:6px;align-items:center;margin-bottom:6px;flex-wrap:wrap;">
      <input class="pt-name" placeholder="Part name" value="${esc(pt.name)}" style="flex:3;min-width:170px;" ${impMiss(pt.name)}>
      <input class="pt-qty" type="number" min="0" placeholder="Qty" value="${esc(pt.quantity)}" style="flex:1;min-width:60px;">
      <input class="pt-price" type="number" min="0" step="any" placeholder="Unit price" value="${esc(pt.price)}" style="flex:1;min-width:70px;">
      <select class="pt-status" style="flex:1.2;min-width:100px;">
        ${['assembly', 'purchase', 'warranty'].map(s => `<option value="${s}" ${pt.status === s ? 'selected' : ''}>${partStatusLabel(s)}</option>`).join('')}
      </select>
      <select class="pt-prod" style="flex:1.6;min-width:130px;${pt.product === '' ? 'border:1px solid #fb923c;' : ''}">${opts}</select>
      <button type="button" data-act="delPart" data-j="${j}" style="border:none;background:#fee2e2;color:#dc2626;border-radius:8px;width:30px;height:30px;cursor:pointer;"><i class="fa-solid fa-xmark"></i></button>
    </div>`;
}

function renderImportForm() {
  const d = shipmentDraft;
  const box = SHIPMENT_MODAL();
  box.style.width = 'min(860px,95vw)';
  const picked = companyList.find(c => c.customer_id === d.customerId);
  const companyBody = `
    <div style="display:flex;flex-direction:column;gap:3px;flex:1 1 100%;">
      <label style="font-size:12px;color:#64748b;">Company</label>
      <select id="impCompany">
        <option value="">➕ New / as per invoice</option>
        ${companyList.map(c => `<option value="${esc(c.customer_id)}" ${c.customer_id === d.customerId ? 'selected' : ''}>${esc(c.company_name)}</option>`).join('')}
      </select>
    </div>
    ${picked ? `<div style="flex:1 1 100%;background:#f8fafc;border-radius:10px;padding:10px;font-size:13px;color:#475569;">
        <div><b>${esc(picked.company_name)}</b></div><div>${esc(picked.company_address) || '—'}</div>
        <div>GST: ${esc(picked.gst_number) || '—'} • ${esc(picked.contractor_person) || ''} ${esc(picked.contractor_number) || ''}</div></div>` : `
      ${impField('impCompanyName', 'Company Name', d.companyName)}
      <div style="display:flex;flex-direction:column;gap:3px;flex:1 1 100%;"><label style="font-size:12px;color:#64748b;">Address</label><textarea id="impCompanyAddress" rows="2" ${impMiss(d.companyAddress)}>${esc(d.companyAddress)}</textarea></div>
      ${impField('impGst', 'GST Number', d.gstNumber)}
      ${impField('impPerson', 'Contact Person', d.contactPerson)}
      ${impField('impNumber', 'Contact Number', d.contactNumber)}
      ${impField('impEmail', 'Contact Email', d.contactEmail)}`}`;
  const payBody = `
    <div style="display:flex;flex-direction:column;gap:3px;flex:1;min-width:140px;"><label style="font-size:12px;color:#64748b;">Payment</label>
      <select id="impPayment">
        <option value="paid" ${d.paymentMode === 'paid' ? 'selected' : ''}>Paid (full)</option>
        <option value="partial" ${d.paymentMode === 'partial' ? 'selected' : ''}>Partial</option>
        <option value="credit" ${d.paymentMode === 'credit' ? 'selected' : ''}>Credit</option>
      </select></div>
    <div style="display:flex;flex-direction:column;gap:3px;flex:1;min-width:140px;"><label style="font-size:12px;color:#64748b;">Currency</label>
      <select id="impCurrency">${Object.keys(CURRENCIES).map(c => `<option value="${c}" ${c === d.currency ? 'selected' : ''}>${c}</option>`).join('')}</select></div>
    ${d.currency !== 'INR' ? `<div style="flex:1 1 100%;display:flex;gap:8px;align-items:center;">
        <span style="font-size:13px;color:#64748b;white-space:nowrap;">1 ${d.currency} = ₹</span>
        <input id="impRate" type="number" step="any" min="0" value="${esc(d.exchangeRate)}" style="flex:1;">
        <button type="button" data-act="rate" style="padding:8px 12px;border:none;border-radius:8px;background:#e2e8f0;cursor:pointer;">Refresh</button>
        <small style="color:#94a3b8;">${esc(d.rateNote)}</small></div>` : ''}
    ${d.paymentMode !== 'paid' ? impField('impCredit', 'Credit days (1-365)', d.creditDays, 'number', 'min="1" max="365"') : ''}
    ${d.paymentMode === 'partial' ? impField('impPaid', `Paid now (${d.currency})`, d.paidAmount || '', 'number', 'min="0" step="any"') : ''}`;
  const pk = d.packing || {};
  box.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
      <h3>Import Invoice — Review &amp; Edit</h3>
      <button class="close" data-act="cancel" style="border:none;background:none;font-size:20px;cursor:pointer;">&times;</button>
    </div>
    ${d.invoiceNote ? `<p style="font-size:12.5px;color:#16a34a;margin-bottom:10px;">${esc(d.invoiceNote)}</p>` : ''}
    ${impSection('Invoice', impField('impInvoice', 'Invoice No.', d.invoiceNo) + impField('impDispatch', 'Dispatch Date', d.dispatchDate, 'date') + impField('impReceived', 'Received Date (optional)', d.receivedDate, 'date', '').replace(/style="[^"]*"/, ''))}
    ${impSection('Company', companyBody)}
    ${impSection('Payment & Currency', payBody)}
    <div style="border:1px solid #e2e8f0;border-radius:12px;padding:14px;margin-bottom:12px;">
      <div style="font-weight:600;font-size:13px;color:#334155;margin-bottom:4px;">Products (price in ${d.currency})</div>
      <p style="font-size:12px;color:#64748b;margin-bottom:10px;">Enter the product name(s) these parts are for. Add more products if the invoice covers several.</p>
      <div id="impProducts">${d.products.map(importProductCard).join('')}</div>
      <button type="button" data-act="addProd" style="padding:8px 12px;border:1px dashed #94a3b8;border-radius:8px;background:#f8fafc;cursor:pointer;font-size:13px;">+ Add Product</button>
    </div>
    <div style="border:1px solid #e2e8f0;border-radius:12px;padding:14px;margin-bottom:12px;">
      <div style="font-weight:600;font-size:13px;color:#334155;margin-bottom:10px;">Parts from invoice — choose which product each belongs to</div>
      <div id="impParts">${d.invParts.map(importPartRow).join('') || '<p style="font-size:13px;color:#94a3b8;">No parts found — add them below.</p>'}</div>
      <button type="button" data-act="addPart" style="padding:8px 12px;border:1px dashed #94a3b8;border-radius:8px;background:#f8fafc;cursor:pointer;font-size:13px;">+ Add Part</button>
      <p id="impTotals" style="margin-top:10px;font-size:13px;font-weight:600;color:#334155;text-align:right;"></p>
    </div>
    ${impSection('Packing (optional)', impField('impCartons', 'Cartons', pk.cartons || '', 'number', 'min="0"') + impField('impNet', 'Net weight (kg)', pk.net_weight || '', 'number', 'step="any"') + impField('impGross', 'Gross weight (kg)', pk.gross_weight || '', 'number', 'step="any"') + impField('impCbm', 'CBM', pk.cbm || '', 'number', 'step="any"'))}
    <div style="display:flex;justify-content:space-between;gap:10px;margin-top:14px;">
      <div style="display:flex;gap:8px;">
        <button type="button" data-act="cancel" style="padding:10px 16px;border:none;border-radius:8px;background:#eee;cursor:pointer;">Cancel</button>
        <button type="button" data-act="reupload" style="padding:10px 16px;border:none;border-radius:8px;background:#e2e8f0;cursor:pointer;">Upload another PDF</button>
      </div>
      <button type="button" data-act="save" style="padding:10px 16px;border:none;border-radius:8px;background:linear-gradient(135deg,#1665ff,#4c92ff);color:#fff;cursor:pointer;font-weight:600;"><i class="fa-solid fa-check"></i> Save Shipment</button>
    </div>`;
  box.onclick = importClick;
  box.onchange = importChange;
  box.oninput = importInput;
  updateImportTotals();
}

function updateImportTotals() {
  const el = document.getElementById('impTotals');
  if (!el) return;
  const d = shipmentDraft;
  const t = draftTotal(d);
  let txt = d.currency === 'INR'
    ? `Total: ${money(t)}`
    : `Total: ${curMoney(t, d.currency)} ≈ ${money(Math.round(t * (Number(d.exchangeRate) || 0) * 100) / 100)}`;
  if (d.invoiceTotal && Math.abs(d.invoiceTotal - t) > 0.01) txt += `  ⚠ invoice total was ${curMoney(d.invoiceTotal, d.currency)}`;
  el.textContent = txt;
}

function importInput(e) {
  const t = e.target;
  const inProd = t.closest('#impProducts');
  const inPart = t.closest('#impParts');
  if (!inProd && !inPart && t.id !== 'impRate') return;
  readImportForm();
  const d = shipmentDraft;
  if (t.classList.contains('ip-price')) d.products[Number(t.closest('[data-p]').dataset.p)].priceManual = true;
  if (t.classList.contains('ip-name')) {
    document.querySelectorAll('#impParts .pt-prod').forEach(sel => {
      [...sel.options].forEach(o => { if (o.value !== '') o.textContent = d.products[Number(o.value)].name || 'Product ' + (Number(o.value) + 1); });
    });
  }
  impRecalc();
  document.querySelectorAll('#impProducts [data-p]').forEach(card => {
    const inp = card.querySelector('.ip-price');
    if (inp !== t) inp.value = d.products[Number(card.dataset.p)].price;
  });
  updateImportTotals();
}

async function importChange(e) {
  const d = shipmentDraft;
  const id = e.target.id;
  if (id === 'impCompany') {
    readImportForm();
    const c = companyList.find(x => x.customer_id === e.target.value);
    d.customerId = c ? c.customer_id : '';
    if (c) {
      d.companyName = c.company_name;
      d.companyAddress = c.company_address || '';
      d.gstNumber = c.gst_number || '';
      d.contactPerson = c.contractor_person || '';
      d.contactNumber = c.contractor_number || '';
      d.contactEmail = c.contractor_email || '';
    }
    renderImportForm();
  } else if (id === 'impPayment') {
    readImportForm();
    renderImportForm();
  } else if (id === 'impCurrency') {
    readImportForm();
    d.currency = e.target.value;
    await importFetchRate();
    renderImportForm();
  } else if (e.target.classList.contains('pt-prod')) {
    readImportForm();
    impRecalc();
    renderImportForm();
  }
}

async function importClick(e) {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const d = shipmentDraft;
  const act = b.dataset.act;
  readImportForm();
  if (act === 'cancel') return closeModal('shipmentModal');
  if (act === 'reupload') return renderImportUpload();
  if (act === 'addProd') d.products.push({ name: '', quantity: 1, price: 0, warranty: '', priceManual: false });
  else if (act === 'delProd') {
    const i = Number(b.dataset.i);
    if (d.products.length <= 1) return showResponseModal('Product needed', 'Keep at least one product.', false);
    d.products.splice(i, 1);
    d.invParts.forEach(x => {
      if (x.product === '') return;
      const k = Number(x.product);
      x.product = k === i ? '' : String(k > i ? k - 1 : k);
    });
  }
  else if (act === 'addPart') d.invParts.push({ name: '', quantity: '', price: '', status: 'assembly', product: d.products.length === 1 ? '0' : '' });
  else if (act === 'delPart') d.invParts.splice(Number(b.dataset.j), 1);
  else if (act === 'rate') await importFetchRate();
  else if (act === 'save') return saveImportedShipment();
  impRecalc();
  renderImportForm();
}

function saveImportedShipment() {
  const d = shipmentDraft;
  const bad = (t, m) => showResponseModal(t, m, false);
  if (!d.invoiceNo) return bad('Invoice required', 'Enter the invoice number.');
  if (!d.companyName) return bad('Company required', 'Select a company or enter its name.');
  if (!d.dispatchDate) return bad('Date required', 'Enter the dispatch date.');
  if (d.currency !== 'INR' && !(d.exchangeRate > 0)) return bad('Rate required', 'Enter a valid exchange rate.');
  if (d.products.some(p => !p.name)) return bad('Product name required', 'Enter a name for every product (or remove the empty one).');
  if (d.products.some(p => !(Number(p.quantity) > 0))) return bad('Quantity required', 'Every product needs a quantity above 0.');
  const parts = d.invParts.filter(x => x.name);
  const orphan = parts.filter(x => x.product === '' || !d.products[Number(x.product)]);
  if (orphan.length) return bad('Assign parts', `${orphan.length} part(s) are not assigned to a product (e.g. ${orphan[0].name}).`);
  const finalProducts = d.products.map((p, i) => ({
    name: p.name, quantity: p.quantity, price: p.price, warranty: p.warranty || '',
    parts: parts.filter(x => String(x.product) === String(i)).map(x => ({ name: x.name, quantity: x.quantity, status: x.status, price: x.price }))
  }));
  const total = draftTotal({ products: finalProducts });
  if (d.paymentMode !== 'paid') {
    const days = Number(d.creditDays);
    if (!Number.isInteger(days) || days < 1 || days > 365) return bad('Credit time required', 'Enter credit days (1-365).');
    d.creditDays = days;
  }
  if (d.paymentMode === 'partial') {
    const paid = Number(d.paidAmount) || 0;
    if (!(paid > 0) || paid >= total) return bad('Check paid amount', 'Paid now must be more than 0 and less than the total (' + curMoney(total, d.currency) + ').');
  }
  d.products = finalProducts;
  finalizeShipment();
}

document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('importInvoiceBtn')?.addEventListener('click', openImportInvoiceModal);
});

window.refreshCurrentPageData = loadShipments;