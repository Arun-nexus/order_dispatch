function invNorm(s) { return String(s === undefined || s === null ? '' : s).replace(/\s+/g, ' ').trim(); }

function invNum(v) {
  if (typeof v === 'number') return isFinite(v) ? v : 0;
  const m = String(v === undefined || v === null ? '' : v).replace(/,/g, '').match(/-?\d+(\.\d+)?/);
  return m ? Number(m[0]) : 0;
}

function invIsNumeric(v) {
  if (typeof v === 'number') return isFinite(v);
  return /^-?[\d,]+(\.\d+)?$/.test(String(v === undefined || v === null ? '' : v).trim());
}

const INV_MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

function invIso(y, m, d) {
  y = Number(y); m = Number(m); d = Number(d);
  if (y < 100) y += 2000;
  if (!y || m < 1 || m > 12 || d < 1 || d > 31) return '';
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function invDate(v) {
  if (typeof v === 'number' && v > 20000 && v < 80000) {
    const dt = new Date(Math.round((v - 25569) * 86400 * 1000));
    return invIso(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
  }
  const s = invNorm(v);
  if (!s) return '';
  let m = s.match(/^(\d{1,2})[-\/ .]([A-Za-z]{3})[A-Za-z]*[-\/ .,]*(\d{2,4})$/);
  if (m) return invIso(m[3], INV_MONTHS[m[2].toLowerCase()] || 0, m[1]);
  m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return invIso(m[1], m[2], m[3]);
  m = s.match(/^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{2,4})$/);
  if (m) return invIso(m[3], m[2], m[1]);
  return '';
}

function invAddrKey(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ''); }
function parseTallyInvoiceRows(rows) {
  const R = (rows || []).map(r => (r || []));
  const cell = (r, c) => (R[r] ? R[r][c] : undefined);
  const txt = (r, c) => invNorm(cell(r, c));
  const warnings = [];

  const findLabel = (re, n) => {
    let k = 0;
    for (let r = 0; r < R.length; r++) {
      for (let c = 0; c < R[r].length; c++) {
        if (re.test(txt(r, c))) { k++; if (k === (n || 1)) return { r, c }; }
      }
    }
    return null;
  };

  const below = (re, n) => { const p = findLabel(re, n); return p ? txt(p.r + 1, p.c) : ''; };
  const dated1 = findLabel(/^dated$/i, 1);
  const dated2 = findLabel(/^dated$/i, 2);
  const invoice = {
    invoice_no: below(/^invoice no\.?$/i),
    invoice_date_text: dated1 ? txt(dated1.r + 1, dated1.c) : '',
    invoice_date: dated1 ? invDate(cell(dated1.r + 1, dated1.c)) : '',
    delivery_note: below(/^delivery note$/i),
    payment_terms: below(/^mode\/terms of payment/i),
    reference_text: below(/^reference no/i),
    other_references: below(/^other references/i),
    buyer_order_no: below(/^buyer'?s order no/i),
    buyer_order_date: dated2 ? txt(dated2.r + 1, dated2.c) : '',
    dispatch_doc_no: below(/^dispatch doc no/i),
    delivery_note_date: below(/^delivery note date/i),
    dispatched_through: below(/^dispatched through/i),
    destination: below(/^destination/i),
    terms_of_delivery: below(/^terms of delivery/i)
  };
  invoice.reference_name = invoice.reference_text ? invNorm(invoice.reference_text.split(/\s+dt\.?\s/i)[0]) : '';
  if (!invoice.invoice_no) warnings.push('Invoice number is not readable from this file.');


  const rowOfLeft = re => { for (let r = 0; r < R.length; r++) if (re.test(txt(r, 0))) return r; return -1; };
  const consRow = rowOfLeft(/^consignee/i);
  const buyRow = rowOfLeft(/^buyer\s*\(bill to\)/i);
  let headRow = -1;
  for (let r = 0; r < R.length; r++) {
    for (let c = 0; c < R[r].length; c++) { if (/^description of goods/i.test(txt(r, c))) { headRow = r; break; } }
    if (headRow >= 0) break;
  }
  if (headRow < 0) throw new Error('This does not look like a tax invoice — the "Description of Goods" table was not found.');

  const readBlock = (from, to) => {
    const b = { name: '', address: '', gst_number: '', pan: '', state: '', place_of_supply: '' };
    const addr = [];
    for (let r = from; r < to; r++) {
      const first = txt(r, 0);
      if (!first) continue;
      const valueOf = (re) => {
        const inline = first.match(re);
        if (inline && invNorm(inline[1])) return invNorm(inline[1]);
        for (let c = 1; c <= 5; c++) { const t = txt(r, c); if (t) return t; }
        return '';
      };
      if (/^gstin/i.test(first)) { b.gst_number = valueOf(/^gstin\/?uin\s*:?\s*(.*)$/i).toUpperCase(); continue; }
      if (/^pan/i.test(first)) { b.pan = valueOf(/^pan\/?it no\s*:?\s*(.*)$/i); continue; }
      if (/^state name/i.test(first)) { b.state = valueOf(/^state name\s*:?\s*(.*)$/i); continue; }
      if (/^place of supply/i.test(first)) { b.place_of_supply = valueOf(/^place of supply\s*:?\s*(.*)$/i); continue; }
      if (/^(contact|e-?mail|phone|mobile|tel)/i.test(first)) continue;
      if (!b.name) b.name = first; else addr.push(String(cell(r, 0)).replace(/\s*[\r\n]+\s*/g, ' ').replace(/\s+/g, ' ').trim());
    }
    b.address = addr.join(', ');
    return b;
  };
  const consignee = consRow >= 0 && buyRow > consRow ? readBlock(consRow + 1, buyRow) : { name: '', address: '', gst_number: '', pan: '', state: '' };
  const buyer = buyRow >= 0 ? readBlock(buyRow + 1, headRow) : { name: '', address: '', gst_number: '', pan: '', state: '' };
  if (!buyer.name) warnings.push('Buyer (Bill to) name could not be read.');
  if (!buyer.gst_number) warnings.push('Buyer GSTIN is missing in the invoice.');
  const shipDifferent = !!(consignee.name || consignee.address) &&
    (invAddrKey(consignee.address) !== invAddrKey(buyer.address) || invAddrKey(consignee.name) !== invAddrKey(buyer.name));

  const col = { desc: 1, hsn: -1, gst: -1, qty: -1, rate: -1, per: -1, amt: -1 };
  for (let c = 0; c < R[headRow].length; c++) {
    const t = txt(headRow, c).toLowerCase();
    if (/^description of goods/.test(t)) col.desc = c;
    else if (/^hsn/.test(t)) col.hsn = c;
    else if (t === 'gst') col.gst = c;
    else if (/^quantity/.test(t)) col.qty = c;
    else if (t === 'rate') col.rate = c;
    else if (t === 'per') col.per = c;
    else if (t === 'amount') col.amt = c;
  }
  if (col.qty < 0 || col.rate < 0 || col.amt < 0) throw new Error('Quantity / Rate / Amount columns were not found in the invoice table.');
  const labelFrom = 1, labelTo = col.hsn > 0 ? col.hsn - 1 : col.qty - 1;

  let totalRow = -1;
  for (let r = headRow + 1; r < R.length; r++) {
    let hit = false;
    for (let c = 0; c <= labelTo; c++) if (/^total$/i.test(txt(r, c))) { hit = true; break; }
    if (hit) { totalRow = r; break; }
  }
  if (totalRow < 0) totalRow = R.length;

  const items = [], taxLines = [], charges = [];
  let cur = null;
  for (let r = headRow + 1; r < totalRow; r++) {
    const slRaw = cell(r, 0);
    if (/^\d+$/.test(invNorm(slRaw))) {
      const qtyRaw = cell(r, col.qty);
      cur = {
        sl: Number(invNorm(slRaw)),
        description: txt(r, col.desc),
        hsn: col.hsn >= 0 ? txt(r, col.hsn) : '',
        tax_rate: col.gst >= 0 ? invNum(cell(r, col.gst)) : 0,
        quantity: invNum(qtyRaw),
        unit: (col.per >= 0 && txt(r, col.per)) || invNorm(String(qtyRaw).replace(/[\d.,\s]/g, '')),
        price: invNum(cell(r, col.rate)),
        amount: invNum(cell(r, col.amt)),
        serial_numbers: [],
        notes: [],
        _lines: []
      };
      items.push(cur);
      continue;
    }
    let label = '';
    for (let c = labelFrom; c <= labelTo; c++) { const t = txt(r, c); if (t) { label = t; break; } }
    const amtRaw = cell(r, col.amt);
    const hasAmt = amtRaw !== '' && amtRaw !== undefined && invIsNumeric(amtRaw);
    if (/^(igst|cgst|sgst|utgst|cess)\b/i.test(label)) { taxLines.push({ label, amount: invNum(amtRaw) }); continue; }
    if (label && hasAmt) { charges.push({ label, amount: invNum(amtRaw) }); continue; }
    if (label && cur) cur._lines.push(String(cell(r, labelFrom <= col.desc ? col.desc : labelFrom) || label));
  }

  const SERIAL_PREFIX = /^\s*(serial\s*(no\.?|nos\.?|numbers?)?|s\.?\s*no\.?|sr\.?\s*no\.?)\s*[:\-]?\s*/i;
  items.forEach(it => {
    const seen = new Set();
    it._lines.forEach(line => {
      String(line).replace(SERIAL_PREFIX, '').split(/[,;|\r\n]+/).forEach(tok => {
        const t = invNorm(tok);
        if (!t) return;
        if (/^[A-Za-z0-9][A-Za-z0-9\-\/_.]*$/.test(t)) {
          const k = t.toLowerCase();
          if (!seen.has(k)) { seen.add(k); it.serial_numbers.push(t); }
        } else it.notes.push(t);
      });
    });
    delete it._lines;
  });

  const taxable = items.reduce((s, i) => s + i.amount, 0);
  const taxTotal = taxLines.reduce((s, t) => s + t.amount, 0);
  items.forEach(it => {
    if (!it.tax_rate && taxable > 0 && taxTotal > 0 && items.length === 1) it.tax_rate = Math.round(taxTotal / taxable * 10000) / 100;
    if (!it.price && it.quantity) it.price = Math.round(it.amount / it.quantity * 100) / 100;
    if (it.serial_numbers.length && it.serial_numbers.length !== it.quantity) {
      warnings.push(`"${it.description}": invoice quantity is ${it.quantity} but ${it.serial_numbers.length} serial number(s) are listed.`);
    }
  });
  if (!items.length) warnings.push('No product rows were found in the invoice.');
  if (charges.length) warnings.push('The invoice has extra line(s) that are not added to the order automatically: ' + charges.map(c => `${c.label} ${c.amount}`).join(', ') + '. Use Discount / Warranty charge below if they must be reflected.');

  invoice.taxable_value = Math.round(taxable * 100) / 100;
  invoice.tax_total = Math.round(taxTotal * 100) / 100;
  invoice.total_qty = totalRow < R.length ? invNum(cell(totalRow, col.qty)) : items.reduce((s, i) => s + i.quantity, 0);
  invoice.total_amount = totalRow < R.length ? invNum(cell(totalRow, col.amt)) : Math.round((taxable + taxTotal) * 100) / 100;

  return { invoice, buyer, consignee, ship_to_different: shipDifferent, items, tax_lines: taxLines, charges, warnings };
}

const invState = {
  stage: 'upload', parsed: null, fileName: '', busy: false,
  catalog: [], users: [], dup: null, allowDuplicate: false,
  customer: null, customerOrig: null, customerId: '', customerMatchedBy: '', invoiceBuyer: null, saveCustomerChanges: true,
  ship: { different: false, name: '', address: '', invoiceSaysDifferent: false },
  items: [], paymentMode: '', paymentNote: '', paymentGuess: null,
  reference: '', referenceNote: '', warrantyYears: 1, warrantyCharge: 0, discount: 0, remarks: ''
};
let invUid = 0;
let invRecheckTimer = null;

const invSlug = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const invTokens = s => new Set(String(s || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));
const invEsc = v => (typeof escapeHtml === 'function' ? escapeHtml(v) : String(v === undefined || v === null ? '' : v));
const invMoney = n => (typeof orderMoney === 'function' ? orderMoney(n) : '₹' + (Number(n) || 0).toFixed(2));
const invR2 = n => Math.round((Number(n) || 0) * 100) / 100;

function invParseSerials(text) {
  const seen = new Set(), out = [];
  String(text || '').split(/[\s,;|]+/).forEach(t => {
    const s = t.trim();
    if (s && !seen.has(s.toLowerCase())) { seen.add(s.toLowerCase()); out.push(s); }
  });
  return out;
}

function invGuessPayment(text) {
  const t = String(text || '').toLowerCase();
  if (!t.trim()) return null;
  const d = t.match(/(\d{1,3})\s*days?/);
  if (d) return { mode: 'Credit', days: Number(d[1]) };
  if (/advance|prepaid|\bpaid\b/.test(t)) return { mode: 'Paid', days: 0 };
  if (/cheque|check/.test(t)) return { mode: 'Cheque', days: 0 };
  if (/\bdd\b|demand draft/.test(t)) return { mode: 'DemandDraft', days: 0 };
  if (/upi|gpay|phonepe/.test(t)) return { mode: 'UPI', days: 0 };
  if (/neft|rtgs|imps|net\s*banking|bank transfer/.test(t)) return { mode: 'NetBanking', days: 0 };
  if (/cash/.test(t)) return { mode: 'Cash', days: 0 };
  return null;
}

function invBuildCatalog() {
  const map = new Map();
  ((typeof invLookup !== 'undefined' && invLookup.products) || []).forEach(p => {
    const type = p.product_type || 'product';
    if (type === 'damaged') return;
    const key = [invSlug(p.product_name), invSlug(p.model_no), type].join('||');
    let row = map.get(key);
    if (!row) {
      row = { key, product_id: p.product_id === undefined || p.product_id === null ? '' : p.product_id, product_name: p.product_name || '',
        model_no: p.model_no || '', product_type: type, stock: 0 };
      map.set(key, row);
    }
    row.stock += Number(p.quantity) || 0;
  });
  return [...map.values()].sort((a, b) => a.product_name.localeCompare(b.product_name));
}

function invCatalogEntry(key) { return invState.catalog.find(c => c.key === key) || null; }

function invMatchProduct(desc, serialProducts) {
  const cat = invState.catalog;
  if (serialProducts && serialProducts.length) {
    const top = serialProducts[0];
    const hit = cat.find(c => invSlug(c.product_name) === invSlug(top.product_name) && invSlug(c.model_no) === invSlug(top.model_no) && c.product_type === (top.product_type || 'product'));
    if (hit) return { entry: hit, by: 'serials' };
  }
  const d = invSlug(desc);
  if (d) {
    const hit = cat.find(c => invSlug(c.product_name + c.model_no) === d || invSlug(c.product_name) === d);
    if (hit) return { entry: hit, by: 'name' };
  }
  const dt = invTokens(desc);
  let best = null, bestScore = 0;
  cat.forEach(c => {
    const ct = invTokens(c.product_name + ' ' + c.model_no);
    if (!ct.size || !dt.size) return;
    let inter = 0; ct.forEach(t => { if (dt.has(t)) inter++; });
    const score = inter / new Set([...ct, ...dt]).size;
    if (score > bestScore) { best = c; bestScore = score; }
  });
  if (best && bestScore >= 0.6) return { entry: best, by: 'similar' };
  return { entry: null, by: '' };
}

function invMatchUser(name) {
  const n = invSlug(name);
  if (n.length < 3) return '';
  const users = invState.users || [];
  let u = users.find(x => invSlug(x.name) === n || invSlug(x.username) === n);
  if (!u) u = users.find(x => { const s = invSlug(x.name); return s.length >= 4 && (s.includes(n) || n.includes(s)); });
  return u ? u.username : '';
}

function invReset() {
  Object.assign(invState, {
    stage: 'upload', parsed: null, fileName: '', busy: false, catalog: [], dup: null, allowDuplicate: false,
    customer: null, customerOrig: null, customerId: '', customerMatchedBy: '', invoiceBuyer: null, saveCustomerChanges: true,
    ship: { different: false, name: '', address: '', invoiceSaysDifferent: false },
    items: [], paymentMode: '', paymentNote: '', paymentGuess: null, reference: '', referenceNote: '',
    warrantyYears: 1, warrantyCharge: 0, discount: 0, remarks: ''
  });
}

function invBuildState(parsed, check, fileName) {
  invState.parsed = parsed; invState.fileName = fileName; invState.stage = 'review';
  invState.catalog = invBuildCatalog();
  invState.dup = check.duplicate_order || null; invState.allowDuplicate = false;

  const b = parsed.buyer, existing = check.customer || null;
  invState.invoiceBuyer = { company_name: b.name, company_address: b.address, gst_number: b.gst_number };
  if (existing) {
    invState.customerId = existing.customer_id || '';
    invState.customerMatchedBy = check.customer_matched_by || '';
    invState.customer = {
      company_name: existing.company_name || '', company_address: existing.company_address || '', gst_number: existing.gst_number || '',
      contractor_person: existing.contractor_person || '', contractor_number: existing.contractor_number || '',
      contractor_email: existing.contractor_email || '', credit_limit: existing.credit_limit || 0
    };
  } else {
    invState.customerId = ''; invState.customerMatchedBy = '';
    invState.customer = { company_name: b.name, company_address: b.address, gst_number: b.gst_number,
      contractor_person: '', contractor_number: '', contractor_email: '', credit_limit: 0 };
  }
  invState.customerOrig = { ...invState.customer };

  invState.ship = { different: !!parsed.ship_to_different, name: parsed.consignee.name || '', address: parsed.consignee.address || '',
    invoiceSaysDifferent: !!parsed.ship_to_different };

  invState.items = parsed.items.map((p, i) => {
    const chk = (check.items && check.items[i]) || { serials: {}, products: [] };
    const m = invMatchProduct(p.description, chk.products);
    const info = {};
    Object.keys(chk.serials || {}).forEach(sn => { info[sn.toLowerCase()] = chk.serials[sn]; });
    return {
      uid: 'ivi' + (++invUid), description: p.description, hsn: p.hsn, unit: p.unit, invQty: p.quantity, invPrice: p.price, invTax: p.tax_rate,
      qty: p.quantity, price: p.price, tax: p.tax_rate, serialText: p.serial_numbers.join(', '), serialInfo: info,
      catKey: m.entry ? m.entry.key : '', matchedBy: m.by, notes: p.notes || []
    };
  });

  const inv = parsed.invoice;
  const guess = invGuessPayment(inv.payment_terms);
  invState.paymentGuess = guess;
  invState.paymentMode = guess ? guess.mode : '';
  invState.paymentNote = inv.payment_terms ? `Invoice says: "${inv.payment_terms}"` : '';
  invState.reference = invMatchUser(inv.reference_name);
  invState.referenceNote = inv.reference_text ? `Invoice reference: "${inv.reference_text}"` : '';
  invState.warrantyYears = 1; invState.warrantyCharge = 0; invState.discount = 0;
  invState.remarks = [`Created from invoice ${inv.invoice_no}${inv.invoice_date_text ? ' dated ' + inv.invoice_date_text : ''}`,
    inv.buyer_order_no ? `Buyer's order no: ${inv.buyer_order_no}` : '', inv.other_references ? `Other ref: ${inv.other_references}` : '']
    .filter(Boolean).join(' | ');
}


function invTotals() {
  let sub = 0, tax = 0;
  invState.items.forEach(it => {
    const line = (Number(it.price) || 0) * (Number(it.qty) || 0);
    sub += line; tax += line * (Number(it.tax) || 0) / 100;
  });
  const disc = Number(invState.discount) || 0;
  const wc = invState.warrantyYears > 1 ? (Number(invState.warrantyCharge) || 0) : 0;
  return { sub: invR2(sub), tax: invR2(tax), disc, wc, grand: invR2(sub + tax - disc + wc) };
}

function invSyncWiz() {
  wiz.cart = {};
  invState.items.forEach(it => { wiz.cart[it.uid] = { product_id: '', product_name: '', quantity: Number(it.qty) || 0, price: Number(it.price) || 0, tax_rate: Number(it.tax) || 0 }; });
  wiz.discount = Number(invState.discount) || 0;
  wiz.warrantyYears = invState.warrantyYears;
  wiz.warrantyCharge = invState.warrantyYears > 1 ? (Number(invState.warrantyCharge) || 0) : 0;
}

function invSerialRows(it) {
  const sel = invCatalogEntry(it.catKey);
  return invParseSerials(it.serialText).map(sn => {
    const info = it.serialInfo[sn.toLowerCase()];
    if (!info) return { sn, state: 'pending', message: 'Checking…' };
    if (info.state === 'in_stock' && sel && !(invSlug(info.product_name) === invSlug(sel.product_name) && invSlug(info.model_no) === invSlug(sel.model_no))) {
      return { sn, state: 'other_product', message: `In stock, but under another product: ${info.product_name}${info.model_no ? ' · ' + info.model_no : ''}` };
    }
    return { sn, state: info.state, message: info.message || info.state };
  });
}

function invCustomerChanged() {
  if (!invState.customerId || !invState.customerOrig) return false;
  return ['company_name', 'company_address', 'gst_number', 'contractor_person', 'contractor_number', 'contractor_email']
    .some(k => String(invState.customer[k] || '').trim() !== String(invState.customerOrig[k] || '').trim());
}

function invIssues() {
  const out = [], c = invState.customer, isNew = !invState.customerId;
  if (invState.dup && !invState.allowDuplicate) out.push(`Invoice ${invState.parsed.invoice.invoice_no} is already linked to order ${String(invState.dup.order_id).slice(0, 8)} — tick "create anyway" or cancel.`);
  if (!String(c.company_name).trim()) out.push('Customer name is missing.');
  if (!String(c.company_address).trim()) out.push('Customer address is missing.');
  if (isNew) {
    if (!String(c.contractor_person).trim()) out.push('Customer contact person is missing (not on the invoice).');
    if (!String(c.contractor_number).trim()) out.push('Customer contact number is missing (not on the invoice).');
    if (!String(c.contractor_email).trim()) out.push('Customer contact email is missing (not on the invoice).');
  }
  if (invState.ship.different && (!invState.ship.name.trim() || !invState.ship.address.trim())) out.push('Ship-to name and address are both needed.');
  if (!invState.items.length) out.push('The order has no products.');
  invState.items.forEach((it, i) => {
    const n = `Item ${i + 1}`;
    const e = invCatalogEntry(it.catKey);
    if (!e) { out.push(`${n}: select the inventory product this line belongs to.`); return; }
    const qty = Number(it.qty) || 0;
    if (qty < 1 || Math.floor(qty) !== qty) out.push(`${n}: quantity must be a whole number of at least 1.`);
    if (!(Number(it.price) >= 0) || it.price === '') out.push(`${n}: price is missing.`);
    const rows = invSerialRows(it);
    const bad = rows.filter(r => r.state !== 'in_stock');
    if (bad.length) out.push(`${n}: ${bad.length} serial number(s) cannot be sold from stock (see the item for details).`);
    if (rows.length && rows.length !== qty) out.push(`${n}: quantity is ${qty} but ${rows.length} serial number(s) are listed.`);
    if (!rows.length && qty > e.stock) out.push(`${n}: only ${e.stock} unit(s) of ${e.product_name} in stock.`);
  });
  if (!invState.paymentMode) out.push('Payment mode is not selected (not on the invoice).');
  if (!invState.reference) out.push('Reference is not selected.');
  if (invState.warrantyYears > 1 && !(Number(invState.warrantyCharge) > 0)) out.push('Extended warranty needs an additional charge.');
  return out;
}

function invEnsureStyles() {
  if (document.getElementById('ivo-style')) return;
  const st = document.createElement('style');
  st.id = 'ivo-style';
  st.textContent = `
    #invoiceOrderModal{position:fixed;inset:0;background:rgba(0,0,0,.45);display:none;justify-content:center;align-items:flex-start;z-index:1000;overflow-y:auto;padding:3vh 2vw}
    #invoiceOrderModal .ivo-box{background:#fff;border-radius:16px;width:min(1120px,100%);padding:22px 24px 18px}
    .ivo-head{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;margin-bottom:14px}
    .ivo-head h3{margin:0 0 2px}
    .ivo-sub{color:var(--text-light,#8a94a6);font-size:12px}
    .ivo-x{border:none;background:none;font-size:24px;cursor:pointer;line-height:1}
    .ivo-drop{border:2px dashed var(--border,#d9e1ec);border-radius:14px;padding:34px 20px;text-align:center;background:var(--bg-light,#f8fafc)}
    .ivo-drop i{font-size:34px;color:var(--primary,#1665ff);margin-bottom:10px}
    .ivo-drop input{margin-top:10px}
    .ivo-msg{margin-top:12px;font-size:13px}
    .ivo-sec{border:1px solid var(--border,#e2e8f0);border-radius:12px;padding:14px 16px;margin-bottom:14px}
    .ivo-sec>h4{margin:0 0 10px;font-size:14px;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
    .ivo-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:10px 14px}
    .ivo-f{display:flex;flex-direction:column;gap:3px;font-size:12px;color:var(--text-muted,#64748b)}
    .ivo-f.full{grid-column:1/-1}
    .ivo-f input,.ivo-f select,.ivo-f textarea{padding:9px 10px;border:1px solid var(--border,#d9e1ec);border-radius:8px;font:inherit;font-size:13.5px;color:var(--text-primary,#0f172a);background:#fff;width:100%;box-sizing:border-box}
    .ivo-f.miss input,.ivo-f.miss select,.ivo-f.miss textarea{border-color:#d62828;background:#fff5f5}
    .ivo-tag{font-style:normal;font-size:10.5px;border-radius:999px;padding:1px 8px;margin-left:4px;font-weight:600}
    .ivo-tag.ok{background:#e6f7ec;color:#15803d}.ivo-tag.miss{background:#fde8e8;color:#b91c1c}.ivo-tag.warn{background:#fff4e0;color:#b45309}
    .ivo-badge{font-size:11.5px;border-radius:999px;padding:2px 10px;font-weight:600}
    .ivo-badge.ok{background:#e6f7ec;color:#15803d}.ivo-badge.warn{background:#fff4e0;color:#b45309}.ivo-badge.bad{background:#fde8e8;color:#b91c1c}
    .ivo-item{border:1px solid var(--border,#e2e8f0);border-radius:12px;padding:12px 14px;margin-bottom:12px;background:var(--bg-light,#fafbfd)}
    .ivo-item-top{display:flex;justify-content:space-between;gap:10px;align-items:flex-start;margin-bottom:8px}
    .ivo-item-top strong{font-size:14px}
    .ivo-rm{border:none;background:none;color:#d62828;cursor:pointer;font-size:14px}
    .ivo-row{display:grid;grid-template-columns:minmax(220px,2fr) 90px 120px 90px 130px;gap:10px;align-items:end}
    @media(max-width:820px){.ivo-row{grid-template-columns:1fr 1fr}}
    .ivo-line{font-weight:700;padding:9px 0;font-size:14px}
    .ivo-ser{margin-top:8px}
    .ivo-ser textarea{min-height:64px;font-family:ui-monospace,Consolas,monospace;font-size:12.5px}
    .ivo-chips{display:flex;gap:8px;flex-wrap:wrap;margin:6px 0}
    .ivo-prob{font-size:12px;padding:3px 0;border-bottom:1px dashed #f1d4d4}
    .ivo-prob b{font-family:ui-monospace,Consolas,monospace}
    .ivo-link{border:none;background:none;color:var(--primary,#1665ff);cursor:pointer;font-size:12px;padding:0;text-decoration:underline}
    .ivo-check{border-radius:12px;padding:12px 16px;margin-bottom:14px;font-size:13px}
    .ivo-check.todo{background:#fff5f5;border:1px solid #f5c2c2}.ivo-check.done{background:#effaf3;border:1px solid #b7e4c7;color:#166534}
    .ivo-check ul{margin:6px 0 0 18px;padding:0}
    .ivo-warn{background:#fff8e6;border:1px solid #f3d9a0;border-radius:10px;padding:10px 14px;margin-bottom:12px;font-size:13px}
    .ivo-dup{background:#fff0f0;border:1px solid #f0b4b4;border-radius:10px;padding:10px 14px;margin-bottom:12px;font-size:13px}
    .ivo-totals{margin-left:auto;width:340px;max-width:100%;background:var(--bg-light,#f8fafc);border-radius:12px;padding:12px 16px}
    .ivo-totals div{display:flex;justify-content:space-between;padding:4px 0;font-size:13.5px}
    .ivo-totals .grand{border-top:1px solid var(--border,#e2e8f0);margin-top:4px;padding-top:8px;font-weight:700;font-size:16px}
    .ivo-foot{display:flex;justify-content:space-between;align-items:center;gap:10px;margin-top:6px;flex-wrap:wrap}
    .ivo-btn{padding:10px 18px;border:none;border-radius:8px;cursor:pointer;font-size:14px}
    .ivo-btn.sec{background:var(--border,#e5e7eb)}.ivo-btn.pri{background:var(--primary,#1665ff);color:#fff;font-weight:600}.ivo-btn.go{background:var(--success-dark,#15803d);color:#fff;font-weight:600}
    .ivo-btn[disabled]{opacity:.6;cursor:wait}`;
  document.head.appendChild(st);
}

function invEnsureModal() {
  invEnsureStyles();
  let modal = document.getElementById('invoiceOrderModal');
  if (modal) return modal;
  modal = document.createElement('div');
  modal.id = 'invoiceOrderModal';
  modal.innerHTML = `<div class="ivo-box"><div id="invoiceBody"></div></div>`;
  document.body.appendChild(modal);
  modal.addEventListener('mousedown', e => { if (e.target === modal && invState.stage === 'upload') invClose(); });
  const body = modal.querySelector('#invoiceBody');
  body.addEventListener('input', invOnInput);
  body.addEventListener('change', invOnChange);
  body.addEventListener('click', invOnClick);
  return modal;
}

function invClose() {
  const m = document.getElementById('invoiceOrderModal');
  if (m) m.style.display = 'none';
  clearTimeout(invRecheckTimer);
}

async function openInvoiceOrder() {
  resetWizard();
  const wb = document.getElementById('wizardBody');
  if (wb) wb.innerHTML = '';           
  invReset();
  const modal = invEnsureModal();
  invRenderUpload();
  modal.style.display = 'flex';
}

function invRenderUpload(message, isError) {
  invState.stage = 'upload';
  document.getElementById('invoiceBody').innerHTML = `
    <div class="ivo-head">
      <div><h3>Add Order by Invoice</h3><span class="ivo-sub">Upload the invoice Excel — everything that can be read is filled in for you; whatever is missing or unclear is shown on the next page, all editable.</span></div>
      <button type="button" class="ivo-x" data-act="close">&times;</button>
    </div>
    <div class="ivo-drop">
      <i class="fa-solid fa-file-invoice"></i>
      <div style="font-weight:600;">Choose the invoice file (.xlsx / .xls)</div>
      <div class="ivo-sub" style="margin-top:4px;">Invoice no., date, buyer &amp; GST, ship-to, products, rate, GST %, serial numbers and the reference person are read from the file.</div>
      <input type="file" id="invFileInput" accept=".xlsx,.xls">
      <div class="ivo-msg" id="invMsg" style="${isError ? 'color:#b91c1c;' : 'color:var(--text-muted,#64748b);'}">${invEsc(message || '')}</div>
    </div>`;
  document.getElementById('invFileInput').addEventListener('change', e => { const f = e.target.files[0]; if (f) invHandleFile(f); });
}

function invSetMsg(text, isError) {
  const el = document.getElementById('invMsg');
  if (el) { el.textContent = text; el.style.color = isError ? '#b91c1c' : 'var(--text-muted,#64748b)'; }
}

async function invCallCheck(payload) {
  const res = await apiFetch('/order/invoice_check', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
  const data = await res.json();
  if (!res.ok) throw new Error(data.detail || 'invoice check failed');
  return data;
}

async function invHandleFile(file) {
  invSetMsg('Reading the invoice…');
  try {
    if (typeof XLSX === 'undefined') throw new Error('Excel reader failed to load. Check your connection and try again.');
    const wb = XLSX.read(new Uint8Array(await file.arrayBuffer()), { type: 'array' });
    let parsed = null, lastErr = null;
    for (const name of wb.SheetNames) {
      try {
        parsed = parseTallyInvoiceRows(XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, defval: '', blankrows: true }));
        break;
      } catch (e) { lastErr = e; }
    }
    if (!parsed) throw lastErr || new Error('Could not read this file as an invoice.');
    invSetMsg('Checking customer, stock and serial numbers…');
    await loadInventoryForOrders();
    const [check, users] = await Promise.all([
      invCallCheck({ invoice_no: parsed.invoice.invoice_no, company_name: parsed.buyer.name, gst_number: parsed.buyer.gst_number,
        items: parsed.items.map(i => ({ description: i.description, serial_numbers: i.serial_numbers })) }),
      loadReferenceUsers()
    ]);
    invState.users = users || [];
    invBuildState(parsed, check, file.name);
    invRenderReview();
  } catch (err) {
    if (err.message === 'unauthorized' || err.message === 'forbidden') return;
    invSetMsg(err.message || 'Could not read the invoice.', true);
  }
}


