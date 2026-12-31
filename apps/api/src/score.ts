/**
 * Inventory score: how much of the stock used in the last 30 days was lost, out of 10 (lower is better).
 * 1 point = 1% of the cost of all stock that went out. Waste = written off (wastage, damage, expiry).
 * Shortage = a count found less than the system expected, so it left without the system knowing.
 */
import { type Ctx } from "./core.js";
import { prorate } from "./inventory.js";

export const SCORE_DAYS = 30;
export const SCORE_LIMIT = 4;

interface CountRow { productId: string; name: string; uom: string; varianceMilli: number; adjusted: number; at: string }
export interface ShortItem { name: string; uom: string; qtyMilli: number; costPaise: number }

export function inventoryScore(ctx: Ctx) {
  const since = new Date(Date.parse(ctx.now()) - SCORE_DAYS * 86_400_000).toISOString();
  const costs = ctx.db.prepare(
    `SELECT COALESCE(SUM(-cost_delta_paise), 0) used,
            COALESCE(SUM(CASE WHEN movement_type IN ('wastage','damage','expiry') THEN -cost_delta_paise ELSE 0 END), 0) waste
     FROM stock_ledger WHERE ts >= ? AND qty_delta_milli < 0 AND movement_type <> 'adjustment_out'`,
  ).get(since) as { used: number; waste: number };

  // Counts, oldest first. A difference already written into stock stays on the record; one still open is replaced by
  // the next count of that item, so the same missing goods are never counted twice and a miscount can be recounted.
  const rows = ctx.db.prepare(
    `SELECT cl.product_id productId, p.name, p.base_uom uom, cl.counted_qty_milli - cl.system_qty_milli varianceMilli,
            EXISTS (SELECT 1 FROM variance v JOIN variance_event e ON e.variance_id = v.id WHERE v.count_line_id = cl.id AND e.status = 'adjusted') adjusted,
            cl.counted_at at
     FROM count_line cl JOIN product p ON p.id = cl.product_id WHERE cl.counted_at >= ? ORDER BY cl.rowid`,
  ).all(since) as CountRow[];
  const open = new Map<string, CountRow>();
  const missing: CountRow[] = [];
  for (const r of rows) {
    if (r.adjusted) { open.delete(r.productId); if (r.varianceMilli < 0) missing.push(r); }
    else open.set(r.productId, r);
  }
  missing.push(...[...open.values()].filter((r) => r.varianceMilli < 0));

  const lastCost = ctx.db.prepare("SELECT received_cost_paise c, received_qty_milli q FROM batch WHERE product_id = ? ORDER BY rowid DESC LIMIT 1");
  const byItem = new Map<string, ShortItem>();
  for (const r of missing) {
    const b = lastCost.get(r.productId) as { c: number; q: number } | undefined;
    const item = byItem.get(r.productId) ?? { name: r.name, uom: r.uom, qtyMilli: 0, costPaise: 0 };
    item.qtyMilli -= r.varianceMilli;
    item.costPaise += b ? prorate(b.c, -r.varianceMilli, b.q) : 0;
    byItem.set(r.productId, item);
  }
  const shortItems = [...byItem.values()].sort((a, b) => b.costPaise - a.costPaise);
  const shortPaise = shortItems.reduce((a, i) => a + i.costPaise, 0);
  const used = costs.used + shortPaise;
  const outOfTen = (paise: number) => Math.min(10, Math.round((paise * 1000) / used) / 10);

  const items = (ctx.db.prepare("SELECT COUNT(*) n FROM product WHERE active = 1 AND product_line <> 'prepared'").get() as { n: number }).n;
  const counted = new Set(rows.map((r) => r.productId)).size;
  return {
    days: SCORE_DAYS, limit: SCORE_LIMIT, usedPaise: used,
    waste: { score: used > 0 ? outOfTen(costs.waste) : null, costPaise: costs.waste },
    // without a count nobody knows what is missing, so there is no score to show (not a zero)
    shortage: { score: counted > 0 && used > 0 ? outOfTen(shortPaise) : null, costPaise: shortPaise, items: shortItems, counted, ofItems: items },
  };
}
