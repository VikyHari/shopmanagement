import { getApproval } from "./approvals.js";
import { audit } from "./audit.js";
import type { AuthUser } from "./auth.js";
import { AppError, type Ctx, businessDay, businessDayRange, newId } from "./core.js";
import { POLICY } from "./policy.js";

const need = (u: AuthUser, p: string) => {
  if (!u.permissions.has(p)) throw new AppError("forbidden", 403, "You do not have permission for this");
};

export function openShiftId(ctx: Ctx): string | null {
  const r = ctx.db.prepare("SELECT id FROM v_shift_status WHERE status = 'open'").get() as { id: string } | undefined;
  return r?.id ?? null;
}
/**
 * One register per business day (D-013): money is booked only against today's open register. If an earlier day was never
 * closed, nothing new is booked until that day is counted and closed, so no day's cash is left unaccounted.
 */
export function todaysOpenShiftId(ctx: Ctx): string | null {
  const r = ctx.db.prepare("SELECT id, opened_at FROM v_shift_status WHERE status = 'open'").get() as { id: string; opened_at: string } | undefined;
  if (!r) return null;
  if (businessDay(r.opened_at) !== businessDay(ctx.now())) {
    throw new AppError("previous_day_open", 409, `The cash register of ${businessDay(r.opened_at)} is still open. Count and close that day first.`);
  }
  return r.id;
}
const requireOpen = (ctx: Ctx, shiftId: string) => {
  const s = ctx.db.prepare("SELECT status FROM v_shift_status WHERE id = ?").get(shiftId) as { status: string } | undefined;
  if (!s) throw new AppError("not_found", 404, "Shift not found");
  if (s.status !== "open") throw new AppError("shift_closed", 409, "This shift is already closed");
};

export function openShift(ctx: Ctx, actor: AuthUser, openingFloatPaise: number): { id: string; shiftNo: string } {
  need(actor, "cash.close");
  if (!Number.isInteger(openingFloatPaise) || openingFloatPaise < 0) throw new AppError("bad_amount", 400, "Opening float must be integer paise >= 0");
  if (openShiftId(ctx)) throw new AppError("shift_already_open", 409, "The day is already open (or an earlier day is not closed yet); close it first");
  const id = newId();
  const shiftNo = `DAY-${businessDay(ctx.now())}`; // one register per business day, no shift timings
  if (ctx.db.prepare("SELECT 1 FROM shift WHERE shift_no = ?").get(shiftNo)) {
    throw new AppError("day_already_opened", 409, `Today's cash register (${shiftNo}) was already opened and closed. There is one register per day.`);
  }
  ctx.db.transaction(() => {
    ctx.db.prepare("INSERT INTO shift (id, shift_no, opened_by, opened_at, opening_float_paise) VALUES (?,?,?,?,?)").run(id, shiftNo, actor.id, ctx.now(), openingFloatPaise);
    audit(ctx, { userId: actor.id, action: "shift.open", entityType: "shift", entityId: id, newValue: { shiftNo, openingFloatPaise } });
  })();
  return { id, shiftNo };
}

export interface ShiftSummary {
  shiftId: string; shiftNo: string; status: string; openedBy: string; openedAt: string; openingFloatPaise: number;
  cashSalesPaise: number; cashRefundsPaise: number; upiSalesPaise: number; cardSalesPaise: number;
  cashInPaise: number; cashOutPaise: number; cashExpensesPaise: number; cashSupplierPaymentsPaise: number; cashPartnerInPaise: number; cashPartnerOutPaise: number; expectedCashPaise: number;
  countedCashPaise: number | null; variancePaise: number | null; varianceReason: string | null; closedBy: string | null; verifiedBy: string | null;
}

/**
 * Where the drawer should stand: float + cash taken - cash expenses - bank deposits + top-ups.
 * Cash from cancelled sales is treated as refunded from the drawer. Once closed, the frozen figure from the close is used.
 */