function invField(label, attrs, value, o) {
  o = o || {};
  const has = String(value === undefined || value === null ? '' : value).trim() !== '';
  const tag = has ? (o.tag ? `<em class="ivo-tag ok">${o.tag}</em>` : '') : (o.required ? '<em class="ivo-tag miss">required</em>' : '');
  const val = invEsc(value === undefined || value === null ? '' : value);
  const input = o.area ? `<textarea ${attrs} rows="${o.rows || 2}" ${o.required ? 'data-req="1"' : ''}>${val}</textarea>`
    : `<input ${attrs} type="${o.type || 'text'}" ${o.step ? 'step="' + o.step + '"' : ''} value="${val}" ${o.required ? 'data-req="1"' : ''}>`;
  return `<label class="ivo-f${o.full ? ' full' : ''}${o.required && !has ? ' miss' : ''}"><span>${label}${tag}</span>${input}</label>`;
}

function invCustomerHtml() {
  const c = invState.customer, isNew = !invState.customerId, ib = invState.invoiceBuyer;
  const matchBadge = isNew
    ? '<span class="ivo-badge warn">New customer — not in your customer list yet</span>'
    : `<span class="ivo-badge ok">Existing customer — matched by ${invState.customerMatchedBy === 'gst' ? 'GST number' : 'name'}</span>`;
  const differs = !isNew && (invSlug(ib.company_name) !== invSlug(c.company_name) || invSlug(ib.company_address) !== invSlug(c.company_address));
  const hint = differs ? `<div class="ivo-warn" style="margin:0 0 10px;">Saved customer details are shown. The invoice says: <b>${invEsc(ib.company_name)}</b>, ${invEsc(ib.company_address)}. Edit below if the saved record is outdated.</div>` : '';
  const tag = isNew ? 'from invoice' : 'saved customer';
  return `
    <div class="ivo-sec" id="ivoCustSec">
      <h4><i class="fa-solid fa-building"></i> Customer ${matchBadge}</h4>${hint}
      <div class="ivo-grid">
        ${invField('Company name', 'data-cust="company_name"', c.company_name, { required: true, tag })}
        ${invField('GST number', 'data-cust="gst_number"', c.gst_number, { tag })}
        ${invField('Address', 'data-cust="company_address"', c.company_address, { required: true, area: true, full: true, tag })}
        ${invField('Contact person', 'data-cust="contractor_person"', c.contractor_person, { required: isNew, tag: isNew ? '' : 'saved customer' })}
        ${invField('Contact number', 'data-cust="contractor_number"', c.contractor_number, { required: isNew, tag: isNew ? '' : 'saved customer' })}
        ${invField('Contact email', 'data-cust="contractor_email"', c.contractor_email, { required: isNew, type: 'email', tag: isNew ? '' : 'saved customer' })}
        ${isNew ? invField('Credit limit (₹)', 'data-cust="credit_limit"', c.credit_limit, { type: 'number', step: 'any' }) : ''}
      </div>
      <label id="ivoCustSave" style="display:${invCustomerChanged() ? 'flex' : 'none'};gap:6px;align-items:center;font-size:12.5px;margin-top:10px;">
        <input type="checkbox" id="ivoCustSaveChk" ${invState.saveCustomerChanges ? 'checked' : ''}> Save these edits to the customer record too</label>
      <div style="margin-top:12px;border-top:1px dashed var(--border,#e2e8f0);padding-top:10px;">
        <label style="display:flex;gap:6px;align-items:center;font-size:13px;"><input type="checkbox" id="ivoShipDiff" ${invState.ship.different ? 'checked' : ''}>
          Ship to a different address ${invState.ship.invoiceSaysDifferent ? '<em class="ivo-tag ok">invoice has a different consignee</em>' : ''}</label>
        <div class="ivo-grid" id="ivoShipBox" style="display:${invState.ship.different ? 'grid' : 'none'};margin-top:8px;">
          ${invField('Ship-to name', 'data-ship="name"', invState.ship.name, { required: true, tag: invState.ship.invoiceSaysDifferent ? 'from invoice' : '' })}
          ${invField('Ship-to address', 'data-ship="address"', invState.ship.address, { required: true, area: true, full: true, tag: invState.ship.invoiceSaysDifferent ? 'from invoice' : '' })}
        </div>
      </div>
    </div>`;
}

