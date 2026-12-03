import frappe
from frappe import _


@frappe.whitelist()
def get_incidents(status=None, line=None, limit=100, **kwargs):
    from islandchill.api import incident_engine
    return incident_engine.get_incidents(status=status, line=line, limit=limit, **kwargs)


@frappe.whitelist()
def create_incident(data=None, **kwargs):
    from islandchill.api import incident_engine
    payload = data if data is not None else kwargs
    return incident_engine.create_incident(data=payload)


@frappe.whitelist()
def update_incident_investigation(incident_id=None, status=None, investigation_status=None,
                                   root_cause=None, corrective_action=None,
                                   downtime_minutes=None, units_rejected=None,
                                   resolved_by=None, resolution_date=None, **kwargs):
    from islandchill.api import incident_engine
    target_id = incident_id or kwargs.get("name") or kwargs.get("id")
    return incident_engine.update_incident_investigation(
        incident_id=target_id,
        status=status,
        investigation_status=investigation_status,
        root_cause=root_cause,
        corrective_action=corrective_action,
        downtime_minutes=downtime_minutes,
        units_rejected=units_rejected,
        resolved_by=resolved_by,
        resolution_date=resolution_date,
        **kwargs
    )


WORK_ORDER_FINAL_STATUSES = {"Completed", "Closed", "Stopped", "Cancelled"}


def _stock_entry_item_values(row):
    qty = frappe.utils.flt(row.get("qty") or row.get("transfer_qty") or 0)
    return {
        "item_code": row.get("code") or row.get("item_code"),
        "qty": qty,
        "transfer_qty": qty,
        "uom": row.get("unit") or row.get("uom"),
        "s_warehouse": row.get("sourceWarehouse") or row.get("s_warehouse"),
        "t_warehouse": row.get("targetWarehouse") or row.get("t_warehouse"),
        "allow_zero_valuation_rate": 1,
    }


def _force_work_order_in_progress(work_order):
    if not work_order:
        return None

    if not frappe.db.exists("Work Order", work_order):
        frappe.throw(_("Work Order {0} not found").format(work_order))

    current_status = frappe.db.get_value("Work Order", work_order, "status")

    if current_status in WORK_ORDER_FINAL_STATUSES:
        return current_status

    if current_status != "In Process":
        frappe.db.set_value(
            "Work Order",
            work_order,
            "status",
            "In Process",
            update_modified=True,
        )
        frappe.db.commit()
        return "In Process"

    return current_status


@frappe.whitelist()
def force_work_order_in_progress(work_order):
    status = _force_work_order_in_progress(work_order)
    return {
        "success": True,
        "work_order": work_order,
        "work_order_status": status,
    }


@frappe.whitelist()
def get_stock_entry_for_work_order(work_order):
    if not work_order:
        frappe.throw(_("Work Order is required"))

    stock_entries = frappe.get_all(
        "Stock Entry",
        filters={
            "work_order": work_order,
            "stock_entry_type": "Material Transfer for Manufacture",
            "docstatus": 0,
        },
        fields=["name"],
        order_by="modified desc",
        limit=1,
    )

    if not stock_entries:
        return None

    doc = frappe.get_doc("Stock Entry", stock_entries[0].name)
    return doc.as_dict()


@frappe.whitelist()
def save_stock_entry_draft(work_order, company, posting_date, posting_time=None, items=None, stock_entry_name=None):
    if isinstance(items, str):
        items = frappe.parse_json(items)

    if not work_order:
        frappe.throw(_("Work Order is required"))

    _validate_work_order_not_future(work_order, "issue raw materials / create Stock Entry")

    if not company:
        frappe.throw(_("Company is required"))

    if not items:
        frappe.throw(_("Stock Entry items are required"))

    if stock_entry_name:
        doc = frappe.get_doc("Stock Entry", stock_entry_name)

        if doc.docstatus != 0:
            frappe.throw(_("Only Draft Stock Entry can be edited"))

        doc.set("items", [])
    else:
        doc = frappe.new_doc("Stock Entry")
        doc.stock_entry_type = "Material Transfer for Manufacture"
        doc.purpose = "Material Transfer for Manufacture"
        doc.work_order = work_order

    posting_now = frappe.utils.now_datetime()
    doc.company = company
    doc.posting_date = posting_now.date()
    doc.posting_time = posting_now.time().replace(microsecond=0)
    doc.set_posting_time = 1

    for row in items:
        item_code = row.get("code") or row.get("item_code")
        qty = float(row.get("qty") or row.get("transfer_qty") or 0)

        if not item_code or qty <= 0:
            continue

        item_disabled = frappe.db.get_value("Item", item_code, "disabled")
        if item_disabled:
            frappe.throw(_("Item {0} is disabled in ERPNext and cannot be included in a Stock Entry").format(item_code))

        doc.append("items", _stock_entry_item_values(row))

    if not doc.items:
        frappe.throw(_("No valid Stock Entry items found"))

    doc.save(ignore_permissions=False)
    frappe.db.commit()

    return {
        "success": True,
        "name": doc.name,
        "docstatus": doc.docstatus,
        "doc": doc.as_dict(),
    }


@frappe.whitelist()
def submit_stock_entry(stock_entry_name):
    if not stock_entry_name:
        frappe.throw(_("Stock Entry name is required"))

    doc = frappe.get_doc("Stock Entry", stock_entry_name)

    if doc.docstatus == 1:
        work_order_status = None
        if doc.work_order:
            work_order_status = _force_work_order_in_progress(doc.work_order)

        return {
            "success": True,
            "name": doc.name,
            "docstatus": doc.docstatus,
            "work_order": doc.work_order,
            "work_order_status": work_order_status,
            "message": "Stock Entry already submitted. Work Order status checked.",
        }

    if doc.docstatus != 0:
        frappe.throw(_("Only Draft Stock Entry can be submitted"))

    posting_now = frappe.utils.now_datetime()
    doc.posting_date = posting_now.date()
    doc.posting_time = posting_now.time().replace(microsecond=0)
    doc.set_posting_time = 1
    doc.submit()
    frappe.db.commit()

    work_order_status = None
    if doc.work_order:
        work_order_status = _force_work_order_in_progress(doc.work_order)

    return {
        "success": True,
        "name": doc.name,
        "docstatus": doc.docstatus,
        "work_order": doc.work_order,
        "work_order_status": work_order_status,
    }


def _resolve_employee(employee):
    if not employee:
        frappe.throw(_("Employee / Operator is required"))

    employee = str(employee).strip()

    if frappe.db.exists("Employee", employee):
        return employee

    match = frappe.db.get_value("Employee", {"employee_name": employee}, "name")
    if match:
        return match

    matches = frappe.get_all(
        "Employee",
        filters={"employee_name": ["like", f"%{employee}%"]},
        fields=["name"],
        limit=1,
    )
    if matches:
        return matches[0].name

    frappe.throw(_("Employee {0} not found").format(employee))


def _clean_html_error(message):
    if not message:
        return ""
    import re
    message = str(message)
    message = re.sub(r'<a\\b[^>]*>(.*?)</a>', r'\\1', message, flags=re.I | re.S)
    message = re.sub(r'<strong\\b[^>]*>(.*?)</strong>', r'\\1', message, flags=re.I | re.S)
    message = re.sub(r'<[^>]+>', '', message)
    return ' '.join(message.split())


def _validate_work_order_not_future(work_order, action_label="proceed with this action"):
    if not work_order:
        return
    planned_date = frappe.db.get_value("Work Order", work_order, "planned_start_date")
    if planned_date:
        today_date = str(frappe.utils.nowdate())
        planned_d_str = str(planned_date).split(" ")[0]
        if planned_d_str > today_date:
            frappe.throw(
                _("Cannot {0} for Work Order {1} because its Planned Start Date ({2}) is scheduled for a future date.")
                .format(action_label, work_order, planned_d_str)
            )


def _now_or(value):
    if value:
        return str(value).replace("T", " ")
    return frappe.utils.now_datetime()


def _append_job_card_remark(doc, remarks=None, default_operator=None, default_action=None):
    """
    Appends formatted remarks/timeline actions to Job Card `remarks` field in ERPNext DB,
    and adds a system comment.
    """
    timestamp = frappe.utils.now_datetime().strftime("%Y-%m-%d %H:%M:%S")
    clean_op = (default_operator or frappe.session.user or "Operator").strip()

    lines_to_add = []
    if remarks and ("[" in str(remarks) and "]" in str(remarks)):
        # Already formatted multiline remarks block from frontend or prior logs
        lines_to_add = [l.strip() for l in str(remarks).split("\n") if l.strip()]
    elif remarks and str(remarks).strip():
        action_prefix = f"{default_action}: " if default_action else ""
        lines_to_add = [f"[{timestamp}] {clean_op}: {action_prefix}{str(remarks).strip()}"]
    elif default_action:
        lines_to_add = [f"[{timestamp}] {clean_op}: {default_action}"]

    if not lines_to_add:
        return

    existing_lines = [l.strip() for l in (doc.remarks or "").split("\n") if l.strip()]

    for line in lines_to_add:
        if line not in existing_lines:
            existing_lines.append(line)

    doc.remarks = "\n".join(existing_lines)

    if doc.docstatus == 1:
        frappe.db.set_value("Job Card", doc.name, "remarks", doc.remarks, update_modified=True)
    else:
        doc.db_set("remarks", doc.remarks, update_modified=True)

    try:
        summary_text = lines_to_add[-1]
        doc.add_comment("Comment", _clean_html_error(summary_text))
        if doc.work_order:
            wo_doc = frappe.get_doc("Work Order", doc.work_order)
            wo_doc.add_comment("Comment", f"[{doc.operation or doc.name}]: {_clean_html_error(summary_text)}")
    except Exception:
        pass


def _wrap_job_card_action(action):
    try:
        return action()
    except Exception as exc:
        frappe.throw(_clean_html_error(getattr(exc, "message", None) or str(exc)))


def _get_job_card(job_card):
    if not job_card:
        frappe.throw(_("Job Card is required"))

    if not frappe.db.exists("Job Card", job_card):
        frappe.throw(_("Job Card {0} not found").format(job_card))

    doc = frappe.get_doc("Job Card", job_card)
    doc.flags.ignore_permissions = True
    return doc


def _job_card_response(doc):
    doc.reload()
    return {
        "success": True,
        "name": doc.name,
        "status": doc.status,
        "docstatus": doc.docstatus,
        "work_order": doc.work_order,
        "is_paused": getattr(doc, "is_paused", 0),
        "time_logs": [row.as_dict() for row in (doc.time_logs or [])],
        "remarks": doc.remarks or "",
        "remarksList": parse_remarks_list(doc.remarks or ""),
    }


@frappe.whitelist()
def start_job_card(job_card, employee, remarks=None, actual_start_time=None):
    def _action():
        doc = _get_job_card(job_card)

        if doc.docstatus == 1 or doc.status == "Completed":
            frappe.throw(_("Job Card {0} is already completed/submitted").format(doc.name))

        for row in doc.get("time_logs") or []:
            if not row.to_time:
                frappe.throw(_("Job Card {0} timer is already running").format(doc.name))

        employee_id = _resolve_employee(employee)
        employee_name = frappe.db.get_value("Employee", employee_id, "employee_name") or employee_id
        start_time = _now_or(actual_start_time)

        doc.start_timer(
            start_time=start_time,
            employees=[{"employee": employee_id}],
        )

        doc.reload()
        _append_job_card_remark(
            doc,
            remarks=remarks,
            default_operator=employee_name,
            default_action="🟢 Started Job Card"
        )

        if doc.work_order:
            _validate_work_order_not_future(doc.work_order, "start Job Card")
            _force_work_order_in_progress(doc.work_order)

        frappe.db.commit()
        return _job_card_response(doc)

    return _wrap_job_card_action(_action)


@frappe.whitelist()
def pause_job_card(job_card, remarks=None, actual_end_time=None):
    def _action():
        doc = _get_job_card(job_card)

        if doc.docstatus == 1 or doc.status == "Completed":
            frappe.throw(_("Completed Job Card {0} cannot be paused").format(doc.name))

        running_logs = [row for row in doc.get("time_logs") or [] if not row.to_time]
        if not running_logs:
            frappe.throw(_("Job Card {0} is already paused").format(doc.name))

        end_time = _now_or(actual_end_time)
        doc.pause_job(end_time=end_time)

        user_name = frappe.db.get_value("User", frappe.session.user, "full_name") or frappe.session.user or "Operator"
        doc.reload()
        _append_job_card_remark(
            doc,
            remarks=remarks,
            default_operator=user_name,
            default_action="⏸ Paused Job Card"
        )

        frappe.db.commit()
        return _job_card_response(doc)

    return _wrap_job_card_action(_action)


