import { HELD_BATCHES } from "./quarantine.js";
import { AppError, type Ctx, newId } from "./core.js";

export type MovementType =
  | "grn_in" | "production_in" | "adjustment_in"
  | "sale_out" | "recipe_consumption" | "wastage" | "damage" | "expiry" | "supplier_return"
  | "staff_meal" | "complimentary" | "sample" | "transfer" | "adjustment_out";

/** Prorated cost of `part` out of `whole` units costing `cost` paise, rounded half-up, exact integer maths. */
export function prorate(cost: number, part: number, whole: number): number {
  if (whole <= 0) return 0;
  return Number((BigInt(cost) * BigInt(part) * 2n + BigInt(whole)) / (BigInt(whole) * 2n));
}

export function balanceOf(ctx: Ctx, productId: string): number {
  const r = ctx.db.prepare("SELECT balance_after_milli b FROM stock_ledger WHERE product_id = ? ORDER BY seq DESC LIMIT 1").get(productId) as { b: number } | undefined;
  return r?.b ?? 0;
}

export interface LedgerInput {
  productId: string;
  batchId?: string | null;
  qtyDeltaMilli: number;
  movementType: MovementType;
  refType: string;
  refId: string;
  costDeltaPaise?: number;
  userId: string;
  approvalId?: string | null;
  reason?: string | null;
}

/** The ONLY way stock changes. Call inside the transaction of the business action. */
export function postLedger(ctx: Ctx, e: LedgerInput): string {
  const before = balanceOf(ctx, e.productId);
  const id = newId();
  ctx.db
    .prepare(
      `INSERT INTO stock_ledger (id, ts, product_id, batch_id, qty_delta_milli, movement_type, ref_type, ref_id,
         cost_delta_paise, balance_before_milli, balance_after_milli, user_id, approval_id, reason)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    )
    .run(id, ctx.now(), e.productId, e.batchId ?? null, e.qtyDeltaMilli, e.movementType, e.refType, e.refId,
      e.costDeltaPaise ?? 0, before, before + e.qtyDeltaMilli, e.userId, e.approvalId ?? null, e.reason ?? null);
  return id;
}

export interface IssueSlice { batchId: string; qtyMilli: number; costPaise: number; ledgerId: string }
export interface PlannedSlice { batchId: string; qtyMilli: number; costPaise: number }

/**
 * Work out which batches an issue would draw from (FEFO: earliest expiry first, no expiry last, then oldest received)
 * without changing anything. Expired and quarantined batches are skipped unless `allowExpired` (write-offs and supplier returns of spoiled or recalled stock).
 */
export function planIssue(ctx: Ctx, productId: string, qtyMilli: number, allowExpired = false): PlannedSlice[] {
  if (!Number.isInteger(qtyMilli) || qtyMilli <= 0) throw new AppError("bad_qty", 400, "Quantity must be a positive integer (milli-units)");
  const today = ctx.now().slice(0, 10);
  const batches = ctx.db
    .prepare(
      `SELECT batch_id, received_qty_milli, received_cost_paise, remaining_milli FROM v_batch_balance
       WHERE product_id = ? AND remaining_milli > 0 AND (? = 1 OR expiry_date IS NULL OR expiry_date >= ?)
         AND (? = 1 OR batch_id NOT IN (${HELD_BATCHES}))
       ORDER BY (expiry_date IS NULL), expiry_date, seq`,
    )
    .all(productId, allowExpired ? 1 : 0, today, allowExpired ? 1 : 0) as { batch_id: string; received_qty_milli: number; received_cost_paise: number; remaining_milli: number }[];
  const available = batches.reduce((s, b) => s + b.remaining_milli, 0);
  if (available < qtyMilli) throw new AppError("insufficient_stock", 409, `Insufficient ${allowExpired ? "" : "unexpired "}stock: need ${qtyMilli}, have ${available}`);
  let need = qtyMilli;
  const out: PlannedSlice[] = [];
  for (const b of batches) {
    if (need === 0) break;
    const take = Math.min(need, b.remaining_milli);
    out.push({ batchId: b.batch_id, qtyMilli: take, costPaise: prorate(b.received_cost_paise, take, b.received_qty_milli) });
    need -= take;
  }
  return out;
}

/** Plan then post: one ledger row per batch slice, all in one transaction. */
export function issueStock(
  ctx: Ctx,
  i: { productId: string; qtyMilli: number; movementType: MovementType; refType: string; refId: string; userId: string; approvalId?: string | null; reason?: string | null; allowExpired?: boolean },
): IssueSlice[] {
  return ctx.db.transaction((): IssueSlice[] =>
    planIssue(ctx, i.productId, i.qtyMilli, i.allowExpired).map((s) => ({
      ...s,
      ledgerId: postLedger(ctx, {
        productId: i.productId, batchId: s.batchId, qtyDeltaMilli: -s.qtyMilli, movementType: i.movementType,
        refType: i.refType, refId: i.refId, costDeltaPaise: -s.costPaise, userId: i.userId, approvalId: i.approvalId, reason: i.reason,
      }),
    })),
  )();
}
export interface StockAlert { type: "low_stock" | "expiring" | "expired"; productId: string; name: string; detail: string; sourceBatchId?: string }

/** Low-stock and expiry alerts, each pointing at its source rows (FR-INV-04). */
export function stockAlerts(ctx: Ctx, expiryWarnDays = 3): StockAlert[] {
  const today = ctx.now().slice(0, 10);
  const warnTo = new Date(Date.parse(ctx.now()) + expiryWarnDays * 86_400_000).toISOString().slice(0, 10);
  const alerts: StockAlert[] = [];
  const low = ctx.db
    .prepare("SELECT product_id, name, balance_milli, min_stock_milli FROM v_stock_balance WHERE min_stock_milli > 0 AND balance_milli < min_stock_milli")
    .all() as { product_id: string; name: string; balance_milli: number; min_stock_milli: number }[];
  for (const r of low) alerts.push({ type: "low_stock", productId: r.product_id, name: r.name, detail: `on hand ${r.balance_milli} < minimum ${r.min_stock_milli} (milli-units)` });
  const exp = ctx.db
    .prepare(
      `SELECT bb.batch_id, bb.product_id, p.name, bb.batch_no, bb.expiry_date, bb.remaining_milli FROM v_batch_balance bb
       JOIN product p ON p.id = bb.product_id WHERE bb.remaining_milli > 0 AND bb.expiry_date IS NOT NULL AND bb.expiry_date <= ? ORDER BY bb.expiry_date`,
    )
    .all(warnTo) as { batch_id: string; product_id: string; name: string; batch_no: string | null; expiry_date: string; remaining_milli: number }[];
  for (const r of exp) {
    alerts.push({
      type: r.expiry_date < today ? "expired" : "expiring", productId: r.product_id, name: r.name, sourceBatchId: r.batch_id,
      detail: `batch ${r.batch_no ?? r.batch_id} expires ${r.expiry_date}, ${r.remaining_milli} milli-units left`,
    });
  }
  return alerts;
}