function invMatchBadge(it) {
  if (!it.catKey) return '<span class="ivo-badge bad">Not matched — select the product</span>';
  if (it.matchedBy === 'serials') return '<span class="ivo-badge ok">Matched from serial numbers</span>';
  if (it.matchedBy === 'name') return '<span class="ivo-badge ok">Matched by name</span>';
  if (it.matchedBy === 'similar') return '<span class="ivo-badge warn">Similar name — please confirm</span>';
  return '<span class="ivo-badge ok">Selected</span>';
}

function invItemHtml(it, idx) {
  const opts = invState.catalog.map(c =>
    `<option value="${invEsc(c.key)}" ${c.key === it.catKey ? 'selected' : ''}>${invEsc(c.product_name)}${c.model_no ? ' · ' + invEsc(c.model_no) : ''}${c.product_type !== 'product' ? ' [' + invEsc(c.product_type.replace('_', ' ')) + ']' : ''} (stock ${c.stock})</option>`).join('');
  return `
    <div class="ivo-item" data-uid="${it.uid}">
      <div class="ivo-item-top">
        <div><strong>Item ${idx + 1}: ${invEsc(it.description)}</strong>
          <div class="ivo-sub">Invoice line — ${it.hsn ? 'HSN ' + invEsc(it.hsn) + ' · ' : ''}qty ${it.invQty}${it.unit ? ' ' + invEsc(it.unit) : ''} · rate ${invMoney(it.invPrice)} · GST ${it.invTax}%</div></div>
        <button type="button" class="ivo-rm" data-act="remove-item" data-uid="${it.uid}" title="Remove this line from the order"><i class="fa-solid fa-trash"></i></button>
      </div>
      <div class="ivo-row">
        <label class="ivo-f${it.catKey ? '' : ' miss'}"><span>Inventory product <span id="ivoMatch-${it.uid}">${invMatchBadge(it)}</span></span>
          <select data-item="${it.uid}" data-f="product"><option value="">— select product —</option>${opts}</select></label>
        <label class="ivo-f"><span>Qty</span><input type="number" min="1" step="1" data-item="${it.uid}" data-f="qty" value="${invEsc(it.qty)}"></label>
        <label class="ivo-f"><span>Price / unit (₹)</span><input type="number" min="0" step="any" data-item="${it.uid}" data-f="price" value="${invEsc(it.price)}"></label>
        <label class="ivo-f"><span>GST %</span><input type="number" min="0" step="any" data-item="${it.uid}" data-f="tax" value="${invEsc(it.tax)}"></label>
        <div class="ivo-f"><span>Line total (incl. GST)</span><div class="ivo-line" id="ivoLine-${it.uid}"></div></div>
      </div>
      <div class="ivo-ser">
        <label class="ivo-f"><span>Serial numbers (comma or new-line separated) — leave empty to auto-pick from stock</span>
          <textarea data-item="${it.uid}" data-f="serials" spellcheck="false">${invEsc(it.serialText)}</textarea></label>
        <div id="ivoSer-${it.uid}"></div>
      </div>
    </div>`;
}

