import type { AuthUser } from "./auth.js";
import { AppError, type Ctx, businessDayRange } from "./core.js";
import { prorate } from "./inventory.js";
import { poProgress, poStatus } from "./purchasing.js";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
function range(from: string, to: string) {
  if (!DATE.test(from) || !DATE.test(to) || from > to) throw new AppError("bad_date", 400, "from and to must be YYYY-MM-DD dates, from <= to");
  return { start: businessDayRange(from).start, end: businessDayRange(to).end, from, to };
}
export const canAny = (u: AuthUser, perms: string[]) => {
  if (!perms.some((p) => u.permissions.has(p))) throw new AppError("forbidden", 403, "You do not have permission for this");
};

// ---- purchasing lists for the screen ----
export function listSuppliers(ctx: Ctx) {
  return ctx.db.prepare("SELECT id, name, phone, credit_days AS creditDays FROM supplier WHERE active = 1 ORDER BY name").all();
}

export function listPurchaseOrders(ctx: Ctx) {
  const rows = ctx.db
    .prepare(
      `SELECT po.id, po.po_no AS poNo, po.created_at AS createdAt, s.name AS supplier, u.full_name AS createdBy,
              (SELECT COALESCE(SUM(l.expected_cost_paise),0) FROM po_line l WHERE l.po_id = po.id) AS expectedPaise
       FROM purchase_order po JOIN supplier s ON s.id = po.supplier_id JOIN user u ON u.id = po.created_by ORDER BY po.rowid DESC LIMIT 200`,
    )
    .all() as { id: string; poNo: string; createdAt: string; supplier: string; createdBy: string; expectedPaise: number }[];
  return rows.map((r) => {
    const lines = poProgress(ctx, r.id);
    const got = lines.reduce((a, l) => a + Math.min(l.acceptedMilli, l.orderedMilli), 0);
    const ordered = lines.reduce((a, l) => a + l.orderedMilli, 0);
    return { ...r, status: poStatus(ctx, r.id), delivery: got === 0 ? "none" : got >= ordered ? "complete" : "partial" };
  });
}

export function purchaseOrderDetail(ctx: Ctx, id: string) {
  const status = poStatus(ctx, id);
  const head = ctx.db.prepare("SELECT po.po_no AS poNo, po.supplier_id AS supplierId, s.name AS supplier, po.note FROM purchase_order po JOIN supplier s ON s.id = po.supplier_id WHERE po.id = ?").get(id);
  const lines = (poProgress(ctx, id)).map((l) => {
    const p = ctx.db.prepare("SELECT name, base_uom, perishable, pack_size_milli, pack_label FROM product WHERE id = ?").get(l.productId) as { name: string; base_uom: string; perishable: number; pack_size_milli: number | null; pack_label: string | null };
    const c = (ctx.db.prepare("SELECT expected_cost_paise c FROM po_line WHERE id = ?").get(l.poLineId) as { c: number }).c;
    return { ...l, name: p.name, baseUom: p.base_uom, perishable: p.perishable === 1, expectedCostPaise: c, packSizeMilli: p.pack_size_milli, packLabel: p.pack_label };
  });
  return { id, status, ...(head as object), lines };
}

export function listGrns(ctx: Ctx, supplierId?: string) {
  return ctx.db
    .prepare(
      `SELECT g.id, g.grn_no AS grnNo, g.received_at AS receivedAt, g.delivery_ref AS deliveryRef, s.id AS supplierId, s.name AS supplier,
              (SELECT COALESCE(SUM(accepted_cost_paise),0) FROM grn_line WHERE grn_id = g.id) AS acceptedCostPaise,
              (SELECT COUNT(*) FROM supplier_invoice i WHERE i.grn_id = g.id) AS invoices
       FROM grn g JOIN supplier s ON s.id = g.supplier_id ${supplierId ? "WHERE g.supplier_id = ?" : ""} ORDER BY g.rowid DESC LIMIT 200`,
    )
    .all(...(supplierId ? [supplierId] : []));
}

