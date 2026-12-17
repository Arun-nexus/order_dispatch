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
  reference: '', referenceNote: '', warrantyYears: 1, warrantyCharge: 0, discount: 0, remarks: '',
  inv: { invoice_no: '', invoice_date: '', date_text: '', buyer_order_no: '' }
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
        model_no: p.model_no || '', product_type: type, stock: 0, price: p.price, tax_rate: p.tax_rate, lots: [] };
      map.set(key, row);
    }
    row.stock += Number(p.quantity) || 0;
    if (p._id) row.lots.push({ id: String(p._id), lot_no: p.lot_no || '', quantity: Number(p.quantity) || 0, purchase_date: p.purchase_date || '', supplier: p.supplier || '' });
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
    warrantyYears: 1, warrantyCharge: 0, discount: 0, remarks: '',
    inv: { invoice_no: '', invoice_date: '', date_text: '', buyer_order_no: '' }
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
  invState.items.forEach(invAutoProductFromSerials);   // serials win over whatever the invoice calls the product

  const inv = parsed.invoice;
  invState.inv = { invoice_no: inv.invoice_no || '', invoice_date: inv.invoice_date || '', date_text: inv.invoice_date_text || '',
    buyer_order_no: inv.buyer_order_no || '' };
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

function invCatalogEntryForInfo(info) {
  if (!info || info.state !== 'in_stock' || !info.product_name) return null;
  const same = c => invSlug(c.product_name) === invSlug(info.product_name) && invSlug(c.model_no) === invSlug(info.model_no || '');
  return invState.catalog.find(c => same(c) && c.product_type === (info.product_type || 'product')) || invState.catalog.find(same) || null;
}

// The serial number decides the product (inventory's own name) - the name on the tax invoice is ignored.
function invAutoProductFromSerials(it) {
  for (const sn of invParseSerials(it.serialText)) {
    const hit = invCatalogEntryForInfo(it.serialInfo[sn.toLowerCase()]);
    if (!hit) continue;
    if (it.catKey !== hit.key) {
      it.catKey = hit.key; it.matchedBy = 'serials';
      const sel = document.querySelector(`select[data-item="${it.uid}"][data-f="product"]`);
      if (sel) { sel.value = hit.key; const lab = sel.closest('.ivo-f'); if (lab) lab.classList.remove('miss'); }
      invFillDefaults(it);
    }
    return;
  }
}

