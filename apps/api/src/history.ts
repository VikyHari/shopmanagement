// Read-only views of what already happened: paid and cancelled orders, what moved through a cash drawer, and everything on one purchase order.
import { shiftSummary } from "./cash.js";
import { AppError, type Ctx } from "./core.js";

const all = <T>(ctx: Ctx, sql: string, ...p: unknown[]) => ctx.db.prepare(sql).all(...p) as T[];

export interface PastOrder { id: string; at: string; billNo: string | null; orderNo: string | null; where: string; by: string | null; totalPaise: number; status: "paid" | "bill cancelled" | "rejected" | "cancelled"; reason: string | null; payments: { method: string; amountPaise: number; reference: string | null }[]; lines: { name: string; qty: number; totalPaise: number }[] }

const whereText = (type: string | null, table: string | null, partner: string | null) =>
  type === "dine_in" ? `Table ${table}` : type === "takeaway" ? "Takeaway" : type === "delivery" ? (partner ?? "Delivery") : "Counter";

/** Every bill of the business days asked for (POS, table and delivery), plus the orders that were rejected or cancelled before payment. */
export function orderHistory(ctx: Ctx, from: string, to: string): PastOrder[] {
  const sales = all<{ id: string; bill_no: string; total: number; sold_at: string; by: string | null; status: string; reason: string | null; order_no: string | null; type: string | null; table_label: string | null; partner: string | null; service: string | null; service_table: string | null }>(ctx,
    `SELECT s.id, s.bill_no, COALESCE((SELECT SUM(amount_paise) FROM sale_payment WHERE sale_id = s.id), s.total_paise) total, s.sold_at, u.full_name by, s.status, v.reason,
            o.order_no, o.order_type type, t.label table_label, o.partner_code partner, sv.service, sv.table_label service_table
       FROM v_sale_status s LEFT JOIN user u ON u.id = s.sold_by LEFT JOIN sale_void v ON v.sale_id = s.id
       LEFT JOIN table_order_event e ON e.sale_id = s.id LEFT JOIN table_order o ON o.id = e.order_id LEFT JOIN dining_table t ON t.id = o.table_id
       LEFT JOIN sale_service sv ON sv.sale_id = s.id
      WHERE s.business_day BETWEEN ? AND ? ORDER BY s.sold_at DESC LIMIT 500`, from, to);
  const paid: PastOrder[] = sales.map((s) => ({
    id: s.id, at: s.sold_at, billNo: s.bill_no, orderNo: s.order_no, by: s.by, totalPaise: s.total, status: s.status === "voided" ? "bill cancelled" : "paid", reason: s.reason,
    where: s.type ? whereText(s.type, s.table_label, s.partner) : s.service_table ? `Table ${s.service_table}` : s.service === "takeaway" ? "Takeaway" : "Counter",
    payments: all(ctx, "SELECT method, amount_paise amountPaise, reference FROM sale_payment WHERE sale_id = ?", s.id),
    lines: all<{ name: string; q: number; t: number }>(ctx, "SELECT p.name, l.qty_milli q, l.line_total_paise t FROM sale_line l JOIN product p ON p.id = l.product_id WHERE l.sale_id = ?", s.id).map((l) => ({ name: l.name, qty: l.q / 1000, totalPaise: l.t })),
  }));
  const dropped = all<{ id: string; order_no: string; total: number; at: string; status: "rejected" | "cancelled"; note: string | null; by: string | null; type: string; table_label: string | null; partner: string | null }>(ctx,
    `SELECT o.id, o.order_no, o.payable_paise total, e.at, e.status, e.note, u.full_name by, o.order_type type, t.label table_label, o.partner_code partner
       FROM table_order_event e JOIN table_order o ON o.id = e.order_id LEFT JOIN dining_table t ON t.id = o.table_id LEFT JOIN user u ON u.id = e.by_user
      WHERE e.status IN ('rejected','cancelled') AND date(e.at, '+90 minutes') BETWEEN ? AND ? LIMIT 200`, from, to); // business day: IST, turning over at 04:00
  const gone: PastOrder[] = dropped.map((d) => ({
    id: d.id, at: d.at, billNo: null, orderNo: d.order_no, by: d.by, totalPaise: d.total, status: d.status, reason: d.note, where: whereText(d.type, d.table_label, d.partner), payments: [],
    lines: all<{ name: string; q: number; t: number }>(ctx, "SELECT name, qty_milli q, line_total_paise t FROM table_order_line WHERE order_id = ?", d.id).map((l) => ({ name: l.name, qty: l.q / 1000, totalPaise: l.t })),
  }));
  return [...paid, ...gone].sort((a, b) => b.at.localeCompare(a.at));
}

export interface DrawerEntry { at: string; what: string; detail: string; amountPaise: number }

