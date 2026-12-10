import { getTargets } from "./advisor.js";
import { inSafeRange } from "./compliance.js";
import { quarantineBatch } from "./quarantine.js";
import { audit } from "./audit.js";
import type { AuthUser } from "./auth.js";
import { AppError, type Ctx, newId } from "./core.js";
import { postLedger } from "./inventory.js";

const need = (u: AuthUser, p: string) => {
  if (!u.permissions.has(p)) throw new AppError("forbidden", 403, "You do not have permission for this");
};
const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));

export function createSupplier(ctx: Ctx, actor: AuthUser, s: { name: string; phone?: string; creditDays?: number }): string {
  need(actor, "supplier.write");
  if (!s.name.trim()) throw new AppError("bad_supplier", 400, "Supplier name is required");
  const id = newId();
  try {
    ctx.db.transaction(() => {
      ctx.db.prepare("INSERT INTO supplier (id, name, phone, credit_days, created_at, created_by) VALUES (?,?,?,?,?,?)")
        .run(id, s.name.trim(), s.phone ?? null, s.creditDays ?? 0, ctx.now(), actor.id);
      audit(ctx, { userId: actor.id, action: "supplier.create", entityType: "supplier", entityId: id, newValue: s });
    })();
  } catch (e) {
    if (e instanceof Error && /UNIQUE constraint failed: supplier\.name/.test(e.message)) throw new AppError("duplicate_supplier", 409, "Supplier already exists");
    throw e;
  }
  return id;
}

export type PoStatus = "draft" | "approved" | "cancelled";

export function poStatus(ctx: Ctx, poId: string): PoStatus {
  const r = ctx.db.prepare("SELECT status FROM po_status_event WHERE po_id = ? ORDER BY rowid DESC LIMIT 1").get(poId) as { status: PoStatus } | undefined;
  if (!r) throw new AppError("not_found", 404, "Purchase order not found");
  return r.status;
}

export interface NewPo {
  supplierId: string;
  note?: string;
  lines: { productId: string; qtyOrderedMilli: number; expectedCostPaise: number }[];
}

/** Creating a PO never touches stock (FR-PUR-02). */
export function createPurchaseOrder(ctx: Ctx, actor: AuthUser, po: NewPo): { id: string; poNo: string } {
  need(actor, "purchase.request");
  const sup = ctx.db.prepare("SELECT active FROM supplier WHERE id = ?").get(po.supplierId) as { active: number } | undefined;
  if (!sup || sup.active !== 1) throw new AppError("bad_supplier", 400, "Active supplier required");
  if (po.lines.length === 0) throw new AppError("bad_po", 400, "A purchase order needs at least one line");
  const seen = new Set<string>();
  for (const l of po.lines) {
    if (seen.has(l.productId)) throw new AppError("bad_po", 400, "Duplicate product on purchase order");
    seen.add(l.productId);
    if (!Number.isInteger(l.qtyOrderedMilli) || l.qtyOrderedMilli <= 0 || !Number.isInteger(l.expectedCostPaise) || l.expectedCostPaise < 0) {
      throw new AppError("bad_po", 400, "Quantities and costs must be positive integers");
    }
    const p = ctx.db.prepare("SELECT product_line pl, active FROM product WHERE id = ?").get(l.productId) as { pl: string; active: number } | undefined;
    if (!p || p.active !== 1) throw new AppError("bad_po", 400, `Unknown or inactive product ${l.productId}`);
    if (p.pl === "prepared") throw new AppError("bad_po", 400, "Prepared products are made in-house, not purchased");
  }
  const id = newId();
  let poNo = "";
  ctx.db.transaction(() => {
    const n = (ctx.db.prepare("SELECT COUNT(*) c FROM purchase_order").get() as { c: number }).c + 1;
    poNo = `PO-${String(n).padStart(6, "0")}`;
    ctx.db.prepare("INSERT INTO purchase_order (id, po_no, supplier_id, note, created_at, created_by) VALUES (?,?,?,?,?,?)").run(id, poNo, po.supplierId, po.note ?? null, ctx.now(), actor.id);
    for (const l of po.lines) ctx.db.prepare("INSERT INTO po_line (id, po_id, product_id, qty_ordered_milli, expected_cost_paise) VALUES (?,?,?,?,?)").run(newId(), id, l.productId, l.qtyOrderedMilli, l.expectedCostPaise);
    ctx.db.prepare("INSERT INTO po_status_event (id, po_id, status, at, by_user) VALUES (?,?,?,?,?)").run(newId(), id, "draft", ctx.now(), actor.id);
    audit(ctx, { userId: actor.id, action: "po.create", entityType: "purchase_order", entityId: id, newValue: { poNo, ...po } });
  })();
  return { id, poNo };
}

