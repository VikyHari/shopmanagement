import { audit } from "./audit.js";
import type { AuthUser } from "./auth.js";
import { AppError, type Ctx, newId } from "./core.js";
import { isHeld } from "./quarantine.js";

const rows = <T>(ctx: Ctx, sql: string, ...a: (string | number)[]) => ctx.db.prepare(sql).all(...a) as T[];
const one = <T>(ctx: Ctx, sql: string, ...a: (string | number)[]) => ctx.db.prepare(sql).get(...a) as T | undefined;

/** Cancelled-bill lines whose goods have not been fully accounted for yet. */
export function pendingDispositions(ctx: Ctx) {
  return rows<{ line_id: string; sale_id: string; bill_no: string; name: string; product_line: string; qty_milli: number; done: number; voided_at: string; voided_by: string; base_uom: string }>(ctx,
    `SELECT l.id line_id, s.id sale_id, s.bill_no, p.name, p.product_line, p.base_uom, l.qty_milli, v.voided_at, u.full_name voided_by,
            COALESCE((SELECT SUM(d.qty_milli) FROM void_disposition d WHERE d.sale_line_id = l.id), 0) done
     FROM sale_line l JOIN sale s ON s.id = l.sale_id JOIN sale_void v ON v.sale_id = s.id JOIN product p ON p.id = l.product_id JOIN user u ON u.id = v.voided_by
     ORDER BY v.voided_at`)
    .filter((r) => r.done < r.qty_milli)
    .map((r) => ({ saleLineId: r.line_id, saleId: r.sale_id, billNo: r.bill_no, name: r.name, productLine: r.product_line, uom: r.base_uom, qtyMilli: r.qty_milli, remainingMilli: r.qty_milli - r.done, voidedAt: r.voided_at, voidedBy: r.voided_by }));
}

/**
 * Record what happened to the goods of a cancelled line.
 *  - discard: the goods are confirmed not reusable. The stock was already used up by the sale, so no stock movement is needed.
 *  - return_to_shelf: only for sealed packaged goods that are still in date and not on hold; needs an inspection note and a different person
 *    from the one who cancelled the bill. It does NOT change stock: put the item back through a counted, approved stock adjustment.
 */
export function recordDisposition(ctx: Ctx, actor: AuthUser, i: { saleLineId: string; qtyMilli: number; disposition: string; note: string }) {
  if (!["pos.sell", "stock.count", "sale.cancel.approve"].some((p) => actor.permissions.has(p))) throw new AppError("forbidden", 403, "You do not have permission for this");
  if (!["discard", "return_to_shelf"].includes(i.disposition)) throw new AppError("bad_disposition", 400, "Choose discard or return to shelf");
  if (!i.note?.trim()) throw new AppError("reason_required", 400, "Write what you checked and what you decided");
  if (!Number.isInteger(i.qtyMilli) || i.qtyMilli <= 0) throw new AppError("bad_qty", 400, "Quantity must be a positive whole number of milli-units");
  const line = one<{ id: string; sale_id: string; product_id: string; qty_milli: number; product_line: string; name: string; voided_by: string | null }>(ctx,
    `SELECT l.id, l.sale_id, l.product_id, l.qty_milli, p.product_line, p.name, v.voided_by FROM sale_line l JOIN product p ON p.id = l.product_id LEFT JOIN sale_void v ON v.sale_id = l.sale_id WHERE l.id = ?`, i.saleLineId);
  if (!line) throw new AppError("not_found", 404, "Bill line not found");
  if (!line.voided_by) throw new AppError("not_cancelled", 409, "Only the goods of a cancelled bill can be given a disposition");
  const done = one<{ d: number }>(ctx, "SELECT COALESCE(SUM(qty_milli),0) d FROM void_disposition WHERE sale_line_id = ?", i.saleLineId)!.d;
  if (done + i.qtyMilli > line.qty_milli) throw new AppError("over_disposition", 409, `Only ${(line.qty_milli - done) / 1000} of ${line.name} is left to account for`);
  if (i.disposition === "return_to_shelf") {
    if (line.product_line !== "packaged") throw new AppError("cannot_restock", 409, "Prepared food cannot go back on the shelf. Record it as discarded.");
    if (line.voided_by === actor.id) throw new AppError("same_person", 403, "The person who cancelled the bill cannot also approve putting the goods back. Ask another owner.");
    const batches = rows<{ batch_id: string; expiry_date: string | null }>(ctx,
      "SELECT DISTINCT l.batch_id, b.expiry_date FROM stock_ledger l JOIN batch b ON b.id = l.batch_id WHERE l.ref_type = 'sale_line' AND l.ref_id = ? AND l.batch_id IS NOT NULL", i.saleLineId);
    const today = ctx.now().slice(0, 10);
    if (batches.some((b) => b.expiry_date !== null && b.expiry_date < today)) throw new AppError("expired", 409, "These goods are past their expiry date. Record them as discarded.");
    if (batches.some((b) => isHeld(ctx, b.batch_id))) throw new AppError("on_hold", 409, "These goods are from a batch on hold. Record them as discarded or inspect the batch first.");
  }
  const id = newId();
  ctx.db.transaction(() => {
    ctx.db.prepare("INSERT INTO void_disposition (id, sale_line_id, qty_milli, disposition, note, by_user, at) VALUES (?,?,?,?,?,?,?)").run(id, i.saleLineId, i.qtyMilli, i.disposition, i.note.trim(), actor.id, ctx.now());
    audit(ctx, { userId: actor.id, action: "sale.void.disposition", entityType: "sale_line", entityId: i.saleLineId, newValue: { disposition: i.disposition, qtyMilli: i.qtyMilli, note: i.note.trim() }, relatedTxnId: line.sale_id });
  })();
  return { id, next: i.disposition === "return_to_shelf" ? "Stock has NOT changed. Add the item back with a counted, approved stock adjustment." : "Recorded. No stock change is needed." };
}
