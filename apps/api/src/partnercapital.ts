import { getApproval } from "./approvals.js";
import { audit } from "./audit.js";
import type { AuthUser } from "./auth.js";
import { shiftSummary, todaysOpenShiftId } from "./cash.js";
import { AppError, type Ctx, newId } from "./core.js";
import { permissionsFor } from "./permissions.js";

export type CapitalKind = "capital_in" | "loan_in" | "loan_repayment" | "drawing" | "profit_distribution";
const MONEY_IN: CapitalKind[] = ["capital_in", "loan_in"];

export interface NewCapitalEntry {
  partnerId: string; kind: CapitalKind; amountPaise: number; method: "cash" | "gpay" | "bank"; reference?: string; note?: string; approvalId: string;
}

const need = (u: AuthUser, p: string) => { if (!u.permissions.has(p)) throw new AppError("forbidden", 403, "You do not have permission for this"); };

/** An owner is anyone who can approve capital decisions. */
function isOwner(ctx: Ctx, userId: string): boolean {
  const roles = (ctx.db.prepare("SELECT role_code AS code FROM user_role WHERE user_id = ?").all(userId) as { code: string }[]).map((r) => r.code);
  return permissionsFor(roles).has("capital.approve");
}

/**
 * Owners' money in or out. Needs an approved `capital` request for exactly this owner and amount, approved by someone other than
 * the requester. A profit distribution needs all three owners (requester plus two approvals). Cash moves the day's drawer.
 */