@frappe.whitelist()
def resume_job_card(job_card, remarks=None, actual_start_time=None):
    def _action():
        doc = _get_job_card(job_card)

        if doc.docstatus == 1 or doc.status == "Completed":
            frappe.throw(_("Completed Job Card {0} cannot be resumed").format(doc.name))

        for row in doc.get("time_logs") or []:
            if not row.to_time:
                frappe.throw(_("Job Card {0} timer is already running").format(doc.name))

        start_time = _now_or(actual_start_time)
        doc.resume_job(start_time=start_time)

        user_name = frappe.db.get_value("User", frappe.session.user, "full_name") or frappe.session.user or "Operator"
        doc.reload()
        _append_job_card_remark(
            doc,
            remarks=remarks,
            default_operator=user_name,
            default_action="▶️ Resumed Job Card"
        )

        if doc.work_order:
            _force_work_order_in_progress(doc.work_order)

        frappe.db.commit()
        return _job_card_response(doc)

    return _wrap_job_card_action(_action)


@frappe.whitelist()
def submit_job_card(
    job_card,
    remarks=None,
    actual_end_time=None,
    qty=None,
    for_quantity=None,
    loose_qty=0,
    process_loss_qty=0,
):
    def _action():
        doc = _get_job_card(job_card)

        if doc.docstatus == 1 or doc.status == "Completed":
            return _job_card_response(doc)

        end_time = _now_or(actual_end_time)
        target_for_quantity = frappe.utils.flt(for_quantity or doc.for_quantity or 0)
        completed_qty = frappe.utils.flt(qty if qty is not None else target_for_quantity)

        if completed_qty <= 0:
            frappe.throw(_("Completed Quantity must be greater than 0"))

        doc.complete_job_card(
            qty=completed_qty,
            for_quantity=target_for_quantity,
            end_time=end_time,
            loose_qty=frappe.utils.flt(loose_qty or 0),
            process_loss_qty=frappe.utils.flt(process_loss_qty or 0),
            auto_submit=1,
        )

        user_name = frappe.db.get_value("User", frappe.session.user, "full_name") or frappe.session.user or "Operator"
        doc.reload()
        _append_job_card_remark(
            doc,
            remarks=remarks,
            default_operator=user_name,
            default_action=f"✅ Completed Job Card (Produced: {completed_qty})"
        )

        if doc.work_order:
            status = frappe.db.get_value("Work Order", doc.work_order, "status")
            if status not in WORK_ORDER_FINAL_STATUSES:
                _force_work_order_in_progress(doc.work_order)

        frappe.db.commit()
        return _job_card_response(doc)

    return _wrap_job_card_action(_action)


@frappe.whitelist()
def add_job_card_comment(job_card, content, operator=None):
    def _action():
        doc = _get_job_card(job_card)
        clean_content = _clean_html_error(content)
        if not clean_content:
            frappe.throw(_("Comment is required"))

        clean_op = (operator or frappe.session.user or "Operator").strip()
        _append_job_card_remark(doc, remarks=clean_content, default_operator=clean_op)

        doc.reload()
        frappe.db.commit()

        return {
            "success": True,
            "job_card": doc.name,
            "remarks": doc.remarks or "",
            "remarksList": parse_remarks_list(doc.remarks or "")
        }

    return _wrap_job_card_action(_action)


@frappe.whitelist()
def get_job_card_comments(job_card):
    doc = _get_job_card(job_card)
    return {
        "success": True,
        "job_card": doc.name,
        "comments": parse_remarks_list(doc.remarks or ""),
    }


@frappe.whitelist()
def get_job_card_completion_defaults(job_card):
    doc = _get_job_card(job_card)
    for_quantity = frappe.utils.flt(doc.for_quantity or 0)
    total_completed_qty = frappe.utils.flt(doc.total_completed_qty or 0)
    completed_default = total_completed_qty if total_completed_qty > 0 else for_quantity
    process_loss_default = max(0, for_quantity - completed_default)

    return {
        "success": True,
        "job_card": doc.name,
        "work_order": doc.work_order,
        "for_quantity": for_quantity,
        "total_completed_qty": total_completed_qty,
        "completed_qty_default": completed_default,
        "process_loss_qty_default": process_loss_default,
        "status": doc.status,
        "docstatus": doc.docstatus,
    }


def _get_last_submitted_job_card_details(work_order):
    operations = frappe.get_all(
        "Work Order Operation",
        filters={"parent": work_order},
        fields=["name", "operation", "idx"],
        order_by="idx desc",
        limit=1,
    )

    filters = {"work_order": work_order, "docstatus": 1}
    if operations:
        filters["operation_id"] = operations[0].name

    cards = frappe.get_all(
        "Job Card",
        filters=filters,
        fields=["name", "for_quantity", "total_completed_qty", "process_loss_qty"],
        order_by="modified desc",
        limit=1,
    )

    if not cards:
        return frappe._dict({})

    return frappe._dict(cards[0])


@frappe.whitelist()
def finish_work_order(work_order, qty=None, process_loss_qty=None, scrap_items=None, company=None, submit=1, posting_date=None, posting_time=None, extra_qty=None, extra_uom=None):
    def _action():
        if not work_order:
            frappe.throw(_("Work Order is required"))

        wo = frappe.get_doc("Work Order", work_order)
        wo.check_permission("write")

        running_cards = frappe.get_all(
            "Job Card",
            filters={
                "work_order": work_order,
                "docstatus": 0,
                "status": ["in", ["Open", "Work In Progress", "On Hold", "Material Transferred"]],
            },
            pluck="name",
        )
        if running_cards:
            frappe.throw(_("Complete all Job Cards before finishing Work Order. Pending: {0}").format(", ".join(running_cards)))

        last_jc = _get_last_submitted_job_card_details(work_order)
        qty_to_manufacture = frappe.utils.flt(qty) if qty not in (None, "", "null") else frappe.utils.flt(last_jc.get("total_completed_qty") or wo.qty - wo.produced_qty)

        target_run_qty = frappe.utils.flt(wo.qty - wo.produced_qty)
        e_qty = frappe.utils.flt(extra_qty)
        extra_qty_base = 0.0
        conversion_factor = 1.0

        if e_qty > 0 and extra_uom:
            item_stock_uom = frappe.db.get_value("Item", wo.production_item, "stock_uom") or "Box"
            conversion_factor = frappe.db.get_value(
                "UOM Conversion Detail",
                {"parent": wo.production_item, "uom": extra_uom},
                "conversion_factor"
            ) or 1.0
            if extra_uom == item_stock_uom:
                conversion_factor = 1.0
            extra_qty_base = frappe.utils.flt(e_qty * conversion_factor)

        # Validation: Manufactured Qty + Extra Qty in base UOM cannot exceed remaining planned quantity
        if (qty_to_manufacture + extra_qty_base) > (target_run_qty + 1e-6):
            max_extra_allowed = max(0.0, target_run_qty - qty_to_manufacture)
            conv_fac = conversion_factor if (e_qty > 0 and extra_uom and conversion_factor) else 1.0
            max_extra_in_uom = max_extra_allowed / conv_fac if conv_fac > 0 else max_extra_allowed
            frappe.throw(
                _(
                    "Extra Quantity ({0} {1}) plus Finished Goods Quantity ({2} {3}) exceeds remaining Work Order planned quantity ({4} {3}). Maximum allowed extra quantity is {5} {1}. Process loss cannot be negative."
                ).format(
                    e_qty,
                    extra_uom or wo.stock_uom,
                    qty_to_manufacture,
                    wo.stock_uom,
                    target_run_qty,
                    frappe.utils.flt(max_extra_in_uom, 4),
                )
            )

        # Auto-calculate process loss: target - (good qty + extra qty in base UOM)
        if e_qty > 0:
            process_loss = target_run_qty - (qty_to_manufacture + extra_qty_base)
            process_loss = max(0.0, frappe.utils.flt(process_loss, 6))
        elif process_loss_qty not in (None, "", "null"):
            process_loss = frappe.utils.flt(process_loss_qty)
        else:
            process_loss = max(0.0, frappe.utils.flt(target_run_qty - qty_to_manufacture, 6))

        # Update Work Order Operations with the calculated process loss to prevent Stock Entry from resetting it to 0.0
        for op in wo.operations:
            frappe.db.set_value("Work Order Operation", op.name, "process_loss_qty", process_loss)
        wo.reload()

        from erpnext.manufacturing.doctype.work_order.work_order import make_stock_entry

        try:
            stock_entry_dict = make_stock_entry(
                work_order_id=work_order,
                purpose="Manufacture",
                qty=qty_to_manufacture,
                extra_goods_qty=e_qty,
                process_loss_qty=process_loss,
                extra_goods_uom=extra_uom,
            )
        except TypeError:
            stock_entry_dict = make_stock_entry(
                work_order_id=work_order,
                purpose="Manufacture",
                qty=qty_to_manufacture,
            )

        stock_entry = frappe.get_doc(stock_entry_dict)
        if company:
            stock_entry.company = company
        if process_loss and stock_entry.meta.has_field("process_loss_qty"):
            stock_entry.process_loss_qty = process_loss
        stock_entry.fg_completed_qty = frappe.utils.flt(qty_to_manufacture + extra_qty_base + process_loss)

        # Resolve posting date and time
        posting_d = posting_date or frappe.utils.nowdate()
        posting_t = posting_time or frappe.utils.nowtime()

        # Ensure manufacture entry is never timestamped before the latest material transfer
        latest_transfer = frappe.get_all(
            "Stock Entry",
            filters={"work_order": work_order, "docstatus": 1},
            fields=["posting_date", "posting_time"],
            order_by="posting_date desc, posting_time desc",
            limit=1
        )
        if latest_transfer:
            lt_date = str(latest_transfer[0].posting_date)
            lt_time = str(latest_transfer[0].posting_time)
            if str(posting_d) < lt_date:
                posting_d = lt_date
                posting_t = lt_time
            elif str(posting_d) == lt_date and str(posting_t) < lt_time:
                posting_t = lt_time

        stock_entry.posting_date = posting_d
        stock_entry.posting_time = posting_t
        stock_entry.set_posting_time = 1

        if scrap_items:
            items_list = scrap_items
            if isinstance(items_list, str):
                items_list = frappe.parse_json(items_list)
            
            stock_entry.set("scrap_items", [])
            for row in items_list:
                item_code = row.get("item_code") or row.get("item")
                item_qty = frappe.utils.flt(row.get("qty") or row.get("quantity") or 0)
                if item_code and item_qty > 0:
                    # Use the WO's scrap warehouse; fall back to the item's own warehouse or nothing
                    scrap_wh = row.get("t_warehouse") or row.get("warehouse") or wo.get("scrap_warehouse") or ""
                    stock_entry.append("scrap_items", {
                        "item_code": item_code,
                        "qty": item_qty,
                        "t_warehouse": scrap_wh
                    })

        for item in stock_entry.get("items") or []:
            # Only allow zero valuation rate for raw materials, not finished goods/extra goods
            if not item.is_finished_item:
                item.allow_zero_valuation_rate = 1
        for item in stock_entry.get("scrap_items") or []:
            item.allow_zero_valuation_rate = 1

        # Finished Goods Auto-Batch Generation & Assignment (Configurable via Item & Stock Settings)
        batch_no = None
        item_has_batch = frappe.db.get_value("Item", wo.production_item, "has_batch_no")
        item_batch_series = frappe.db.get_value("Item", wo.production_item, "batch_number_series")
        stock_batch_prefix = frappe.db.get_single_value("Stock Settings", "naming_series_prefix") or "BATCH-"

        # Ensure batch series is configured (fallback to Stock Settings naming series or standard pattern)
        chosen_series = item_batch_series or f"{stock_batch_prefix}.YYYY.-.MM.-.#####"

        if item_has_batch:
            try:
                batch_doc = frappe.new_doc("Batch")
                batch_doc.item = wo.production_item
                batch_doc.reference_doctype = "Work Order"
                batch_doc.reference_name = wo.name
                batch_doc.qty_to_produce = qty_to_manufacture
                batch_doc.manufacturing_date = posting_d
                # Autoname using configured series if not set
                if not batch_doc.batch_id:
                    batch_doc.batch_id = frappe.model.naming.make_autoname(chosen_series, doc=batch_doc)
                batch_doc.insert(ignore_permissions=True)
                batch_no = batch_doc.name
            except Exception as e:
                frappe.log_error(f"Error auto-creating batch for Work Order {work_order}: {e}", "Manufacturing Auto Batch")
                # Fallback: check if existing batch for this WO exists
                existing_batch = frappe.db.get_value("Batch", {"reference_name": wo.name, "item": wo.production_item}, "name")
                if existing_batch:
                    batch_no = existing_batch

        # Assign batch_no to finished goods items if batch generated
        if batch_no:
            for item in stock_entry.get("items") or []:
                if item.is_finished_item:
                    item.batch_no = batch_no
                    item.use_serial_batch_fields = 1

        stock_entry.insert(ignore_permissions=False)

        # Update Work Order custom_batch_no if field exists
        if batch_no and wo.meta.has_field("custom_batch_no"):
            wo.db_set("custom_batch_no", batch_no)

        # After insertion, calculate and set correct rates for the extra goods row
        main_fg = None
        extra_fg = None
        for item in stock_entry.items:
            if item.is_finished_item:
                if item.get("custom_is_extra_goods_row"):
                    extra_fg = item
                else:
                    main_fg = item

        if main_fg and extra_fg:
            item_cf = frappe.db.get_value(
                "UOM Conversion Detail",
                {"parent": wo.production_item, "uom": extra_fg.uom},
                "conversion_factor"
            ) or 1.0
            unit_rate = frappe.utils.flt(main_fg.basic_rate * item_cf, 9)
            extra_fg.basic_rate = unit_rate
            extra_fg.valuation_rate = unit_rate
            extra_fg.amount = frappe.utils.flt(extra_fg.qty * unit_rate, 2)
            extra_fg.basic_amount = frappe.utils.flt(extra_fg.qty * unit_rate, 2)
            extra_fg.allow_zero_valuation_rate = 1  # Keep check enabled for stock ledger post
            
            # Recalculate totals for the Stock Entry header
            stock_entry.total_incoming_value = sum(frappe.utils.flt(d.basic_amount) for d in stock_entry.items if d.is_finished_item)
            stock_entry.value_difference = frappe.utils.flt(stock_entry.total_incoming_value - stock_entry.total_outgoing_value, 2)
            stock_entry.db_update()
            for item in stock_entry.items:
                item.db_update()

        if frappe.utils.cint(submit):
            stock_entry.submit()

        wo.reload()
        wo.update_status()
        if frappe.utils.cint(submit) and wo.status != "Completed":
            wo.db_set("status", "Completed")
            wo.reload()
        frappe.db.commit()

        return {
            "success": True,
            "work_order": work_order,
            "stock_entry": stock_entry.name,
            "stock_entry_docstatus": stock_entry.docstatus,
            "batch_no": batch_no,
            "status": wo.status,
            "produced_qty": wo.produced_qty,
            "process_loss_qty": wo.process_loss_qty,
        }

    return _wrap_job_card_action(_action)