function invRenderReview() {
  const p = invState.parsed, inv = p.invoice;
  const warnHtml = (p.warnings || []).map(w => `<div class="ivo-warn"><i class="fa-solid fa-triangle-exclamation"></i> ${invEsc(w)}</div>`).join('');
  const dupHtml = invState.dup ? `
    <div class="ivo-dup"><b>This invoice is already on an order.</b> Order ${invEsc(String(invState.dup.order_id).slice(0, 8))} (${invEsc(invState.dup.company_name || '-')}, ${invEsc(invState.dup.status)}) carries invoice ${invEsc(inv.invoice_no)}.
      <label style="display:flex;gap:6px;align-items:center;margin-top:6px;"><input type="checkbox" id="ivoDupChk" ${invState.allowDuplicate ? 'checked' : ''}> Create another order for this invoice anyway</label></div>` : '';
  const refOptions = '<option value="">— select reference —</option>' + (invState.users || []).map(u =>
    `<option value="${invEsc(u.username)}" ${u.username === invState.reference ? 'selected' : ''}>${invEsc(u.name || u.username)} (${invEsc(u.username)}${u.role === 'distributor' ? ' · Sales' : (u.role ? ' · ' + invEsc(String(u.role).replace('_', ' ')) : '')})</option>`).join('');
  const payOptions = '<option value="">— select payment mode —</option>' + PAYMENT_MODES.map(m => `<option value="${m.value}" ${m.value === invState.paymentMode ? 'selected' : ''}>${m.label}</option>`).join('');

  document.getElementById('invoiceBody').innerHTML = `
    <div class="ivo-head">
      <div><h3>Add Order by Invoice — review</h3>
        <span class="ivo-sub">${invEsc(invState.fileName)} · Invoice <b>${invEsc(inv.invoice_no)}</b>${inv.invoice_date_text ? ' dated ' + invEsc(inv.invoice_date_text) : ''} · invoice total ${invMoney(inv.total_amount)}
          ${inv.dispatched_through ? ' · ' + invEsc(inv.dispatched_through) : ''}${inv.destination ? ' → ' + invEsc(inv.destination) : ''}</span></div>
      <div style="display:flex;gap:8px;align-items:center;">
        <button type="button" class="ivo-btn sec" data-act="reupload">Use another file</button>
        <button type="button" class="ivo-x" data-act="close" title="Close">&times;</button>
      </div>
    </div>
    ${dupHtml}${warnHtml}
    <div id="ivoCheck"></div>
    ${invCustomerHtml()}
    <div class="ivo-sec"><h4><i class="fa-solid fa-boxes-stacked"></i> Products <span class="ivo-sub">Every field is editable. Serial numbers are checked against live stock.</span></h4>
      <div id="ivoItems">${invState.items.map(invItemHtml).join('')}</div></div>
    <div class="ivo-sec"><h4><i class="fa-solid fa-credit-card"></i> Payment &amp; order details</h4>
      <div class="ivo-grid">
        <label class="ivo-f${invState.paymentMode ? '' : ' miss'}"><span>Payment mode ${invState.paymentGuess ? '<em class="ivo-tag warn">guessed from invoice — confirm</em>' : '<em class="ivo-tag miss">not on invoice</em>'}</span>
          <select id="ivoPayMode" data-req="1">${payOptions}</select>${invState.paymentNote ? `<span class="ivo-sub">${invEsc(invState.paymentNote)}</span>` : ''}</label>
        <div class="ivo-f full" id="ivoPayExtra" style="grid-column:1/-1;"></div>
        <label class="ivo-f${invState.reference ? '' : ' miss'}"><span>Reference ${invState.reference ? '<em class="ivo-tag ok">matched from invoice</em>' : '<em class="ivo-tag miss">required</em>'}</span>
          <select id="ivoRef" data-req="1">${refOptions}</select>${invState.referenceNote ? `<span class="ivo-sub">${invEsc(invState.referenceNote)}</span>` : ''}</label>
        <label class="ivo-f"><span>Warranty</span>
          <select id="ivoYears">${[1, 2, 3, 4, 5].map(y => `<option value="${y}" ${y === invState.warrantyYears ? 'selected' : ''}>${y === 1 ? 'Standard (1 year)' : y + ' years (extended)'}</option>`).join('')}</select></label>
        <label class="ivo-f" id="ivoWChargeBox" style="display:${invState.warrantyYears > 1 ? 'flex' : 'none'};"><span>Extended warranty charge (₹)</span>
          <input type="number" min="0" step="any" id="ivoWCharge" value="${invEsc(invState.warrantyCharge || '')}"></label>
        <label class="ivo-f"><span>Discount (₹)</span><input type="number" min="0" step="any" id="ivoDiscount" value="${invEsc(invState.discount || 0)}"></label>
        <label class="ivo-f full"><span>Order remarks</span><textarea id="ivoRemarks" rows="2">${invEsc(invState.remarks)}</textarea></label>
      </div>
      <div class="ivo-foot" style="margin-top:14px;align-items:flex-start;"><div id="ivoDiffNote" class="ivo-sub" style="max-width:520px;"></div><div class="ivo-totals" id="ivoTotals"></div></div>
    </div>
    <div class="ivo-foot">
      <button type="button" class="ivo-btn sec" data-act="close">Cancel</button>
      <button type="button" class="ivo-btn go" id="ivoCreateBtn" data-act="create"><i class="fa-solid fa-check"></i> Create Order</button>
    </div>`;

  if (invState.paymentMode) invRenderPayExtra(true);
  invRefreshDerived();
}