// ---- reports ----
/** Item-wise sales for a date range, with cost and margin, subtotalled by product line (FR-RPT-03). Cancelled bills are excluded. */
export function itemSales(ctx: Ctx, from: string, to: string) {
  const { start, end } = range(from, to);
  const rows = ctx.db
    .prepare(
      `SELECT p.id AS productId, p.name, p.product_line AS line, SUM(l.qty_milli) AS qtyMilli, SUM(l.line_total_paise) AS revenueGrossPaise,
              COALESCE(SUM((SELECT -SUM(g.cost_delta_paise) FROM stock_ledger g WHERE g.ref_type = 'sale_line' AND g.ref_id = l.id)), 0) AS cogsPaise
       FROM sale_line l JOIN v_sale_status s ON s.id = l.sale_id JOIN product p ON p.id = l.product_id
       WHERE s.status = 'completed' AND s.sold_at >= ? AND s.sold_at < ? GROUP BY p.id ORDER BY revenueGrossPaise DESC`,
    )
    .all(start, end) as { productId: string; name: string; line: string; qtyMilli: number; revenueGrossPaise: number; cogsPaise: number }[];
  const items = rows.map((r) => ({ ...r, marginPaise: r.revenueGrossPaise - r.cogsPaise }));
  const byLine: Record<string, { revenueGrossPaise: number; cogsPaise: number; marginPaise: number }> = {};
  for (const r of items) {
    const b = (byLine[r.line] ??= { revenueGrossPaise: 0, cogsPaise: 0, marginPaise: 0 });
    b.revenueGrossPaise += r.revenueGrossPaise; b.cogsPaise += r.cogsPaise; b.marginPaise += r.marginPaise;
  }
  const disc = ctx.db.prepare("SELECT COALESCE(SUM(discount_paise),0) d FROM v_sale_status WHERE status = 'completed' AND sold_at >= ? AND sold_at < ?").get(start, end) as { d: number };
  return { from, to, items, byLine, billDiscountsPaise: disc.d, note: "Revenue is before bill-level discounts; discounts are shown separately." };
}

/** Goods received (accepted cost) and supplier invoices for a date range, flagging deliveries with no invoice and invoice differences. */
export function purchaseRegister(ctx: Ctx, from: string, to: string) {
  const { start, end } = range(from, to);
  const grns = ctx.db
    .prepare(
      `SELECT g.grn_no AS grnNo, g.received_at AS receivedAt, s.name AS supplier, g.delivery_ref AS deliveryRef,
              (SELECT COALESCE(SUM(accepted_cost_paise),0) FROM grn_line WHERE grn_id = g.id) AS receivedCostPaise,
              (SELECT SUM(i.total_paise) FROM supplier_invoice i WHERE i.grn_id = g.id) AS invoicedPaise,
              (SELECT group_concat(i.invoice_no, ', ') FROM supplier_invoice i WHERE i.grn_id = g.id) AS invoiceNos
       FROM grn g JOIN supplier s ON s.id = g.supplier_id WHERE g.received_at >= ? AND g.received_at < ? ORDER BY g.rowid`,
    )
    .all(start, end) as { grnNo: string; receivedAt: string; supplier: string; deliveryRef: string; receivedCostPaise: number; invoicedPaise: number | null; invoiceNos: string | null }[];
  const rows = grns.map((g) => ({
    ...g, status: g.invoicedPaise === null ? "not_invoiced" : g.invoicedPaise === g.receivedCostPaise ? "matched" : "difference",
    differencePaise: g.invoicedPaise === null ? null : g.invoicedPaise - g.receivedCostPaise,
  }));
  return { from, to, rows, receivedPaise: rows.reduce((a, r) => a + r.receivedCostPaise, 0), notInvoiced: rows.filter((r) => r.status === "not_invoiced").length, differences: rows.filter((r) => r.status === "difference").length };
}

