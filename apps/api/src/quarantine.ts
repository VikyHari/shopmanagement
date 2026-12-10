import { audit } from "./audit.js";
import type { AuthUser } from "./auth.js";
import { AppError, type Ctx, newId } from "./core.js";

const rows = <T>(ctx: Ctx, sql: string, ...a: (string | number)[]) => ctx.db.prepare(sql).all(...a) as T[];
const one = <T>(ctx: Ctx, sql: string, ...a: (string | number)[]) => ctx.db.prepare(sql).get(...a) as T | undefined;

/** SQL fragment: batches whose newest hold record is 'quarantine'. */
export const HELD_BATCHES = `SELECT h.batch_id FROM batch_hold h WHERE h.action = 'quarantine' AND h.rowid = (SELECT MAX(x.rowid) FROM batch_hold x WHERE x.batch_id = h.batch_id)`;

export const isHeld = (ctx: Ctx, batchId: string) => !!one(ctx, `SELECT 1 x FROM (${HELD_BATCHES}) WHERE batch_id = ?`, batchId);

/** Putting stock on hold is a safe action, so anyone who handles stock or sells may do it. Freeing it is not. */
const canHold = (u: AuthUser) => ["stock.view", "stock.count", "grn.write", "pos.sell", "stock.adjust.approve"].some((p) => u.permissions.has(p));

export function quarantineBatch(ctx: Ctx, actor: AuthUser, batchId: string, reason: string, source: "receiving" | "manual" | "recall" = "manual") {
  if (!canHold(actor)) throw new AppError("forbidden", 403, "You do not have permission for this");
  if (!reason?.trim()) throw new AppError("reason_required", 400, "Say why the stock is being held");
  if (!one(ctx, "SELECT 1 x FROM batch WHERE id = ?", batchId)) throw new AppError("not_found", 404, "Batch not found");
  if (isHeld(ctx, batchId)) return { id: null, already: true };
  const id = newId();
  ctx.db.prepare("INSERT INTO batch_hold (id, batch_id, action, source, reason, by_user, at) VALUES (?,?,?,?,?,?,?)").run(id, batchId, "quarantine", source, reason.trim(), actor.id, ctx.now());
  audit(ctx, { userId: actor.id, action: "stock.quarantine", entityType: "batch", entityId: batchId, newValue: { source, reason: reason.trim() } });
  return { id, already: false };
}

/** Release needs an inspection note and a different person from the one who placed the hold: nobody clears their own flag. */
export function releaseBatch(ctx: Ctx, actor: AuthUser, batchId: string, inspection: string) {
  if (!actor.permissions.has("stock.adjust.approve")) throw new AppError("forbidden", 403, "Only an owner or partner can release held stock");
  if (!inspection?.trim()) throw new AppError("reason_required", 400, "Write what was inspected and why the stock is safe to use");
  const hold = one<{ by_user: string }>(ctx, "SELECT by_user FROM batch_hold WHERE batch_id = ? ORDER BY rowid DESC LIMIT 1", batchId);
  if (!hold || !isHeld(ctx, batchId)) throw new AppError("not_held", 409, "This batch is not on hold");
  if (hold.by_user === actor.id) throw new AppError("same_person", 403, "The person who placed the hold cannot release it. Ask another owner to inspect and release it.");
  const id = newId();
  ctx.db.prepare("INSERT INTO batch_hold (id, batch_id, action, source, reason, by_user, at) VALUES (?,?,?,?,?,?,?)").run(id, batchId, "release", "release", inspection.trim(), actor.id, ctx.now());
  audit(ctx, { userId: actor.id, action: "stock.release", entityType: "batch", entityId: batchId, newValue: { inspection: inspection.trim() } });
  return { id };
}