function invRenderPayExtra(initial) {
  const box = document.getElementById('ivoPayExtra');
  if (!box) return;
  invSyncWiz();
  renderPaymentExtra(invState.paymentMode, box);
  if (initial && invState.paymentMode === 'Credit' && invState.paymentGuess && invState.paymentGuess.days) {
    const sel = document.getElementById('creditDaysSelect'), manual = document.getElementById('creditDaysManual');
    const d = String(invState.paymentGuess.days);
    if (sel && [...sel.options].some(o => o.value === d)) sel.value = d;
    else if (sel && manual) { sel.value = 'manual'; manual.style.display = 'block'; manual.value = d; }
  }
}

function invSerialStatusHtml(it) {
  const rows = invSerialRows(it);
  if (!rows.length) return '<div class="ivo-sub">No serial numbers listed — units will be auto-picked from stock (oldest first).</div>';
  const ok = rows.filter(r => r.state === 'in_stock'), pend = rows.filter(r => r.state === 'pending'), bad = rows.filter(r => r.state !== 'in_stock' && r.state !== 'pending');
  const show = bad.slice(0, 8), more = bad.slice(8);
  const probRow = r => `<div class="ivo-prob"><b>${invEsc(r.sn)}</b> — ${invEsc(r.message)}</div>`;
  return `
    <div class="ivo-chips">
      <span class="ivo-badge ok">${ok.length} of ${rows.length} serial(s) in stock</span>
      ${bad.length ? `<span class="ivo-badge bad">${bad.length} problem</span>` : ''}${pend.length ? `<span class="ivo-badge warn">${pend.length} checking…</span>` : ''}
      <button type="button" class="ivo-link" data-act="recheck" data-uid="${it.uid}">Re-check stock</button>
      ${bad.length ? `<button type="button" class="ivo-link" data-act="rm-bad" data-uid="${it.uid}">Remove the ${bad.length} problem serial(s) from this line</button>` : ''}
    </div>
    ${show.map(probRow).join('')}${more.length ? `<details><summary class="ivo-sub" style="cursor:pointer;">and ${more.length} more</summary>${more.map(probRow).join('')}</details>` : ''}`;
}

