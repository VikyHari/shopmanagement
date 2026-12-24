import { approveOwnIfAllowed, getApproval, requestApproval } from "./approvals.js";
import { audit } from "./audit.js";
import type { AuthUser } from "./auth.js";
import { AppError, type Ctx, businessDay, businessDayRange, newId } from "./core.js";
import { issueStock, planIssue } from "./inventory.js";
import { FREE_ISSUE_TYPES, type OutwardType, POLICY, WASTAGE_REASONS, WRITE_OFF_TYPES } from "./policy.js";

const TYPES: readonly string[] = [...FREE_ISSUE_TYPES, ...WRITE_OFF_TYPES, "supplier_return"];
const isFree = (t: string) => (FREE_ISSUE_TYPES as readonly string[]).includes(t);
const isWriteOff = (t: string) => (WRITE_OFF_TYPES as readonly string[]).includes(t);

export interface NewOutwardDoc {
  docType: OutwardType;
  reason: string;
  reasonCode?: string;
  recipient?: string;
  lines: { productId: string; qtyMilli: number }[];
}

export interface OutwardResult {
  id: string;
  docNo: string;
  status: "issued" | "pending_approval";
  approvalId: string | null;
  estimatedCostPaise: number;
}

/**
 * Every non-sale outward movement starts here (FR-FRE-01). Free issues, supplier returns and large write-offs
 * wait for approval (from the same person if they may approve, D-044); small write-offs are issued at once but always carry a reason code,
 * quantity, value and responsible user, and appear in the daily outward-without-sale report.
 */
export function createOutwardDoc(ctx: Ctx, actor: AuthUser, d: NewOutwardDoc): OutwardResult {
  if (!actor.permissions.has("outward.request")) throw new AppError("forbidden", 403, "You do not have permission for this");
  if (!TYPES.includes(d.docType)) throw new AppError("bad_outward", 400, `Unknown outward type: ${d.docType}`);
  if (!d.reason.trim()) throw new AppError("reason_required", 400, "A reason is required");
  if (isWriteOff(d.docType) && !(WASTAGE_REASONS as readonly string[]).includes(d.reasonCode ?? "")) {
    throw new AppError("reason_code_required", 400, `Reason code required: ${WASTAGE_REASONS.join(", ")}`);
  }
  if ((d.docType === "complimentary" || d.docType === "sample") && !d.recipient?.trim()) {
    throw new AppError("recipient_required", 400, "Say who the item is for (recipient/reference)");
  }
  if (d.lines.length === 0) throw new AppError("bad_outward", 400, "At least one line is required");
  const seen = new Set<string>();
  for (const l of d.lines) {
    if (seen.has(l.productId)) throw new AppError("bad_outward", 400, "Duplicate product in document");
    seen.add(l.productId);
    const p = ctx.db.prepare("SELECT active FROM product WHERE id = ?").get(l.productId) as { active: number } | undefined;
    if (!p || p.active !== 1) throw new AppError("bad_outward", 400, `Unknown or inactive product ${l.productId}`);
  }
  const today = businessDay(ctx.now());
  if (isFree(d.docType)) {
    const { start, end } = businessDayRange(today);
    const n = (ctx.db
      .prepare(`SELECT COUNT(*) c FROM outward_doc WHERE requested_by = ? AND doc_type IN ('staff_meal','complimentary','sample') AND requested_at >= ? AND requested_at < ?`)
      .get(actor.id, start, end) as { c: number }).c;
    if (n >= POLICY.freeIssueDocsPerUserPerDay) {
      throw new AppError("daily_cap_reached", 409, `Daily limit of ${POLICY.freeIssueDocsPerUserPerDay} free-issue documents reached; ask a partner`);
    }
  }
  const allowExpired = !isFree(d.docType); // never hand out expired food
  const estimated = d.lines.reduce((sum, l) => sum + planIssue(ctx, l.productId, l.qtyMilli, allowExpired).reduce((s, x) => s + x.costPaise, 0), 0);
  const needsApproval = isFree(d.docType) || d.docType === "supplier_return" || (isWriteOff(d.docType) && estimated > POLICY.writeOffApprovalThresholdPaise);

  const id = newId();
  let docNo = "";
  let approvalId: string | null = null;
  let issued = false;
  ctx.db.transaction(() => {
    if (needsApproval) {
      approvalId = requestApproval(ctx, actor, {
        actionType: isFree(d.docType) ? "free_issue" : "stock_adjust", subjectRef: id, amountPaise: estimated,
        reason: `${d.docType}: ${d.reason.trim()}`, payload: { docType: d.docType, lines: d.lines },
      });
    }
    const n = (ctx.db.prepare("SELECT COUNT(*) c FROM outward_doc").get() as { c: number }).c + 1;
    docNo = `OUT-${String(n).padStart(6, "0")}`;
    ctx.db.prepare("INSERT INTO outward_doc (id, doc_no, doc_type, reason, reason_code, recipient, approval_id, requested_by, requested_at) VALUES (?,?,?,?,?,?,?,?,?)")
      .run(id, docNo, d.docType, d.reason.trim(), d.reasonCode ?? null, d.recipient?.trim() ?? null, approvalId, actor.id, ctx.now());
    for (const l of d.lines) ctx.db.prepare("INSERT INTO outward_line (id, doc_id, product_id, qty_milli) VALUES (?,?,?,?)").run(newId(), id, l.productId, l.qtyMilli);
    audit(ctx, { userId: actor.id, action: "outward.request", entityType: "outward_doc", entityId: id, newValue: { docNo, ...d, estimatedCostPaise: estimated }, reason: d.reason, approvalId });
    if (!needsApproval || approveOwnIfAllowed(ctx, actor, approvalId!)) { issueOutwardDoc(ctx, actor, id); issued = true; }
  })();
  return { id, docNo, status: issued ? "issued" : "pending_approval", approvalId, estimatedCostPaise: estimated };
}