/** Stock on hand valued at the cost it was received at (batch cost, prorated). Expired stock is listed apart. */
export function stockValuation(ctx: Ctx) {
  const today = ctx.now().slice(0, 10);
  const rows = ctx.db
    .prepare(
      `SELECT b.product_id AS productId, p.name, p.base_uom AS uom, b.batch_no AS batchNo, b.expiry_date AS expiry, b.remaining_milli AS remainingMilli,
              b.received_qty_milli AS recQty, b.received_cost_paise AS recCost, p.storage_type AS storage
       FROM v_batch_balance b JOIN product p ON p.id = b.product_id WHERE b.remaining_milli > 0 ORDER BY p.name, b.expiry_date`,
    )
    .all() as { productId: string; name: string; uom: string; batchNo: string | null; expiry: string | null; remainingMilli: number; recQty: number; recCost: number; storage: string | null }[];
  const batches = rows.map((r) => ({ storage: r.storage, productId: r.productId, name: r.name, uom: r.uom, batchNo: r.batchNo, expiry: r.expiry, remainingMilli: r.remainingMilli, valuePaise: prorate(r.recCost, r.remainingMilli, r.recQty), expired: r.expiry !== null && r.expiry < today }));
  return {
    asOf: today, batches, totalPaise: batches.reduce((a, b) => a + b.valuePaise, 0),
    expiredPaise: batches.filter((b) => b.expired).reduce((a, b) => a + b.valuePaise, 0),
  };
}

export interface UserActivity {
  userId: string; username: string; fullName: string; roles: string[]; active: boolean;
  bills: number; netSalesPaise: number; discountsGivenPaise: number; billsCancelled: number;
  freeIssueDocs: number; writeOffDocs: number; stockOutCostPaise: number; countsRecorded: number;
  expensesRecorded: number; expensesPaise: number; deliveriesReceived: number; ordersCreated: number;
  approvalsRequested: number; approvalsGiven: number; approvalsRejected: number; shiftsOpened: number; shiftsClosed: number;
  logins: number; failedLogins: number; auditActions: number;
}

/**
 * What each person did in a date range, taken from the same records as every other report. Because every owner has a
 * personal login, each row is one human being (FR-AUD-01).
 */
export function userActivity(ctx: Ctx, from: string, to: string): { from: string; to: string; users: UserActivity[] } {
  const { start, end } = range(from, to);
  const one = (sql: string, ...args: unknown[]) => (ctx.db.prepare(sql).get(...args) as Record<string, number>);
  const users = ctx.db.prepare("SELECT id, username, full_name, active FROM user ORDER BY full_name").all() as { id: string; username: string; full_name: string; active: number }[];
  const out = users.map((u): UserActivity => {
    const sales = one("SELECT COUNT(*) n, COALESCE(SUM(total_paise),0) t, COALESCE(SUM(discount_paise),0) d FROM v_sale_status WHERE sold_by = ? AND status = 'completed' AND sold_at >= ? AND sold_at < ?", u.id, start, end);
    const voided = one("SELECT COUNT(*) n FROM sale_void WHERE voided_by = ? AND voided_at >= ? AND voided_at < ?", u.id, start, end);
    const docs = (types: string) => one(`SELECT COUNT(*) n FROM outward_doc WHERE requested_by = ? AND doc_type IN (${types}) AND requested_at >= ? AND requested_at < ?`, u.id, start, end).n!;
    const outCost = one("SELECT COALESCE(SUM(-cost_delta_paise),0) c FROM stock_ledger WHERE user_id = ? AND ts >= ? AND ts < ? AND movement_type NOT IN ('grn_in','production_in','adjustment_in','sale_out','recipe_consumption')", u.id, start, end);
    const exp = one("SELECT COUNT(*) n, COALESCE(SUM(amount_paise),0) t FROM expense WHERE created_by = ? AND created_at >= ? AND created_at < ?", u.id, start, end);
    const dec = (d: string) => one("SELECT COUNT(*) n FROM approval_decision WHERE decided_by = ? AND decision = ? AND decided_at >= ? AND decided_at < ?", u.id, d, start, end).n!;
    return {
      userId: u.id, username: u.username, fullName: u.full_name, roles: (ctx.db.prepare("SELECT role_code AS code FROM user_role WHERE user_id = ?").all(u.id) as { code: string }[]).map((r) => r.code), active: u.active === 1,
      bills: sales.n!, netSalesPaise: sales.t!, discountsGivenPaise: sales.d!, billsCancelled: voided.n!,
      freeIssueDocs: docs("'staff_meal','complimentary','sample'"), writeOffDocs: docs("'wastage','damage','expiry','supplier_return'"), stockOutCostPaise: outCost.c!,
      countsRecorded: one("SELECT COUNT(*) n FROM count_line WHERE counted_by = ? AND counted_at >= ? AND counted_at < ?", u.id, start, end).n!,
      expensesRecorded: exp.n!, expensesPaise: exp.t!,
      deliveriesReceived: one("SELECT COUNT(*) n FROM grn WHERE received_by = ? AND received_at >= ? AND received_at < ?", u.id, start, end).n!,
      ordersCreated: one("SELECT COUNT(*) n FROM purchase_order WHERE created_by = ? AND created_at >= ? AND created_at < ?", u.id, start, end).n!,
      approvalsRequested: one("SELECT COUNT(*) n FROM approval_request WHERE requested_by = ? AND requested_at >= ? AND requested_at < ?", u.id, start, end).n!,
      approvalsGiven: dec("approved"), approvalsRejected: dec("rejected"),
      shiftsOpened: one("SELECT COUNT(*) n FROM shift WHERE opened_by = ? AND opened_at >= ? AND opened_at < ?", u.id, start, end).n!,
      shiftsClosed: one("SELECT COUNT(*) n FROM shift_close WHERE closed_by = ? AND closed_at >= ? AND closed_at < ?", u.id, start, end).n!,
      logins: one("SELECT COUNT(*) n FROM login_attempt WHERE user_id = ? AND success = 1 AND ts >= ? AND ts < ?", u.id, start, end).n!,
      failedLogins: one("SELECT COUNT(*) n FROM login_attempt WHERE user_id = ? AND success = 0 AND ts >= ? AND ts < ?", u.id, start, end).n!,
      auditActions: one("SELECT COUNT(*) n FROM audit_log WHERE user_id = ? AND ts >= ? AND ts < ?", u.id, start, end).n!,
    };
  });
  return { from, to, users: out };
}

