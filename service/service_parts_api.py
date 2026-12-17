from fastapi import HTTPException, Depends
from pydantic import BaseModel
from datetime import datetime, timezone
import uuid

TRANSFER_COLLECTION = "service_part_transfers"
SOURCE_TYPES = ("service_parts", "accessories")


class PartOrderItem(BaseModel):
    product_name: str
    product_id: str = ""
    model_no: str = ""
    product_type: str
    parent_product_name: str = ""
    quantity: int
    price: float
    tax_rate: float = 0
    boxes_per_piece: float = 0
    total_boxes: float = 0
    hologram_numbers: list[str] = []
    serial_numbers: list[str] = []


class PartOrderRequest(BaseModel):
    recipient: str
    customer_id: str = ""
    customer: dict = {}
    items: list[PartOrderItem]
    payment_mode: str
    payment_details: dict = {}
    discount: float = 0
    remarks: str = ""


class PartTransferRequest(BaseModel):
    lot_id: str
    quantity: int = 0
    remarks: str = ""


def _doc_time(d):
    for k in ("order_date", "allotment_date", "created_at"):
        v = d.get(k)
        if v:
            return str(v)
    oid = d.get("_id")
    return oid.generation_time.isoformat() if hasattr(oid, "generation_time") else ""


def _plain(d):
    return {k: v for k, v in (d or {}).items() if k != "_id"}


def _bucket(when, group):
    n = {"year": 4, "month": 7}.get(group, 10)
    return (when or "")[:n] or "unknown"