function invRefreshDerived() {
  invSyncWiz();
  invState.items.forEach(it => {
    const line = (Number(it.price) || 0) * (Number(it.qty) || 0);
    const l = document.getElementById('ivoLine-' + it.uid);
    if (l) l.textContent = invMoney(line + line * (Number(it.tax) || 0) / 100);
    const s = document.getElementById('ivoSer-' + it.uid);
    if (s) s.innerHTML = invSerialStatusHtml(it);
    const m = document.getElementById('ivoMatch-' + it.uid);
    if (m) m.innerHTML = invMatchBadge(it);
  });
  const t = invTotals(), inv = invState.parsed.invoice;
  const tb = document.getElementById('ivoTotals');
  if (tb) tb.innerHTML = `
    <div><span>Subtotal</span><span>${invMoney(t.sub)}</span></div><div><span>GST</span><span>${invMoney(t.tax)}</span></div>
    <div><span>Discount</span><span>− ${invMoney(t.disc)}</span></div>${t.wc ? `<div><span>Extended warranty</span><span>${invMoney(t.wc)}</span></div>` : ''}
    <div class="grand"><span>Order total</span><span>${invMoney(t.grand)}</span></div>
    <div class="ivo-sub"><span>Invoice total</span><span>${invMoney(inv.total_amount)}</span></div>`;
  const diff = invR2(t.grand - inv.total_amount), dn = document.getElementById('ivoDiffNote');
  if (dn) {
    if (Math.abs(diff) < 1) dn.innerHTML = '<span style="color:#15803d;"><i class="fa-solid fa-circle-check"></i> Order total matches the invoice total.</span>';
    else if (diff > 0) dn.innerHTML = `<span style="color:#b45309;">Order total is ${invMoney(diff)} higher than the invoice.</span> <button type="button" class="ivo-link" data-act="adjust-discount">Set discount to ${invMoney((Number(invState.discount) || 0) + diff)} to match</button>`;
    else dn.innerHTML = `<span style="color:#b45309;">Order total is ${invMoney(-diff)} lower than the invoice total (freight / round-off lines are not added automatically).</span>`;
  }
  const issues = invIssues(), ck = document.getElementById('ivoCheck');
  if (ck) ck.innerHTML = issues.length
    ? `<div class="ivo-check todo"><b><i class="fa-solid fa-list-check"></i> ${issues.length} thing(s) still need your attention before the order can be created</b><ul>${issues.map(i => `<li>${invEsc(i)}</li>`).join('')}</ul></div>`
    : '<div class="ivo-check done"><b><i class="fa-solid fa-circle-check"></i> Everything is filled in — review once and create the order.</b></div>';
  const sv = document.getElementById('ivoCustSave');
  if (sv) sv.style.display = invCustomerChanged() ? 'flex' : 'none';
}


