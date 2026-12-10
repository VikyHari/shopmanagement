import { audit } from "./audit.js";
import type { AuthUser } from "./auth.js";
import { AppError, type Ctx, businessDay, newId } from "./core.js";
import { type NewSale, createSale } from "./sales.js";

const one = <T>(ctx: Ctx, sql: string, ...a: (string | number)[]) => ctx.db.prepare(sql).get(...a) as T | undefined;
const rows = <T>(ctx: Ctx, sql: string, ...a: (string | number)[]) => ctx.db.prepare(sql).all(...a) as T[];

export interface OfflineSale { clientSaleId: string; clientAt: string; expectedPayablePaise: number; lines: NewSale["lines"]; payments: NewSale["payments"]; service?: NewSale["service"]; tableLabel?: string }
export type SyncResult =
  | { clientSaleId: string; status: "synced" | "duplicate"; saleId: string; billNo: string }
  | { clientSaleId: string; status: "conflict"; conflictId: string; code: string; message: string; resolved: boolean }
  | { clientSaleId: string; status: "retry"; code: string; message: string };

/** Problems the person at the till can fix and then send again (sign in, open the shift, close an earlier day). They are not recorded as conflicts. */
const RETRY = new Set(["pos_not_signed_in", "shift_required", "previous_day_open", "forbidden"]);
const ID = /^[A-Za-z0-9-]{8,64}$/;
const FUTURE_SLACK_MS = 5 * 60_000;

/**
 * Accept one sale that was rung while the till could not reach the server.
 *  - The unique client id makes this safe to repeat: the same id returns the same bill, never a second one.
 *  - The server prices the bill itself. If the total differs from what the customer was told, the sale is a conflict, not silently re-priced.
 *  - It is only accepted on the business day it was rung (that day's register must still be open). Otherwise it is a conflict for an owner to settle.
 *  - Anything the server refuses (stock gone, safety stop, inactive item...) is kept in full as a conflict. A sale that really happened is never dropped.
 */
export function syncOfflineSale(ctx: Ctx, actor: AuthUser, s: OfflineSale): SyncResult {
  if (!actor.permissions.has("pos.sell")) throw new AppError("forbidden", 403, "You do not have permission for this");
  if (!ID.test(s.clientSaleId ?? "")) throw new AppError("bad_client_id", 400, "Each offline sale needs a unique id of 8 to 64 letters, digits or dashes");
  const existing = one<{ id: string; bill_no: string; sold_by: string }>(ctx, "SELECT id, bill_no, sold_by FROM sale WHERE client_sale_id = ?", s.clientSaleId);
  if (existing) {
    if (existing.sold_by !== actor.id) throw new AppError("forbidden", 403, "This offline sale belongs to another person");
    return { clientSaleId: s.clientSaleId, status: "duplicate", saleId: existing.id, billNo: existing.bill_no };
  }
  const prior = one<{ id: string; code: string; message: string; user_id: string }>(ctx, "SELECT id, code, message, user_id FROM offline_conflict WHERE client_sale_id = ?", s.clientSaleId);
  if (prior) {
    if (prior.user_id !== actor.id) throw new AppError("forbidden", 403, "This offline sale belongs to another person");
    return { clientSaleId: s.clientSaleId, status: "conflict", conflictId: prior.id, code: prior.code, message: prior.message, resolved: !!one(ctx, "SELECT 1 x FROM offline_conflict_resolution WHERE conflict_id = ?", prior.id) };
  }
  const conflict = (code: string, message: string): SyncResult => {
    const id = newId();
    ctx.db.transaction(() => {
      ctx.db.prepare("INSERT INTO offline_conflict (id, client_sale_id, user_id, client_at, code, message, payload_json, received_at) VALUES (?,?,?,?,?,?,?,?)")
        .run(id, s.clientSaleId, actor.id, s.clientAt ?? null, code, message, JSON.stringify(s), ctx.now());
      audit(ctx, { userId: actor.id, action: "sale.offline.conflict", entityType: "offline_conflict", entityId: id, newValue: { clientSaleId: s.clientSaleId, code, message } });
    })();
    return { clientSaleId: s.clientSaleId, status: "conflict", conflictId: id, code, message, resolved: false };
  };
  const at = Date.parse(s.clientAt);
  if (!Number.isFinite(at)) throw new AppError("bad_client_time", 400, "The till time of the sale is missing or not valid");
  if (at > Date.parse(ctx.now()) + FUTURE_SLACK_MS) return conflict("bad_time", "The till clock says this sale happened in the future. Check the clock on the device.");
  const day = businessDay(new Date(at).toISOString());
  if (day !== businessDay(ctx.now())) return conflict("day_closed", `This sale was rung on business day ${day}, which is over. It cannot be added to a closed day; an owner must decide how to record it.`);
  if (!Number.isInteger(s.expectedPayablePaise) || s.expectedPayablePaise < 0) throw new AppError("bad_sale", 400, "The total the customer was told is required");
  try {
    const r = createSale(ctx, actor, { lines: s.lines, payments: s.payments, clientSaleId: s.clientSaleId, offline: true, clientAt: new Date(at).toISOString(), expectedPayablePaise: s.expectedPayablePaise, service: s.service, tableLabel: s.tableLabel });
    return { clientSaleId: s.clientSaleId, status: "synced", saleId: r.id, billNo: r.billNo };
  } catch (e) {
    if (!(e instanceof AppError)) throw e;
    if (RETRY.has(e.code)) return { clientSaleId: s.clientSaleId, status: "retry", code: e.code, message: e.message };
    if (e.status >= 500) throw e;
    return conflict(e.code, e.message);
  }
}