@frappe.whitelist()
def get_all_cleaning_records(limit=200):
    from islandchill.api.permissions import get_configured_form_doctypes
    limit = frappe.utils.cint(limit)
    doctypes = get_configured_form_doctypes(category="cleaning") or []
    all_records = []
    for dt in doctypes:
        if frappe.db.exists("DocType", dt):
            records = frappe.get_all(dt, fields=["*"], order_by="creation desc", limit=limit or 0, ignore_permissions=True)
            for r in records:
                status = r.get("sanitation_result") or r.get("status")
                if not status and dt == "Balance Check or Callibration":
                    comments_str = str(r.get("comments") or "")
                    if "[Status: Fail]" in comments_str:
                        status = "Fail"
                    elif "[Status: Pass]" in comments_str:
                        status = "Pass"
                    else:
                        try:
                            w10 = float(r.get("weight_10g") or 0)
                            w20 = float(r.get("weight_20g") or 0)
                            w50 = float(r.get("weight_50g") or 0)
                            pass10 = (w10 == 0) or (abs(w10 - 10.0) <= 0.2)
                            pass20 = (w20 == 0) or (abs(w20 - 20.0) <= 0.4)
                            pass50 = (w50 == 0) or (abs(w50 - 50.0) <= 1.0)
                            status = "Pass" if (pass10 and pass20 and pass50) else "Fail"
                        except (ValueError, TypeError):
                            status = "Clean"
                if not status:
                    status = "Clean"

                all_records.append({
                    "id": r.name,
                    "name": r.name,
                    "type": dt,
                    "timestamp": str(r.creation or r.modified or ""),
                    "status": status,
                    "docstatus": r.get("docstatus", 0),
                    "workflow_state": r.get("workflow_state", ""),
                    "work_order": r.get("work_order", "") or "",
                    "cleaner": r.get("duties_performed_by") or r.get("performed_by_operator") or r.get("checked_by") or r.get("cleaner") or "Staff",
                    "supervisor": r.get("supervisor") or r.get("checked_by") or r.get("verified_by_supervisor") or r.get("verified_by") or "",
                    "posting_date": str(r.get("date") or r.get("posting_date") or (str(r.creation).split(" ")[0] if r.creation else "")),
                    "posting_time": str(r.get("time") or r.get("posting_time") or (str(r.creation).split(" ")[1] if r.creation else "")),
                    "details": r
                })
    all_records.sort(key=lambda x: x["timestamp"], reverse=True)
    return all_records


def _sanitize_employee_link_val(val):
    if not val or not isinstance(val, str):
        return val
    val = val.strip()
    if not val:
        return ""
    import re
    match = re.search(r'\((HR-EMP-\d+|EMP-\d+)\)', val, re.IGNORECASE)
    if match:
        emp_id = match.group(1).upper()
        if frappe.db.exists("Employee", emp_id):
            return emp_id
    match2 = re.search(r'\b(HR-EMP-\d+|EMP-\d+)\b', val, re.IGNORECASE)
    if match2:
        emp_id = match2.group(1).upper()
        if frappe.db.exists("Employee", emp_id):
            return emp_id

    if frappe.db.exists("Employee", val):
        return val

    # Lookup by Employee.user_id
    emp_by_user = frappe.db.get_value("Employee", {"user_id": val}, "name")
    if emp_by_user:
        return emp_by_user

    # Lookup by User table email, username, or full_name
    matched_user = frappe.db.get_value("User", [["username", "=", val]], "name") or \
                   frappe.db.get_value("User", [["full_name", "=", val]], "name") or \
                   frappe.db.get_value("User", [["first_name", "=", val]], "name") or \
                   frappe.db.get_value("User", [["email", "=", val]], "name")
    if matched_user:
        emp_by_user = frappe.db.get_value("Employee", {"user_id": matched_user}, "name")
        if emp_by_user:
            return emp_by_user

    emp = frappe.db.get_value("Employee", {"employee_name": val}, "name")
    if emp:
        return emp

    emp_like = frappe.db.get_value("Employee", [["employee_name", "like", f"%{val}%"]], "name")
    if emp_like:
        return emp_like

    if val.lower() in ("administrator", "admin", "system administrator"):
        admin_emp = frappe.db.get_value("Employee", {"user_id": "Administrator"}, "name")
        if admin_emp:
            return admin_emp

    # If val is a placeholder role or unknown label, try to resolve to current user's employee or an active employee
    session_user = getattr(frappe.session, "user", None)
    if session_user and session_user != "Guest":
        sess_emp = frappe.db.get_value("Employee", {"user_id": session_user}, "name")
        if sess_emp:
            return sess_emp

    # Fallback to first active employee if value cannot be linked to prevent LinkValidationError
    placeholder_terms = ("analyst", "supervisor", "operator", "staff", "technician", "checker", "verifier", "approved by", "checked by")
    if val.lower() in placeholder_terms or not frappe.db.exists("Employee", val):
        first_emp = frappe.db.get_value("Employee", {"status": "Active"}, "name") or frappe.db.get_value("Employee", {}, "name")
        if first_emp:
            return first_emp

    return val

def _auto_create_link_record(target_dt, val):
    if not val or not isinstance(val, str):
        return
    try:
        val = val.strip()
        if not val or frappe.db.exists(target_dt, val):
            return
        dt_meta = frappe.get_meta(target_dt)
        doc = frappe.new_doc(target_dt)

        primary_field = None
        if dt_meta.autoname and dt_meta.autoname.startswith("field:"):
            primary_field = dt_meta.autoname.split("field:")[1]

        if primary_field and hasattr(doc, primary_field):
            setattr(doc, primary_field, val)
        else:
            set_field = False
            for f in dt_meta.fields:
                if f.fieldtype == "Data" and f.reqd:
                    setattr(doc, f.fieldname, val)
                    set_field = True
                    break
            if not set_field and dt_meta.fields:
                for f in dt_meta.fields:
                    if f.fieldtype == "Data":
                        setattr(doc, f.fieldname, val)
                        break

        doc.flags.ignore_permissions = True
        doc.insert(ignore_permissions=True)
        frappe.db.commit()
    except Exception as e:
        frappe.log_error(f"Failed to auto-create link record for {target_dt} '{val}': {str(e)}")

def _resolve_target_link_doc(target_dt, val):
    if not val or not isinstance(val, str):
        return val
    val = val.strip()
    if not val or not target_dt or target_dt == "Employee" or not frappe.db.exists("DocType", target_dt):
        return val

    if frappe.db.exists(target_dt, val):
        return val

    try:
        existing = frappe.get_all(target_dt, limit=200, pluck="name")
        if existing:
            lower = val.lower()
            for doc_name in existing:
                doc_lower = str(doc_name).lower()
                if doc_lower == lower or doc_lower in lower:
                    return doc_name
    except Exception:
        pass

    _auto_create_link_record(target_dt, val)
    return val

def _clean_doc_payload_links(doctype, payload_dict):
    if not isinstance(payload_dict, dict):
        return payload_dict

    try:
        meta = frappe.get_meta(doctype)
        link_fields = {df.fieldname: df.options for df in meta.fields if df.fieldtype == "Link"}
        table_fields = {df.fieldname: df.options for df in meta.fields if df.fieldtype in ("Table", "Table MultiSelect")}
    except Exception:
        link_fields = {}
        table_fields = {}

    cleaned = {}
    for k, v in payload_dict.items():
        if k in table_fields:
            # Frappe expects an iterable of dicts for Table fields; floats/ints/strings cause TypeError: 'float' object is not iterable
            child_dt = table_fields[k]
            if not isinstance(v, list):
                if v is None or v == "":
                    cleaned[k] = []
                    continue
                # If a primitive value was passed under a Table field name (e.g. gas_level: 2.8)
                child_meta = frappe.get_meta(child_dt) if child_dt and frappe.db.exists("DocType", child_dt) else None
                row_dict = {}
                if child_meta:
                    if child_meta.has_field(k):
                        row_dict[k] = v
                    elif child_meta.has_field("reading"):
                        row_dict["reading"] = v
                    elif child_meta.has_field("value"):
                        row_dict["value"] = v
                    else:
                        for f in child_meta.fields:
                            if f.fieldtype in ("Float", "Int", "Data", "Currency", "Percent"):
                                row_dict[f.fieldname] = v
                                break
                if not row_dict:
                    row_dict[k] = v
                cleaned[k] = [row_dict]
                continue

            # v is already a list, clean child links and validate Select options
            try:
                child_meta = frappe.get_meta(child_dt) if child_dt and frappe.db.exists("DocType", child_dt) else None
                child_links = {df.fieldname: df.options for df in child_meta.fields if df.fieldtype == "Link"} if child_meta else {}
                child_selects = {df.fieldname: [op.strip() for op in (df.options or "").split("\n") if op.strip()] for df in child_meta.fields if df.fieldtype == "Select"} if child_meta else {}
            except Exception:
                child_links = {}
                child_selects = {}

            cleaned_rows = []
            for row in v:
                if isinstance(row, dict):
                    row_copy = dict(row)
                    for cf_name, cf_val in list(row_copy.items()):
                        if isinstance(cf_val, str) and ("(HR-EMP-" in cf_val or "(EMP-" in cf_val):
                            cf_val = _sanitize_employee_link_val(cf_val)
                            row_copy[cf_name] = cf_val

                        target_dt = child_links.get(cf_name)
                        if isinstance(cf_val, str) and cf_val and target_dt and target_dt != "Employee":
                            row_copy[cf_name] = _resolve_target_link_doc(target_dt, cf_val)

                        # Validate and sanitize Select fields to prevent ValidationError
                        if cf_name in child_selects:
                            valid_opts = child_selects[cf_name]
                            if valid_opts and cf_val not in valid_opts and cf_val != "":
                                # Map common status words like Pass/Fail to appropriate Select code if applicable
                                str_val = str(cf_val).strip()
                                if str_val in valid_opts:
                                    row_copy[cf_name] = str_val
                                elif str_val.lower() in ("pass", "ok", "acceptable", "good", "normal", "yes"):
                                    if "WI" in valid_opts:
                                        row_copy[cf_name] = "WI"
                                    elif "Pass" in valid_opts:
                                        row_copy[cf_name] = "Pass"
                                    else:
                                        row_copy[cf_name] = valid_opts[0]
                                elif str_val.lower() in ("fail", "defect", "rejected", "no"):
                                    if "WO" in valid_opts:
                                        row_copy[cf_name] = "WO"
                                    elif "Fail" in valid_opts:
                                        row_copy[cf_name] = "Fail"
                                    else:
                                        row_copy[cf_name] = valid_opts[-1]
                                else:
                                    # Fallback: leave blank or use first valid option
                                    row_copy[cf_name] = "" if "" in (child_meta.get_field(cf_name).options or "").split("\n") else (valid_opts[0] if valid_opts else "")

                    cleaned_rows.append(row_copy)
                else:
                    cleaned_rows.append(row)
            cleaned[k] = cleaned_rows
        elif k in link_fields and link_fields[k] == "Employee":
            cleaned[k] = _sanitize_employee_link_val(v)
        elif k in link_fields:
            cleaned_val = _sanitize_employee_link_val(v) if isinstance(v, str) else v
            target_dt = link_fields[k]
            if isinstance(cleaned_val, str) and cleaned_val:
                cleaned_val = _resolve_target_link_doc(target_dt, cleaned_val)
            cleaned[k] = cleaned_val
        elif isinstance(v, list):
            cleaned[k] = v
        else:
            cleaned[k] = _sanitize_employee_link_val(v) if isinstance(v, str) and ("(HR-EMP-" in v or "(EMP-" in v) else v

    return cleaned

