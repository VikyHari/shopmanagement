import { getApproval } from "./approvals.js";
import { audit } from "./audit.js";
import type { AuthUser } from "./auth.js";
import { todaysOpenShiftId, shiftSummary } from "./cash.js";
import { AppError, type Ctx, newId } from "./core.js";
import { POLICY } from "./policy.js";

export interface NewSupplierPayment {
  supplierId: string; amountPaise: number; method: "cash" | "gpay"; reference?: string; invoiceId?: string; note?: string; approvalId?: string;
}

export interface SupplierBalance {
  supplierId: string; supplier: string; receivedPaise: number; invoicedPaise: number; duePaise: number; paidPaise: number; outstandingPaise: number; lastPaidAt: string | null;
}

/**
 * What we owe each supplier: for every delivery the invoice total if an invoice is recorded, otherwise the received cost
 * (plus invoices not tied to a delivery); less every payment made. Positive = we owe them.
 */
export function supplierBalances(ctx: Ctx, supplierId?: string): SupplierBalance[] {
  const rows = ctx.db
    .prepare(
      `SELECT s.id AS supplierId, s.name AS supplier,
        COALESCE((SELECT SUM((SELECT COALESCE(SUM(accepted_cost_paise),0) FROM grn_line WHERE grn_id = g.id)) FROM grn g WHERE g.supplier_id = s.id), 0) AS receivedPaise,
        COALESCE((SELECT SUM(COALESCE((SELECT SUM(i.total_paise) FROM supplier_invoice i WHERE i.grn_id = g.id),
                                       (SELECT COALESCE(SUM(accepted_cost_paise),0) FROM grn_line WHERE grn_id = g.id))) FROM grn g WHERE g.supplier_id = s.id), 0)
          + COALESCE((SELECT SUM(i.total_paise) FROM supplier_invoice i WHERE i.supplier_id = s.id AND i.grn_id IS NULL), 0) AS duePaise,
        COALESCE((SELECT SUM(i.total_paise) FROM supplier_invoice i WHERE i.supplier_id = s.id), 0) AS invoicedPaise,
        COALESCE((SELECT SUM(p.amount_paise) FROM supplier_payment p WHERE p.supplier_id = s.id), 0) AS paidPaise,
        (SELECT MAX(p.paid_at) FROM supplier_payment p WHERE p.supplier_id = s.id) AS lastPaidAt
       FROM supplier s ${supplierId ? "WHERE s.id = ?" : ""} ORDER BY s.name`,
    )
    .all(...(supplierId ? [supplierId] : [])) as Omit<SupplierBalance, "outstandingPaise">[];
  return rows.map((r) => ({ ...r, outstandingPaise: r.duePaise - r.paidPaise }));
}

/** Pay a supplier by cash (comes out of today's drawer) or GPay (needs the transaction reference). Large payments need another owner's approval. */
export function paySupplier(ctx: Ctx, actor: AuthUser, p: NewSupplierPayment): { id: string; payNo: string } {
  if (!actor.permissions.has("supplier.pay.execute")) throw new AppError("forbidden", 403, "You do not have permission for this");
  if (!Number.isInteger(p.amountPaise) || p.amountPaise <= 0) throw new AppError("bad_amount", 400, "Amount must be positive integer paise");
  if (p.method !== "cash" && p.method !== "gpay") throw new AppError("bad_method", 400, "Supplier payments are made by cash or GPay");
  if (p.method === "gpay" && !p.reference?.trim()) throw new AppError("reference_required", 400, "Enter the GPay transaction reference");
  const bal = supplierBalances(ctx, p.supplierId)[0];
  if (!bal) throw new AppError("not_found", 404, "Supplier not found");
  if (p.invoiceId) {
    const inv = ctx.db.prepare("SELECT supplier_id s FROM supplier_invoice WHERE id = ?").get(p.invoiceId) as { s: string } | undefined;
    if (!inv || inv.s !== p.supplierId) throw new AppError("bad_invoice", 400, "That invoice does not belong to this supplier");
  }
  if (p.amountPaise > bal.outstandingPaise) {
    throw new AppError("exceeds_outstanding", 409, `This is more than the ${bal.outstandingPaise} paise currently owed to ${bal.supplier}; record the delivery or invoice first`);
  }
  const over = p.amountPaise > POLICY.supplierPaymentApprovalThresholdPaise;
  if (over || p.approvalId) {
    if (!p.approvalId) throw new AppError("approval_required", 403, "This payment needs an approved supplier_payment request");
    const a = getApproval(ctx, p.approvalId);
    if (a.actionType !== "supplier_payment" || a.amountPaise !== p.amountPaise) throw new AppError("approval_mismatch", 403, "Approval does not match this payment amount");
    if (a.status !== "approved") throw new AppError("approval_required", 403, `Payment approval is ${a.status}`);
  }
  let shiftId: string | null = null;
  if (p.method === "cash") {
    shiftId = todaysOpenShiftId(ctx);
    if (!shiftId) throw new AppError("shift_required", 409, "A cash payment needs today's cash register to be started (it comes out of the drawer)");
    if (p.amountPaise > shiftSummary(ctx, shiftId).expectedCashPaise) throw new AppError("insufficient_cash", 409, "The drawer does not hold that much cash");
  }
  const id = newId();
  const payNo = `SPAY-${String((ctx.db.prepare("SELECT COUNT(*) c FROM supplier_payment").get() as { c: number }).c + 1).padStart(6, "0")}`;
  try {
    ctx.db.transaction(() => {
      ctx.db.prepare("INSERT INTO supplier_payment (id, pay_no, supplier_id, amount_paise, method, reference, shift_id, invoice_id, note, approval_id, paid_by, paid_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
        .run(id, payNo, p.supplierId, p.amountPaise, p.method, p.reference?.trim() ?? null, shiftId, p.invoiceId ?? null, p.note?.trim() ?? null, p.approvalId ?? null, actor.id, ctx.now());
      audit(ctx, { userId: actor.id, action: "supplier.pay", entityType: "supplier_payment", entityId: id, newValue: { payNo, ...p }, approvalId: p.approvalId ?? null });
    })();
  } catch (err) {
    if (err instanceof Error && /UNIQUE constraint failed: supplier_payment\.approval_id/.test(err.message)) throw new AppError("approval_used", 409, "This approval has already been used");
    throw err;
  }
  return { id, payNo };
}

export function listSupplierPayments(ctx: Ctx, supplierId?: string) {
  return ctx.db
    .prepare(
      `SELECT p.id, p.pay_no AS payNo, p.paid_at AS paidAt, s.name AS supplier, p.amount_paise AS amountPaise, p.method, p.reference, p.note, i.invoice_no AS invoiceNo,
              p.approval_id AS approvalId, u.full_name AS paidBy
       FROM supplier_payment p JOIN supplier s ON s.id = p.supplier_id JOIN user u ON u.id = p.paid_by LEFT JOIN supplier_invoice i ON i.id = p.invoice_id
       ${supplierId ? "WHERE p.supplier_id = ?" : ""} ORDER BY p.rowid DESC LIMIT 500`,
    )
    .all(...(supplierId ? [supplierId] : []));
}
