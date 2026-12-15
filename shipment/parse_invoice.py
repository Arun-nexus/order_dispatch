import re
import io
from datetime import datetime

try:
    import pdfplumber
except ImportError:
    pdfplumber = None

CUR_WORDS = {"USD", "EUR", "GBP", "CNY", "RMB", "JPY", "AED", "SGD", "INR"}
CUR_SYMBOLS = {"$": "USD", "€": "EUR", "£": "GBP", "¥": "CNY", "₹": "INR"}
NUM = r"\d[\d,]*(?:\.\d+)?"
ROW_RE = re.compile(rf"^(\d{{1,3}})\s+(.+?)\s+({NUM})\s+({NUM})\s+({NUM})$")
DATE_FORMATS = ("%Y-%m-%d", "%Y/%m/%d", "%d-%m-%Y", "%d/%m/%Y", "%d.%m.%Y", "%d-%b-%Y", "%d %b %Y", "%b %d, %Y", "%B %d, %Y", "%d %B %Y")


def _num(v):
    try:
        return float(str(v).replace(",", ""))
    except ValueError:
        return 0.0


def _norm_date(text):
    text = (text or "").strip()
    for fmt in DATE_FORMATS:
        try:
            return datetime.strptime(text, fmt).strftime("%Y-%m-%d")
        except ValueError:
            continue
    return ""


def _group_lines(page, tol=3):
    words = page.extract_words(keep_blank_chars=False, use_text_flow=False)
    words.sort(key=lambda w: (round(w["top"]), w["x0"]))
    lines, cur, cur_top = [], [], None
    for w in words:
        if cur_top is None or abs(w["top"] - cur_top) <= tol:
            cur.append(w)
            cur_top = w["top"] if cur_top is None else cur_top
        else:
            lines.append(cur)
            cur, cur_top = [w], w["top"]
    if cur:
        lines.append(cur)
    return [" ".join(x["text"] for x in sorted(l, key=lambda w: w["x0"])) for l in lines]


def _read_pages(data):
    pages = []
    with pdfplumber.open(io.BytesIO(data)) as pdf:
        for page in pdf.pages:
            pages.append({"lines": _group_lines(page), "text": page.extract_text() or "", "tables": page.extract_tables() or []})
    return pages


def _find(pattern, text, flags=re.I):
    m = re.search(pattern, text, flags)
    return m.group(1).strip() if m else ""


def _parse_products(page):
    items = []
    for line in page["lines"]:
        m = ROW_RE.match(line.strip())
        if m:
            qty, price, amount = _num(m.group(3)), _num(m.group(4)), _num(m.group(5))
            if qty and abs(qty * price - amount) <= max(0.05 * max(amount, 1), 1):
                items.append({"name": m.group(2).strip(), "quantity": int(qty) if qty == int(qty) else qty, "price": price, "amount": amount})
    if items:
        return items
    for table in page["tables"]:
        for row in table:
            cells = [(c or "").replace("\n", " ").strip() for c in row]
            nums = [c for c in cells if re.fullmatch(NUM, c)]
            texts = [c for c in cells if c and not re.fullmatch(NUM, c)]
            if len(nums) >= 4 and texts:
                _, qty, price, amount = _num(nums[0]), _num(nums[1]), _num(nums[2]), _num(nums[3])
                items.append({"name": texts[0], "quantity": int(qty), "price": price, "amount": amount})
    return items


def _parse_packing(pages):
    packing = {}
    for p in pages:
        for line in p["lines"]:
            m = re.match(rf"^Total\s+({NUM})\s+(\d+)\s+({NUM})\s+({NUM})\s+({NUM})$", line.strip(), re.I)
            if m:
                packing = {"cartons": int(m.group(2)), "net_weight": _num(m.group(3)), "gross_weight": _num(m.group(4)), "cbm": _num(m.group(5))}
    return packing


def parse_invoice(data):
    if pdfplumber is None:
        raise RuntimeError("pdfplumber is not installed")
    pages = _read_pages(data)
    if not pages or not any(p["text"].strip() for p in pages):
        raise ValueError("no readable text in this PDF (scanned image?) - fill details manually")

    inv_page = next((p for p in pages if re.search(r"invoice", p["text"], re.I) and _parse_products(p)), pages[0])
    text = inv_page["text"]
    all_text = "\n".join(p["text"] for p in pages)

    company = ""
    for line in inv_page["lines"][:6]:
        if re.search(r"\b(co\.?,?\s*ltd|ltd|llc|llp|inc|gmbh|pvt|limited|corp)\b", line, re.I):
            company = line.strip()
            break

    address = ""
    m = re.search(r"Add\.?:?\s*(.+?)\s*Tel", " ".join(inv_page["lines"][:6]), re.I)
    if m:
        address = re.sub(r"\s+", " ", m.group(1)).replace("BuiIding", "Building").strip(" ,")

    invoice_no = _find(r"(?:C\.?I\.?\s*No\.?|Invoice\s*(?:No\.?|Number|#))\s*[:.\-]?\s*([A-Za-z0-9/\-_.]+)", all_text)
    invoice_no = invoice_no.rstrip(".:")
    date = ""
    for cand in re.findall(r"Date\s*[:.\-]?\s*([0-9A-Za-z ,/.\-]{6,20})", all_text, re.I):
        date = _norm_date(cand.strip()) or _norm_date(cand.strip()[:10])
        if date:
            break

    contact_person = _find(r"From\s*[:.]\s*([A-Za-z .]+?)(?:\s{2,}|\n|Company|$)", text)
    contact_number = _find(r"Phone\s*[:.]\s*([+0-9\- ()]{7,})", text)
    contact_email = _find(r"([A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,})", text)
    gst = _find(r"\b(\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z])\b", all_text, 0)

    currency = ""
    for pat in (r"TOTAL\s*([A-Z]{3})\b", r"\(\s*([A-Z]{3})\s*\)", r"\b([A-Z]{3})\s*[:.]?\s*" + NUM + r"\s*$"):
        for cand in re.findall(pat, text, re.M):
            if cand in CUR_WORDS:
                currency = cand
                break
        if currency:
            break
    if not currency:
        currency = next((v for k, v in CUR_SYMBOLS.items() if k in text), "")

    products = _parse_products(inv_page)
    for p in pages:
        if p is not inv_page and not products:
            products = _parse_products(p)
    total = _num(_find(rf"TOTAL\s*(?:[A-Z]{{3}})?\s*[:.]?\s*({NUM})", text))
    if not total:
        total = sum(p["amount"] for p in products)

    return {
        "company_name": company,
        "company_address": address,
        "invoice_no": invoice_no,
        "dispatch_date": date,
        "currency": currency or "INR",
        "gst_number": gst,
        "contact_person": contact_person,
        "contact_number": contact_number,
        "contact_email": contact_email,
        "products": [{"name": p["name"], "quantity": p["quantity"], "price": p["price"]} for p in products],
        "invoice_total": total,
        "packing": _parse_packing(pages),
    }