export function shiftSummary(ctx: Ctx, shiftId: string): ShiftSummary {
  const sh = ctx.db.prepare("SELECT v.*, u.full_name opener FROM v_shift_status v JOIN user u ON u.id = v.opened_by WHERE v.id = ?").get(shiftId) as
    | { id: string; shift_no: string; status: string; opened_at: string; opening_float_paise: number; opener: string } | undefined;
  if (!sh) throw new AppError("not_found", 404, "Shift not found");
  const pay = (method: string, voided: boolean) =>
    (ctx.db.prepare("SELECT COALESCE(SUM(p.amount_paise),0) t FROM sale_payment p JOIN v_sale_status s ON s.id = p.sale_id WHERE s.shift_id = ? AND p.method = ? AND (s.status = 'voided') = ?").get(shiftId, method, voided ? 1 : 0) as { t: number }).t;
  const mv = (kind: string) => (ctx.db.prepare("SELECT COALESCE(SUM(amount_paise),0) t FROM cash_movement WHERE shift_id = ? AND kind = ?").get(shiftId, kind) as { t: number }).t;
  const cashExp = (ctx.db.prepare("SELECT COALESCE(SUM(amount_paise),0) t FROM expense WHERE shift_id = ? AND paid_via = 'cash'").get(shiftId) as { t: number }).t;
  const cashSupp = (ctx.db.prepare("SELECT COALESCE(SUM(amount_paise),0) t FROM supplier_payment WHERE shift_id = ? AND method = 'cash'").get(shiftId) as { t: number }).t;
  const partnerCash = (outflow: boolean) =>
    (ctx.db.prepare(`SELECT COALESCE(SUM(amount_paise),0) t FROM capital_entry WHERE shift_id = ? AND method = 'cash' AND kind ${outflow ? "NOT IN" : "IN"} ('capital_in','loan_in')`).get(shiftId) as { t: number }).t;
  const partnerIn = partnerCash(false), partnerOut = partnerCash(true);
  const cashSales = pay("cash", false), refunds = pay("cash", true), inn = mv("float_topup"), out = mv("bank_deposit");
  const computed = sh.opening_float_paise + cashSales + inn - out - cashExp - cashSupp + partnerIn - partnerOut;
  const close = ctx.db.prepare("SELECT c.expected_cash_paise e, c.counted_cash_paise n, c.variance_paise v, c.reason, u.full_name cb FROM shift_close c JOIN user u ON u.id = c.closed_by WHERE c.shift_id = ?").get(shiftId) as
    | { e: number; n: number; v: number; reason: string | null; cb: string } | undefined;
  const ver = ctx.db.prepare("SELECT u.full_name n FROM shift_verification v JOIN user u ON u.id = v.verified_by WHERE v.shift_id = ?").get(shiftId) as { n: string } | undefined;
  return {
    shiftId, shiftNo: sh.shift_no, status: sh.status, openedBy: sh.opener, openedAt: sh.opened_at, openingFloatPaise: sh.opening_float_paise,
    cashSalesPaise: cashSales, cashRefundsPaise: refunds, upiSalesPaise: pay("upi", false), cardSalesPaise: pay("card", false),
    cashInPaise: inn, cashOutPaise: out, cashExpensesPaise: cashExp, cashSupplierPaymentsPaise: cashSupp, cashPartnerInPaise: partnerIn, cashPartnerOutPaise: partnerOut, expectedCashPaise: close?.e ?? computed,
    countedCashPaise: close?.n ?? null, variancePaise: close?.v ?? null, varianceReason: close?.reason ?? null, closedBy: close?.cb ?? null, verifiedBy: ver?.n ?? null,
  };
}