/** Moves the stock. Needs the approval (if the policy required one) to be fully approved; once only. */
export function issueOutwardDoc(ctx: Ctx, actor: AuthUser, docId: string): { totalCostPaise: number } {
  if (!actor.permissions.has("outward.request") && !actor.permissions.has("freeissue.approve") && !actor.permissions.has("stock.adjust.approve")) {
    throw new AppError("forbidden", 403, "You do not have permission for this");
  }
  const doc = ctx.db.prepare("SELECT id, doc_type, reason, approval_id FROM outward_doc WHERE id = ?").get(docId) as
    | { id: string; doc_type: string; reason: string; approval_id: string | null } | undefined;
  if (!doc) throw new AppError("not_found", 404, "Outward document not found");
  if (ctx.db.prepare("SELECT 1 x FROM outward_issue WHERE doc_id = ?").get(docId)) throw new AppError("already_issued", 409, "This document has already been issued");
  if (doc.approval_id) {
    const a = getApproval(ctx, doc.approval_id);
    if (a.status !== "approved") throw new AppError("approval_required", 409, `Approval is ${a.status}; stock cannot move yet`);
  }
  const lines = ctx.db.prepare("SELECT product_id, qty_milli FROM outward_line WHERE doc_id = ?").all(docId) as { product_id: string; qty_milli: number }[];
  let total = 0;
  ctx.db.transaction(() => {
    for (const l of lines) {
      const slices = issueStock(ctx, {
        productId: l.product_id, qtyMilli: l.qty_milli, movementType: doc.doc_type as never, refType: "outward_doc", refId: docId,
        userId: actor.id, approvalId: doc.approval_id, reason: doc.reason, allowExpired: !isFree(doc.doc_type),
      });
      total += slices.reduce((s, x) => s + x.costPaise, 0);
    }
    ctx.db.prepare("INSERT INTO outward_issue (id, doc_id, issued_by, issued_at, total_cost_paise) VALUES (?,?,?,?,?)").run(newId(), docId, actor.id, ctx.now(), total);
    audit(ctx, { userId: actor.id, action: "outward.issue", entityType: "outward_doc", entityId: docId, newValue: { totalCostPaise: total }, approvalId: doc.approval_id });
  })();
  return { totalCostPaise: total };
}

export function getOutwardDoc(ctx: Ctx, docId: string) {
  const d = ctx.db.prepare("SELECT * FROM outward_doc WHERE id = ?").get(docId) as Record<string, unknown> | undefined;
  if (!d) throw new AppError("not_found", 404, "Outward document not found");
  const issue = ctx.db.prepare("SELECT issued_by, issued_at, total_cost_paise FROM outward_issue WHERE doc_id = ?").get(docId) as Record<string, unknown> | undefined;
  const approval = d.approval_id ? getApproval(ctx, d.approval_id as string) : null;
  return {
    ...d,
    lines: ctx.db.prepare("SELECT product_id, qty_milli FROM outward_line WHERE doc_id = ?").all(docId),
    status: issue ? "issued" : approval?.status === "rejected" ? "rejected" : approval && approval.status !== "approved" ? "pending_approval" : "approved_not_issued",
    issue: issue ?? null,
    approvalStatus: approval?.status ?? "not_required",
  };
}

export interface OutwardReportRow {
  ts: string; movementType: string; product: string; qtyMilli: number; costPaise: number; docNo: string | null;
  refType: string; refId: string; reason: string | null; recipient: string | null; byUser: string; approvedBy: string | null;
}

/** Everything that left stock WITHOUT being sold, for one business day (FR-FRE-04). Adjustments included. */
export function outwardWithoutSale(ctx: Ctx, date: string): { date: string; rows: OutwardReportRow[]; totalCostPaise: number } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new AppError("bad_date", 400, "date must be YYYY-MM-DD");
  const { start, end } = businessDayRange(date);
  const rows = ctx.db
    .prepare(
      `SELECT l.ts, l.movement_type mt, p.name product, -l.qty_delta_milli qty, -l.cost_delta_paise cost, d.doc_no, l.ref_type, l.ref_id, l.reason,
              d.recipient, u.full_name by_user,
              (SELECT GROUP_CONCAT(au.full_name, ', ') FROM approval_decision ad JOIN user au ON au.id = ad.decided_by
                 WHERE ad.request_id = l.approval_id AND ad.decision = 'approved') approved_by
       FROM stock_ledger l
       JOIN product p ON p.id = l.product_id
       JOIN user u ON u.id = l.user_id
       LEFT JOIN outward_doc d ON l.ref_type = 'outward_doc' AND d.id = l.ref_id
       WHERE l.ts >= ? AND l.ts < ? AND l.movement_type NOT IN ('grn_in','production_in','adjustment_in','sale_out','recipe_consumption')
       ORDER BY l.seq`,
    )
    .all(start, end) as { ts: string; mt: string; product: string; qty: number; cost: number; doc_no: string | null; ref_type: string; ref_id: string; reason: string | null; recipient: string | null; by_user: string; approved_by: string | null }[];
  const out = rows.map((r) => ({
    ts: r.ts, movementType: r.mt, product: r.product, qtyMilli: r.qty, costPaise: r.cost, docNo: r.doc_no, refType: r.ref_type, refId: r.ref_id,
    reason: r.reason, recipient: r.recipient, byUser: r.by_user, approvedBy: r.approved_by,
  }));
  return { date, rows: out, totalCostPaise: out.reduce((s, r) => s + r.costPaise, 0) };
}