@frappe.whitelist(allow_guest=True)
def create_cleaning_sanitation_log(doctype, payload=None):
    if isinstance(payload, str):
        payload = frappe.parse_json(payload)
    if not payload:
        payload = frappe.form_dict.get("payload") or {}
        if isinstance(payload, str):
            payload = frappe.parse_json(payload)

    allowed_doctypes = {
        'Cleaning of Toilets',
        'Cleaning of Dining Room',
        'Factory Floor',
        'Cleaning of Lab and Office',
        'Incubator Temperature Record',
        'Balance Check or Callibration',
        'equipment sanitation and cip',
        'Toilet Cleaning purpose',
        'Dining Room Cleaning Purpose',
        'Factory Floor Cleaning Purpose',
        'Lab and Office Cleaning Purpose',
        'Microbiological Analysis of Primary Raw Materials',
        'Chemical Test',
        'Microbiologiocal Analysis Raw and Product Water',
        'Microbiological Analysis Raw and Product Water',
        'Taste Test and Visual Inspection',
        'Silver Photometer Log',
        'Silver Photometer Log and Calibration',
        'Bourbon Whiskey And Cola Product Tank Record',
        'Gold Stone Rum and Cola',
        'Daily Production And Handover Record',
        'For Weight Check Checklist',
        'Microbiological Analysis',
        'Sanitation Record',
        'Seam Checklist Form',
        'Outside Perimeter Cleaning',
        'Monitoring',
        'Production Record',
        'Mock Product Recall',
        'Recall Review',
        'Hourly Weight Check Form',
        'Weight Check',
        'Autoclave Record',
        'Media Preparation Record',
        'Rinse-Off Test for Raw Materials',
        'Library Sample Record',
        'Traceability of products',
        'Induction',
        'Customer Complaint Report',
        'Preventive Maintenance Request',
        'Machine Breakdown',
        'Container Loading Inspection',
        'CSD RTD Line Start Sensory Evaluation',
        'Standard Form 17 For First Aid',
        'Enviromental Swab Test',
        'Injury Report',
        'Accident and Disease Notification Report'
    }

    if doctype not in allowed_doctypes:
        frappe.throw(_("Invalid Cleaning & Sanitation DocType {0}").format(doctype))

    # Auto-ensure purpose link records exist to avoid LinkValidationError
    purpose_doctype_map = {
        'Cleaning of Toilets': ('table_hcqa', 'Toilet Cleaning purpose'),
        'Cleaning of Dining Room': ('table_knse', 'Dining Room Cleaning Purpose'),
        'Factory Floor': ('table_oftv', 'Factory Floor Cleaning Purpose'),
        'Cleaning of Lab and Office': ('table_ntim', 'Lab and Office Cleaning Purpose')
    }

    if doctype in purpose_doctype_map and isinstance(payload, dict):
        table_field, purpose_dt = purpose_doctype_map[doctype]
        table_rows = payload.get(table_field) or []
        for row in table_rows:
            if isinstance(row, dict) and row.get("cleaning_purpose"):
                p_name = row["cleaning_purpose"]
                if not frappe.db.exists(purpose_dt, p_name):
                    try:
                        p_doc = frappe.new_doc(purpose_dt)
                        p_doc.cleaning_purpose = p_name
                        p_doc.flags.ignore_permissions = True
                        p_doc.insert(ignore_permissions=True)
                    except Exception as pe:
                        frappe.log_error(f"Auto-create purpose {p_name} failed: {str(pe)}")

    if isinstance(payload, dict):
        payload_copy = dict(payload)
        payload_copy.pop("docstatus", None)
        payload_copy.pop("name", None)
        payload_copy = _clean_doc_payload_links(doctype, payload_copy)
    else:
        payload_copy = {}

    doc = frappe.new_doc(doctype)
    doc.update(payload_copy)
    doc.flags.ignore_permissions = True

    # Auto-promote status / approval_status / workflow_state to Approved or Submitted
    if doc.meta.has_field("status"):
        curr_st = doc.get("status")
        if not curr_st or curr_st in ["Draft", "Pending"]:
            status_opts = [op.strip() for op in (doc.meta.get_field("status").options or "").split("\n") if op.strip()]
            if "Approved" in status_opts:
                doc.status = "Approved"
            elif "Submitted" in status_opts:
                doc.status = "Submitted"
            elif "Completed" in status_opts:
                doc.status = "Completed"
            elif "Active" in status_opts:
                doc.status = "Active"

    if doc.meta.has_field("approval_status"):
        curr_app = doc.get("approval_status")
        if not curr_app or curr_app in ["Draft", "Pending"]:
            doc.approval_status = "Approved"

    # If governed by an active Workflow, new records must initialize at the workflow's starting state
    # (e.g. 'Draft'). Forcing 'Approved' on unsaved docs triggers WorkflowPermissionError during insert.
    wf_name = frappe.model.workflow.get_workflow_name(doctype) if frappe.db.exists("DocType", doctype) else None
    if wf_name:
        wf = frappe.get_cached_doc("Workflow", wf_name)
        doc.set(wf.workflow_state_field, wf.states[0].state)
    elif doc.meta.has_field("workflow_state"):
        curr_wf = doc.get("workflow_state")
        if not curr_wf or curr_wf in ["Draft", "Pending"]:
            doc.workflow_state = "Approved"

    doc.insert(ignore_permissions=True)
    
    meta = frappe.get_meta(doctype)
    if meta.is_submittable and doc.docstatus == 0:
        doc.flags.ignore_permissions = True
        try:
            doc.submit()
        except Exception as se:
            frappe.log_error(f"Auto-submit for {doctype} {doc.name} failed: {str(se)}")
    frappe.db.commit()

    # Auto-create Plant Incident if flagged or failed
    incident_name = None
    is_inc = doc.get("is_incident") or payload_copy.get("is_incident")
    if is_inc and str(is_inc) not in ("0", "false", "False", "None"):
        try:
            from islandchill.api.incident_engine import create_incident_from_doc
            equip_doctypes = {
                "Balance Check or Callibration", "Autoclave Record", "Silver Photometer Log",
                "Silver Photometer Log and Calibration", "Machine Breakdown",
                "Preventive Maintenance Request", "Daily Preventative Maintenance Schedule"
            }
            cleaning_doctypes = {
                "Cleaning of Toilets", "Cleaning of Dining Room", "Factory Floor", "Cleaning of Lab and Office",
                "Toilet Cleaning purpose", "Dining Room Cleaning Purpose", "Factory Floor Cleaning Purpose",
                "Lab and Office Cleaning Purpose", "equipment sanitation and cip", "Outside Perimeter Cleaning"
            }
            if doctype in equip_doctypes:
                cat = "Equipment Fault"
            elif doctype in cleaning_doctypes:
                cat = "Cleaning Required"
            else:
                cat = "Quality Alert"
            raw_sev = doc.get("incident_severity") or payload_copy.get("incident_severity") or "Medium"
            sev = raw_sev.capitalize() if raw_sev else "Medium"
            note = doc.get("incident_note") or payload_copy.get("incident_note") or f"Operational deviation logged on {doctype} {doc.name}"
            incident_name = create_incident_from_doc(
                doc,
                category=cat,
                severity=sev,
                description=note,
                detection_type="Manual Flag"
            )
            if incident_name:
                doc.linked_incident = incident_name
        except Exception as ie:
            frappe.log_error(f"Auto-create incident for {doctype} {doc.name} failed: {str(ie)}")

    frappe.db.commit()

    return {
        "success": True,
        "name": doc.name,
        "status": doc.get("status") or doc.get("approval_status") or ("Submitted" if doc.docstatus == 1 else "Approved"),
        "incident_name": incident_name or doc.get("linked_incident"),
        "doc": doc.as_dict()
    }


@frappe.whitelist()
def change_work_order_status(work_order, status):
    def _action():
        if not work_order:
            frappe.throw(_("Work Order is required"))

        if status not in {"Closed", "Stopped", "Resumed"}:
            frappe.throw(_("Invalid Work Order status action {0}").format(status))

        if status == "Closed":
            from erpnext.manufacturing.doctype.work_order.work_order import close_work_order
            new_status = close_work_order(work_order, "Closed")
        else:
            from erpnext.manufacturing.doctype.work_order.work_order import stop_unstop
            new_status = stop_unstop(work_order, status)

        frappe.db.commit()
        return {
            "success": True,
            "work_order": work_order,
            "status": new_status,
        }

    return _wrap_job_card_action(_action)