/** The counter enters what is physically in the drawer; the expected figure is only revealed in the result. */
export function closeShift(ctx: Ctx, actor: AuthUser, shiftId: string, countedCashPaise: number, reason?: string, handoverNote?: string) {
  need(actor, "cash.close");
  requireOpen(ctx, shiftId);
  if (!Number.isInteger(countedCashPaise) || countedCashPaise < 0) throw new AppError("bad_amount", 400, "Counted cash must be integer paise >= 0");
  const expected = shiftSummary(ctx, shiftId).expectedCashPaise;
  const variance = countedCashPaise - expected;
  if (variance !== 0 && !reason?.trim()) {
    // the owner wants the counter told the difference; the first count stays on record, so changing it to match is visible
    audit(ctx, { userId: actor.id, action: "shift.close_mismatch", entityType: "shift", entityId: shiftId, newValue: { expected, counted: countedCashPaise, variance } });
    const rs = (p: number) => `₹${(p / 100).toLocaleString("en-IN")}`;
    throw new AppError("reason_required", 400, `The drawer does not match: ${rs(Math.abs(variance))} ${variance < 0 ? "short" : "extra"}. You counted ${rs(countedCashPaise)}, it should be ${rs(expected)}. Count again, or type a reason and close.`);
  }
  ctx.db.transaction(() => {
    ctx.db.prepare("INSERT INTO shift_close (id, shift_id, closed_by, closed_at, expected_cash_paise, counted_cash_paise, variance_paise, reason, handover_note) VALUES (?,?,?,?,?,?,?,?,?)")
      .run(newId(), shiftId, actor.id, ctx.now(), expected, countedCashPaise, variance, reason?.trim() ?? null, handoverNote ?? null);
    audit(ctx, { userId: actor.id, action: "shift.close", entityType: "shift", entityId: shiftId, newValue: { expected, counted: countedCashPaise, variance }, reason: reason ?? null });
  })();
  return { expectedCashPaise: expected, countedCashPaise, variancePaise: variance };
}

export function verifyShift(ctx: Ctx, actor: AuthUser, shiftId: string, note?: string): { ok: true } {
  need(actor, "cash.verify");
  const s = ctx.db.prepare("SELECT status FROM v_shift_status WHERE id = ?").get(shiftId) as { status: string } | undefined;
  if (!s) throw new AppError("not_found", 404, "Shift not found");
  if (s.status === "open") throw new AppError("shift_open", 409, "Close the shift before verifying it");
  if (s.status === "verified") throw new AppError("already_verified", 409, "This shift is already verified");
  const closer = (ctx.db.prepare("SELECT closed_by c FROM shift_close WHERE shift_id = ?").get(shiftId) as { c: string }).c;
  if (closer === actor.id) throw new AppError("self_approval", 403, "The person who closed the shift cannot verify it");
  ctx.db.transaction(() => {
    ctx.db.prepare("INSERT INTO shift_verification (id, shift_id, verified_by, verified_at, note) VALUES (?,?,?,?,?)").run(newId(), shiftId, actor.id, ctx.now(), note ?? null);
    audit(ctx, { userId: actor.id, action: "shift.verify", entityType: "shift", entityId: shiftId, newValue: { note: note ?? null } });
  })();
  return { ok: true };
}

export function recordCashMovement(ctx: Ctx, actor: AuthUser, m: { kind: "bank_deposit" | "float_topup"; amountPaise: number; reference?: string; reason: string }): { id: string } {
  need(actor, "cash.close");
  const shiftId = todaysOpenShiftId(ctx);
  if (!shiftId) throw new AppError("shift_required", 409, "Open a shift first");
  if (!Number.isInteger(m.amountPaise) || m.amountPaise <= 0) throw new AppError("bad_amount", 400, "Amount must be positive integer paise");
  if (!m.reason.trim()) throw new AppError("reason_required", 400, "A reason is required");
  if (m.kind === "bank_deposit" && !m.reference?.trim()) throw new AppError("reference_required", 400, "A bank deposit needs the deposit slip number");
  if (m.kind === "bank_deposit" && m.amountPaise > shiftSummary(ctx, shiftId).expectedCashPaise) throw new AppError("insufficient_cash", 409, "The drawer does not hold that much cash");
  const id = newId();
  ctx.db.transaction(() => {
    ctx.db.prepare("INSERT INTO cash_movement (id, shift_id, kind, amount_paise, reference, reason, by_user, at) VALUES (?,?,?,?,?,?,?,?)")
      .run(id, shiftId, m.kind, m.amountPaise, m.reference?.trim() ?? null, m.reason.trim(), actor.id, ctx.now());
    audit(ctx, { userId: actor.id, action: `cash.${m.kind}`, entityType: "cash_movement", entityId: id, newValue: m, reason: m.reason });
  })();
  return { id };
}