function invItem(uid) { return invState.items.find(i => i.uid === uid); }

function invScheduleRecheck(it, force) {
  clearTimeout(invRecheckTimer);
  invRecheckTimer = setTimeout(() => invRecheckSerials(it, force), 600);
}

async function invRecheckSerials(it, force) {
  if (force) it.serialInfo = {};
  const need = invParseSerials(it.serialText).filter(sn => !it.serialInfo[sn.toLowerCase()]);
  if (!need.length) { invRefreshDerived(); return; }
  try {
    const data = await invCallCheck({ items: [{ serial_numbers: need }] });
    const per = (data.items && data.items[0] && data.items[0].serials) || {};
    Object.keys(per).forEach(sn => { it.serialInfo[sn.toLowerCase()] = per[sn]; });
    need.forEach(sn => { if (!it.serialInfo[sn.toLowerCase()]) it.serialInfo[sn.toLowerCase()] = { state: 'unknown', message: 'Could not be checked' }; });
  } catch (err) {
    if (err.message === 'unauthorized' || err.message === 'forbidden') return;
    need.forEach(sn => { it.serialInfo[sn.toLowerCase()] = { state: 'unknown', message: 'Check failed: ' + err.message }; });
  }
  invRefreshDerived();
}

function invOnInput(e) {
  if (invState.stage !== 'review') return;
  const t = e.target;
  if (t.dataset.req && t.closest('.ivo-f')) t.closest('.ivo-f').classList.toggle('miss', !String(t.value).trim());
  if (t.dataset.cust) { invState.customer[t.dataset.cust] = t.value; invRefreshDerived(); return; }
  if (t.dataset.ship) { invState.ship[t.dataset.ship] = t.value; invRefreshDerived(); return; }
  if (t.dataset.item) {
    const it = invItem(t.dataset.item); if (!it) return;
    const f = t.dataset.f;
    if (f === 'qty') it.qty = t.value;
    else if (f === 'price') it.price = t.value;
    else if (f === 'tax') it.tax = t.value;
    else if (f === 'serials') {
      it.serialText = t.value;
      const n = invParseSerials(it.serialText).length;
      if (n > 0) { it.qty = n; const q = document.querySelector(`[data-item="${it.uid}"][data-f="qty"]`); if (q) q.value = n; }
      invScheduleRecheck(it);
    }
    invRefreshDerived(); return;
  }
  if (t.id === 'ivoDiscount') invState.discount = t.value;
  else if (t.id === 'ivoWCharge') invState.warrantyCharge = t.value;
  else if (t.id === 'ivoRemarks') invState.remarks = t.value;
  else return;
  invRefreshDerived();
}