export function approvePurchaseOrder(ctx: Ctx, actor: AuthUser, poId: string): void {
  need(actor, "purchase.approve");
  const po = ctx.db.prepare("SELECT created_by FROM purchase_order WHERE id = ?").get(poId) as { created_by: string } | undefined;
  if (!po) throw new AppError("not_found", 404, "Purchase order not found");
  if (po.created_by === actor.id) throw new AppError("self_approval", 403, "You cannot approve your own purchase order");
  if (poStatus(ctx, poId) !== "draft") throw new AppError("bad_state", 409, "Only a draft purchase order can be approved");
  ctx.db.transaction(() => {
    ctx.db.prepare("INSERT INTO po_status_event (id, po_id, status, at, by_user) VALUES (?,?,?,?,?)").run(newId(), poId, "approved", ctx.now(), actor.id);
    audit(ctx, { userId: actor.id, action: "po.approve", entityType: "purchase_order", entityId: poId, oldValue: { status: "draft" }, newValue: { status: "approved" } });
  })();
}

export function poProgress(ctx: Ctx, poId: string) {
  poStatus(ctx, poId);
  return ctx.db
    .prepare(
      `SELECT pl.id AS poLineId, pl.product_id AS productId, pl.qty_ordered_milli AS orderedMilli,
              COALESCE((SELECT SUM(gl.qty_received_milli - gl.qty_rejected_milli) FROM grn_line gl WHERE gl.po_line_id = pl.id), 0) AS acceptedMilli
       FROM po_line pl WHERE pl.po_id = ?`,
    )
    .all(poId) as { poLineId: string; productId: string; orderedMilli: number; acceptedMilli: number }[];
}

export interface GoodsReceipt {
  poId: string;
  deliveryRef: string;
  lines: {
    poLineId: string;
    /** Total pieces/grams/ml received. Give this OR packs + unitsPerPackMilli. */
    qtyReceivedMilli?: number;
    qtyRejectedMilli?: number;
    /** Packet entry: how many packets arrived, how many pieces in each packet, and how many packets were rejected. */
    packs?: number;
    unitsPerPackMilli?: number;
    packsRejected?: number;
    acceptedCostPaise: number;
    batchNo?: string;
    mfgDate?: string;
    expiryDate?: string;
    qcNote?: string;
    /** Temperature on arrival in degrees C, and whether packaging/condition passed. Out of range or failed puts the accepted stock on hold. */
    receiptTempC?: number;
    conditionOk?: boolean;
  }[];
}

/**
 * The only door by which purchased goods enter stock (FR-PUR-02/03/05).
 * Stock rises by ACCEPTED quantity only (received - rejected), one batch and one ledger entry per line.
 */
