import { type Ctx, newId, sha256 } from "./core.js";

export const GENESIS_HASH = "0".repeat(64);

export interface AuditEntry {
  userId: string | null;
  action: string;
  entityType: string;
  entityId: string;
  oldValue?: unknown;
  newValue?: unknown;
  reason?: string | null;
  approvalId?: string | null;
  relatedTxnId?: string | null;
  sessionInfo?: string | null;
}

interface AuditRow {
  seq: number; id: string; ts: string; user_id: string | null; action: string;
  entity_type: string; entity_id: string; old_value: string | null; new_value: string | null;
  reason: string | null; approval_id: string | null; related_txn_id: string | null;
  session_info: string | null; prev_hash: string; row_hash: string;
}

const j = (v: unknown): string | null => (v === undefined ? null : JSON.stringify(v));

function hashRow(prev: string, r: Omit<AuditRow, "seq" | "prev_hash" | "row_hash">): string {
  return sha256(
    JSON.stringify([
      prev, r.id, r.ts, r.user_id, r.action, r.entity_type, r.entity_id,
      r.old_value, r.new_value, r.reason, r.approval_id, r.related_txn_id, r.session_info,
    ]),
  );
}

/** Append one audit entry. Call inside the same DB transaction as the change it records. */
export function audit(ctx: Ctx, e: AuditEntry): string {
  const last = ctx.db.prepare("SELECT row_hash FROM audit_log ORDER BY seq DESC LIMIT 1").get() as
    | { row_hash: string }
    | undefined;
  const prev = last?.row_hash ?? GENESIS_HASH;
  const row = {
    id: newId(),
    ts: ctx.now(),
    user_id: e.userId,
    action: e.action,
    entity_type: e.entityType,
    entity_id: e.entityId,
    old_value: j(e.oldValue),
    new_value: j(e.newValue),
    reason: e.reason ?? null,
    approval_id: e.approvalId ?? null,
    related_txn_id: e.relatedTxnId ?? null,
    session_info: e.sessionInfo ?? null,
  };
  const rowHash = hashRow(prev, row);
  ctx.db
    .prepare(
      `INSERT INTO audit_log (id, ts, user_id, action, entity_type, entity_id, old_value, new_value,
        reason, approval_id, related_txn_id, session_info, prev_hash, row_hash)
       VALUES (@id, @ts, @user_id, @action, @entity_type, @entity_id, @old_value, @new_value,
        @reason, @approval_id, @related_txn_id, @session_info, @prev_hash, @row_hash)`,
    )
    .run({ ...row, prev_hash: prev, row_hash: rowHash });
  return row.id;
}

export interface ChainResult {
  ok: boolean;
  checked: number;
  brokenAtSeq?: number;
  reason?: string;
}

/** Recompute the hash chain; reports the first entry that was altered, removed or reordered. */
export function verifyChain(ctx: Ctx): ChainResult {
  const rows = ctx.db.prepare("SELECT * FROM audit_log ORDER BY seq").all() as AuditRow[];
  let prev = GENESIS_HASH;
  for (const r of rows) {
    if (r.prev_hash !== prev) return { ok: false, checked: rows.length, brokenAtSeq: r.seq, reason: "prev_hash mismatch (entry removed or reordered)" };
    if (hashRow(prev, r) !== r.row_hash) return { ok: false, checked: rows.length, brokenAtSeq: r.seq, reason: "row content does not match its hash (entry altered)" };
    prev = r.row_hash;
  }
  return { ok: true, checked: rows.length };
}