/** The full trail of one person's recorded actions in a date range, newest first. */
export function userAuditTrail(ctx: Ctx, userId: string, from: string, to: string, limit = 500) {
  const { start, end } = range(from, to);
  if (!ctx.db.prepare("SELECT 1 x FROM user WHERE id = ?").get(userId)) throw new AppError("not_found", 404, "User not found");
  return ctx.db
    .prepare("SELECT seq, ts, action, entity_type AS entityType, entity_id AS entityId, reason, approval_id AS approvalId FROM audit_log WHERE user_id = ? AND ts >= ? AND ts < ? ORDER BY seq DESC LIMIT ?")
    .all(userId, start, end, limit);
}

/** Every stock movement in a date range with who did it and what record it points to (the "no unrecorded movement" proof). */
export function stockLedgerReport(ctx: Ctx, from: string, to: string, limit = 2000) {
  const { start, end } = range(from, to);
  const rows = ctx.db
    .prepare(
      `SELECT g.seq, g.ts, p.name AS product, p.base_uom AS uom, g.movement_type AS movementType, g.qty_delta_milli AS qtyMilli,
              g.cost_delta_paise AS costPaise, g.balance_after_milli AS balanceAfterMilli, g.ref_type AS refType, g.ref_id AS refId,
              u.full_name AS user, g.reason
       FROM stock_ledger g JOIN product p ON p.id = g.product_id JOIN user u ON u.id = g.user_id
       WHERE g.ts >= ? AND g.ts < ? ORDER BY g.seq LIMIT ?`,
    )
    .all(start, end, limit + 1) as { seq: number; costPaise: number; movementType: string }[];
  const truncated = rows.length > limit;
  const entries = truncated ? rows.slice(0, limit) : rows;
  const byType: Record<string, { movements: number; costPaise: number }> = {};
  for (const r of entries) {
    const t = (byType[r.movementType] ??= { movements: 0, costPaise: 0 });
    t.movements += 1; t.costPaise += r.costPaise;
  }
  return { from, to, entries, truncated, byType };
}