def install_service_parts(app, ns):
    require_role = ns["require_role"]
    logging = ns["logging"]
    ObjectId = ns["ObjectId"]
    mongodbclient = ns["mongodbclient"]
    inventory_manager = ns["inventory_manager"]
    order_manager = ns["order_manager"]
    customer_manager = ns["customer_manager"]
    INVENTORY_COLLECTION = ns["INVENTORY_COLLECTION"]
    ORDERS_COLLECTION = ns["ORDERS_COLLECTION"]
    ACCOUNTS_COLLECTION = ns["ACCOUNTS_COLLECTION"]
    CUSTOMER_COLLECTION = ns["CUSTOMER_COLLECTION"]
    ALLOCATION_COLLECTION = ns["ALLOCATION_COLLECTION"]

    @app.post("/service_parts/order")
    def create_part_order(request: PartOrderRequest, user: dict = Depends(require_role("admin", "accounts", "service_manager"))):
        recipient = (request.recipient or "").strip()
        if not recipient:
            raise HTTPException(status_code=400, detail="select who the order is for")
        if not request.items:
            raise HTTPException(status_code=400, detail="add at least one item")
        try:
            acc = mongodbclient().get_data(collection_name=ACCOUNTS_COLLECTION, query={"username": recipient})
            if not acc:
                raise HTTPException(status_code=400, detail="selected user does not exist")

            items = [i.dict() for i in request.items]
            for it in items:
                if it["product_type"] not in SOURCE_TYPES:
                    raise HTTPException(status_code=400, detail="only service parts and accessories can be ordered from this page")
                if it["quantity"] < 1:
                    raise HTTPException(status_code=400, detail=f"{it['product_name']}: quantity must be at least 1")

            payment_details = ns["_validate_order_payment"](
                request.payment_mode, request.payment_details, ns["_order_grand_total"](items, request.discount, 0))

            customer_db = customer_manager()
            customer_snapshot = dict(request.customer or {})
            if request.customer_id:
                existing = customer_db.get_data(CUSTOMER_COLLECTION, query={"customer_id": request.customer_id})
                if not existing:
                    raise HTTPException(status_code=404, detail="selected customer not found")
                customer_snapshot = {k: v for k, v in existing[0].items() if k != "_id"}
            else:
                if not customer_snapshot.get("company_name"):
                    raise HTTPException(status_code=400, detail="customer details are required")
                customer_snapshot, _ = ns["_get_or_create_customer"](customer_db, customer_snapshot, recipient)

            inventory_db = inventory_manager()
            is_part = ns["_is_part_item"]
            for it in items:
                if is_part(it):
                    stock_qty, holos = ns["_part_stock"](inventory_db, it["product_name"], it["product_type"], it["parent_product_name"] or None)
                    chosen = ns["_clean_list"](it.get("hologram_numbers"))
                    if chosen:
                        if len(chosen) != it["quantity"]:
                            raise HTTPException(status_code=400, detail=f"{it['product_name']}: {len(chosen)} hologram number(s) chosen but quantity is {it['quantity']}")
                        missing = [h for h in chosen if h not in set(holos)]
                        if missing:
                            raise HTTPException(status_code=400, detail=f"{it['product_name']}: hologram number(s) not in stock: {', '.join(missing)}")
                    if stock_qty < it["quantity"]:
                        raise HTTPException(status_code=400, detail=f"insufficient stock for {it['product_name']}: only {stock_qty} available")
                else:
                    sellable, skipped = ns["_sellable_quantity"](inventory_db, it["product_id"], it["model_no"] or None,
                                                                 product_name=it["product_name"], product_type=it["product_type"])
                    if sellable < it["quantity"]:
                        raise HTTPException(status_code=400, detail=ns["_stock_short_detail"](it["product_name"], sellable, skipped))

            deducted = []
            try:
                order_items = []
                for it in items:
                    if is_part(it):
                        units = ns["_pick_part_units"](inventory_db, it)
                        deducted.append((it, units))
                        row = dict(it)
                        row["hologram_numbers"] = units
                        row["serial_numbers"] = []
                        row["serial_lots"] = []
                    else:
                        chosen = ns["_clean_list"](it.get("serial_numbers"))
                        if chosen:
                            units = inventory_db.allocate_specific_serials(
                                collection_name=INVENTORY_COLLECTION, product_id=it["product_id"], serial_numbers=chosen,
                                model_no=it["model_no"] or None, product_name=it["product_name"], product_type=it["product_type"])
                        else:
                            units = ns["_auto_pick_item"](inventory_db, it)
                        deducted.append((it, units))
                        row = dict(it)
                        row["serial_numbers"] = units
                        row["serial_lots"] = inventory_db.lots_for(units)
                    order_items.append(row)

                order = order_manager(
                    customer=customer_snapshot, items=order_items, payment_mode=request.payment_mode,
                    payment_details=payment_details, discount=request.discount,
                    creator={"type": "request", "raised_by": recipient, "approved_by": user["username"]},
                    warranty_years=1, warranty_charge=0)
                order.add(collection_name=ORDERS_COLLECTION)
            except Exception:
                ns["_rollback_stock"](inventory_db, deducted)
                raise

            extra = {"reference": recipient}
            remarks = (request.remarks or "").strip()[:1000]
            if remarks:
                extra["order_remarks"] = remarks
            order_manager().update(collection_name=ORDERS_COLLECTION, query={"order_id": order.order_id}, update_values=extra)

            ns["_notify"]([recipient], kind="order_created", title="New order for you",
                          body=", ".join(f"{i['product_name']} x{i['quantity']}" for i in items), link="/pages/distributor_orders.html")
            return {"message": "order created successfully", "order_id": order.order_id}
        except HTTPException:
            raise
        except Exception:
            logging.error("service part order failed!")
            raise HTTPException(status_code=500, detail="order creation failed")

    @app.post("/service_parts/transfer_to_abm")
    def transfer_to_abm(request: PartTransferRequest,
                        user: dict = Depends(require_role("admin", "accounts", "service_manager", "inventory_manager"))):
        try:
            try:
                oid = ObjectId(request.lot_id)
            except Exception:
                raise HTTPException(status_code=400, detail="invalid stock entry")
            col = mongodbclient().database[INVENTORY_COLLECTION]
            lot = col.find_one({"_id": oid})
            if not lot:
                raise HTTPException(status_code=404, detail="stock entry not found, refresh the page")
            old_type = lot.get("product_type") or ""
            if old_type not in SOURCE_TYPES:
                raise HTTPException(status_code=409, detail="this entry is no longer a service part or accessory")
            now = datetime.now(timezone.utc).isoformat()
            remarks = (request.remarks or "").strip()[:500]
            lot_qty = int(lot.get("quantity") or 0)
            qty = request.quantity or lot_qty
            if qty < 1 or qty > lot_qty:
                raise HTTPException(status_code=400, detail=f"quantity must be between 1 and {lot_qty}")
            moved_fields = {"product_type": "spare_parts", "previous_product_type": old_type,
                            "transferred_to_abm_by": user["username"], "transferred_to_abm_at": now}
            if qty == lot_qty:
                col.update_one({"_id": oid}, {"$set": moved_fields, "$unset": {"part_category": ""}})
            else:
                moved = {k: v for k, v in lot.items() if k not in ("_id", "part_category")}
                moved.update(moved_fields)
                moved["quantity"] = qty
                left = {"quantity": lot_qty - qty}
                for field in ("hologram_numbers", "serial_numbers"):
                    nums = list(lot.get(field) or [])
                    if nums:
                        moved[field] = nums[:qty]
                        left[field] = nums[qty:]
                done = col.update_one({"_id": oid, "quantity": lot.get("quantity")}, {"$set": left})
                if not done.matched_count:
                    raise HTTPException(status_code=409, detail="stock changed meanwhile, refresh the page")
                col.insert_one(moved)
            mongodbclient().add(collection_name=TRANSFER_COLLECTION, dictionary={
                "transfer_id": str(uuid.uuid4()), "lot_id": request.lot_id,
                "product_name": lot.get("product_name") or "", "parent_product_name": lot.get("parent_product_name") or "",
                "model_no": lot.get("model_no") or "", "from_type": old_type, "to_type": "spare_parts",
                "quantity": qty, "remaining_in_lot": lot_qty - qty, "remarks": remarks,
                "transferred_by": user["username"], "transferred_at": now})
            return {"message": f"{qty} unit(s) transferred to ABM as spare part"}
        except HTTPException:
            raise
        except Exception:
            logging.error("transfer to abm failed!")
            raise HTTPException(status_code=500, detail="transfer failed")

    @app.get("/service_parts/transfers")
    def list_transfers(user: dict = Depends(require_role("admin", "accounts", "service_manager", "inventory_manager"))):
        try:
            rows = mongodbclient().get_data(collection_name=TRANSFER_COLLECTION, query={})
            for r in rows:
                r.pop("_id", None)
            rows.sort(key=lambda r: r.get("transferred_at") or "", reverse=True)
            return {"message": "transfer history", "dataset": rows[:300]}
        except Exception:
            logging.error("transfer history cannot be fetched")
            raise HTTPException(status_code=500, detail="transfer history cannot be fetched")


    def _order_rows():
        out = []
        for o in mongodbclient().database[ORDERS_COLLECTION].find({"items.product_type": {"$in": list(SOURCE_TYPES)}}):
            cust = o.get("customer") or {}
            creator = o.get("creator") or {}
            dead = o.get("status") in ("cancelled", "returned")
            for it in o.get("items") or []:
                if it.get("product_type") not in SOURCE_TYPES:
                    continue
                out.append({
                    "ref": o.get("order_id") or "", "date": _doc_time(o), "product_name": it.get("product_name") or "",
                    "parent_product_name": it.get("parent_product_name") or "", "model_no": it.get("model_no") or "",
                    "product_type": it.get("product_type"), "quantity": int(it.get("quantity") or 0),
                    "price": it.get("price") or 0, "party": creator.get("raised_by") or "",
                    "customer": cust.get("company_name") or "", "status": o.get("status") or "", "active": not dead,
                    "detail": {
                        "order_id": o.get("order_id"), "order_date": o.get("order_date"), "status": o.get("status"),
                        "payment_mode": o.get("payment_mode"), "payment_details": o.get("payment_details") or {},
                        "subtotal": o.get("subtotal"), "tax_total": o.get("tax_total"), "discount": o.get("discount"),
                        "total_mrp": o.get("total_mrp"), "reference": o.get("reference"), "remarks": o.get("order_remarks"),
                        "creator": creator, "customer": _plain(cust), "dispatch": _plain(o.get("dispatch")),
                        "item": _plain(it)}})
        out.sort(key=lambda r: r["date"], reverse=True)
        return out

    def _demo_rows():
        out = []
        q = {"allocation_type": {"$in": ["demo_unit", "product"]}, "items.product_type": {"$in": list(SOURCE_TYPES)}}
        for a in mongodbclient().database[ALLOCATION_COLLECTION].find(q):
            cust = a.get("customer") or {}
            dead = a.get("return_status") == "returned"
            for it in a.get("items") or []:
                if it.get("product_type") not in SOURCE_TYPES:
                    continue
                out.append({
                    "ref": a.get("allocation_id") or "", "date": _doc_time(a), "product_name": it.get("product_name") or "",
                    "parent_product_name": it.get("parent_product_name") or "", "model_no": it.get("model_no") or "",
                    "product_type": it.get("product_type"), "quantity": int(it.get("quantity") or 0),
                    "party": a.get("allocated_by") or "", "customer": cust.get("company_name") or "",
                    "status": "returned" if dead else "with user", "active": not dead,
                    "detail": {
                        "allocation_id": a.get("allocation_id"), "allotment_date": a.get("allotment_date"),
                        "return_due_date": a.get("return_due_date"), "returned_on": a.get("returned_on"),
                        "return_status": a.get("return_status"), "allocated_by": a.get("allocated_by"),
                        "request_id": a.get("request_id"), "remarks": a.get("remarks"),
                        "sales_person": _plain(a.get("sales_person")), "customer": _plain(cust),
                        "dispatch": _plain(a.get("dispatch")), "item": _plain(it)}})
        out.sort(key=lambda r: r["date"], reverse=True)
        return out

    @app.get("/service_parts/orders")
    def service_part_orders(user: dict = Depends(require_role("admin", "accounts", "service_manager", "inventory_manager"))):
        try:
            return {"message": "service part orders", "dataset": _order_rows()}
        except Exception:
            logging.error("service part orders cannot be fetched")
            raise HTTPException(status_code=500, detail="orders cannot be fetched")

    @app.get("/service_parts/demos")
    def service_part_demos(user: dict = Depends(require_role("admin", "accounts", "service_manager", "inventory_manager"))):
        try:
            return {"message": "service part demo units", "dataset": _demo_rows()}
        except Exception:
            logging.error("service part demos cannot be fetched")
            raise HTTPException(status_code=500, detail="demo units cannot be fetched")

    @app.get("/service_parts/history")
    def service_part_history(group: str = "month",
                             user: dict = Depends(require_role("admin", "accounts", "service_manager", "inventory_manager"))):
        try:
            if group not in ("day", "month", "year"):
                group = "month"
            db = mongodbclient().database
            current = {}
            for lot in db[INVENTORY_COLLECTION].find({"product_type": {"$in": list(SOURCE_TYPES)}}):
                k = (lot.get("product_name") or "", lot.get("parent_product_name") or "", lot.get("product_type"))
                current[k] = current.get(k, 0) + int(lot.get("quantity") or 0)

            products = {}
            periods = {}

            def add(k, field, qty, when):
                row = products.setdefault(k, {"product_name": k[0], "parent_product_name": k[1], "product_type": k[2],
                                              "orders": 0, "demos": 0, "abm": 0, "current": current.get(k, 0)})
                row[field] += qty
                b = periods.setdefault(_bucket(when, group), {"orders": 0, "demos": 0, "abm": 0})
                b[field] += qty

            for k in current:
                products.setdefault(k, {"product_name": k[0], "parent_product_name": k[1], "product_type": k[2],
                                        "orders": 0, "demos": 0, "abm": 0, "current": current[k]})
            for r in _order_rows():
                if r["active"]:
                    add((r["product_name"], r["parent_product_name"], r["product_type"]), "orders", r["quantity"], r["date"])
            for r in _demo_rows():
                if r["active"]:
                    add((r["product_name"], r["parent_product_name"], r["product_type"]), "demos", r["quantity"], r["date"])
            for t in db[TRANSFER_COLLECTION].find({}):
                add((t.get("product_name") or "", t.get("parent_product_name") or "", t.get("from_type")),
                    "abm", int(t.get("quantity") or 0), t.get("transferred_at") or "")

            plist = []
            for row in products.values():
                row["started"] = row["current"] + row["orders"] + row["demos"] + row["abm"]
                plist.append(row)
            plist.sort(key=lambda r: r["product_name"].lower())

            total_current = sum(current.values())
            rows = []
            later_out = 0
            for key in sorted(periods, reverse=True):
                b = periods[key]
                out = b["orders"] + b["demos"] + b["abm"]
                closing = total_current + later_out
                rows.append({"period": key, "opening": closing + out, "orders": b["orders"], "demos": b["demos"],
                             "abm": b["abm"], "total_out": out, "closing": closing})
                later_out += out
            return {"message": "service part history", "group": group, "current_total": total_current,
                    "periods": rows, "products": plist}
        except Exception:
            logging.error("service part history cannot be fetched")
            raise HTTPException(status_code=500, detail="history cannot be fetched")