function invSerialRows(it) {
  const sel = invCatalogEntry(it.catKey);
  return invParseSerials(it.serialText).map(sn => {
    const info = it.serialInfo[sn.toLowerCase()];
    if (!info) return { sn, state: 'pending', message: 'Checking…' };
    // The invoice wording never matters: a serial that is in stock is fine whatever the invoice calls the product.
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
  if (invState.dup && !invState.allowDuplicate) out.push(`Invoice ${invState.inv.invoice_no} is already linked to order ${String(invState.dup.order_id).slice(0, 8)} — tick "create anyway" or cancel.`);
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
    .ivo-btn[disabled]{opacity:.6;cursor:wait}
    .ivo-tools{display:flex;gap:18px;flex-wrap:wrap;margin-top:10px}
    #invInvModal{position:fixed;inset:0;background:rgba(0,0,0,.5);display:none;justify-content:center;align-items:flex-start;z-index:1100;overflow-y:auto;padding:4vh 2vw}
    #invInvModal .ivi-box{background:#fff;border-radius:16px;width:min(820px,100%);padding:20px 22px 16px}
    .ivi-list{max-height:220px;overflow-y:auto;border:1px solid var(--border,#e2e8f0);border-radius:8px;padding:6px 10px;margin:6px 0 10px;background:#fff}
    .ivi-list label{display:flex;gap:8px;align-items:center;font-family:ui-monospace,Consolas,monospace;font-size:12.5px;padding:2px 0;cursor:pointer}`;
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
  const im = document.getElementById('invInvModal');
  if (im) im.style.display = 'none';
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
        <div><strong>Item ${idx + 1}: ${it.manual ? 'New product line' : invEsc(it.description)}</strong>
          <div class="ivo-sub">${it.manual ? 'Added by you — not on the invoice' : `Invoice line — ${it.hsn ? 'HSN ' + invEsc(it.hsn) + ' · ' : ''}qty ${it.invQty}${it.unit ? ' ' + invEsc(it.unit) : ''} · rate ${invMoney(it.invPrice)} · GST ${it.invTax}%`}</div></div>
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
      <div class="ivo-tools">
        <button type="button" class="ivo-link" data-act="inv-edit" data-uid="${it.uid}"><i class="fa-solid fa-pen-to-square"></i> Edit inventory of this product</button>
        <button type="button" class="ivo-link" data-act="inv-new" data-uid="${it.uid}"><i class="fa-solid fa-plus"></i> Add as new product in inventory</button>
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
    <div id="ivoDupBox">${invDupHtml()}</div>${warnHtml}
    ${invInvoiceHtml()}
    <div id="ivoCheck"></div>
    ${invCustomerHtml()}
    <div class="ivo-sec"><h4><i class="fa-solid fa-boxes-stacked"></i> Products <span class="ivo-sub">Every field is editable. Serial numbers are checked against live stock.</span></h4>
      <div id="ivoItems">${invState.items.map(invItemHtml).join('')}</div>
      <div style="margin-top:4px;"><button type="button" class="ivo-btn sec" data-act="add-item"><i class="fa-solid fa-plus"></i> Add product line</button></div></div>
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
  const fixable = rows.filter(r => ['unknown', 'returned_missing', 'hidden'].includes(r.state));
  const show = bad.slice(0, 8), more = bad.slice(8);
  const probRow = r => `<div class="ivo-prob"><b>${invEsc(r.sn)}</b> — ${invEsc(r.message)}</div>`;
  return `
    <div class="ivo-chips">
      <span class="ivo-badge ok">${ok.length} of ${rows.length} serial(s) in stock</span>
      ${bad.length ? `<span class="ivo-badge bad">${bad.length} problem</span>` : ''}${pend.length ? `<span class="ivo-badge warn">${pend.length} checking…</span>` : ''}
      <button type="button" class="ivo-link" data-act="recheck" data-uid="${it.uid}">Re-check stock</button>
      ${bad.length ? `<button type="button" class="ivo-link" data-act="rm-bad" data-uid="${it.uid}">Remove the ${bad.length} problem serial(s) from this line</button>` : ''}
      ${fixable.length ? `<button type="button" class="ivo-link" data-act="inv-add-serials" data-uid="${it.uid}">Fix ${fixable.length} serial(s) in inventory…</button>` : ''}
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
  invAutoProductFromSerials(it);
  invRefreshDerived();
}

function invOnInput(e) {
  if (invState.stage !== 'review') return;
  const t = e.target;
  if (t.dataset.req && t.closest('.ivo-f')) t.closest('.ivo-f').classList.toggle('miss', !String(t.value).trim());
  if (t.dataset.cust) { invState.customer[t.dataset.cust] = t.value; invRefreshDerived(); return; }
  if (t.dataset.ship) { invState.ship[t.dataset.ship] = t.value; invRefreshDerived(); return; }
  if (t.dataset.inv) { invState.inv[t.dataset.inv] = t.value; invRefreshDerived(); return; }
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
  if (t.dataset.inv) { if (t.dataset.inv === 'invoice_no') invRecheckDup(); return; }
  if (t.dataset.item && t.dataset.f === 'product') {
    const it = invItem(t.dataset.item); if (!it) return;
    it.catKey = t.value; it.matchedBy = t.value ? 'manual' : '';
    invFillDefaults(it);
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
    invRenderItems();
  } else if (act === 'add-item') { invAddLine(); }
  else if (act === 'inv-edit') { invOpenInvEdit(b.dataset.uid); }
  else if (act === 'inv-new') { invOpenInvNew(b.dataset.uid); }
  else if (act === 'inv-add-serials') {
    const it = invItem(b.dataset.uid); if (!it) return;
    const miss = invSerialRows(it).filter(r => r.state === 'unknown' || r.state === 'returned_missing').map(r => r.sn);
    invOpenInvEdit(it.uid, miss);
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

    const invx = { ...invState.inv };
    const payload = {
      customer_id: invState.customerId, customer: {},
      items: invState.items.flatMap(it => {
        const e = invCatalogEntry(it.catKey);
        const mk = (p, qty, sns) => ({ product_id: p.product_id, product_name: p.product_name, model_no: p.model_no || '', product_type: p.product_type || '',
          quantity: qty, price: Number(it.price), tax_rate: Number(it.tax) || 0, serial_numbers: sns });
        const sns = invParseSerials(it.serialText);
        if (!sns.length) return [mk(e, Number(it.qty), [])];
        // The name on the tax invoice is ignored: each serial is sent under the inventory product it actually belongs to.
        const groups = new Map();
        sns.forEach(sn => {
          // use the exact name / model / type stored on the serial's own inventory lot (what the server matches on)
          const info = it.serialInfo[sn.toLowerCase()];
          const p = (info && info.state === 'in_stock' && info.product_name)
            ? { product_id: info.product_id, product_name: info.product_name, model_no: info.model_no || '', product_type: info.product_type || '' }
            : { product_id: e.product_id, product_name: e.product_name, model_no: e.model_no || '', product_type: '' };
          const k = [p.product_name, p.model_no, p.product_type].join('||');
          if (!groups.has(k)) groups.set(k, { p, sns: [] });
          groups.get(k).sns.push(sn);
        });
        return [...groups.values()].map(g => mk(g.p, g.sns.length, g.sns));
      }),
      payment_mode: invState.paymentMode, payment_details: paymentDetails, reference: invState.reference,
      discount: Number(invState.discount) || 0, warranty_years: invState.warrantyYears,
      warranty_charge: invState.warrantyYears > 1 ? (Number(invState.warrantyCharge) || 0) : 0,
      remarks: (invState.remarks || '').trim(),
      invoice_no: String(invx.invoice_no || '').trim(), invoice_date: invx.invoice_date || invx.date_text || '', buyer_order_no: String(invx.buyer_order_no || '').trim(),
      ship_to_different: !!invState.ship.different,
      ship_to_address: invState.ship.different ? { company_name: invState.ship.name.trim(), address: invState.ship.address.trim() } : null,
      allow_duplicate_invoice: !!invState.allowDuplicate
    };
    await post('/order/create_order/', payload);
    invClose(); resetWizard(); invReset();
    await loadOrders(); await loadInventoryForOrders();
    alert(invx.invoice_no ? `Order created from invoice ${invx.invoice_no}.` : 'Order created.');
  } catch (err) {
    if (err.message !== 'unauthorized' && err.message !== 'forbidden') alert(err.message);
  } finally {
    invState.busy = false;
    const b2 = document.getElementById('ivoCreateBtn');
    if (b2) { b2.disabled = false; b2.innerHTML = '<i class="fa-solid fa-check"></i> Create Order'; }
  }
}

// =====================================================================================
// Full-control additions for "Add Order by Invoice":
//   - invoice no / date / buyer order no are editable
//   - add a new product line / remove a line
//   - edit the real inventory (name, model, price, GST, lot, supplier, quantity, serials, faulty)
//   - add a brand-new product to inventory without leaving the order
// =====================================================================================
const invInv = { mode: '', uid: '', entry: null, lotId: '', lot: null, removed: new Set(), busy: false, prefill: '' };
const invToday = () => new Date().toISOString().slice(0, 10);
const invIiEl = n => document.querySelector('#invInvBody [data-ii="' + n + '"]');
const invIiVal = n => { const el = invIiEl(n); return el ? String(el.value === undefined || el.value === null ? '' : el.value).trim() : ''; };
const invSame = (a, b) => String(a === undefined || a === null ? '' : a).trim() === String(b === undefined || b === null ? '' : b).trim();

function invDupHtml() {
  if (!invState.dup) return '';
  return `
    <div class="ivo-dup"><b>This invoice is already on an order.</b> Order ${invEsc(String(invState.dup.order_id).slice(0, 8))} (${invEsc(invState.dup.company_name || '-')}, ${invEsc(invState.dup.status)}) carries invoice ${invEsc(invState.inv.invoice_no)}.
      <label style="display:flex;gap:6px;align-items:center;margin-top:6px;"><input type="checkbox" id="ivoDupChk" ${invState.allowDuplicate ? 'checked' : ''}> Create another order for this invoice anyway</label></div>`;
}

function invInvoiceHtml() {
  const v = invState.inv;
  const dateHint = !v.invoice_date && v.date_text ? `<div class="ivo-sub">Invoice says: "${invEsc(v.date_text)}" — pick the date.</div>` : '';
  return `
    <div class="ivo-sec"><h4><i class="fa-solid fa-file-invoice"></i> Invoice details <span class="ivo-sub">Read from the file — change anything that is wrong.</span></h4>
      <div class="ivo-grid">
        ${invField('Invoice no.', 'data-inv="invoice_no"', v.invoice_no, { tag: 'from invoice' })}
        <div>${invField('Invoice date', 'data-inv="invoice_date"', v.invoice_date, { type: 'date' })}${dateHint}</div>
        ${invField("Buyer's order no.", 'data-inv="buyer_order_no"', v.buyer_order_no)}
      </div>
    </div>`;
}

async function invRecheckDup() {
  const no = String(invState.inv.invoice_no || '').trim();
  try {
    const data = no ? await invCallCheck({ invoice_no: no }) : { duplicate_order: null };
    invState.dup = data.duplicate_order || null;
    invState.allowDuplicate = false;
  } catch (err) {
    if (err.message === 'unauthorized' || err.message === 'forbidden') return;
    invState.dup = null;          // the server checks again when the order is created
  }
  const box = document.getElementById('ivoDupBox');
  if (box) box.innerHTML = invDupHtml();
  invRefreshDerived();
}

function invRenderItems() {
  const box = document.getElementById('ivoItems');
  if (box) box.innerHTML = invState.items.map(invItemHtml).join('');
  invRefreshDerived();
}

// a line added by hand (or newly linked to a product) takes the stock lot's price / GST when those are still blank
function invFillDefaults(it) {
  const e = invCatalogEntry(it.catKey);
  if (!e) return;
  const blank = v => v === '' || v === undefined || v === null;
  const put = (f, v) => { const el = document.querySelector(`[data-item="${it.uid}"][data-f="${f}"]`); if (el) el.value = v; };
  if (blank(it.price) && !blank(e.price)) { it.price = invNum(e.price); put('price', it.price); }
  if (blank(it.tax) && !blank(e.tax_rate)) { it.tax = invNum(e.tax_rate); put('tax', it.tax); }
}

function invAddLine() {
  const it = { uid: 'ivi' + (++invUid), description: '', hsn: '', unit: '', invQty: '', invPrice: '', invTax: '', qty: 1, price: '', tax: '',
    serialText: '', serialInfo: {}, catKey: '', matchedBy: '', notes: [], manual: true };
  invState.items.push(it);
  invRenderItems();
  const sel = document.querySelector(`[data-item="${it.uid}"][data-f="product"]`);
  if (sel) { sel.scrollIntoView({ behavior: 'smooth', block: 'center' }); sel.focus(); }
}

async function invAfterInvChange(uid, oldKey, newKey) {
  await loadInventoryForOrders();
  invState.catalog = invBuildCatalog();
  if (newKey && newKey !== oldKey && invCatalogEntry(newKey)) {
    const gone = !!oldKey && !invCatalogEntry(oldKey);        // the old product no longer exists (renamed / replaced)
    invState.items.forEach(x => { if (x.uid === uid || (gone && x.catKey === oldKey)) { x.catKey = newKey; x.matchedBy = 'manual'; } });
  }
  const it = invItem(uid);
  if (it) invFillDefaults(it);
  invRenderItems();
  await Promise.all(invState.items.map(x => invRecheckSerials(x, true)));     // stock changed — re-check every line
}

// ---------------------------------------------------------------- inventory modal shell
function invInvEnsure() {
  invEnsureStyles();
  let m = document.getElementById('invInvModal');
  if (m) return m;
  m = document.createElement('div');
  m.id = 'invInvModal';
  m.innerHTML = '<div class="ivi-box"><div id="invInvBody"></div></div>';
  document.body.appendChild(m);
  const body = m.querySelector('#invInvBody');
  body.addEventListener('click', invInvOnClick);
  body.addEventListener('input', invInvOnInput);
  body.addEventListener('change', invInvOnChange);
  return m;
}

function invInvClose() {
  const m = document.getElementById('invInvModal');
  if (m) m.style.display = 'none';
  invInv.lot = null; invInv.mode = '';
}

function invInvErr(msg) {
  const el = document.getElementById('iviErr');
  if (!el) { alert(msg); return; }
  el.textContent = msg; el.style.display = 'block';
  el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function invInvBusy(on, label) {
  invInv.busy = on;
  const b = document.getElementById('iviSaveBtn');
  if (!b) return;
  b.disabled = on;
  if (on) b.textContent = label || 'Saving…';
  else b.innerHTML = '<i class="fa-solid fa-check"></i> ' + (invInv.mode === 'new' ? 'Add to inventory' : 'Save inventory');
}

async function invInvFetchLot(lotId) {
  const res = await apiFetch('/inventory/detail?lot_id=' + encodeURIComponent(lotId));
  const data = await res.json();
  if (!res.ok) throw new Error(data.detail || 'could not load this inventory lot');
  return data.product;
}

// ---------------------------------------------------------------- EDIT existing inventory
async function invOpenInvEdit(uid, prefillSerials) {
  const it = invItem(uid);
  if (!it) return;
  const entry = invCatalogEntry(it.catKey);
  if (!entry) { alert('First select the inventory product for this line — or use "Add as new product in inventory".'); return; }
  const wanted = Object.values(it.serialInfo || {}).map(i => i && i.lot_id).filter(Boolean);
  const lot = entry.lots.find(l => wanted.includes(l.id)) || [...entry.lots].sort((a, b) => b.quantity - a.quantity)[0];
  if (!lot) { alert('No inventory lot was found for this product.'); return; }
  Object.assign(invInv, { mode: 'edit', uid, entry, removed: new Set(), prefill: (prefillSerials || []).join('\n'), lot: null });
  const modal = invInvEnsure();
  document.getElementById('invInvBody').innerHTML = '<div class="ivo-sub" style="padding:30px;text-align:center;">Loading inventory…</div>';
  modal.style.display = 'flex';
  await invInvLoadLot(lot.id);
}

async function invInvLoadLot(lotId) {
  try {
    invInv.lot = await invInvFetchLot(lotId);
    invInv.lotId = lotId;
    invInv.removed = new Set();
    invInvRenderEdit();
  } catch (err) {
    if (err.message === 'unauthorized' || err.message === 'forbidden') return;
    invInvClose();
    alert(err.message);
  }
}

function invInvSerListHtml() {
  const serials = (invInv.lot && invInv.lot.serial_numbers) || [];
  const qty = Number(invInv.lot && invInv.lot.quantity) || 0;
  const f = invIiVal('filter').toLowerCase();
  const hits = [];
  serials.forEach((sn, i) => { if (!f || String(sn).toLowerCase().includes(f)) hits.push([sn, i]); });
  if (!serials.length) return '<div class="ivo-sub">No serial numbers are saved on this lot.</div>';
  if (!hits.length) return '<div class="ivo-sub">No serial matches your search.</div>';
  return hits.slice(0, 300).map(([sn, i]) =>
    `<label><input type="checkbox" data-rmi="${i}" ${invInv.removed.has(sn) ? 'checked' : ''}> <span>${invEsc(sn)}</span>${i >= qty ? ' <em class="ivo-tag warn">outside quantity</em>' : ''}</label>`).join('')
    + (hits.length > 300 ? `<div class="ivo-sub">Showing the first 300 of ${hits.length} — use the search box to narrow down.</div>` : '');
}

function invInvRenderEdit() {
  const lot = invInv.lot, e = invInv.entry;
  const type = lot.product_type || 'product';
  const isPart = type === 'spare_parts' || type === 'service_parts';
  const serials = lot.serial_numbers || [];
  const qty = Number(lot.quantity) || 0;
  const outside = Math.max(0, serials.length - qty);
  const typeLabel = { product: 'Product', accessories: 'Accessory', spare_parts: 'Spare part', service_parts: 'Service part' }[type] || type;
  const lotPick = e.lots.length > 1
    ? `<label class="ivo-f full"><span>Inventory lot — this product has ${e.lots.length} lots, pick the one to edit</span>
        <select data-ii="lot">${e.lots.map(l => `<option value="${invEsc(l.id)}" ${l.id === invInv.lotId ? 'selected' : ''}>Lot ${invEsc(l.lot_no || '—')} · qty ${l.quantity}${l.purchase_date ? ' · ' + invEsc(l.purchase_date) : ''}${l.supplier ? ' · ' + invEsc(l.supplier) : ''}</option>`).join('')}</select></label>` : '';
  const qtyBox = type === 'product'
    ? `<div class="ivo-f"><span>Quantity in stock <em class="ivo-tag warn">follows the serial numbers</em></span><div class="ivo-line" id="iviQtyShow">${qty}</div></div>`
    : `<label class="ivo-f"><span>Quantity in stock</span><input type="number" min="0" step="1" data-ii="qty" value="${qty}"></label>`;
  const serialSec = isPart ? '<div class="ivo-sub" style="margin-top:8px;">Spare / service parts are tracked by quantity here. Edit hologram numbers from the Inventory page.</div>' : `
    <div class="ivo-sec" style="margin-top:12px;">
      <h4><i class="fa-solid fa-barcode"></i> Serial numbers <span class="ivo-sub">${serials.length} saved on this lot — tick the ones to take off this lot</span></h4>
      <input data-ii="filter" placeholder="Search current serial numbers…" spellcheck="false" style="width:100%;box-sizing:border-box;padding:8px 10px;border:1px solid var(--border,#d9e1ec);border-radius:8px;">
      <div class="ivi-list" id="iviSerList">${invInvSerListHtml()}</div>
      <label style="display:flex;gap:6px;align-items:center;font-size:12.5px;margin-bottom:10px;"><input type="checkbox" data-ii="faulty"> Ticked serial(s) are faulty — move them to Damaged stock instead of deleting them</label>
      ${outside ? `<label style="display:flex;gap:6px;align-items:center;font-size:12.5px;margin-bottom:10px;background:#fff8e6;border:1px solid #f3d9a0;border-radius:8px;padding:8px 10px;"><input type="checkbox" data-ii="syncqty"> ${outside} serial(s) are written on this lot outside its quantity (${qty}). Tick to count them — quantity becomes the number of serials.</label>` : ''}
      <label class="ivo-f"><span>Add new serial numbers (comma, space or new-line separated)</span>
        <textarea data-ii="newsn" rows="3" spellcheck="false">${invEsc(invInv.prefill)}</textarea></label>
    </div>`;
  document.getElementById('invInvBody').innerHTML = `
    <div class="ivo-head">
      <div><h3>Edit inventory — ${invEsc(lot.product_name || e.product_name)}</h3>
        <span class="ivo-sub">${typeLabel}${lot.model_no ? ' · ' + invEsc(lot.model_no) : ''} · this changes the real inventory as soon as you save.</span></div>
      <button type="button" class="ivo-x" data-act="ii-close">&times;</button>
    </div>
    <div class="ivo-dup" id="iviErr" style="display:none;"></div>
    <div class="ivo-grid">
      ${lotPick}
      ${invField('Product name', 'data-ii="name"', lot.product_name, { required: true })}
      ${isPart ? '' : invField('Model no.', 'data-ii="model"', lot.model_no)}
      ${invField('Price / unit (₹)', 'data-ii="price"', lot.price)}
      ${invField('GST %', 'data-ii="tax"', lot.tax_rate)}
      ${invField('Lot no.', 'data-ii="lotno"', lot.lot_no)}
      ${invField('Supplier', 'data-ii="supplier"', lot.supplier)}
      ${qtyBox}
    </div>
    ${serialSec}
    <div class="ivo-grid" id="iviRecv" style="display:none;margin-top:10px;">
      ${invField('Date the new units arrived', 'data-ii="recv"', invToday(), { type: 'date', required: true })}
      ${invField('Warranty until (optional)', 'data-ii="warr"', '', { type: 'date' })}
    </div>
    <div class="ivo-sub" id="iviSummary" style="margin:10px 0;"></div>
    <div class="ivo-foot">
      <button type="button" class="ivo-btn sec" data-act="ii-close">Cancel</button>
      <button type="button" class="ivo-btn go" id="iviSaveBtn" data-act="ii-save-edit"><i class="fa-solid fa-check"></i> Save inventory</button>
    </div>`;
  invInvRefresh();
}

function invInvCalc() {
  const lot = invInv.lot, type = lot.product_type || 'product';
  const serials = lot.serial_numbers || [];
  const tracked = type === 'product' || type === 'accessories';
  const added = tracked ? invParseSerials((invIiEl('newsn') || {}).value) : [];
  const removed = tracked ? [...invInv.removed] : [];
  const sync = type === 'product' && !!(invIiEl('syncqty') && invIiEl('syncqty').checked);
  const oldQty = Number(lot.quantity) || 0;
  const serialChange = added.length > 0 || removed.length > 0 || sync;
  let newQty;
  if (type === 'product') newQty = serialChange ? serials.length - removed.length + added.length : oldQty;
  else { const el = invIiEl('qty'); newQty = el && String(el.value).trim() !== '' ? Math.floor(Number(el.value)) : oldQty; }
  return { type, tracked, added, removed, sync, serialChange, oldQty, newQty, serials };
}

function invInvRefresh() {
  if (invInv.mode !== 'edit' || !invInv.lot) return;
  const c = invInvCalc();
  const qs = document.getElementById('iviQtyShow');
  if (qs) qs.textContent = c.newQty === c.oldQty ? String(c.oldQty) : `${c.oldQty} → ${c.newQty}`;
  const sm = document.getElementById('iviSummary');
  if (sm) {
    const parts = [];
    if (c.tracked) parts.push(`Serials: ${c.serials.length} − ${c.removed.length} removed + ${c.added.length} new = ${c.serials.length - c.removed.length + c.added.length}`);
    parts.push(`Stock quantity: ${c.oldQty} → ${Number.isFinite(c.newQty) ? c.newQty : '?'}`);
    sm.textContent = parts.join('   ·   ');
  }
  const rv = document.getElementById('iviRecv');
  if (rv) rv.style.display = c.newQty > c.oldQty ? 'grid' : 'none';
}

async function invInvSaveEdit() {
  if (invInv.busy || !invInv.lot) return;
  const lot = invInv.lot, c = invInvCalc();
  const isPart = c.type === 'spare_parts' || c.type === 'service_parts';

  const name = invIiVal('name');
  if (!name) return invInvErr('Product name cannot be empty.');
  const uv = {};
  if (!invSame(name, lot.product_name)) uv.product_name = name;
  if (!isPart && !invSame(invIiVal('model'), lot.model_no)) uv.model_no = invIiVal('model');
  const price = invIiVal('price');
  if (!invSame(price, lot.price)) {
    if (price === '' || !(Number(price.replace(/,/g, '')) >= 0)) return invInvErr('Price must be a valid number.');
    uv.price = price;
  }
  const tax = invIiVal('tax');
  if (!invSame(tax, lot.tax_rate)) {
    if (tax === '' || !(Number(tax) >= 0)) return invInvErr('GST % must be a valid number.');
    uv.tax_rate = Number(tax);
  }
  if (!invSame(invIiVal('lotno'), lot.lot_no)) uv.lot_no = invIiVal('lotno');
  if (!invSame(invIiVal('supplier'), lot.supplier)) uv.supplier = invIiVal('supplier');

  if (!Number.isFinite(c.newQty) || c.newQty < 0) return invInvErr('Quantity must be 0 or more.');
  const has = (list, sn) => list.some(x => String(x).trim().toLowerCase() === String(sn).trim().toLowerCase());
  const dupes = c.added.filter(sn => has(c.serials, sn) && !has(c.removed, sn));
  if (dupes.length) return invInvErr(`Already on this lot: ${dupes.slice(0, 8).join(', ')}${dupes.length > 8 ? '…' : ''} — take them out of "new serial numbers".`);
  if (c.type === 'product' ? c.serialChange : c.newQty !== c.oldQty) uv.quantity = c.newQty;

  let recv = '', warr = '';
  if (c.newQty > c.oldQty) {
    recv = invIiVal('recv'); warr = invIiVal('warr');
    if (!recv) return invInvErr(`You are adding ${c.newQty - c.oldQty} unit(s) — enter the date they arrived.`);
    if (warr && warr < recv) return invInvErr('Warranty-until cannot be before the arrival date.');
  }
  if (!Object.keys(uv).length && !c.added.length && !c.removed.length) return invInvErr('Nothing was changed.');

  const faulty = !!(invIiEl('faulty') && invIiEl('faulty').checked);
  const body = { updated_values: uv, new_serial_numbers: c.added,
    remove_serial_numbers: faulty ? [] : c.removed, faulty_serial_numbers: faulty ? c.removed : [] };
  if (recv) { body.batch_received_date = recv; if (warr) body.batch_warranty_until = warr; }

  invInvBusy(true);
  let ok = false;
  try {
    const res = await apiFetch('/inventory/update/' + encodeURIComponent(invInv.lotId), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || 'inventory update failed');
    ok = true;
  } catch (err) {
    if (err.message !== 'unauthorized' && err.message !== 'forbidden') invInvErr(err.message);
  } finally {
    invInvBusy(false);
  }
  if (!ok) return;
  const newKey = [invSlug(uv.product_name !== undefined ? uv.product_name : lot.product_name),
    invSlug(uv.model_no !== undefined ? uv.model_no : lot.model_no), lot.product_type || 'product'].join('||');
  const oldKey = invInv.entry.key, uid = invInv.uid;
  invInvClose();
  await invAfterInvChange(uid, oldKey, newKey);
}

// ---------------------------------------------------------------- NEW product in inventory
function invOpenInvNew(uid) {
  const it = invItem(uid);
  if (!it) return;
  Object.assign(invInv, { mode: 'new', uid, entry: null, lot: null, lotId: '', removed: new Set(), prefill: '' });
  const modal = invInvEnsure();
  const taxGuess = it.tax === '' || it.tax === undefined ? '' : Math.round(Number(it.tax) || 0);
  document.getElementById('invInvBody').innerHTML = `
    <div class="ivo-head">
      <div><h3>Add new product to inventory</h3>
        <span class="ivo-sub">Creates a new stock entry and links this order line to it. If a product with the same name + model already exists, use "Edit inventory" on it instead.</span></div>
      <button type="button" class="ivo-x" data-act="ii-close">&times;</button>
    </div>
    <div class="ivo-dup" id="iviErr" style="display:none;"></div>
    <div class="ivo-grid">
      <label class="ivo-f"><span>Type</span><select data-ii="ptype"><option value="product">Product (serial numbers)</option><option value="accessories">Accessory</option></select></label>
      ${invField('Product name', 'data-ii="name"', it.description, { required: true })}
      ${invField('Model no.', 'data-ii="model"', '')}
      ${invField('Price / unit (₹)', 'data-ii="price"', it.price, { required: true })}
      ${invField('GST %', 'data-ii="tax"', taxGuess)}
      ${invField('Purchase / arrival date', 'data-ii="pdate"', invToday(), { type: 'date' })}
      ${invField('Lot no.', 'data-ii="lotno"', '')}
      ${invField('Supplier', 'data-ii="supplier"', '')}
      ${invField('Supplier invoice no.', 'data-ii="invno"', '')}
      <label class="ivo-f" id="iviQtyBox" style="display:none;"><span>Quantity</span><input type="number" min="1" step="1" data-ii="qty" value="${invEsc(it.qty || 1)}"></label>
    </div>
    <label class="ivo-f" style="margin-top:10px;"><span id="iviSnLabel">Serial numbers — one per unit; quantity = number of serials</span>
      <textarea data-ii="newsn" rows="4" spellcheck="false">${invEsc(it.serialText)}</textarea></label>
    <div class="ivo-sub" id="iviNewNote" style="margin:6px 0 10px;"></div>
    <div class="ivo-foot">
      <button type="button" class="ivo-btn sec" data-act="ii-close">Cancel</button>
      <button type="button" class="ivo-btn go" id="iviSaveBtn" data-act="ii-save-new"><i class="fa-solid fa-check"></i> Add to inventory</button>
    </div>`;
  modal.style.display = 'flex';
  invInvNewRefresh();
}

function invInvNewRefresh() {
  const type = invIiVal('ptype') || 'product';
  const qb = document.getElementById('iviQtyBox');
  if (qb) qb.style.display = type === 'accessories' ? 'flex' : 'none';
  const lb = document.getElementById('iviSnLabel');
  if (lb) lb.textContent = type === 'product' ? 'Serial numbers — one per unit; quantity = number of serials' : 'Serial numbers (optional for accessories — if given, they set the quantity)';
  const n = invParseSerials((invIiEl('newsn') || {}).value).length;
  const nt = document.getElementById('iviNewNote');
  if (nt) nt.textContent = (type === 'accessories' ? 'Accessories need a supplier and a supplier invoice no. ' : '') + (n ? `${n} serial number(s) entered.` : '');
}

async function invInvSaveNew() {
  if (invInv.busy) return;
  const it = invItem(invInv.uid);
  const type = invIiVal('ptype') || 'product';
  const name = invIiVal('name');
  if (!name) return invInvErr('Product name is required.');
  const price = invIiVal('price');
  if (price === '' || !(Number(price.replace(/,/g, '')) >= 0)) return invInvErr('Enter the price per unit.');
  const taxRaw = invIiVal('tax');
  const tax = taxRaw === '' ? 0 : Number(taxRaw);
  if (!(tax >= 0)) return invInvErr('GST % must be a valid number.');
  const serials = invParseSerials((invIiEl('newsn') || {}).value);
  let qty;
  if (type === 'product') {
    if (!serials.length) return invInvErr('A product needs serial numbers — its quantity is the number of serials.');
    qty = serials.length;
  } else {
    qty = serials.length || Math.floor(Number(invIiVal('qty')) || 0);
    if (qty < 1) return invInvErr('Enter the quantity.');
    if (!invIiVal('supplier')) return invInvErr('Supplier is required for accessories.');
    if (!invIiVal('invno')) return invInvErr('Supplier invoice no. is required for accessories.');
  }
  const body = { product_name: name, product_id: ' ', quantity: qty, purchase_date: invIiVal('pdate') || invToday(), lot_no: invIiVal('lotno'),
    supplier: invIiVal('supplier'), price: price, tax_rate: Math.round(tax), model_no: invIiVal('model'), invoice_no: invIiVal('invno'),
    serial_numbers: serials, product_type: type, payment_mode: '' };

  invInvBusy(true);
  let ok = false;
  try {
    const res = await apiFetch('/inventory/create', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json();
    if (!res.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'could not add this product to inventory');
    ok = true;
  } catch (err) {
    if (err.message !== 'unauthorized' && err.message !== 'forbidden') invInvErr(err.message);
  } finally {
    invInvBusy(false);
  }
  if (!ok) return;
  const newKey = [invSlug(name), invSlug(body.model_no), type].join('||');
  const uid = invInv.uid, oldKey = it ? it.catKey : '';
  invInvClose();
  await invAfterInvChange(uid, oldKey, newKey);
}

// ---------------------------------------------------------------- inventory modal events
function invInvOnClick(e) {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const act = b.dataset.act;
  if (act === 'ii-close') invInvClose();
  else if (act === 'ii-save-edit') invInvSaveEdit();
  else if (act === 'ii-save-new') invInvSaveNew();
}

function invInvOnInput(e) {
  const t = e.target;
  if (t.dataset.ii === 'filter') { const l = document.getElementById('iviSerList'); if (l) l.innerHTML = invInvSerListHtml(); return; }
  if (invInv.mode === 'edit' && (t.dataset.ii === 'newsn' || t.dataset.ii === 'qty')) invInvRefresh();
  else if (invInv.mode === 'new' && t.dataset.ii === 'newsn') invInvNewRefresh();
}

function invInvOnChange(e) {
  const t = e.target;
  if (t.dataset.rmi !== undefined && invInv.lot) {
    const sn = (invInv.lot.serial_numbers || [])[Number(t.dataset.rmi)];
    if (sn !== undefined) { if (t.checked) invInv.removed.add(sn); else invInv.removed.delete(sn); }
    invInvRefresh();
  } else if (t.dataset.ii === 'lot') {
    invInv.prefill = invIiVal('newsn');
    invInvLoadLot(t.value);
  } else if (t.dataset.ii === 'syncqty' || t.dataset.ii === 'faulty') invInvRefresh();
  else if (t.dataset.ii === 'ptype') invInvNewRefresh();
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