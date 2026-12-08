import { audit } from "./audit.js";
import type { AuthUser } from "./auth.js";
import { AppError, type Ctx, newId } from "./core.js";

/**
 * Import one settlement statement from the UPI/bank provider. A payment reference can be settled only once,
 * so a re-imported statement (or a repeated line) is rejected as a whole. Nothing is matched by screenshot (FR-POS-10).
 */
export function importUpiSettlement(
  ctx: Ctx, actor: AuthUser, s: { settlementRef: string; settlementDate: string; lines: { reference: string; amountPaise: number }[] },
): { id: string; lines: number; totalPaise: number } {
  if (!actor.permissions.has("cash.verify")) throw new AppError("forbidden", 403, "You do not have permission for this");
  if (!s.settlementRef.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(s.settlementDate)) throw new AppError("bad_settlement", 400, "Settlement reference and a YYYY-MM-DD date are required");
  if (s.lines.length === 0) throw new AppError("bad_settlement", 400, "A settlement needs at least one line");
  const refs = new Set<string>();
  for (const l of s.lines) {
    if (!Number.isInteger(l.amountPaise) || l.amountPaise <= 0 || !l.reference.trim()) throw new AppError("bad_settlement", 400, "Every line needs a reference and positive integer paise");
    if (refs.has(l.reference.trim())) throw new AppError("duplicate_settlement_line", 409, `Reference ${l.reference} appears twice`);
    refs.add(l.reference.trim());
  }
  const id = newId();
  try {
    ctx.db.transaction(() => {
      ctx.db.prepare("INSERT INTO upi_settlement (id, settlement_ref, settlement_date, imported_by, imported_at) VALUES (?,?,?,?,?)").run(id, s.settlementRef.trim(), s.settlementDate, actor.id, ctx.now());
      for (const l of s.lines) ctx.db.prepare("INSERT INTO upi_settlement_line (id, settlement_id, reference, amount_paise) VALUES (?,?,?,?)").run(newId(), id, l.reference.trim(), l.amountPaise);
      audit(ctx, { userId: actor.id, action: "upi.settlement.import", entityType: "upi_settlement", entityId: id, newValue: { settlementRef: s.settlementRef, lines: s.lines.length } });
    })();
  } catch (e) {
    if (e instanceof Error && /UNIQUE constraint failed: upi_settlement\.settlement_ref/.test(e.message)) throw new AppError("duplicate_settlement", 409, "This settlement statement was already imported");
    if (e instanceof Error && /UNIQUE constraint failed: upi_settlement_line\.reference/.test(e.message)) throw new AppError("duplicate_settlement_line", 409, "A payment in this statement was already settled before");
    throw e;
  }
  return { id, lines: s.lines.length, totalPaise: s.lines.reduce((a, l) => a + l.amountPaise, 0) };
}

export interface UpiReconRow {
  billNo: string; reference: string; salePaise: number; settledPaise: number | null;
  status: "matched" | "amount_mismatch" | "unsettled" | "voided_but_settled" | "voided";
}

/** UPI payments of one business day against what the provider actually settled; plus settled references no sale explains. */
export function upiReconciliation(ctx: Ctx, date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new AppError("bad_date", 400, "date must be YYYY-MM-DD");
  const rows = (ctx.db
    .prepare(
      `SELECT s.bill_no, s.status, p.reference ref, p.amount_paise amt, l.amount_paise settled
       FROM sale_payment p JOIN v_sale_status s ON s.id = p.sale_id LEFT JOIN upi_settlement_line l ON l.reference = p.reference
       WHERE p.method = 'upi' AND s.business_day = ? ORDER BY s.bill_no`,
    )
    .all(date) as { bill_no: string; status: string; ref: string; amt: number; settled: number | null }[]).map((r): UpiReconRow => ({
    billNo: r.bill_no, reference: r.ref, salePaise: r.amt, settledPaise: r.settled,
    status: r.status === "voided" ? (r.settled === null ? "voided" : "voided_but_settled") : r.settled === null ? "unsettled" : r.settled === r.amt ? "matched" : "amount_mismatch",
  }));
  const unknown = ctx.db
    .prepare(
      `SELECT l.reference, l.amount_paise amountPaise, st.settlement_ref settlementRef FROM upi_settlement_line l JOIN upi_settlement st ON st.id = l.settlement_id
       WHERE st.settlement_date = ? AND NOT EXISTS (SELECT 1 FROM sale_payment p WHERE p.method = 'upi' AND p.reference = l.reference)`,
    )
    .all(date) as { reference: string; amountPaise: number; settlementRef: string }[];
  const sum = (st: string) => rows.filter((r) => r.status === st).reduce((a, r) => a + r.salePaise, 0);
  return {
    date, rows, unknownSettlements: unknown, matchedPaise: sum("matched"), unsettledPaise: sum("unsettled"),
    mismatches: rows.filter((r) => r.status === "amount_mismatch" || r.status === "voided_but_settled").length,
  };
}