/** Recall: hold every batch of a product (optionally one batch number) that still has stock. Disposal then goes through a write-off or supplier-return document. */
export function recall(ctx: Ctx, actor: AuthUser, i: { productId: string; batchNo?: string; reason: string }) {
  if (!i.reason?.trim()) throw new AppError("reason_required", 400, "Say why (supplier notice, complaint, finding)");
  const batches = rows<{ batch_id: string; batch_no: string | null; remaining_milli: number }>(ctx,
    "SELECT batch_id, batch_no, remaining_milli FROM v_batch_balance WHERE product_id = ? AND remaining_milli > 0", i.productId)
    .filter((b) => !i.batchNo?.trim() || (b.batch_no ?? "").toLowerCase() === i.batchNo.trim().toLowerCase());
  if (batches.length === 0) throw new AppError("nothing_to_hold", 404, "No stock with that product and batch number is on hand");
  const held = batches.map((b) => quarantineBatch(ctx, actor, b.batch_id, i.reason, "recall")).filter((r) => !r.already).length;
  return { batches: batches.length, newlyHeld: held };
}

export function heldStock(ctx: Ctx) {
  return rows<{ batch_id: string; product_id: string; name: string; batch_no: string | null; expiry_date: string | null; remaining_milli: number; base_uom: string; source: string; reason: string; by: string; at: string }>(ctx,
    `SELECT bb.batch_id, bb.product_id, p.name, bb.batch_no, bb.expiry_date, bb.remaining_milli, p.base_uom, h.source, h.reason, u.full_name AS by, h.at
     FROM batch_hold h JOIN v_batch_balance bb ON bb.batch_id = h.batch_id JOIN product p ON p.id = bb.product_id JOIN user u ON u.id = h.by_user
     WHERE h.action = 'quarantine' AND h.rowid = (SELECT MAX(x.rowid) FROM batch_hold x WHERE x.batch_id = h.batch_id) ORDER BY h.at`)
    .map((r) => ({ batchId: r.batch_id, productId: r.product_id, name: r.name, batchNo: r.batch_no, expiryDate: r.expiry_date, remainingMilli: r.remaining_milli, uom: r.base_uom, source: r.source, reason: r.reason, by: r.by, at: r.at }));
}

// ---------- named storage places ----------
const canPlaces = (u: AuthUser) => { if (!u.permissions.has("billing.config")) throw new AppError("forbidden", 403, "You do not have permission for this"); };

export function setPlace(ctx: Ctx, actor: AuthUser, name: string, kind: string, retired = false) {
  canPlaces(actor);
  if (!name?.trim()) throw new AppError("bad_place", 400, "Give the place a name, for example Chiller 1");
  if (!["chiller", "freezer", "hot_hold"].includes(kind)) throw new AppError("bad_kind", 400, "Kind must be chiller, freezer or hot_hold");
  const id = newId();
  ctx.db.prepare("INSERT INTO storage_place (id, name, kind, retired, by_user, at) VALUES (?,?,?,?,?,?)").run(id, name.trim(), kind, retired ? 1 : 0, actor.id, ctx.now());
  audit(ctx, { userId: actor.id, action: retired ? "safety.place.retire" : "safety.place", entityType: "storage_place", entityId: id, newValue: { name: name.trim(), kind } });
  return { id };
}
export function places(ctx: Ctx, includeRetired = false) {
  const all = rows<{ id: string; name: string; kind: string; retired: number }>(ctx, "SELECT id, name, kind, retired FROM storage_place ORDER BY rowid");
  const latest = new Map<string, (typeof all)[number]>();
  for (const p of all) latest.set(p.name.toLowerCase(), p);
  return [...latest.values()].filter((p) => includeRetired || p.retired === 0).map((p) => ({ id: p.id, name: p.name, kind: p.kind, retired: p.retired === 1 }));
}
/** When the owners have named their places, a reading must name one of them (same kind). With no list yet, free text is accepted. */
export function resolvePlace(ctx: Ctx, kind: string, place: string): string {
  const list = places(ctx);
  if (list.length === 0) return place.trim();
  const hit = list.find((p) => p.name.toLowerCase() === place.trim().toLowerCase());
  if (!hit) throw new AppError("unknown_place", 400, `Choose one of the named places: ${list.map((p) => p.name).join(", ")}`);
  if (hit.kind !== kind) throw new AppError("wrong_place_kind", 400, `${hit.name} is a ${hit.kind.replace("_", " ")}, not a ${kind.replace("_", " ")}`);
  return hit.name;
}