/** Bills with a discount and bills cancelled in a date range, with who gave and who approved. */
export function discountsAndCancellations(ctx: Ctx, from: string, to: string) {
  const { start, end } = range(from, to);
  const discounts = ctx.db
    .prepare(
      `SELECT s.bill_no AS billNo, s.sold_at AS soldAt, s.subtotal_paise AS subtotalPaise, s.discount_paise AS discountPaise, u.full_name AS seller,
              s.discount_approval_id AS approvalId, (SELECT d.full_name FROM approval_decision ad JOIN user d ON d.id = ad.decided_by
                WHERE ad.request_id = s.discount_approval_id ORDER BY ad.rowid DESC LIMIT 1) AS approvedBy
       FROM sale s JOIN user u ON u.id = s.sold_by WHERE s.discount_paise > 0 AND s.sold_at >= ? AND s.sold_at < ? ORDER BY s.sold_at`,
    )
    .all(start, end);
  const cancellations = ctx.db
    .prepare(
      `SELECT s.bill_no AS billNo, s.sold_at AS soldAt, s.total_paise AS totalPaise, CASE WHEN s.tax_mode = 'exclusive' THEN s.total_paise + s.tax_paise ELSE s.total_paise END AS payablePaise, v.reason, v.voided_at AS voidedAt, u.full_name AS cancelledBy, v.approval_id AS approvalId
       FROM sale_void v JOIN sale s ON s.id = v.sale_id JOIN user u ON u.id = v.voided_by WHERE v.voided_at >= ? AND v.voided_at < ? ORDER BY v.voided_at`,
    )
    .all(start, end);
  return { from, to, discounts, cancellations };
}

/** Expenses in a date range by category and by how they were paid, with every line and its recorder. */
export function expenseReport(ctx: Ctx, from: string, to: string) {
  const { start, end } = range(from, to);
  const rows = ctx.db
    .prepare(
      `SELECT e.exp_no AS expNo, e.created_at AS at, e.category, e.description, e.amount_paise AS amountPaise, e.paid_via AS paidVia,
              e.receipt_ref AS receiptRef, e.approval_id AS approvalId, u.full_name AS recordedBy
       FROM expense e JOIN user u ON u.id = e.created_by WHERE e.created_at >= ? AND e.created_at < ? ORDER BY e.created_at`,
    )
    .all(start, end) as { category: string; paidVia: string; amountPaise: number }[];
  const byCategory: Record<string, number> = {};
  const byPaidVia: Record<string, number> = {};
  let totalPaise = 0;
  for (const r of rows) {
    byCategory[r.category] = (byCategory[r.category] ?? 0) + r.amountPaise;
    byPaidVia[r.paidVia] = (byPaidVia[r.paidVia] ?? 0) + r.amountPaise;
    totalPaise += r.amountPaise;
  }
  return { from, to, rows, byCategory, byPaidVia, totalPaise };
}

/** Stock that left without a sale (wastage, damage, expiry, supplier returns, staff meals, complimentary, samples), costed from the ledger. */
export function wastageAndFreeIssues(ctx: Ctx, from: string, to: string) {
  const { start, end } = range(from, to);
  const rows = ctx.db
    .prepare(
      `SELECT g.movement_type AS movementType, d.doc_no AS docNo, d.reason_code AS reasonCode, d.reason, d.recipient, p.name AS product, p.base_uom AS uom,
              -g.qty_delta_milli AS qtyMilli, -g.cost_delta_paise AS costPaise, g.ts, u.full_name AS issuedBy, d.approval_id AS approvalId
       FROM stock_ledger g JOIN outward_doc d ON g.ref_type = 'outward_doc' AND d.id = g.ref_id JOIN product p ON p.id = g.product_id JOIN user u ON u.id = g.user_id
       WHERE g.ts >= ? AND g.ts < ? ORDER BY g.seq`,
    )
    .all(start, end) as { movementType: string; costPaise: number }[];
  const byType: Record<string, { lines: number; costPaise: number }> = {};
  let totalCostPaise = 0;
  for (const r of rows) {
    const t = (byType[r.movementType] ??= { lines: 0, costPaise: 0 });
    t.lines += 1; t.costPaise += r.costPaise; totalCostPaise += r.costPaise;
  }
  return { from, to, rows, byType, totalCostPaise };
}
