import { approveOwnIfAllowed, getApproval, requestApproval } from "./approvals.js";
import { audit } from "./audit.js";
import type { AuthUser } from "./auth.js";
import { AppError, type Ctx, newId } from "./core.js";
import { balanceOf, issueStock, postLedger, prorate } from "./inventory.js";

export type VarianceStatus = "open" | "investigating" | "explained" | "adjustment_requested" | "adjusted";

const need = (u: AuthUser, ...perms: string[]) => {
  if (!perms.some((p) => u.permissions.has(p))) throw new AppError("forbidden", 403, "You do not have permission for this");
};

export function startCount(ctx: Ctx, actor: AuthUser, note?: string): { id: string; sessionNo: string } {
  need(actor, "stock.count");
  const id = newId();
  let sessionNo = "";
  ctx.db.transaction(() => {
    sessionNo = `CNT-${String((ctx.db.prepare("SELECT COUNT(*) c FROM count_session").get() as { c: number }).c + 1).padStart(6, "0")}`;
    ctx.db.prepare("INSERT INTO count_session (id, session_no, note, started_by, started_at) VALUES (?,?,?,?,?)").run(id, sessionNo, note ?? null, actor.id, ctx.now());
    audit(ctx, { userId: actor.id, action: "count.start", entityType: "count_session", entityId: id, newValue: { sessionNo, note } });
  })();
  return { id, sessionNo };
}

export interface CountResult {
  countLineId: string;
  systemQtyMilli: number;
  countedQtyMilli: number;
  varianceMilli: number;
  varianceId: string | null;
  status: "reconciled" | "open";
}

/**
 * Records one physical count. The counter does not see the system quantity beforehand (the API only reveals it in
 * this result). A difference becomes a permanent variance record; it is never overwritten or hidden (FR-INV-06).
 */
export function recordCount(ctx: Ctx, actor: AuthUser, sessionId: string, productId: string, countedQtyMilli: number): CountResult {
  need(actor, "stock.count");
  if (!Number.isInteger(countedQtyMilli) || countedQtyMilli < 0) throw new AppError("bad_qty", 400, "Counted quantity must be an integer >= 0 (milli-units)");
  if (!ctx.db.prepare("SELECT 1 x FROM count_session WHERE id = ?").get(sessionId)) throw new AppError("not_found", 404, "Count session not found");
  if (!ctx.db.prepare("SELECT 1 x FROM product WHERE id = ?").get(productId)) throw new AppError("not_found", 404, "Product not found");
  const system = balanceOf(ctx, productId);
  const seq = (ctx.db.prepare("SELECT COALESCE(MAX(seq), 0) s FROM stock_ledger WHERE product_id = ?").get(productId) as { s: number }).s;
  const lineId = newId();
  const variance = countedQtyMilli - system;
  let varianceId: string | null = null;
  try {
    ctx.db.transaction(() => {
      ctx.db.prepare("INSERT INTO count_line (id, session_id, product_id, counted_qty_milli, system_qty_milli, system_seq, counted_by, counted_at) VALUES (?,?,?,?,?,?,?,?)")
        .run(lineId, sessionId, productId, countedQtyMilli, system, seq, actor.id, ctx.now());
      if (variance !== 0) {
        varianceId = newId();
        ctx.db.prepare("INSERT INTO variance (id, count_line_id, product_id, variance_milli, created_at) VALUES (?,?,?,?,?)").run(varianceId, lineId, productId, variance, ctx.now());
        ctx.db.prepare("INSERT INTO variance_event (id, variance_id, status, by_user, at) VALUES (?,?,?,?,?)").run(newId(), varianceId, "open", actor.id, ctx.now());
      }
      audit(ctx, { userId: actor.id, action: variance === 0 ? "count.reconciled" : "count.variance", entityType: "count_line", entityId: lineId, newValue: { productId, systemQtyMilli: system, countedQtyMilli, varianceMilli: variance }, relatedTxnId: varianceId });
    })();
  } catch (e) {
    if (e instanceof Error && /UNIQUE constraint failed: count_line\.session_id, count_line\.product_id/.test(e.message)) {
      throw new AppError("already_counted", 409, "This product was already counted in this session; start a new session to recount");
    }
    throw e;
  }
  return { countLineId: lineId, systemQtyMilli: system, countedQtyMilli, varianceMilli: variance, varianceId, status: variance === 0 ? "reconciled" : "open" };
}