function invOnChange(e) {
  if (invState.stage !== 'review') return;
  const t = e.target;
  if (t.dataset.item && t.dataset.f === 'product') {
    const it = invItem(t.dataset.item); if (!it) return;
    it.catKey = t.value; it.matchedBy = t.value ? 'manual' : '';
    t.closest('.ivo-f').classList.toggle('miss', !t.value);
  } else if (t.id === 'ivoPayMode') {
    invState.paymentMode = t.value; invState.paymentGuess = null; invRenderPayExtra(false);
    t.closest('.ivo-f').classList.toggle('miss', !t.value);
  } else if (t.id === 'ivoRef') {
    invState.reference = t.value; t.closest('.ivo-f').classList.toggle('miss', !t.value);
  } else if (t.id === 'ivoYears') {
    invState.warrantyYears = Number(t.value) || 1;
    if (invState.warrantyYears === 1) invState.warrantyCharge = 0;
    document.getElementById('ivoWChargeBox').style.display = invState.warrantyYears > 1 ? 'flex' : 'none';
  } else if (t.id === 'ivoShipDiff') {
    invState.ship.different = t.checked; document.getElementById('ivoShipBox').style.display = t.checked ? 'grid' : 'none';
  } else if (t.id === 'ivoDupChk') invState.allowDuplicate = t.checked;
  else if (t.id === 'ivoCustSaveChk') invState.saveCustomerChanges = t.checked;
  else return;
  invRefreshDerived();
}

function invOnClick(e) {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const act = b.dataset.act;
  if (act === 'close') {
    if (invState.stage === 'review' && !confirm('Close without creating the order? What you entered here will be lost.')) return;
    invClose();
  } else if (act === 'reupload') { invReset(); invRenderUpload(); }
  else if (act === 'create') invCreateOrder();
  else if (act === 'remove-item') {
    if (invState.items.length <= 1 && !confirm('This is the last product line. Remove it anyway?')) return;
    invState.items = invState.items.filter(i => i.uid !== b.dataset.uid);
    document.getElementById('ivoItems').innerHTML = invState.items.map(invItemHtml).join('');
    invRefreshDerived();
  } else if (act === 'recheck') { const it = invItem(b.dataset.uid); if (it) { invRefreshDerived(); invRecheckSerials(it, true); } }
  else if (act === 'rm-bad') {
    const it = invItem(b.dataset.uid); if (!it) return;
    const keep = invSerialRows(it).filter(r => r.state === 'in_stock').map(r => r.sn);
    it.serialText = keep.join(', '); if (keep.length) it.qty = keep.length;
    const ta = document.querySelector(`[data-item="${it.uid}"][data-f="serials"]`); if (ta) ta.value = it.serialText;
    const q = document.querySelector(`[data-item="${it.uid}"][data-f="qty"]`); if (q) q.value = it.qty;
    invRefreshDerived();
  } else if (act === 'adjust-discount') {
    const t = invTotals(), diff = invR2(t.grand - invState.parsed.invoice.total_amount);
    invState.discount = invR2((Number(invState.discount) || 0) + diff);
    const d = document.getElementById('ivoDiscount'); if (d) d.value = invState.discount;
    invRefreshDerived();
  }
}


async function invCreateOrder() {
  if (invState.busy) return;
  invSyncWiz();
  const issues = invIssues();
  if (issues.length) { alert('Please fix these first:\n\n• ' + issues.join('\n• ')); const ck = document.getElementById('ivoCheck'); if (ck) ck.scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
  let paymentDetails;
  try { paymentDetails = buildPaymentDetails(invState.paymentMode); } catch (err) { alert(err.message); return; }

  const btn = document.getElementById('ivoCreateBtn');
  invState.busy = true; btn.disabled = true; btn.textContent = 'Creating…';
  const post = async (url, body) => {
    const res = await apiFetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || 'request failed');
    return data;
  };
  try {
    const c = invState.customer;
    const custFields = { company_name: c.company_name.trim(), company_address: c.company_address.trim(), gst_number: String(c.gst_number || '').trim(),
      contractor_person: String(c.contractor_person || '').trim(), contractor_number: String(c.contractor_number || '').trim(), contractor_email: String(c.contractor_email || '').trim() };
    if (!invState.customerId) {
      const data = await post('/customer/create', { ...custFields, credit_limit: Number(c.credit_limit) || 0 });
      invState.customerId = data.customer_id; invState.customerOrig = { ...c }; invState.customerMatchedBy = 'created';   // a retry must not create it twice
    } else if (invCustomerChanged() && invState.saveCustomerChanges) {
      await post(`/customer/update/${invState.customerId}`, { updated_values: custFields });
      invState.customerOrig = { ...c };
    }

    const inv = invState.parsed.invoice;
    const payload = {
      customer_id: invState.customerId, customer: {},
      items: invState.items.map(it => {
        const e = invCatalogEntry(it.catKey);
        return { product_id: e.product_id, product_name: e.product_name, model_no: e.model_no || '', quantity: Number(it.qty), price: Number(it.price),
          tax_rate: Number(it.tax) || 0, serial_numbers: invParseSerials(it.serialText) };
      }),
      payment_mode: invState.paymentMode, payment_details: paymentDetails, reference: invState.reference,
      discount: Number(invState.discount) || 0, warranty_years: invState.warrantyYears,
      warranty_charge: invState.warrantyYears > 1 ? (Number(invState.warrantyCharge) || 0) : 0,
      remarks: (invState.remarks || '').trim(),
      invoice_no: inv.invoice_no, invoice_date: inv.invoice_date || inv.invoice_date_text || '', buyer_order_no: inv.buyer_order_no || '',
      ship_to_different: !!invState.ship.different,
      ship_to_address: invState.ship.different ? { company_name: invState.ship.name.trim(), address: invState.ship.address.trim() } : null,
      allow_duplicate_invoice: !!invState.allowDuplicate
    };
    await post('/order/create_order/', payload);
    invClose(); resetWizard(); invReset();
    await loadOrders(); await loadInventoryForOrders();
    alert(`Order created from invoice ${inv.invoice_no}.`);
  } catch (err) {
    if (err.message !== 'unauthorized' && err.message !== 'forbidden') alert(err.message);
  } finally {
    invState.busy = false;
    const b2 = document.getElementById('ivoCreateBtn');
    if (b2) { b2.disabled = false; b2.innerHTML = '<i class="fa-solid fa-check"></i> Create Order'; }
  }
}

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', () => {
    const btn = document.getElementById('invoiceOrderBtn');
    if (!btn) return;
    const role = typeof getRole === 'function' ? getRole() : '';
    if (role !== 'admin' && role !== 'accounts') { btn.style.display = 'none'; return; }
    btn.addEventListener('click', openInvoiceOrder);
  });
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { parseTallyInvoiceRows, invDate, invNum, invParseSerials, invGuessPayment };
}