export function listConflicts(ctx: Ctx, includeResolved = false) {
  return rows<{ id: string; client_sale_id: string; user: string; client_at: string | null; code: string; message: string; payload_json: string; received_at: string; decision: string | null; note: string | null; resolver: string | null; resolved_at: string | null }>(ctx,
    `SELECT c.id, c.client_sale_id, u.full_name user, c.client_at, c.code, c.message, c.payload_json, c.received_at, r.decision, r.note, ru.full_name resolver, r.resolved_at
     FROM offline_conflict c JOIN user u ON u.id = c.user_id LEFT JOIN offline_conflict_resolution r ON r.conflict_id = c.id LEFT JOIN user ru ON ru.id = r.resolved_by ORDER BY c.received_at`)
    .filter((c) => includeResolved || !c.decision)
    .map((c) => ({ id: c.id, clientSaleId: c.client_sale_id, user: c.user, clientAt: c.client_at, code: c.code, message: c.message, receivedAt: c.received_at, sale: JSON.parse(c.payload_json) as OfflineSale,
      resolution: c.decision ? { decision: c.decision, note: c.note, by: c.resolver, at: c.resolved_at } : null }));
}

/** An owner (not the person who rang it) writes down what was done about a sale the server could not take. Nothing is deleted. */
export function resolveConflict(ctx: Ctx, actor: AuthUser, conflictId: string, decision: string, note: string) {
  if (!actor.permissions.has("sale.cancel.approve") && !actor.permissions.has("billing.config")) throw new AppError("forbidden", 403, "Only an owner can settle an offline sale conflict");
  if (!["entered_manually", "not_honoured", "duplicate_of_paper"].includes(decision)) throw new AppError("bad_decision", 400, "Choose entered manually, not honoured, or duplicate of a paper bill");
  if (!note?.trim()) throw new AppError("reason_required", 400, "Write what you checked and what was done");
  const c = one<{ id: string; user_id: string }>(ctx, "SELECT id, user_id FROM offline_conflict WHERE id = ?", conflictId);
  if (!c) throw new AppError("not_found", 404, "Conflict not found");
  if (c.user_id === actor.id) throw new AppError("same_person", 403, "The person who rang the sale cannot settle its conflict. Ask another owner.");
  if (one(ctx, "SELECT 1 x FROM offline_conflict_resolution WHERE conflict_id = ?", conflictId)) throw new AppError("already_resolved", 409, "This conflict is already settled");
  const id = newId();
  ctx.db.transaction(() => {
    ctx.db.prepare("INSERT INTO offline_conflict_resolution (id, conflict_id, decision, note, resolved_by, resolved_at) VALUES (?,?,?,?,?,?)").run(id, conflictId, decision, note.trim(), actor.id, ctx.now());
    audit(ctx, { userId: actor.id, action: "sale.offline.resolve", entityType: "offline_conflict", entityId: conflictId, newValue: { decision, note: note.trim() } });
  })();
  return { id };
}