@frappe.whitelist(allow_guest=True)
def get_work_order_dashboard(limit=20, start=0, company=None, status=None, search=None):
    limit = frappe.utils.cint(limit) or 20
    start = frappe.utils.cint(start) or 0

    filters = [
        ["creation", ">=", "2026-06-01 00:00:00"]
    ]
    if company:
        filters.append(["company", "=", company])

    if status and status != 'All':
        filters.append(["status", "=", status])

    search = (search or "").strip()
    or_filters = [[field, "like", f"%{search}%"] for field in
                  ("name", "production_item", "item_name")] if search else None

    wo_list = frappe.get_all(
        "Work Order",
        filters=filters,
        or_filters=or_filters,
        fields=[
            "name", "production_item", "item_name",
            "qty", "produced_qty", "planned_start_date",
            "status", "bom_no", "company",
            "source_warehouse", "wip_warehouse", "fg_warehouse",
            "scrap_warehouse", "custom_extra_goods_warehouse", "custom_production_line", "process_loss_qty",
            "custom_batch_no",
        ],
        order_by="creation desc",
        limit_page_length=limit,
        limit_start=start,
        ignore_permissions=True
    )

    if or_filters:
        total_count = len(frappe.get_all(
            "Work Order",
            filters=filters,
            or_filters=or_filters,
            pluck="name",
            ignore_permissions=True,
        ))
    else:
        total_count = frappe.db.count("Work Order", filters=filters)

    if wo_list:
        wo_names = [w.name for w in wo_list]
        jc_list = frappe.get_all(
            "Job Card",
            filters=[["work_order", "in", wo_names]],
            fields=[
                "name", "work_order", "operation", "workstation",
                "status", "remarks", "for_quantity",
                "total_completed_qty", "process_loss_qty", "is_paused",
            ],
            order_by="idx asc",
            limit_page_length=500,
            ignore_permissions=True
        )
        maint_schedules = frappe.get_all(
            "Daily Preventative Maintenance Schedule",
            filters=[["work_order", "in", wo_names], ["docstatus", "!=", 2], ["workflow_state", "not in", ["Rejected"]]],
            fields=["work_order", "equipment"],
            ignore_permissions=True
        )
        submitted_stes = frappe.get_all(
            "Stock Entry",
            filters=[
                ["work_order", "in", wo_names],
                ["stock_entry_type", "=", "Material Transfer for Manufacture"],
                ["docstatus", "=", 1]
            ],
            fields=["work_order", "name"],
            ignore_permissions=True
        )
    else:
        jc_list = []
        maint_schedules = []
        submitted_stes = []

    submitted_ste_wos = set(s.work_order for s in submitted_stes if s.get("work_order"))

    # Pre-fetch equipment line mappings for all masters
    all_eq_masters = frappe.get_all(
        "Maintenance Checklist Master",
        fields=["name", "equipment"],
        ignore_permissions=True
    )
    from islandchill.api.maintenance_template import resolve_equipment_lines, resolve_equipment_production_line

    eq_line_map = {}
    line_total_map = {"Filling Line 1": set(), "Filling Line 2": set()}
    for em in all_eq_masters:
        eq_n = em.get("equipment") or em.get("name")
        if eq_n:
            lines_info = resolve_equipment_lines(eq_n)
            p_line = lines_info.get("production_line")
            eq_line_map[eq_n] = p_line
            if lines_info.get("filling_line_1"):
                line_total_map["Filling Line 1"].add(eq_n)
            if lines_info.get("filling_line_2"):
                line_total_map["Filling Line 2"].add(eq_n)

    maint_by_wo = {}
    for s in maint_schedules:
        wo_n = s.get("work_order")
        if wo_n:
            if wo_n not in maint_by_wo:
                maint_by_wo[wo_n] = set()
            maint_by_wo[wo_n].add(s.get("equipment"))

    # Employee assignments and timer entries share the same child DocType.
    employees_by_card = {}
    if jc_list:
        employee_rows = frappe.get_all(
            "Job Card Time Log",
            filters={"parent": ["in", [jc.name for jc in jc_list]],
                     "parenttype": "Job Card",
                     "parentfield": ["in", ["employee", "time_logs"]]},
            fields=["parent", "parentfield", "employee"],
            order_by="idx asc",
            limit_page_length=0,
        )
        employee_ids = list({row.employee for row in employee_rows if row.employee})
        employee_names = {
            row.name: row.employee_name or row.name
            for row in (frappe.get_all(
                "Employee", filters={"name": ["in", employee_ids]},
                fields=["name", "employee_name"], limit_page_length=0,
            ) if employee_ids else [])
        }
        for field in ("employee", "time_logs"):
            for row in employee_rows:
                if row.parentfield != field or not row.employee:
                    continue
                assignments = employees_by_card.setdefault(row.parent, {})
                assignments.setdefault(field, [])
                if row.employee not in assignments[field]:
                    assignments[field].append(row.employee)

    jc_by_wo = {}
    for jc in jc_list:
        wo_name = jc.work_order
        if wo_name not in jc_by_wo:
            jc_by_wo[wo_name] = []

        app_status = jc.status or "Open"
        if app_status == "Work in Progress":
            app_status = "Work In Progress"

        assignments = employees_by_card.get(jc.name, {})
        operator_ids = assignments.get("employee") or assignments.get("time_logs") or []
        jc_by_wo[wo_name].append({
            "id": jc.name,
            "operation": jc.operation or "",
            "station": jc.workstation or "",
            "status": app_status,
            "operator": ", ".join(employee_names.get(emp, emp) for emp in operator_ids),
            "remarks": jc.remarks or "",
            "forQuantity": frappe.utils.flt(jc.for_quantity or 0),
            "totalCompletedQty": frappe.utils.flt(jc.total_completed_qty or 0),
            "processLossQty": frappe.utils.flt(jc.process_loss_qty or 0),
            "is_paused": frappe.utils.cint(jc.is_paused or 0),
            "remarksList": parse_remarks_list(jc.remarks or ""),
        })

    data = []
    for wo in wo_list:
        status = wo.status or "Draft"
        if status == "Not Started":
            status = "Not Started"

        wo_line = wo.custom_production_line or "Filling Line 1"
        expected_eqs = line_total_map.get(wo_line, set())
        total_eq_count = len(expected_eqs) if expected_eqs else (4 if wo_line == "Filling Line 1" else 6)

        wo_completed_eqs = maint_by_wo.get(wo.name, set())
        completed_eqs_for_line = len(wo_completed_eqs.intersection(expected_eqs)) if expected_eqs else len(wo_completed_eqs)
        maint_all_done = (completed_eqs_for_line >= total_eq_count and total_eq_count > 0)
        is_ste_submitted = (wo.name in submitted_ste_wos) or (frappe.utils.flt(wo.get("material_transferred_for_manufacturing") or 0) > 0)

        data.append({
            "id": wo.name,
            "product": wo.production_item or "",
            "productName": wo.item_name or wo.production_item or "",
            "item": wo.production_item or "",
            "quantity": frappe.utils.flt(wo.qty or 0),
            "produced": frappe.utils.flt(wo.produced_qty or 0),
            "plannedStart": str(wo.planned_start_date or ""),
            "status": status,
            "bomNo": wo.bom_no or "",
            "lineNo": wo_line,
            "company": wo.company or "",
            "sourceWarehouse": wo.source_warehouse or "",
            "wipWarehouse": wo.wip_warehouse or "",
            "fgWarehouse": wo.fg_warehouse or "",
            "scrapWarehouse": wo.scrap_warehouse or "",
            "extraGoodsWarehouse": wo.custom_extra_goods_warehouse or "",
            "batchNo": wo.get("custom_batch_no") or "",
            "process_loss_qty": frappe.utils.flt(wo.process_loss_qty or 0),
            "jobCards": jc_by_wo.get(wo.name, []),
            "maintCompletedCount": completed_eqs_for_line,
            "maintTotalCount": total_eq_count,
            "maintAllCompleted": maint_all_done,
            "stockEntrySubmitted": is_ste_submitted,
            "materialTransferred": is_ste_submitted,
            "transferred_qty": frappe.utils.flt(wo.get("material_transferred_for_manufacturing") or 0),
        })

    return {
        "data": data,
        "count": total_count,
    }


@frappe.whitelist(allow_guest=True)
def get_work_order_stock_transactions(work_order):
    """
    Returns all Stock Entries (Material Transfer, Manufacture) and their detail rows
    associated with a Work Order.
    """
    if not work_order:
        return {"success": False, "message": "work_order is required", "transactions": []}

    try:
        entries = frappe.get_all(
            "Stock Entry",
            filters={"work_order": work_order},
            fields=[
                "name", "stock_entry_type", "purpose", "docstatus",
                "posting_date", "posting_time", "fg_completed_qty",
                "total_outgoing_value", "total_incoming_value"
            ],
            order_by="posting_date asc, posting_time asc, creation asc",
            ignore_permissions=True
        )

        transactions = []
        for ste in entries:
            ste_dict = dict(ste)
            ste_dict["posting_date"] = str(ste_dict.get("posting_date") or "")
            ste_dict["posting_time"] = str(ste_dict.get("posting_time") or "")
            
            # Status mapping
            docstatus = frappe.utils.cint(ste_dict.get("docstatus", 0))
            if docstatus == 1:
                ste_dict["status"] = "Submitted"
            elif docstatus == 2:
                ste_dict["status"] = "Cancelled"
            else:
                ste_dict["status"] = "Draft"

            items = frappe.get_all(
                "Stock Entry Detail",
                filters={"parent": ste.name},
                fields=[
                    "name", "item_code", "item_name", "qty", "uom",
                    "s_warehouse", "t_warehouse", "is_finished_item", "batch_no",
                    "serial_and_batch_bundle"
                ],
                order_by="idx asc",
                ignore_permissions=True
            )

            # Resolve batch numbers from Serial and Batch Bundle (v15+) or Batch table
            bundle_ids = [it.serial_and_batch_bundle for it in items if it.get("serial_and_batch_bundle")]
            bundle_batch_map = {}
            if bundle_ids:
                bundle_entries = frappe.get_all(
                    "Serial and Batch Entry",
                    filters={"parent": ["in", bundle_ids]},
                    fields=["parent", "batch_no"],
                    ignore_permissions=True
                )
                for be in bundle_entries:
                    if be.batch_no:
                        bundle_batch_map[be.parent] = be.batch_no

            ste_batches = frappe.get_all(
                "Batch",
                filters={"reference_name": ste.name},
                fields=["item", "name"],
                ignore_permissions=True
            )
            ste_batch_map = {b.item: b.name for b in ste_batches}

            formatted_items = []
            for it in items:
                it_dict = dict(it)
                if not it_dict.get("batch_no"):
                    resolved = (
                        bundle_batch_map.get(it_dict.get("serial_and_batch_bundle"))
                        or ste_batch_map.get(it_dict.get("item_code"))
                    )
                    if resolved:
                        it_dict["batch_no"] = resolved
                formatted_items.append(it_dict)

            ste_dict["items"] = formatted_items
            transactions.append(ste_dict)

        # Synchronize custom_batch_no on Work Order if finished goods batch was resolved
        for t in transactions:
            for it in t.get("items", []):
                if it.get("is_finished_item") and it.get("batch_no"):
                    try:
                        wo_batch = frappe.db.get_value("Work Order", work_order, "custom_batch_no")
                        if not wo_batch:
                            frappe.db.set_value("Work Order", work_order, "custom_batch_no", it["batch_no"], update_modified=False)
                    except Exception:
                        pass

        return {
            "success": True,
            "work_order": work_order,
            "count": len(transactions),
            "transactions": transactions
        }
    except Exception as e:
        frappe.log_error(f"Error fetching stock transactions for WO {work_order}: {e}", "Manufacturing Stock Transactions")
        return {
            "success": False,
            "error": str(e),
            "transactions": []
        }


def parse_remarks_list(remarks_str):
    if not remarks_str:
        return []

    lines = remarks_str.split(chr(92) + "n")
    actual_lines = []
    for line in lines:
        actual_lines.extend(line.split(chr(10)))

    remarks_list = []
    for line in actual_lines:
        if not line.strip():
            continue

        is_reply = False
        stripped = line.strip()
        if stripped.startswith("↳") or "↳ Reply" in line:
            is_reply = True

        try:
            start_bracket = line.find("[")
            end_bracket = line.find("]")
            if start_bracket != -1 and end_bracket != -1:
                timestamp = line[start_bracket + 1 : end_bracket]
                after_bracket = line[end_bracket + 1 :].strip()

                if ":" in after_bracket:
                    operator, text = after_bracket.split(":", 1)
                    operator = operator.strip()
                    text = text.strip()
                else:
                    operator = "Operator"
                    text = after_bracket.strip()

                log_entry = {
                    "timestamp": timestamp,
                    "operator": operator,
                    "text": text
                }

                if is_reply:
                    log_entry["is_reply"] = True
                    if remarks_list:
                        if "replies" not in remarks_list[-1]:
                            remarks_list[-1]["replies"] = []
                        remarks_list[-1]["replies"].append(log_entry)
                else:
                    log_entry["replies"] = []
                    remarks_list.append(log_entry)
            else:
                remarks_list.append({
                    "timestamp": "",
                    "operator": "Observation / Prior Log",
                    "text": line.strip(),
                    "replies": []
                })
        except Exception:
            remarks_list.append({
                "timestamp": "",
                "operator": "Observation / Prior Log",
                "text": line.strip(),
                "replies": []
            })

    return remarks_list


@frappe.whitelist(allow_guest=True)
def get_item_uoms(item_code):
    item = frappe.get_doc("Item", item_code)
    uoms = [{
        "uom": item.stock_uom,
        "conversion_factor": 1.0,
        "is_stock_uom": 1,
        "custom_min_stock_uom": frappe.db.get_value("UOM", item.stock_uom, "custom_min_stock_uom") or 0
    }]
    for u in item.uoms:
        if u.uom != item.stock_uom:
            uoms.append({
                "uom": u.uom,
                "conversion_factor": frappe.utils.flt(u.conversion_factor or 1.0),
                "is_stock_uom": 0,
                "custom_min_stock_uom": frappe.db.get_value("UOM", u.uom, "custom_min_stock_uom") or 0
            })
    return uoms


@frappe.whitelist(allow_guest=True)
def get_work_order_maintenance_checklists(work_order):
    if not work_order:
        frappe.throw(_("Work Order ID is required"))

    wo_line = (frappe.db.get_value("Work Order", work_order, "custom_production_line") or "").strip()
    if not wo_line:
        wo_line = "Filling Line 1"

    from islandchill.api.maintenance_template import resolve_equipment_lines, resolve_equipment_production_line

    all_masters = frappe.get_all(
        "Maintenance Checklist Master",
        fields=["name", "equipment", "area"],
        order_by="name asc",
        ignore_permissions=True
    )

    is_line1 = "1" in wo_line or "line 1" in wo_line.lower()
    is_line2 = "2" in wo_line or "line 2" in wo_line.lower()

    masters = []
    for m in all_masters:
        eq_n = m.get("equipment") or m.get("name")
        lines_info = resolve_equipment_lines(eq_n)
        fl1 = lines_info.get("filling_line_1")
        fl2 = lines_info.get("filling_line_2")
        
        matches = False
        if is_line1 and fl1:
            matches = True
        elif is_line2 and fl2:
            matches = True
        elif not is_line1 and not is_line2:
            matches = True

        if matches:
            masters.append({
                "name": m.get("name"),
                "equipment": m.get("equipment"),
                "area": m.get("area"),
                "production_line": lines_info.get("production_line")
            })

    if not masters:
        if wo_line == "Filling Line 1":
            masters = [
                {"equipment": "Air Compressor", "area": "Utilities"},
                {"equipment": "Boiler", "area": "Utilities"},
                {"equipment": "Syrup and CIP Equipment", "area": "Utilities"},
                {"equipment": "Glycol Chilling Plant & Grasso Refrigerator", "area": "Utilities"}
            ]
        else:
            masters = [
                {"equipment": "Data Coder", "area": "CSD / RTD Line"},
                {"equipment": "Conveyors", "area": "CSD / RTD Line"},
                {"equipment": "CO2 Mixer", "area": "CSD / RTD Line"},
                {"equipment": "Bottle / Can Washer", "area": "CSD / RTD Line"},
                {"equipment": "De-Palletizer", "area": "RTD Line"},
                {"equipment": "CSD / RTD Filler", "area": "Bottling Line"}
            ]

    # Query submitted Daily Preventative Maintenance Schedule records linked to this work order
    submitted_schedules = frappe.get_all(
        "Daily Preventative Maintenance Schedule",
        filters=[
            ["work_order", "=", work_order],
            ["docstatus", "!=", 2],
            ["workflow_state", "not in", ["Rejected"]]
        ],
        fields=["name", "equipment", "area", "creation", "workflow_state"],
        order_by="creation desc",
        ignore_permissions=True
    )

    completed_equipment_map = {s["equipment"]: s for s in submitted_schedules}

    checklist_status = []
    completed_count = 0

    for m in masters:
        eq = m.get("equipment")
        sub = completed_equipment_map.get(eq)
        if sub:
            completed_count += 1
            checklist_status.append({
                "equipment": eq,
                "area": m.get("area"),
                "production_line": m.get("production_line") or wo_line,
                "completed": True,
                "schedule_name": sub.get("name"),
                "submitted_at": str(sub.get("creation"))
            })
        else:
            checklist_status.append({
                "equipment": eq,
                "area": m.get("area"),
                "production_line": m.get("production_line") or wo_line,
                "completed": False,
                "schedule_name": None,
                "submitted_at": None
            })

    total_count = len(masters)
    all_completed = (completed_count >= total_count and total_count > 0)

    planned_date = frappe.db.get_value("Work Order", work_order, "planned_start_date")
    today_date = str(frappe.utils.nowdate())
    planned_d_str = str(planned_date).split(" ")[0] if planned_date else ""
    is_future_date = bool(planned_d_str and planned_d_str > today_date)

    return {
        "work_order": work_order,
        "production_line": wo_line,
        "all_completed": all_completed,
        "completed_count": completed_count,
        "total_count": total_count,
        "checklists": checklist_status,
        "is_future_date": is_future_date,
        "planned_start_date": planned_d_str
    }