/** The register's figures and every entry behind them. With `hide` (a counter still counting blind) only the status is given. */
export function drawerDetail(ctx: Ctx, shiftId: string, hide: boolean) {
  const summary = shiftSummary(ctx, shiftId);
  // once a count has been entered and did not match, the counter has been told the figure, so the entries are shown too
  const told = () => !!ctx.db.prepare("SELECT 1 FROM audit_log WHERE action = 'shift.close_mismatch' AND entity_id = ?").get(shiftId);
  if (hide && summary.status === "open" && !told()) throw new AppError("shift_open", 409, "The figures are shown after the register is closed, so that the count stays honest");
  const entries = [
    ...all<DrawerEntry>(ctx, "SELECT s.sold_at at, CASE WHEN s.status = 'voided' THEN 'Cash bill (cancelled, not counted)' ELSE 'Cash sale' END what, s.bill_no detail, CASE WHEN s.status = 'voided' THEN 0 ELSE p.amount_paise END amountPaise FROM sale_payment p JOIN v_sale_status s ON s.id = p.sale_id WHERE s.shift_id = ? AND p.method = 'cash'", shiftId),
    ...all<DrawerEntry>(ctx, "SELECT created_at at, 'Cash expense' what, exp_no || ' · ' || category || ' · ' || description detail, -amount_paise amountPaise FROM expense WHERE shift_id = ? AND paid_via = 'cash'", shiftId),
    ...all<DrawerEntry>(ctx, "SELECT p.paid_at at, 'Supplier paid in cash' what, p.pay_no || ' · ' || s.name detail, -p.amount_paise amountPaise FROM supplier_payment p JOIN supplier s ON s.id = p.supplier_id WHERE p.shift_id = ? AND p.method = 'cash'", shiftId),
    ...all<DrawerEntry>(ctx, "SELECT at, CASE kind WHEN 'float_topup' THEN 'Cash added to drawer' ELSE 'Taken to bank' END what, reason detail, CASE kind WHEN 'float_topup' THEN amount_paise ELSE -amount_paise END amountPaise FROM cash_movement WHERE shift_id = ?", shiftId),
    ...all<DrawerEntry>(ctx, "SELECT recorded_at at, 'Owner money' what, entry_no || ' · ' || replace(kind, '_', ' ') detail, CASE WHEN kind IN ('capital_in','loan_in') THEN amount_paise ELSE -amount_paise END amountPaise FROM capital_entry WHERE shift_id = ? AND method = 'cash'", shiftId),
  ].sort((a, b) => a.at.localeCompare(b.at));
  return { ...summary, entries };
}

/** One purchase order with what was ordered, what arrived, the supplier's invoices and the payments made to that supplier. */
export function purchaseDocument(ctx: Ctx, poId: string) {
  const po = ctx.db.prepare("SELECT po.po_no poNo, po.created_at createdAt, po.note, po.supplier_id supplierId, s.name supplier, u.full_name createdBy FROM purchase_order po JOIN supplier s ON s.id = po.supplier_id JOIN user u ON u.id = po.created_by WHERE po.id = ?").get(poId) as
    { poNo: string; createdAt: string; note: string | null; supplierId: string; supplier: string; createdBy: string } | undefined;
  if (!po) throw new AppError("not_found", 404, "Purchase order not found");
  const events = all<{ status: string; at: string; by: string }>(ctx, "SELECT e.status, e.at, u.full_name by FROM po_status_event e JOIN user u ON u.id = e.by_user WHERE e.po_id = ? ORDER BY e.rowid", poId);
  const lines = all<{ name: string; baseUom: string; orderedMilli: number; expectedCostPaise: number; receivedMilli: number; rejectedMilli: number; acceptedCostPaise: number }>(ctx,
    `SELECT p.name, p.base_uom baseUom, l.qty_ordered_milli orderedMilli, l.expected_cost_paise expectedCostPaise,
            COALESCE((SELECT SUM(qty_received_milli) FROM grn_line WHERE po_line_id = l.id), 0) receivedMilli,
            COALESCE((SELECT SUM(qty_rejected_milli) FROM grn_line WHERE po_line_id = l.id), 0) rejectedMilli,
            COALESCE((SELECT SUM(accepted_cost_paise) FROM grn_line WHERE po_line_id = l.id), 0) acceptedCostPaise
       FROM po_line l JOIN product p ON p.id = l.product_id WHERE l.po_id = ? ORDER BY l.rowid`, poId);
  const deliveries = all<{ grnNo: string; deliveryRef: string; receivedAt: string; receivedBy: string }>(ctx, "SELECT g.grn_no grnNo, g.delivery_ref deliveryRef, g.received_at receivedAt, u.full_name receivedBy FROM grn g JOIN user u ON u.id = g.received_by WHERE g.po_id = ? ORDER BY g.rowid", poId);
  const invoices = all<{ invoiceNo: string; invoiceDate: string; totalPaise: number; grnNo: string }>(ctx, "SELECT i.invoice_no invoiceNo, i.invoice_date invoiceDate, i.total_paise totalPaise, g.grn_no grnNo FROM supplier_invoice i JOIN grn g ON g.id = i.grn_id WHERE g.po_id = ? ORDER BY i.rowid", poId);
  const payments = all<{ payNo: string; paidAt: string; amountPaise: number; method: string; reference: string | null; invoiceNo: string | null; paidBy: string }>(ctx,
    "SELECT p.pay_no payNo, p.paid_at paidAt, p.amount_paise amountPaise, p.method, p.reference, i.invoice_no invoiceNo, u.full_name paidBy FROM supplier_payment p JOIN user u ON u.id = p.paid_by LEFT JOIN supplier_invoice i ON i.id = p.invoice_id WHERE p.supplier_id = ? ORDER BY p.rowid DESC LIMIT 50", po.supplierId);
  return { ...po, events, lines, deliveries, invoices, payments };
}
