import { audit } from "./audit.js";
import type { AuthUser } from "./auth.js";
import { AppError, type Ctx, newId } from "./core.js";
import { APPROVAL_ACTIONS, ONE_PERSON_ACTIONS } from "./permissions.js";

export type ApprovalStatus = "pending" | "approved" | "rejected";

export interface ApprovalInput {
  actionType: string;
  subjectRef: string;
  amountPaise?: number;
  reason: string;
  payload?: unknown;
  requiredApprovals?: number; // e.g. 3 for "all 3 partners" decisions
}

export function requestApproval(ctx: Ctx, actor: AuthUser, input: ApprovalInput): string {
  if (!actor.permissions.has("approval.request")) throw new AppError("forbidden", 403, "Not allowed to raise approval requests");
  if (!(input.actionType in APPROVAL_ACTIONS)) throw new AppError("bad_action", 400, `Unknown approval action: ${input.actionType}`);
  if (!input.reason.trim()) throw new AppError("reason_required", 400, "A reason is required");
  if (input.amountPaise !== undefined && !Number.isInteger(input.amountPaise)) throw new AppError("bad_amount", 400, "Amount must be integer paise");
  const id = newId();
  ctx.db.transaction(() => {
    ctx.db
      .prepare(
        `INSERT INTO approval_request (id, action_type, subject_ref, amount_paise, reason, payload, required_approvals, requested_by, requested_at)
         VALUES (?,?,?,?,?,?,?,?,?)`,
      )
      .run(
        id, input.actionType, input.subjectRef, input.amountPaise ?? null, input.reason.trim(),
        input.payload === undefined ? null : JSON.stringify(input.payload),
        input.requiredApprovals ?? 1, actor.id, ctx.now(),
      );
    audit(ctx, {
      userId: actor.id, action: "approval.request", entityType: "approval_request", entityId: id,
      newValue: { actionType: input.actionType, subjectRef: input.subjectRef, amountPaise: input.amountPaise ?? null },
      reason: input.reason, approvalId: id,
    });
  })();
  return id;
}

export interface ApprovalView {
  id: string;
  actionType: string;
  subjectRef: string;
  amountPaise: number | null;
  reason: string;
  requestedBy: string;
  requestedAt: string;
  requiredApprovals: number;
  approvals: number;
  status: ApprovalStatus;
  decisions: { decidedBy: string; decision: string; reason: string | null; decidedAt: string }[];
}

export function getApproval(ctx: Ctx, id: string): ApprovalView {
  const r = ctx.db.prepare("SELECT * FROM approval_request WHERE id = ?").get(id) as
    | { id: string; action_type: string; subject_ref: string; amount_paise: number | null; reason: string; requested_by: string; requested_at: string; required_approvals: number }
    | undefined;
  if (!r) throw new AppError("not_found", 404, "Approval request not found");
  const ds = ctx.db.prepare("SELECT decided_by, decision, reason, decided_at FROM approval_decision WHERE request_id = ? ORDER BY decided_at").all(id) as {
    decided_by: string; decision: string; reason: string | null; decided_at: string;
  }[];
  const approvals = ds.filter((d) => d.decision === "approved").length;
  const status: ApprovalStatus = ds.some((d) => d.decision === "rejected") ? "rejected" : approvals >= r.required_approvals ? "approved" : "pending";
  return {
    id: r.id, actionType: r.action_type, subjectRef: r.subject_ref, amountPaise: r.amount_paise, reason: r.reason,
    requestedBy: r.requested_by, requestedAt: r.requested_at, requiredApprovals: r.required_approvals, approvals, status,
    decisions: ds.map((d) => ({ decidedBy: d.decided_by, decision: d.decision, reason: d.reason, decidedAt: d.decided_at })),
  };
}

/** If the person asking could approve this themselves (D-044), record that approval now. Returns whether it did. */
export function approveOwnIfAllowed(ctx: Ctx, actor: AuthUser, requestId: string): boolean {
  const a = getApproval(ctx, requestId);
  if (!ONE_PERSON_ACTIONS.includes(a.actionType) || !actor.permissions.has(APPROVAL_ACTIONS[a.actionType]!)) return false;
  return decideApproval(ctx, actor, requestId, "approved").status === "approved";
}

export function decideApproval(ctx: Ctx, actor: AuthUser, requestId: string, decision: "approved" | "rejected", reason?: string): ApprovalView {
  const before = getApproval(ctx, requestId);
  const needed = APPROVAL_ACTIONS[before.actionType];
  if (!needed || !actor.permissions.has(needed)) throw new AppError("forbidden", 403, "Your role cannot decide this kind of approval");
  if (before.requestedBy === actor.id && !ONE_PERSON_ACTIONS.includes(before.actionType)) throw new AppError("self_approval", 403, "You cannot decide your own request");
  if (before.status !== "pending") throw new AppError("already_final", 409, `Request is already ${before.status}`);
  if (decision === "rejected" && !reason?.trim()) throw new AppError("reason_required", 400, "A reason is required to reject");
  try {
    ctx.db.transaction(() => {
      const did = newId();
      ctx.db
        .prepare("INSERT INTO approval_decision (id, request_id, decided_by, decision, reason, decided_at) VALUES (?,?,?,?,?,?)")
        .run(did, requestId, actor.id, decision, reason?.trim() ?? null, ctx.now());
      audit(ctx, {
        userId: actor.id, action: `approval.${decision}`, entityType: "approval_request", entityId: requestId,
        reason: reason ?? null, approvalId: requestId, relatedTxnId: did,
      });
    })();
  } catch (e) {
    if (e instanceof Error && /UNIQUE constraint failed: approval_decision/.test(e.message)) {
      throw new AppError("already_decided", 409, "You have already decided this request");
    }
    if (e instanceof Error && /self-approval/.test(e.message)) throw new AppError("self_approval", 403, "You cannot decide your own request");
    throw e;
  }
  return getApproval(ctx, requestId);
}