@frappe.whitelist(allow_guest=True)
def get_all_boms_list(limit=100, start=0, fg_warehouse=None):
    limit = frappe.utils.cint(limit) or 100
    start = frappe.utils.cint(start) or 0
    boms = frappe.get_all(
        "BOM",
        filters={"is_active": 1, "is_default": 1, "docstatus": 1},
        fields=["name", "item", "item_name", "is_active", "is_default", "quantity", "uom"],
        order_by="is_default desc, creation desc",
        limit_page_length=limit,
        limit_start=start,
        ignore_permissions=True
    )
    if not boms:
        boms = frappe.get_all(
            "BOM",
            filters={"is_active": 1, "docstatus": 1},
            fields=["name", "item", "item_name", "is_active", "is_default", "quantity", "uom"],
            order_by="is_default desc, creation desc",
            limit_page_length=limit,
            limit_start=start,
            ignore_permissions=True
        )

    from erpnext.stock.utils import get_stock_balance
    fg_wh = (fg_warehouse or "").strip()

    result = []
    for b in boms:
        fg_avail = 0.0
        if fg_wh and b.item:
            fg_avail = frappe.utils.flt(get_stock_balance(b.item, fg_wh) or 0.0)
        result.append({
            "id": b.name,
            "name": b.name,
            "productName": b.item_name or b.item,
            "item": b.item,
            "itemCode": b.item,
            "active": b.is_active or 1,
            "is_active": b.is_active,
            "is_default": b.is_default,
            "isDefault": bool(b.is_default),
            "quantity": frappe.utils.flt(b.quantity or 1),
            "unit": b.uom or "Nos",
            "fg_available_qty": round(fg_avail, 4),
            "fg_warehouse": fg_wh,
            "materials": []
        })
    return result


@frappe.whitelist(allow_guest=True)
def get_full_bom_doc(bom_id):
    """Return complete BOM document including child tables (items, operations, exploded_items, etc.)."""
    if not bom_id or not frappe.db.exists("BOM", bom_id):
        return {}
    doc = frappe.get_doc("BOM", bom_id)
    return doc.as_dict()


@frappe.whitelist(allow_guest=True)
def get_bom_details_data(bom_id, source_warehouse=None, fg_warehouse=None):
    if not bom_id:
        return []
    doc = frappe.get_doc("BOM", bom_id)
    items = []
    from erpnext.stock.utils import get_stock_balance
    src_wh = (source_warehouse or "").strip()
    fg_wh = (fg_warehouse or "").strip()

    fg_avail = 0.0
    if fg_wh and doc.item:
        fg_avail = frappe.utils.flt(get_stock_balance(doc.item, fg_wh) or 0.0)

    for item in doc.items:
        if frappe.db.get_value("Item", item.item_code, "disabled"):
            continue
        avail_qty = 0.0
        if src_wh:
            avail_qty = frappe.utils.flt(get_stock_balance(item.item_code, src_wh) or 0.0)
        items.append({
            "item_code": item.item_code,
            "item_name": item.item_name or item.item_code,
            "code": item.item_code,
            "name": item.item_name or item.item_code,
            "qty": frappe.utils.flt(item.qty or 0),
            "uom": item.uom or "Qty",
            "unit": item.uom or "Qty",
            "rate": frappe.utils.flt(item.rate or 0),
            "amount": frappe.utils.flt(item.amount or 0),
            "available_qty": round(avail_qty, 4),
            "source_warehouse": src_wh,
            "fg_item": doc.item,
            "fg_item_name": doc.item_name or doc.item,
            "fg_available_qty": round(fg_avail, 4),
            "fg_warehouse": fg_wh,
            "bom_quantity": frappe.utils.flt(doc.quantity or 1),
            "bom_uom": doc.uom or "Nos"
        })
    return items


@frappe.whitelist(allow_guest=True)
def get_bom_recipe_full_details(bom_id, source_warehouse=None, fg_warehouse=None):
    """Return full recipe structure with finished good info and raw material stock."""
    if not bom_id or not frappe.db.exists("BOM", bom_id):
        return {"success": False, "message": "BOM not found"}

    doc = frappe.get_doc("BOM", bom_id)
    from erpnext.stock.utils import get_stock_balance

    src_wh = (source_warehouse or "").strip()
    fg_wh = (fg_warehouse or "").strip()

    fg_avail = 0.0
    if fg_wh and doc.item:
        fg_avail = frappe.utils.flt(get_stock_balance(doc.item, fg_wh) or 0.0)

    materials = []
    for item in doc.items:
        if frappe.db.get_value("Item", item.item_code, "disabled"):
            continue
        avail_qty = 0.0
        if src_wh:
            avail_qty = frappe.utils.flt(get_stock_balance(item.item_code, src_wh) or 0.0)
        materials.append({
            "item_code": item.item_code,
            "item_name": item.item_name or item.item_code,
            "qty": frappe.utils.flt(item.qty or 0),
            "uom": item.uom or item.stock_uom or "Nos",
            "rate": frappe.utils.flt(item.rate or 0),
            "amount": frappe.utils.flt(item.amount or 0),
            "available_qty": round(avail_qty, 4),
            "source_warehouse": src_wh,
            "is_available": avail_qty > 0
        })

    return {
        "success": True,
        "bom_id": doc.name,
        "bom_name": doc.name,
        "product_code": doc.item,
        "product_name": doc.item_name or doc.item,
        "batch_quantity": frappe.utils.flt(doc.quantity or 1),
        "uom": doc.uom or "Nos",
        "is_active": doc.is_active,
        "is_default": bool(doc.is_default),
        "fg_warehouse": fg_wh,
        "fg_available_qty": round(fg_avail, 4),
        "source_warehouse": src_wh,
        "materials": materials
    }



@frappe.whitelist(allow_guest=True)
def get_all_inventory_items(limit=0, warehouse=None):
    """Fetch all enabled items with stock balances and valuation across active leaf warehouses."""
    limit = frappe.utils.cint(limit)
    page_len = limit if limit > 0 else 0
    # Strictly fetch all enabled items from ERPNext
    items = frappe.get_all(
        "Item",
        filters={"disabled": 0},
        fields=["name", "item_code", "item_name", "stock_uom", "item_group", "safety_stock", "valuation_rate", "image"],
        limit_page_length=page_len,
        order_by="item_name asc",
        ignore_permissions=True
    )

    # Fetch attached images directly from tabFile via SQL (bypasses ORM filter list syntax quirks)
    file_image_map = {}
    try:
        file_records = frappe.db.sql("""
            SELECT attached_to_name, attached_to_doctype, file_name, file_url
            FROM `tabFile`
            WHERE file_url IS NOT NULL AND file_url != ''
            ORDER BY creation DESC
        """, as_dict=True)

        for f in file_records:
            att_name = (f.attached_to_name or "").strip()
            url = (f.file_url or f.file_name or "").strip()
            if not url:
                continue

            clean_url = url.split("?")[0].lower()
            is_img = any(clean_url.endswith(ext) for ext in [".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg", ".bmp"])
            if not is_img:
                continue

            if att_name:
                for key in [att_name, att_name.lower()]:
                    if key not in file_image_map:
                        file_image_map[key] = url

        # Keyword matching fallback (e.g. Pineapple.jpg -> Crush Pineapple 600mL)
        for i in items:
            ic_code = i.item_code or i.name
            ic_low = (ic_code or "").lower()
            in_low = (i.item_name or "").lower()

            if ic_code not in file_image_map and ic_low not in file_image_map:
                # Find matching image file by item name keywords
                keywords = [w for w in in_low.split() if len(w) > 3 and w not in ["600ml", "500ml", "1.5l", "330ml", "pack", "box", "bottle", "crush"]]
                if keywords:
                    for f in file_records:
                        url = (f.file_url or f.file_name or "").strip()
                        clean_url = url.split("?")[0].lower()
                        if any(clean_url.endswith(ext) for ext in [".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg", ".bmp"]):
                            f_name_lower = (f.file_name or f.file_url or "").lower()
                            if any(k in f_name_lower for k in keywords):
                                file_image_map[ic_code] = url
                                file_image_map[ic_low] = url
                                break
    except Exception as e:
        frappe.log_error(f"Error querying tabFile for item images: {e}")

    # Also query Website Item table if available
    try:
        web_items = frappe.get_all(
            "Website Item",
            fields=["item_code", "website_image", "thumbnail"],
            limit_page_length=2000,
            ignore_permissions=True
        )
        for wi in web_items:
            w_img = wi.get("website_image") or wi.get("thumbnail")
            ic = (wi.get("item_code") or "").strip()
            if w_img and ic:
                for key in [ic, ic.lower()]:
                    if key not in file_image_map:
                        file_image_map[key] = w_img
    except Exception:
        pass

    # Active leaf warehouses only (exclude disabled, group, or orphan warehouses)
    active_whs = frappe.get_all(
        "Warehouse",
        filters={"is_group": 0, "disabled": 0},
        fields=["name", "warehouse_name", "company"],
        order_by="warehouse_name asc",
        ignore_permissions=True
    )
    active_wh_names = {w.name for w in active_whs}
    wh_name_to_clean = {}
    clean_to_wh_names = {}
    for w in active_whs:
        full_name = w.name
        clean_name = (w.warehouse_name or w.name).split(" - ")[0].strip()
        wh_name_to_clean[full_name] = clean_name
        for alias in [clean_name, clean_name.lower(), full_name, full_name.lower()]:
            if alias not in clean_to_wh_names:
                clean_to_wh_names[alias] = []
            clean_to_wh_names[alias].append(full_name)

    bins = frappe.get_all(
        "Bin",
        fields=["item_code", "warehouse", "actual_qty", "reserved_qty", "valuation_rate", "stock_value"],
        limit_page_length=0,
        ignore_permissions=True
    )

    bin_map = {}
    bin_val_map = {}
    bin_rate_map = {}
    item_wh_map = {}
    item_wh_val_map = {}

    for b in bins:
        # Ignore bins from non-active or legacy orphan warehouses (e.g. Stores - AD)
        if b.warehouse not in active_wh_names:
            continue
        ic = b.item_code
        wh = b.warehouse
        clean_wh = wh_name_to_clean.get(wh, wh)
        qty = frappe.utils.flt(b.actual_qty or 0)
        val = frappe.utils.flt(b.stock_value or 0)
        rate = frappe.utils.flt(b.valuation_rate or 0)

        bin_map[ic] = bin_map.get(ic, 0.0) + qty
        bin_val_map[ic] = bin_val_map.get(ic, 0.0) + val
        if rate > 0:
            bin_rate_map[ic] = rate

        if ic not in item_wh_map:
            item_wh_map[ic] = {}
            item_wh_val_map[ic] = {}

        # Store stock under full name (e.g. 'Stores - CWFPL') AND clean short name ('Stores')
        item_wh_map[ic][wh] = item_wh_map[ic].get(wh, 0.0) + qty
        if clean_wh != wh:
            item_wh_map[ic][clean_wh] = item_wh_map[ic].get(clean_wh, 0.0) + qty

        item_wh_val_map[ic][wh] = item_wh_val_map[ic].get(wh, 0.0) + val
        if clean_wh != wh:
            item_wh_val_map[ic][clean_wh] = item_wh_val_map[ic].get(clean_wh, 0.0) + val

    target_wh = (warehouse or "").strip()
    is_specific_wh = bool(target_wh and target_wh.lower() != "all")

    # Resolve target warehouse candidates
    target_wh_keys = []
    if is_specific_wh:
        target_wh_keys.append(target_wh)
        target_wh_lower = target_wh.lower()
        if target_wh_lower in clean_to_wh_names:
            for cand in clean_to_wh_names[target_wh_lower]:
                if cand not in target_wh_keys:
                    target_wh_keys.append(cand)
        clean_t = target_wh.split(" - ")[0].strip()
        if clean_t not in target_wh_keys:
            target_wh_keys.append(clean_t)

    result = []
    for i in items:
        tot_qty = bin_map.get(i.item_code, 0.0)
        tot_val = bin_val_map.get(i.item_code, 0.0)
        wh_stocks = item_wh_map.get(i.item_code, {})
        wh_vals = item_wh_val_map.get(i.item_code, {})

        if is_specific_wh:
            curr_qty = 0.0
            curr_val = 0.0
            for k in target_wh_keys:
                if k in wh_stocks:
                    curr_qty = wh_stocks[k]
                    curr_val = wh_vals.get(k, 0.0)
                    break
        else:
            curr_qty = tot_qty
            curr_val = tot_val

        # Only list canonical active warehouses that currently hold stock
        wh_with_stock = [w for w in active_wh_names if wh_stocks.get(w, 0.0) > 0]

        val_rate = bin_rate_map.get(i.item_code)
        if not val_rate:
            val_rate = frappe.utils.flt(i.valuation_rate or 0.0)
        if not val_rate and tot_qty > 0 and tot_val > 0:
            val_rate = tot_val / tot_qty

        result.append({
            "id": i.item_code,
            "code": i.item_code,
            "name": i.item_name or i.item_code,
            "item_code": i.item_code,
            "item_name": i.item_name or i.item_code,
            "category": i.item_group or "Standard",
            "item_group": i.item_group or "Standard",
            "unit": i.stock_uom or "Nos",
            "stock_uom": i.stock_uom or "Nos",
            "qty": curr_qty,
            "total_qty": tot_qty,
            "valuation_rate": round(val_rate, 4),
            "stock_value": round(curr_val, 2),
            "total_stock_value": round(tot_val, 2),
            "warehouse_stocks": wh_stocks,
            "warehouses_with_stock": wh_with_stock,
            "minLevel": frappe.utils.flt(i.safety_stock or 0),
            "image": (
                i.get("image") or
                file_image_map.get(i.item_code) or
                file_image_map.get((i.item_code or "").lower()) or
                file_image_map.get(i.name) or
                file_image_map.get((i.name or "").lower()) or
                file_image_map.get(i.item_name) or
                file_image_map.get((i.item_name or "").lower()) or
                None
            )
        })
    return result