export function recordCapitalEntry(ctx: Ctx, actor: AuthUser, e: NewCapitalEntry): { id: string; entryNo: string } {
  need(actor, "capital.record");
  if (!["capital_in", "loan_in", "loan_repayment", "drawing", "profit_distribution"].includes(e.kind)) throw new AppError("bad_kind", 400, "Unknown entry type");
  if (!Number.isInteger(e.amountPaise) || e.amountPaise <= 0) throw new AppError("bad_amount", 400, "Amount must be positive integer paise");
  if (!["cash", "gpay", "bank"].includes(e.method)) throw new AppError("bad_method", 400, "Pay by cash, GPay or bank");
  if (e.method !== "cash" && !e.reference?.trim()) throw new AppError("reference_required", 400, "Enter the transaction reference");
  if (!isOwner(ctx, e.partnerId)) throw new AppError("not_an_owner", 400, "Capital and loans are recorded against an owner");
  const a = getApproval(ctx, e.approvalId);
  if (a.actionType !== "capital" || a.subjectRef !== e.partnerId || a.amountPaise !== e.amountPaise) throw new AppError("approval_mismatch", 403, "Approval does not match this owner and amount");
  if (e.kind === "profit_distribution" && a.requiredApprovals < 2) throw new AppError("all_owners_required", 403, "A profit distribution needs all three owners to agree");
  if (a.status !== "approved") throw new AppError("approval_required", 403, `Approval is ${a.status}`);
  let shiftId: string | null = null;
  if (e.method === "cash") {
    shiftId = todaysOpenShiftId(ctx);
    if (!shiftId) throw new AppError("shift_required", 409, "Cash needs today's cash register to be started");
    if (!MONEY_IN.includes(e.kind) && e.amountPaise > shiftSummary(ctx, shiftId).expectedCashPaise) throw new AppError("insufficient_cash", 409, "The drawer does not hold that much cash");
  }
  if (e.kind === "loan_repayment") {
    const s = partnerBalance(ctx, e.partnerId);
    if (e.amountPaise > s.loanOutstandingPaise) throw new AppError("exceeds_loan", 409, "That is more than the loan still owed to this owner");
  }
  const id = newId();
  const entryNo = `CAP-${String((ctx.db.prepare("SELECT COUNT(*) c FROM capital_entry").get() as { c: number }).c + 1).padStart(6, "0")}`;
  try {
    ctx.db.transaction(() => {
      ctx.db.prepare("INSERT INTO capital_entry (id, entry_no, partner_id, kind, amount_paise, method, reference, shift_id, note, approval_id, recorded_by, recorded_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
        .run(id, entryNo, e.partnerId, e.kind, e.amountPaise, e.method, e.reference?.trim() ?? null, shiftId, e.note?.trim() ?? null, e.approvalId, actor.id, ctx.now());
      audit(ctx, { userId: actor.id, action: `capital.${e.kind}`, entityType: "capital_entry", entityId: id, newValue: { entryNo, ...e }, approvalId: e.approvalId });
    })();
  } catch (err) {
    if (err instanceof Error && /UNIQUE constraint failed: capital_entry\.approval_id/.test(err.message)) throw new AppError("approval_used", 409, "This approval has already been used");
    throw err;
  }
  return { id, entryNo };
}

/** Set money aside as reserve, or release it. Always needs all three owners. */
export function moveReserve(ctx: Ctx, actor: AuthUser, m: { direction: "to_reserve" | "from_reserve"; amountPaise: number; reason: string; approvalId: string }): { id: string; entryNo: string } {
  need(actor, "capital.record");
  if (!Number.isInteger(m.amountPaise) || m.amountPaise <= 0) throw new AppError("bad_amount", 400, "Amount must be positive integer paise");
  if (!m.reason.trim()) throw new AppError("reason_required", 400, "A reason is required");
  const a = getApproval(ctx, m.approvalId);
  if (a.actionType !== "capital" || a.subjectRef !== "reserve" || a.amountPaise !== m.amountPaise) throw new AppError("approval_mismatch", 403, "Approval does not match this reserve movement");
  if (a.requiredApprovals < 2) throw new AppError("all_owners_required", 403, "Reserve movements need all three owners to agree");
  if (a.status !== "approved") throw new AppError("approval_required", 403, `Approval is ${a.status}`);
  if (m.direction === "from_reserve" && m.amountPaise > reserveBalance(ctx)) throw new AppError("exceeds_reserve", 409, "The reserve does not hold that much");
  const id = newId();
  const entryNo = `RES-${String((ctx.db.prepare("SELECT COUNT(*) c FROM reserve_movement").get() as { c: number }).c + 1).padStart(6, "0")}`;
  try {
    ctx.db.transaction(() => {
      ctx.db.prepare("INSERT INTO reserve_movement (id, entry_no, direction, amount_paise, reason, approval_id, recorded_by, recorded_at) VALUES (?,?,?,?,?,?,?,?)")
        .run(id, entryNo, m.direction, m.amountPaise, m.reason.trim(), m.approvalId, actor.id, ctx.now());
      audit(ctx, { userId: actor.id, action: `reserve.${m.direction}`, entityType: "reserve_movement", entityId: id, newValue: { entryNo, ...m }, reason: m.reason, approvalId: m.approvalId });
    })();
  } catch (err) {
    if (err instanceof Error && /UNIQUE constraint failed: reserve_movement\.approval_id/.test(err.message)) throw new AppError("approval_used", 409, "This approval has already been used");
    throw err;
  }
  return { id, entryNo };
}

export function reserveBalance(ctx: Ctx): number {
  return (ctx.db.prepare("SELECT COALESCE(SUM(CASE direction WHEN 'to_reserve' THEN amount_paise ELSE -amount_paise END), 0) b FROM reserve_movement").get() as { b: number }).b;
}

export interface PartnerBalance {
  partnerId: string; partner: string; capitalInPaise: number; loanInPaise: number; loanRepaidPaise: number; loanOutstandingPaise: number; drawingsPaise: number; distributionsPaise: number;
}

function sums(ctx: Ctx, partnerId: string) {
  const t = (kind: CapitalKind) => (ctx.db.prepare("SELECT COALESCE(SUM(amount_paise),0) t FROM capital_entry WHERE partner_id = ? AND kind = ?").get(partnerId, kind) as { t: number }).t;
  return { capitalInPaise: t("capital_in"), loanInPaise: t("loan_in"), loanRepaidPaise: t("loan_repayment"), drawingsPaise: t("drawing"), distributionsPaise: t("profit_distribution") };
}
export function partnerBalance(ctx: Ctx, partnerId: string): PartnerBalance {
  const s = sums(ctx, partnerId);
  const name = (ctx.db.prepare("SELECT full_name n FROM user WHERE id = ?").get(partnerId) as { n: string } | undefined)?.n ?? "";
  return { partnerId, partner: name, ...s, loanOutstandingPaise: s.loanInPaise - s.loanRepaidPaise };
}

/** Each owner's money in the business, loans still owed to them, what they took out, and the reserve. */
export function partnerStatement(ctx: Ctx) {
  const ids = (ctx.db.prepare("SELECT id FROM user WHERE active = 1 ORDER BY full_name").all() as { id: string }[]).map((r) => r.id).filter((id) => isOwner(ctx, id));
  const partners = ids.map((id) => partnerBalance(ctx, id));
  const entries = ctx.db
    .prepare(
      `SELECT c.entry_no AS entryNo, c.recorded_at AS recordedAt, p.full_name AS partner, c.kind, c.amount_paise AS amountPaise, c.method, c.reference, c.note, u.full_name AS recordedBy, c.approval_id AS approvalId
       FROM capital_entry c JOIN user p ON p.id = c.partner_id JOIN user u ON u.id = c.recorded_by ORDER BY c.rowid DESC LIMIT 300`,
    )
    .all();
  const reserveMoves = ctx.db
    .prepare("SELECT r.entry_no AS entryNo, r.recorded_at AS recordedAt, r.direction, r.amount_paise AS amountPaise, r.reason, u.full_name AS recordedBy, r.approval_id AS approvalId FROM reserve_movement r JOIN user u ON u.id = r.recorded_by ORDER BY r.rowid DESC LIMIT 100")
    .all();
  return { partners, entries, reserveBalancePaise: reserveBalance(ctx), reserveMoves };
}