export interface NewExpense {
  category: string; description: string; amountPaise: number; paidVia: "cash" | "upi" | "bank"; receiptRef?: string; approvalId?: string;
}

/** Expenses over the threshold need an approved `expense` request; cash expenses come out of the open shift's drawer. */
export function recordExpense(ctx: Ctx, actor: AuthUser, e: NewExpense): { id: string; expNo: string } {
  need(actor, "expense.write");
  if (!e.category.trim() || !e.description.trim()) throw new AppError("bad_expense", 400, "Category and description are required");
  if (!Number.isInteger(e.amountPaise) || e.amountPaise <= 0) throw new AppError("bad_amount", 400, "Amount must be positive integer paise");
  const over = e.amountPaise > POLICY.expenseApprovalThresholdPaise;
  if (over || e.approvalId) {
    if (!e.approvalId) throw new AppError("approval_required", 403, "This expense needs an approved expense request");
    const a = getApproval(ctx, e.approvalId);
    if (a.actionType !== "expense" || a.amountPaise !== e.amountPaise) throw new AppError("approval_mismatch", 403, "Approval does not match this expense amount");
    if (a.status !== "approved") throw new AppError("approval_required", 403, `Expense approval is ${a.status}`);
  }
  let shiftId: string | null = null;
  if (e.paidVia === "cash") {
    shiftId = todaysOpenShiftId(ctx);
    if (!shiftId) throw new AppError("shift_required", 409, "A cash expense needs an open shift (it comes out of the drawer)");
    if (e.amountPaise > shiftSummary(ctx, shiftId).expectedCashPaise) throw new AppError("insufficient_cash", 409, "The drawer does not hold that much cash");
  }
  const id = newId();
  const n = (ctx.db.prepare("SELECT COUNT(*) c FROM expense").get() as { c: number }).c + 1;
  const expNo = `EXP-${String(n).padStart(6, "0")}`;
  try {
    ctx.db.transaction(() => {
      ctx.db.prepare("INSERT INTO expense (id, exp_no, category, description, amount_paise, paid_via, shift_id, receipt_ref, approval_id, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
        .run(id, expNo, e.category.trim(), e.description.trim(), e.amountPaise, e.paidVia, shiftId, e.receiptRef?.trim() ?? null, e.approvalId ?? null, actor.id, ctx.now());
      audit(ctx, { userId: actor.id, action: "expense.create", entityType: "expense", entityId: id, newValue: { expNo, ...e }, approvalId: e.approvalId ?? null });
    })();
  } catch (err) {
    if (err instanceof Error && /UNIQUE constraint failed: expense\.approval_id/.test(err.message)) throw new AppError("approval_used", 409, "This approval has already been used");
    throw err;
  }
  return { id, expNo };
}

/** Shifts opened on a business day with their cash figures, and the day's expenses by category. */
export function cashCloseReport(ctx: Ctx, date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new AppError("bad_date", 400, "date must be YYYY-MM-DD");
  const { start, end } = businessDayRange(date);
  const ids = ctx.db.prepare("SELECT id FROM shift WHERE opened_at >= ? AND opened_at < ? ORDER BY opened_at").all(start, end) as { id: string }[];
  const shifts = ids.map((r) => shiftSummary(ctx, r.id));
  const expenses = (ctx.db.prepare("SELECT category, paid_via, SUM(amount_paise) t FROM expense WHERE created_at >= ? AND created_at < ? GROUP BY category, paid_via ORDER BY category").all(start, end) as { category: string; paid_via: string; t: number }[])
    .map((r) => ({ category: r.category, paidVia: r.paid_via, totalPaise: r.t }));
  return { date, businessDay: businessDay(start), shifts, totalVariancePaise: shifts.reduce((s, x) => s + (x.variancePaise ?? 0), 0), expenses };
}