@frappe.whitelist(allow_guest=True)
def get_all_warehouses():
    """Return all active leaf warehouses."""
    return get_warehouses_list()



@frappe.whitelist(allow_guest=True)
def create_daily_pm_schedule(equipment, area, work_order, operator, supervisor,
                              overall_remarks, maintenance_details, week_no=None,
                              from_date=None, to_date=None, is_incident=0,
                              incident_severity=None, incident_note=None, **kwargs):
    """Create a Daily Preventative Maintenance Schedule and submit it."""
    import json
    if isinstance(maintenance_details, str):
        maintenance_details = json.loads(maintenance_details)

    if work_order:
        _validate_work_order_not_future(work_order, "submit Maintenance Checklist")

    doc = frappe.new_doc("Daily Preventative Maintenance Schedule")
    doc.equipment = _resolve_target_link_doc("Equipment List", equipment) if equipment else ""
    doc.area = _resolve_target_link_doc("Area List", area) if area else ""
    doc.work_order = work_order or ""

    sanitized_op = _sanitize_employee_link_val(operator) if operator else None
    if sanitized_op and not frappe.db.exists("Employee", sanitized_op):
        sanitized_op = frappe.db.get_value("Employee", {}, "name")
    doc.sign_of_the_operator = sanitized_op or frappe.db.get_value("Employee", {}, "name") or ""

    sanitized_sv = _sanitize_employee_link_val(supervisor) if supervisor else None
    if sanitized_sv and not frappe.db.exists("Employee", sanitized_sv):
        sanitized_sv = ""
    doc.sign_of_supervisor = sanitized_sv or ""
    doc.overall_remarks = overall_remarks or ""

    if is_incident and str(is_incident) not in ("0", "false", "False", "None"):
        doc.is_incident = 1
        if incident_severity:
            doc.incident_severity = incident_severity
        if incident_note:
            doc.incident_note = incident_note

    if week_no:
        try:
            doc.week_no = frappe.utils.cint(week_no)
        except Exception:
            pass

    if from_date:
        doc.from_date = from_date
    if to_date:
        doc.to_date = to_date

    for item in (maintenance_details or []):
        row = doc.append("maintenance_details", {})
        row.description = item.get("description") or item.get("desc") or ""
        row.standard_time_mins = frappe.utils.cint(item.get("standard_time_mins") or item.get("std") or 0)
        row.pass__fail = item.get("pass__fail") or ("Pass" if item.get("completed") else "Fail")
        row.remarks = item.get("remarks") or ""
        if from_date:
            row.date = from_date
        else:
            row.date = frappe.utils.nowdate()

    doc.workflow_state = "Draft"
    doc.insert(ignore_permissions=True)

    linked_incident = None
    if getattr(doc, "is_incident", 0):
        try:
            from islandchill.api.incident_engine import process_maintenance_incident
            linked_incident = process_maintenance_incident(doc)
            if linked_incident:
                doc.linked_incident = linked_incident
        except Exception as ie:
            frappe.log_error(f"Error processing maintenance incident: {ie}")

    frappe.db.commit()

    return {
        "success": True,
        "name": doc.name,
        "equipment": doc.equipment,
        "workflow_state": "Draft",
        "docstatus": 0,
        "linked_incident": linked_incident or getattr(doc, "linked_incident", None)
    }


@frappe.whitelist(allow_guest=True)
def get_maintenance_dashboard_stats(work_order=None):
    """Return dashboard statistics for the Maintenance tab, optionally filtered by work order."""
    filters = [["docstatus", "!=", 2], ["workflow_state", "not in", ["Rejected"]]]
    if work_order:
        filters.append(["work_order", "=", work_order])

    records = frappe.get_all(
        "Daily Preventative Maintenance Schedule",
        filters=filters,
        fields=["name", "equipment", "work_order", "creation"],
        order_by="creation desc",
        ignore_permissions=True
    )

    total_task_checks = 0
    for rec in records:
        try:
            details = frappe.get_all(
                "Daily PM Schedule Item",
                filters={"parent": rec["name"], "pass__fail": "Pass"},
                fields=["name"],
                ignore_permissions=True
            )
            total_task_checks += len(details)
        except Exception:
            pass

    unique_equipment = list({r["equipment"] for r in records if r.get("equipment")})
    last_activity = str(records[0]["creation"]).split(" ")[0] if records else None

    return {
        "total_checklists": len(records),
        "equipment_monitored": len(unique_equipment),
        "total_task_checks": total_task_checks,
        "last_activity": last_activity,
        "work_order": work_order or "all"
    }


@frappe.whitelist(allow_guest=True)
def get_maintenance_log_history(work_order=None, limit=50, start=0):
    """Return Daily PM Schedule records for the Checklist Log History table."""
    limit = frappe.utils.cint(limit) or 50
    start = frappe.utils.cint(start) or 0
    filters = {}
    if work_order and work_order != "all":
        filters["work_order"] = work_order

    records = frappe.get_all(
        "Daily Preventative Maintenance Schedule",
        filters=filters,
        fields=["name", "equipment", "area", "work_order",
                "sign_of_the_operator", "sign_of_supervisor",
                "overall_remarks", "creation", "modified", "docstatus", "workflow_state",
                "is_incident", "incident_severity", "incident_note", "linked_incident"],
        order_by="creation desc",
        limit_page_length=limit,
        limit_start=start,
        ignore_permissions=True
    )
    return records


@frappe.whitelist(allow_guest=True)
def get_companies_list():
    """Return companies ignoring permissions."""
    return frappe.get_all("Company", fields=["name", "company_name"], limit=100, ignore_permissions=True)


@frappe.whitelist(allow_guest=True)
def get_warehouses_list(company=None):
    """Return active leaf warehouses annotated with stock items count, total quantity, and valuation."""
    filters = {"is_group": 0, "disabled": 0}
    if company:
        filters["company"] = company
    warehouses = frappe.get_all(
        "Warehouse",
        filters=filters,
        fields=["name", "warehouse_name", "company", "is_group"],
        limit=200,
        order_by="warehouse_name asc",
        ignore_permissions=True
    )

    # Bin statistics for each warehouse
    bin_stats = frappe.db.sql("""
        SELECT warehouse,
               COUNT(CASE WHEN actual_qty > 0 THEN 1 END) as item_count,
               SUM(actual_qty) as total_qty,
               SUM(stock_value) as total_val
        FROM tabBin
        GROUP BY warehouse
    """, as_dict=True)
    stats_map = {b.warehouse: b for b in bin_stats}

    result = []
    for wh in warehouses:
        stat = stats_map.get(wh.name, {})
        item_cnt = frappe.utils.cint(stat.get("item_count") or 0)
        tot_qty = frappe.utils.flt(stat.get("total_qty") or 0.0)
        tot_val = frappe.utils.flt(stat.get("total_val") or 0.0)

        clean = (wh.warehouse_name or wh.name).split(" - ")[0].strip()

        wh_dict = {
            "name": wh.name,
            "warehouse_name": wh.warehouse_name or clean,
            "clean_name": clean,
            "company": wh.company,
            "is_group": 0,
            "item_count": item_cnt,
            "total_qty": round(tot_qty, 2),
            "total_value": round(tot_val, 2),
            "has_stock": tot_qty > 0
        }
        result.append(wh_dict)

    # Sort: Warehouses with stock first, then by warehouse name
    result.sort(key=lambda w: (not w["has_stock"], -w["total_qty"], w["clean_name"]))
    return result


@frappe.whitelist(allow_guest=True)
def get_employees_list(search_term=None, limit=50):
    """Return active/enabled employees ignoring permissions."""
    filters = [["status", "=", "Active"]]
    or_filters = None
    if search_term:
        term = re.sub(r"\s*\([^)]*\)\s*$", "", str(search_term)).strip() or str(search_term).strip()
        or_filters = [["name", "like", f"%{term}%"], ["employee_name", "like", f"%{term}%"]]
    return frappe.get_all(
        "Employee",
        fields=["name", "employee_name", "gender", "designation", "status", "department"],
        filters=filters,
        or_filters=or_filters,
        limit_page_length=frappe.utils.cint(limit) or 50,
        ignore_permissions=True
    )


@frappe.whitelist(allow_guest=True)
def get_system_timezone():
    """Return ERPNext System Settings time_zone so frontend dates match server time."""
    return frappe.db.get_single_value("System Settings", "time_zone") or "Pacific/Fiji"


@frappe.whitelist(allow_guest=True)
def get_maintenance_schedules_list(limit=100, start=0):
    """Return Daily Preventative Maintenance Schedule list ignoring permissions."""
    return frappe.get_all(
        "Daily Preventative Maintenance Schedule",
        fields=["*"],
        limit_page_length=frappe.utils.cint(limit) or 100,
        limit_start=frappe.utils.cint(start) or 0,
        order_by="creation desc",
        ignore_permissions=True
    )


@frappe.whitelist(allow_guest=True)
def get_bin_quantities(item_codes=None):
    """Return Bin quantities ignoring permissions."""
    import json
    if isinstance(item_codes, str):
        try:
            item_codes = json.loads(item_codes)
        except Exception:
            item_codes = [item_codes]

    filters = []
    if item_codes:
        filters.append(["item_code", "in", item_codes])

    return frappe.get_all(
        "Bin",
        filters=filters,
        fields=["item_code", "warehouse", "actual_qty"],
        limit_page_length=1000,
        ignore_permissions=True
    )


@frappe.whitelist(allow_guest=True)
def get_boms_for_item(item_code, limit=100):
    """Return active submitted BOMs for an item code ignoring permissions."""
    if not item_code:
        return []
    boms = frappe.get_all(
        "BOM",
        filters={"item": item_code, "is_active": 1, "docstatus": 1},
        fields=["name", "item", "item_name", "is_active", "is_default", "quantity", "uom"],
        order_by="is_default desc, modified desc",
        limit_page_length=frappe.utils.cint(limit) or 100,
        ignore_permissions=True
    )
    return [{
        "id": b.name,
        "name": b.name,
        "productName": b.item_name or b.item,
        "item": b.item,
        "itemCode": b.item,
        "active": b.is_active or 1,
        "isDefault": bool(b.is_default),
        "quantity": frappe.utils.flt(b.quantity or 1),
        "unit": b.uom or "Nos"
    } for b in boms]