export function varianceStatus(ctx: Ctx, varianceId: string): { status: VarianceStatus; approvalId: string | null; reason: string | null } {
  const e = ctx.db.prepare("SELECT status, approval_id, reason FROM variance_event WHERE variance_id = ? ORDER BY rowid DESC LIMIT 1").get(varianceId) as
    | { status: VarianceStatus; approval_id: string | null; reason: string | null } | undefined;
  if (!e) throw new AppError("not_found", 404, "Variance not found");
  return { status: e.status, approvalId: e.approval_id, reason: e.reason };
}

/** open -> investigating -> explained. An explanation needs a reason; it does not change stock. */
export function progressVariance(ctx: Ctx, actor: AuthUser, varianceId: string, status: "investigating" | "explained", reason?: string): void {
  need(actor, "stock.count", "stock.adjust.approve");
  const cur = varianceStatus(ctx, varianceId).status;
  const allowed: Record<string, VarianceStatus[]> = { open: ["investigating", "explained"], investigating: ["explained"] };
  if (!allowed[cur]?.includes(status)) throw new AppError("bad_state", 409, `Cannot move a variance from ${cur} to ${status}`);
  if (status === "explained" && !reason?.trim()) throw new AppError("reason_required", 400, "A reason is required to explain a variance");
  ctx.db.transaction(() => {
    ctx.db.prepare("INSERT INTO variance_event (id, variance_id, status, reason, by_user, at) VALUES (?,?,?,?,?,?)").run(newId(), varianceId, status, reason?.trim() ?? null, actor.id, ctx.now());
    audit(ctx, { userId: actor.id, action: `variance.${status}`, entityType: "variance", entityId: varianceId, oldValue: { status: cur }, newValue: { status }, reason });
  })();
}

function estimatedValue(ctx: Ctx, productId: string, qtyMilli: number): number {
  const b = ctx.db.prepare("SELECT received_cost_paise c, received_qty_milli q FROM batch WHERE product_id = ? ORDER BY rowid DESC LIMIT 1").get(productId) as { c: number; q: number } | undefined;
  return b ? prorate(b.c, Math.abs(qtyMilli), b.q) : 0;
}

/** explained -> adjustment_requested: raises an approval (stock_adjust), given at once if the person asking may approve (D-044). Can be re-raised after a rejection. */
export function requestVarianceAdjustment(ctx: Ctx, actor: AuthUser, varianceId: string): string {
  need(actor, "stock.count");
  const v = ctx.db.prepare("SELECT product_id, variance_milli FROM variance WHERE id = ?").get(varianceId) as { product_id: string; variance_milli: number } | undefined;
  if (!v) throw new AppError("not_found", 404, "Variance not found");
  const cur = varianceStatus(ctx, varianceId);
  const rejected = cur.status === "adjustment_requested" && cur.approvalId !== null && getApproval(ctx, cur.approvalId).status === "rejected";
  if (cur.status !== "explained" && !rejected) throw new AppError("bad_state", 409, `A variance must be explained before an adjustment can be requested (now ${cur.status})`);
  const reason = cur.reason ?? "";
  let approvalId = "";
  ctx.db.transaction(() => {
    approvalId = requestApproval(ctx, actor, {
      actionType: "stock_adjust", subjectRef: varianceId, amountPaise: estimatedValue(ctx, v.product_id, v.variance_milli),
      reason: `Stock adjustment ${v.variance_milli > 0 ? "+" : ""}${v.variance_milli} milli-units: ${reason}`, payload: { varianceId, varianceMilli: v.variance_milli },
    });
    approveOwnIfAllowed(ctx, actor, approvalId);
    ctx.db.prepare("INSERT INTO variance_event (id, variance_id, status, reason, approval_id, by_user, at) VALUES (?,?,?,?,?,?,?)").run(newId(), varianceId, "adjustment_requested", reason || "see explanation", approvalId, actor.id, ctx.now());
    audit(ctx, { userId: actor.id, action: "variance.adjustment_requested", entityType: "variance", entityId: varianceId, approvalId });
  })();
  return approvalId;
}