export function receiveGoods(ctx: Ctx, actor: AuthUser, g: GoodsReceipt): { grnId: string; grnNo: string; lines: { grnLineId: string; batchId: string | null; acceptedMilli: number }[] } {
  need(actor, "grn.write");
  if (!g.deliveryRef.trim()) throw new AppError("bad_grn", 400, "Delivery reference (challan/invoice no.) is required");
  if (g.lines.length === 0) throw new AppError("bad_grn", 400, "At least one line is required");
  const po = ctx.db.prepare("SELECT supplier_id FROM purchase_order WHERE id = ?").get(g.poId) as { supplier_id: string } | undefined;
  if (!po) throw new AppError("not_found", 404, "Purchase order not found");
  if (poStatus(ctx, g.poId) !== "approved") throw new AppError("po_not_approved", 409, "Goods can only be received against an approved purchase order");
  const today = ctx.now().slice(0, 10);
  const progress = new Map(poProgress(ctx, g.poId).map((p) => [p.poLineId, p]));
  const grnId = newId();
  const out: { grnLineId: string; batchId: string | null; acceptedMilli: number }[] = [];
  let grnNo = "";
  try {
    ctx.db.transaction(() => {
      const n = (ctx.db.prepare("SELECT COUNT(*) c FROM grn").get() as { c: number }).c + 1;
      grnNo = `GRN-${String(n).padStart(6, "0")}`;
      ctx.db.prepare("INSERT INTO grn (id, grn_no, po_id, supplier_id, delivery_ref, received_by, received_at) VALUES (?,?,?,?,?,?,?)")
        .run(grnId, grnNo, g.poId, po.supplier_id, g.deliveryRef.trim().toUpperCase(), actor.id, ctx.now());
      const seenLines = new Set<string>();
      for (const l of g.lines) {
        const prog = progress.get(l.poLineId);
        if (!prog) throw new AppError("bad_grn", 400, "Line does not belong to this purchase order");
        if (seenLines.has(l.poLineId)) throw new AppError("bad_grn", 400, "Duplicate line in receipt");
        seenLines.add(l.poLineId);
        const packSize = (ctx.db.prepare("SELECT pack_size_milli p FROM product WHERE id = ?").get(prog.productId) as { p: number | null }).p;
        let recvMilli = l.qtyReceivedMilli;
        let rej = l.qtyRejectedMilli ?? 0;
        if (l.packs !== undefined || l.unitsPerPackMilli !== undefined) {
          if (!Number.isInteger(l.packs) || (l.packs ?? 0) <= 0 || !Number.isInteger(l.unitsPerPackMilli) || (l.unitsPerPackMilli ?? 0) <= 0) {
            throw new AppError("bad_grn", 400, "Enter the number of packets and the pieces in each packet (whole numbers)");
          }
          const pr = l.packsRejected ?? 0;
          if (!Number.isInteger(pr) || pr < 0 || pr > l.packs!) throw new AppError("bad_grn", 400, "Rejected packets cannot be more than the packets received");
          const total = l.packs! * l.unitsPerPackMilli!;
          if (recvMilli !== undefined && recvMilli !== total) throw new AppError("bad_grn", 400, "Packets x pieces per packet does not match the total quantity");
          recvMilli = total;
          rej = pr * l.unitsPerPackMilli!;
        } else if (packSize !== null) {
          throw new AppError("pack_count_required", 400, "This item is bought in packets: enter how many packets arrived and how many pieces are in each packet");
        }
        if (recvMilli === undefined) throw new AppError("bad_grn", 400, "Enter the quantity received");
        if (![recvMilli, rej, l.acceptedCostPaise].every(Number.isInteger) || recvMilli <= 0 || rej < 0 || rej > recvMilli || l.acceptedCostPaise < 0) {
          throw new AppError("bad_grn", 400, "Invalid quantities or cost");
        }
        const accepted = recvMilli - rej;
        if (accepted === 0 && l.acceptedCostPaise !== 0) throw new AppError("bad_grn", 400, "A fully rejected line has no accepted cost");
        if (prog.acceptedMilli + accepted > prog.orderedMilli) throw new AppError("over_receipt", 409, "Accepted quantity would exceed the quantity ordered");
        for (const d of [l.mfgDate, l.expiryDate]) if (d && !isDate(d)) throw new AppError("bad_date", 400, "Dates must be YYYY-MM-DD");
        const prod = ctx.db.prepare("SELECT perishable FROM product WHERE id = ?").get(prog.productId) as { perishable: number };
        if (accepted > 0) {
          if (prod.perishable === 1 && !l.expiryDate) throw new AppError("expiry_required", 400, "Expiry date is required for perishable products");
          if (l.expiryDate && l.expiryDate < today) throw new AppError("expired_on_arrival", 409, "Expired goods cannot be accepted; reject them");
          if (l.mfgDate && l.expiryDate && l.mfgDate > l.expiryDate) throw new AppError("bad_date", 400, "Manufacturing date is after expiry");
        }
        // receiving checks: the arrival temperature and condition decide whether the accepted stock may be used at once
        const stype = (ctx.db.prepare("SELECT storage_type s FROM product WHERE id = ?").get(prog.productId) as { s: string | null }).s;
        let holdReason: string | null = null;
        if (accepted > 0) {
          const cold = stype === "chiller" || stype === "freezer";
          if (cold && l.receiptTempC === undefined && getTargets(ctx).find((t) => t.key === "grn_temp_required")!.value === 1) throw new AppError("receipt_temp_required", 400, "Record the arrival temperature for chilled and frozen goods");
          if (l.receiptTempC !== undefined) {
            if (!Number.isFinite(l.receiptTempC) || l.receiptTempC < -60 || l.receiptTempC > 150) throw new AppError("bad_reading", 400, "Enter the arrival temperature in degrees C");
            if (cold && !inSafeRange(stype as "chiller" | "freezer", Math.round(l.receiptTempC * 10))) holdReason = `Arrived at ${l.receiptTempC} °C (${stype} goods)`;
          }
          if (l.conditionOk === false) {
            if (!l.qcNote?.trim()) throw new AppError("qc_note_required", 400, "Describe the condition problem in the QC note");
            holdReason = `${holdReason ? holdReason + "; " : ""}Failed condition check: ${l.qcNote.trim()}`;
          }
        }
        const lineId = newId();
        ctx.db.prepare(
          `INSERT INTO grn_line (id, grn_id, po_line_id, product_id, qty_received_milli, qty_rejected_milli, accepted_cost_paise, batch_no, mfg_date, expiry_date, qc_note, receipt_temp_c10, condition_ok, packs_received, packs_rejected, units_per_pack_milli)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        ).run(lineId, grnId, l.poLineId, prog.productId, recvMilli, rej, l.acceptedCostPaise, l.batchNo ?? null, l.mfgDate ?? null, l.expiryDate ?? null, l.qcNote ?? null,
          l.receiptTempC === undefined ? null : Math.round(l.receiptTempC * 10), l.conditionOk === undefined ? null : l.conditionOk ? 1 : 0, l.packs ?? null, l.packs !== undefined ? (l.packsRejected ?? 0) : null, l.unitsPerPackMilli ?? null);
        let batchId: string | null = null;
        if (accepted > 0) {
          batchId = newId();
          ctx.db.prepare(
            `INSERT INTO batch (id, product_id, grn_line_id, batch_no, mfg_date, expiry_date, received_qty_milli, received_cost_paise, received_at)
             VALUES (?,?,?,?,?,?,?,?,?)`,
          ).run(batchId, prog.productId, lineId, l.batchNo ?? null, l.mfgDate ?? null, l.expiryDate ?? null, accepted, l.acceptedCostPaise, ctx.now());
          if (holdReason) quarantineBatch(ctx, actor, batchId, holdReason, "receiving");
          postLedger(ctx, { productId: prog.productId, batchId, qtyDeltaMilli: accepted, movementType: "grn_in", refType: "grn_line", refId: lineId, costDeltaPaise: l.acceptedCostPaise, userId: actor.id });
        }
        progress.set(l.poLineId, { ...prog, acceptedMilli: prog.acceptedMilli + accepted });
        out.push({ grnLineId: lineId, batchId, acceptedMilli: accepted });
      }
      audit(ctx, { userId: actor.id, action: "grn.receive", entityType: "grn", entityId: grnId, newValue: { grnNo, poId: g.poId, deliveryRef: g.deliveryRef, lines: g.lines }, relatedTxnId: g.poId });
    })();
  } catch (e) {
    if (e instanceof Error && /UNIQUE constraint failed: grn\.supplier_id, grn\.delivery_ref/.test(e.message)) {
      throw new AppError("duplicate_delivery", 409, "This delivery reference was already received from this supplier");
    }
    throw e;
  }
  return { grnId, grnNo, lines: out };
}

export interface NewInvoice {
  supplierId: string;
  invoiceNo: string;
  invoiceDate: string;
  totalPaise: number;
  grnId?: string;
  attachmentRef?: string;
}

/** Rejects a duplicate (supplier, invoice no.). If tied to a GRN, reports any difference from the accepted cost. */
export function recordSupplierInvoice(ctx: Ctx, actor: AuthUser, inv: NewInvoice): { id: string; priceDifferencePaise: number | null } {
  need(actor, "invoice.write");
  const no = inv.invoiceNo.trim().toUpperCase();
  if (!no) throw new AppError("bad_invoice", 400, "Invoice number is required");
  if (!isDate(inv.invoiceDate) || !Number.isInteger(inv.totalPaise) || inv.totalPaise < 0) throw new AppError("bad_invoice", 400, "Invalid invoice date or total");
  let diff: number | null = null;
  if (inv.grnId) {
    const g = ctx.db.prepare("SELECT supplier_id s FROM grn WHERE id = ?").get(inv.grnId) as { s: string } | undefined;
    if (!g || g.s !== inv.supplierId) throw new AppError("bad_invoice", 400, "GRN not found for this supplier");
    const sum = (ctx.db.prepare("SELECT COALESCE(SUM(accepted_cost_paise),0) t FROM grn_line WHERE grn_id = ?").get(inv.grnId) as { t: number }).t;
    diff = inv.totalPaise - sum;
  }
  const id = newId();
  try {
    ctx.db.transaction(() => {
      ctx.db.prepare("INSERT INTO supplier_invoice (id, supplier_id, invoice_no, invoice_date, total_paise, grn_id, attachment_ref, created_at, created_by) VALUES (?,?,?,?,?,?,?,?,?)")
        .run(id, inv.supplierId, no, inv.invoiceDate, inv.totalPaise, inv.grnId ?? null, inv.attachmentRef ?? null, ctx.now(), actor.id);
      audit(ctx, { userId: actor.id, action: "invoice.record", entityType: "supplier_invoice", entityId: id, newValue: { ...inv, invoiceNo: no, priceDifferencePaise: diff } });
    })();
  } catch (e) {
    if (e instanceof Error && /UNIQUE constraint failed: supplier_invoice/.test(e.message)) throw new AppError("duplicate_invoice", 409, "This supplier invoice number is already recorded");
    if (e instanceof Error && /FOREIGN KEY/.test(e.message)) throw new AppError("bad_invoice", 400, "Unknown supplier");
    throw e;
  }
  return { id, priceDifferencePaise: diff };
}