@frappe.whitelist(allow_guest=True)
def get_job_cards_for_work_order(work_order):
    """Return Job Cards for a Work Order ignoring permissions."""
    if not work_order:
        return []
    jcs = frappe.get_all(
        "Job Card",
        filters={"work_order": work_order},
        fields=["name", "operation", "workstation", "status", "remarks", "for_quantity", "total_completed_qty", "is_paused"],
        order_by="idx asc",
        limit_page_length=100,
        ignore_permissions=True
    )
    result = []
    for jc in jcs:
        app_status = jc.status or "Open"
        if app_status == "Work in Progress":
            app_status = "Work In Progress"
        result.append({
            "id": jc.name,
            "operation": jc.operation or "",
            "station": jc.workstation or "",
            "status": app_status,
            "operator": "",
            "remarks": jc.remarks or "",
            "forQuantity": frappe.utils.flt(jc.for_quantity or 0),
            "totalCompletedQty": frappe.utils.flt(jc.total_completed_qty or 0),
            "is_paused": jc.is_paused or 0
        })
    return result


@frappe.whitelist(allow_guest=True)
def cancel_work_order(work_order):
    """Cancel a Work Order with ignore_permissions=True so job cards can be deleted/cleaned up without permission errors."""
    if not work_order:
        frappe.throw(_("Work Order is required"))

    doc = frappe.get_doc("Work Order", work_order)
    doc.flags.ignore_permissions = True
    frappe.flags.ignore_permissions = True
    try:
        doc.cancel()
        frappe.db.commit()
        return {"success": True, "name": doc.name, "status": doc.status}
    finally:
        frappe.flags.ignore_permissions = False


@frappe.whitelist(allow_guest=True)
def cancel_stock_entry(stock_entry):
    """Cancel a Stock Entry with ignore_permissions=True."""
    if not stock_entry:
        frappe.throw(_("Stock Entry is required"))

    doc = frappe.get_doc("Stock Entry", stock_entry)
    doc.flags.ignore_permissions = True
    frappe.flags.ignore_permissions = True
    try:
        doc.cancel()
        frappe.db.commit()
        return {"success": True, "name": doc.name, "status": doc.status}
    finally:
        frappe.flags.ignore_permissions = False


@frappe.whitelist(allow_guest=True)
def check_raw_materials_availability(bom_no, quantity=1, source_warehouse=None):
    """
    Check if all raw materials defined in the given BOM are present with sufficient
    quantities in the source warehouse for the requested batch quantity.
    """
    if not bom_no:
        frappe.throw(_("BOM No is required"))

    if not frappe.db.exists("BOM", bom_no):
        frappe.throw(_("BOM {0} not found").format(bom_no))

    bom_doc = frappe.get_doc("BOM", bom_no)
    target_qty = frappe.utils.flt(quantity) or 1.0
    bom_base_qty = frappe.utils.flt(bom_doc.quantity) or 1.0
    multiplier = target_qty / bom_base_qty

    wh = (source_warehouse or "").strip()
    if not wh:
        wh = "Stores - CWFPL"

    from erpnext.stock.utils import get_stock_balance

    items_status = []
    has_shortage = False
    max_manifestable_qty = None
    bottleneck_item = None

    for item in bom_doc.items:
        required_qty = frappe.utils.flt(item.qty or 0) * multiplier
        available_qty = frappe.utils.flt(get_stock_balance(item.item_code, wh) or 0.0)
        shortage_qty = max(0.0, required_qty - available_qty)
        is_sufficient = (available_qty >= required_qty)

        if not is_sufficient:
            has_shortage = True

        qty_per_fg = (frappe.utils.flt(item.qty or 0) / bom_base_qty) if bom_base_qty else 0.0
        max_possible_fg = int(available_qty // qty_per_fg) if qty_per_fg > 0 else int(target_qty)
        max_possible_fg = max(0, max_possible_fg)

        if max_manifestable_qty is None or max_possible_fg < max_manifestable_qty:
            max_manifestable_qty = max_possible_fg
            bottleneck_item = {
                "item_code": item.item_code,
                "item_name": item.item_name or item.item_code,
                "available_qty": round(available_qty, 4),
                "required_qty": round(required_qty, 4),
                "shortage_qty": round(shortage_qty, 4),
                "uom": item.uom or item.stock_uom or "Nos",
                "max_possible_fg": max_possible_fg
            }

        items_status.append({
            "item_code": item.item_code,
            "item_name": item.item_name or item.item_code,
            "uom": item.uom or item.stock_uom or "Nos",
            "required_qty": round(required_qty, 4),
            "available_qty": round(available_qty, 4),
            "shortage_qty": round(shortage_qty, 4),
            "is_sufficient": is_sufficient,
            "qty_per_fg": round(qty_per_fg, 6),
            "max_possible_fg": max_possible_fg
        })

    if max_manifestable_qty is None:
        max_manifestable_qty = int(target_qty)

    return {
        "success": True,
        "bom_no": bom_no,
        "production_item": bom_doc.item,
        "batch_quantity": target_qty,
        "source_warehouse": wh,
        "all_available": not has_shortage,
        "has_shortage": has_shortage,
        "max_manifestable_qty": max_manifestable_qty,
        "bottleneck_item": bottleneck_item,
        "items": items_status
    }


@frappe.whitelist()
def update_work_order_line(work_order, production_line):
    """Update custom_production_line on a Work Order."""
    if not frappe.db.exists("Work Order", work_order):
        frappe.throw(frappe._("Work Order {0} not found").format(work_order))

    valid_lines = ["Filling Line 1", "Filling Line 2"]
    if production_line not in valid_lines:
        frappe.throw(frappe._("Invalid production line. Must be one of: {0}").format(", ".join(valid_lines)))

    frappe.db.set_value("Work Order", work_order, "custom_production_line", production_line)
    frappe.db.commit()
    return {
        "success": True,
        "work_order": work_order,
        "production_line": production_line
    }


@frappe.whitelist()
def create_islandchill_work_order(
    production_item,
    qty,
    planned_start_date,
    bom_no,
    company=None,
    source_warehouse=None,
    wip_warehouse=None,
    fg_warehouse=None,
    scrap_warehouse=None,
    custom_extra_goods_warehouse=None,
    production_line=None
):
    """Create and submit Work Order with guaranteed production line assignment."""
    line = (production_line or "").strip()
    if line not in ["Filling Line 1", "Filling Line 2"]:
        # Infer based on item if not explicitly provided
        item_str = (frappe.db.get_value("Item", production_item, "item_name") or production_item or "").lower()
        if any(k in item_str for k in ['cola', 'rum', 'bourbon', 'whiskey', 'alcohol', 'can', 'rtd', 'csd', 'beer', 'cocktail', 'spirits', 'gin', 'vodka', 'lemonade', 'orange', 'strawberry', 'pineapple', 'raspberry', 'goldstone']):
            line = "Filling Line 2"
        else:
            line = "Filling Line 1"

    doc = frappe.new_doc("Work Order")
    doc.production_item = production_item
    doc.qty = frappe.utils.flt(qty)
    doc.bom_no = bom_no
    doc.company = company or "Carpenters Waters (Fiji) PTE Limited"
    if planned_start_date:
        doc.planned_start_date = planned_start_date.replace("T", " ")
    if source_warehouse:
        doc.source_warehouse = source_warehouse
    if wip_warehouse:
        doc.wip_warehouse = wip_warehouse
    if fg_warehouse:
        doc.fg_warehouse = fg_warehouse
    if scrap_warehouse:
        doc.scrap_warehouse = scrap_warehouse
    if custom_extra_goods_warehouse:
        doc.custom_extra_goods_warehouse = custom_extra_goods_warehouse

    doc.custom_production_line = line

    # Fetch BOM operations if available
    try:
        bom_doc = frappe.get_doc("BOM", bom_no)
        for op in bom_doc.operations:
            doc.append("operations", {
                "operation": op.operation,
                "workstation": op.workstation,
                "time_in_mins": frappe.utils.flt(op.time_in_mins or 1.0)
            })
    except Exception as e:
        frappe.log_error(f"Failed to copy BOM operations: {e}", "IslandChill Work Order")

    doc.insert(ignore_permissions=True)
    doc.submit()

    # Verify custom_production_line in database
    if frappe.db.get_value("Work Order", doc.name, "custom_production_line") != line:
        frappe.db.set_value("Work Order", doc.name, "custom_production_line", line)
        frappe.db.commit()

    return {
        "success": True,
        "name": doc.name,
        "production_line": line
    }


@frappe.whitelist(allow_guest=True)
def get_form_number_configurations():
    """Fetch all records from Form number configuration doctype."""
    try:
        dt = "Form number configuration" if frappe.db.exists("DocType", "Form number configuration") else ("Form Number Configuration" if frappe.db.exists("DocType", "Form Number Configuration") else None)
        if dt:
            return frappe.get_all(dt, fields=["*"], limit=200)
    except Exception as e:
        frappe.log_error(f"Error fetching Form number configuration: {str(e)}", "Form Number Config")
    return []


# ──────────────────────────────────────────────────────────────────────────────
# IslandChill Portal Access Check
# Two roles control all access:
#   - IslandChill MES User   → /islandchill (MES Operations)
#   - IslandChill Admin User → /app         (ERPNext Desk)
# ──────────────────────────────────────────────────────────────────────────────


@frappe.whitelist()
def check_mes_access():
    """
    Returns the portal routing decision for the currently logged-in user.

    Returns:
        {
            "allowed":    bool,   # True if user has either IslandChill role
            "is_mes":     bool,   # True → redirect to /islandchill
            "is_admin":   bool,   # True → redirect to /app
            "roles":      [...],
            "user":       "email"
        }
    """
    user = frappe.session.user
    if not user or user == "Guest":
        return {"allowed": False, "is_mes": False, "is_admin": False, "roles": [], "user": "Guest"}

    user_roles = frappe.get_roles(user)
    is_mes   = "IslandChill MES User"   in user_roles
    is_admin = "IslandChill Admin User" in user_roles
    full_name = frappe.db.get_value("User", user, "full_name") or user

    return {
        "allowed":  is_mes or is_admin,
        "is_mes":   is_mes,
        "is_admin": is_admin,
        "roles":    user_roles,
        "user":     user,
        "full_name": full_name,
    }


@frappe.whitelist()
def get_doctype_meta(doctype):
    """
    Return complete DocType metadata including all custom fields and child table definitions.
    Standard /api/resource/DocType/{name} only returns DocFields, omitting Custom Fields.
    This RPC guarantees custom fields like incident reporting appear on forms.
    """
    if not doctype or not frappe.db.exists("DocType", doctype):
        frappe.throw(_("DocType {0} not found").format(doctype))

    meta = frappe.get_meta(doctype)
    doc_dict = meta.as_dict()
    doc_dict["fields"] = [f.as_dict() for f in meta.fields]
    return doc_dict


@frappe.whitelist()
def get_mes_notifications(limit=15):
    """Return real ERPNext Notification Log entries for the current logged-in user."""
    user = frappe.session.user
    if not user or user == "Guest":
        return {"notifications": [], "unread_count": 0}
    rows = frappe.get_all(
        "Notification Log",
        filters={"for_user": user},
        fields=["name", "subject", "type", "read", "creation", "document_type", "document_name"],
        order_by="creation desc",
        limit_page_length=frappe.utils.cint(limit) or 15,
        ignore_permissions=True,
    )
    unread_count = frappe.db.count("Notification Log", {"for_user": user, "read": 0})
    cleaned = []
    for r in rows:
        subj = re.sub(r"<[^>]+>", "", str(r.get("subject") or "")).strip()
        cleaned.append({
            "name": r.get("name"),
            "subject": subj,
            "type": r.get("type") or "Alert",
            "read": int(r.get("read") or 0),
            "creation": str(r.get("creation") or "")[:16],
            "document_type": r.get("document_type") or "",
            "document_name": r.get("document_name") or "",
        })
    return {"notifications": cleaned, "unread_count": unread_count}


@frappe.whitelist()
def mark_mes_notification_read(name=None):
    """Mark one or all Notification Log entries for the current user as read."""
    user = frappe.session.user
    if not user or user == "Guest":
        return {"ok": False}
    if name:
        frappe.db.set_value("Notification Log", {"name": name, "for_user": user}, "read", 1, update_modified=False)
    else:
        frappe.db.sql("UPDATE `tabNotification Log` SET `read` = 1 WHERE for_user = %s AND `read` = 0", (user,))
    frappe.db.commit()
    return {"ok": True}