/**
 * adjustment_requested -> adjusted: posts the ledger entry. Needs the approval, and refuses if the product's stock moved
 * since the count (the count would be stale: recount instead). The original balance and the variance stay on record.
 */
export function applyVarianceAdjustment(ctx: Ctx, actor: AuthUser, varianceId: string): { ledgerIds: string[]; balanceBeforeMilli: number; balanceAfterMilli: number } {
  need(actor, "stock.count", "stock.adjust.approve");
  const v = ctx.db.prepare(
    `SELECT v.product_id, v.variance_milli, cl.system_seq FROM variance v JOIN count_line cl ON cl.id = v.count_line_id WHERE v.id = ?`,
  ).get(varianceId) as { product_id: string; variance_milli: number; system_seq: number } | undefined;
  if (!v) throw new AppError("not_found", 404, "Variance not found");
  const cur = varianceStatus(ctx, varianceId);
  if (cur.status !== "adjustment_requested" || !cur.approvalId) throw new AppError("bad_state", 409, `Variance is ${cur.status}; request an adjustment first`);
  const a = getApproval(ctx, cur.approvalId);
  if (a.status !== "approved") throw new AppError("approval_required", 409, `Adjustment approval is ${a.status}`);
  const nowSeq = (ctx.db.prepare("SELECT COALESCE(MAX(seq), 0) s FROM stock_ledger WHERE product_id = ?").get(v.product_id) as { s: number }).s;
  if (nowSeq !== v.system_seq) throw new AppError("stale_count", 409, "Stock moved after this count was taken; recount the product");
  const before = balanceOf(ctx, v.product_id);
  const ids: string[] = [];
  ctx.db.transaction(() => {
    if (v.variance_milli < 0) {
      for (const s of issueStock(ctx, { productId: v.product_id, qtyMilli: -v.variance_milli, movementType: "adjustment_out", refType: "variance", refId: varianceId, userId: actor.id, approvalId: cur.approvalId, reason: cur.reason, allowExpired: true })) ids.push(s.ledgerId);
    } else {
      // surplus: new batch, valued at the latest known unit cost (0 if the product was never purchased), expiry unknown
      const batchId = newId();
      const cost = estimatedValue(ctx, v.product_id, v.variance_milli);
      ctx.db.prepare("INSERT INTO batch (id, product_id, variance_id, batch_no, received_qty_milli, received_cost_paise, received_at) VALUES (?,?,?,?,?,?,?)")
        .run(batchId, v.product_id, varianceId, `SURPLUS-${varianceId.slice(-6)}`, v.variance_milli, cost, ctx.now());
      ids.push(postLedger(ctx, { productId: v.product_id, batchId, qtyDeltaMilli: v.variance_milli, movementType: "adjustment_in", refType: "variance", refId: varianceId, costDeltaPaise: cost, userId: actor.id, approvalId: cur.approvalId, reason: cur.reason }));
    }
    ctx.db.prepare("INSERT INTO variance_event (id, variance_id, status, reason, approval_id, by_user, at) VALUES (?,?,?,?,?,?,?)").run(newId(), varianceId, "adjusted", cur.reason, cur.approvalId, actor.id, ctx.now());
    audit(ctx, { userId: actor.id, action: "variance.adjusted", entityType: "variance", entityId: varianceId, oldValue: { balanceMilli: before }, newValue: { balanceMilli: before + v.variance_milli }, reason: cur.reason, approvalId: cur.approvalId });
  })();
  return { ledgerIds: ids, balanceBeforeMilli: before, balanceAfterMilli: balanceOf(ctx, v.product_id) };
}

export function listVariances(ctx: Ctx, status?: string) {
  const rows = ctx.db.prepare("SELECT * FROM v_variance_report ORDER BY created_at DESC").all() as { status: string }[];
  return status ? rows.filter((r) => r.status === status) : rows;
}
