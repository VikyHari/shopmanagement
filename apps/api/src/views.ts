import { type ApprovalView, getApproval } from "./approvals.js";
import type { AuthUser } from "./auth.js";
import { openShiftId, shiftSummary } from "./cash.js";
import { AppError, type Ctx, businessDay, businessDayRange } from "./core.js";
import { stockAlerts } from "./inventory.js";
import { APPROVAL_ACTIONS, ONE_PERSON_ACTIONS } from "./permissions.js";
import { dailySales } from "./sales.js";
import { upiReconciliation } from "./upi.js";

type SellRow = { id: string; sku: string; name: string; category_code: string; product_line: string; base_uom: string; mrp_paise: number | null; sale_unit_milli: number; sale_unit_label: string | null };

/** How many orders of a sellable product the shelf can make right now (expired batches do not count). null = no recipe, so it cannot be made. */
function ordersAvailable(ctx: Ctx, p: SellRow, today: string): number | null {
  const avail = (productId: string) =>
    (ctx.db.prepare("SELECT COALESCE(SUM(remaining_milli),0) a FROM v_batch_balance WHERE product_id = ? AND remaining_milli > 0 AND (expiry_date IS NULL OR expiry_date >= ?)").get(productId, today) as { a: number }).a;
  let available: number;
  if (p.product_line === "packaged") available = avail(p.id);
  else {
    const rv = ctx.db.prepare("SELECT rv.id, rv.yield_qty_milli y FROM recipe_version rv JOIN recipe r ON r.id = rv.recipe_id WHERE r.product_id = ? ORDER BY rv.version DESC LIMIT 1").get(p.id) as { id: string; y: number } | undefined;
    if (!rv) return null;
    const lines = ctx.db.prepare("SELECT input_product_id i, qty_milli q FROM recipe_line WHERE version_id = ?").all(rv.id) as { i: string; q: number }[];
    available = lines.length === 0 ? 0 : Math.min(...lines.map((l) => Math.floor((avail(l.i) * rv.y) / l.q)));
  }
  return Math.max(0, Math.floor((available * 1000) / p.sale_unit_milli));
}

/** Orders the shelf can make right now, for every active item that is sold (the Menu screen shows this next to each price). */
export function ordersNow(ctx: Ctx): Map<string, number | null> {
  const today = ctx.now().slice(0, 10);
  const prods = ctx.db.prepare("SELECT id, sku, name, category_code, product_line, base_uom, mrp_paise, sale_unit_milli, sale_unit_label FROM product WHERE active = 1 AND product_line IN ('prepared','packaged')").all() as SellRow[];
  return new Map(prods.map((p) => [p.id, ordersAvailable(ctx, p, today)]));
}

export interface Shortage { name: string; baseUom: string; haveMilli: number; needMilli: number }

/** For an item that cannot make even one full order: what is short, how much there is and how much one order takes. */
export function shortages(ctx: Ctx): Map<string, Shortage[]> {
  const today = ctx.now().slice(0, 10);
  const lines = ctx.db.prepare(
    `SELECT p.id pid, i.id iid, i.name name, i.base_uom baseUom, l.qty_milli * p.sale_unit_milli * 1.0 / rv.yield_qty_milli needMilli
       FROM product p JOIN recipe r ON r.product_id = p.id
       JOIN recipe_version rv ON rv.recipe_id = r.id AND rv.version = (SELECT MAX(version) FROM recipe_version WHERE recipe_id = r.id)
       JOIN recipe_line l ON l.version_id = rv.id JOIN product i ON i.id = l.input_product_id
      WHERE p.active = 1 AND p.product_line = 'prepared'
     UNION ALL SELECT id, id, name, base_uom, sale_unit_milli FROM product WHERE active = 1 AND product_line = 'packaged'`,
  ).all() as { pid: string; iid: string; name: string; baseUom: string; needMilli: number }[];
  const have = new Map((ctx.db.prepare("SELECT product_id p, SUM(remaining_milli) a FROM v_batch_balance WHERE remaining_milli > 0 AND (expiry_date IS NULL OR expiry_date >= ?) GROUP BY product_id").all(today) as { p: string; a: number }[]).map((x) => [x.p, x.a]));
  const out = new Map<string, Shortage[]>();
  for (const l of lines) {
    const haveMilli = have.get(l.iid) ?? 0;
    if (haveMilli >= l.needMilli) continue;
    out.set(l.pid, [...(out.get(l.pid) ?? []), { name: l.name, baseUom: l.baseUom, haveMilli, needMilli: Math.ceil(l.needMilli) }]);
  }
  return out;
}

/** Everything the POS screen needs: sellable, priced products and how many can be sold right now. */
export function posCatalog(ctx: Ctx) {
  const today = ctx.now().slice(0, 10);
  const prods = ctx.db.prepare("SELECT id, sku, name, category_code, product_line, base_uom, mrp_paise, sale_unit_milli, sale_unit_label FROM product WHERE active = 1 AND product_line IN ('prepared','packaged') ORDER BY name").all() as SellRow[];
  const out = [];
  for (const p of prods) {
    const price = (ctx.db.prepare("SELECT price_paise p FROM product_price WHERE product_id = ? AND effective_from <= ? ORDER BY effective_from DESC, rowid DESC LIMIT 1").get(p.id, ctx.now()) as { p: number } | undefined)?.p ?? null;
    if (price === null) continue; // unpriced items cannot be sold, so they are not offered
    const orders = ordersAvailable(ctx, p, today);
    if (orders === null) continue; // no recipe, cannot deduct, not offered
    out.push({ id: p.id, sku: p.sku, name: p.name, category: p.category_code, line: p.product_line, pricePaise: price, mrpPaise: p.mrp_paise, unitMilli: p.sale_unit_milli, unitLabel: p.sale_unit_label, availableMilli: orders });
  }
  return out;
}

/** Pending approvals this user can decide ("inbox") or has raised ("mine"). */
export function listApprovals(ctx: Ctx, user: AuthUser, scope: "inbox" | "mine"): (ApprovalView & { requestedByName: string })[] {
  const rows = ctx.db.prepare("SELECT r.id, u.full_name n FROM approval_request r JOIN user u ON u.id = r.requested_by ORDER BY r.rowid DESC LIMIT 200").all() as { id: string; n: string }[];
  const out: (ApprovalView & { requestedByName: string })[] = [];
  for (const r of rows) {
    const a = getApproval(ctx, r.id);
    if (scope === "mine") { if (a.requestedBy === user.id) out.push({ ...a, requestedByName: r.n }); continue; }
    const perm = APPROVAL_ACTIONS[a.actionType];
    const alreadyDecided = a.decisions.some((d) => d.decidedBy === user.id);
    if (a.status === "pending" && perm && user.permissions.has(perm) && (a.requestedBy !== user.id || ONE_PERSON_ACTIONS.includes(a.actionType)) && !alreadyDecided) out.push({ ...a, requestedByName: r.n });
  }
  return out;
}

const ist = (iso: string) => new Date(Date.parse(iso) + 330 * 60_000).getUTCHours();

function hourly(ctx: Ctx, date: string) {
  const { start, end } = businessDayRange(date);
  const rows = ctx.db.prepare("SELECT sold_at, total_paise FROM v_sale_status WHERE status = 'completed' AND sold_at >= ? AND sold_at < ?").all(start, end) as { sold_at: string; total_paise: number }[];
  const m = new Map<number, number>();
  for (const r of rows) { const h = ist(r.sold_at); const k = h < 4 ? h + 24 : h; m.set(k, (m.get(k) ?? 0) + r.total_paise); }
  return m;
}

/** Partner dashboard figures, all taken from the same ledgers as the reports (nothing invented). */
export function dashboard(ctx: Ctx, user: AuthUser, date = businessDay(ctx.now())) {
  if (!user.permissions.has("reports.business")) throw new AppError("forbidden", 403, "You do not have permission for this");
  const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - 1);
  const prevDate = d.toISOString().slice(0, 10);
  const sales = dailySales(ctx, date);
  const prev = dailySales(ctx, prevDate);
  const today = hourly(ctx, date), before = hourly(ctx, prevDate);
  const keys = [...new Set([...today.keys(), ...before.keys()])].sort((a, b) => a - b);
  const byHour = keys.length === 0 ? [] : Array.from({ length: keys[keys.length - 1]! - keys[0]! + 1 }, (_, i) => keys[0]! + i).map((k) => ({
    hour: `${String(k % 24).padStart(2, "0")}:00`, salesPaise: today.get(k) ?? 0, previousPaise: before.get(k) ?? 0,
  }));
  const sid = openShiftId(ctx);
  const shift = sid ? shiftSummary(ctx, sid) : null;
  const recon = upiReconciliation(ctx, date);
  const pendingApprovals = (ctx.db.prepare("SELECT id FROM approval_request").all() as { id: string }[]).filter((r) => getApproval(ctx, r.id).status === "pending").length;
  const openVariances = (ctx.db.prepare("SELECT COUNT(*) c FROM v_variance_report WHERE status <> 'adjusted'").get() as { c: number }).c;
  const outward = ctx.db.prepare("SELECT COALESCE(SUM(-cost_delta_paise),0) c FROM stock_ledger WHERE ts >= ? AND ts < ? AND movement_type NOT IN ('grn_in','production_in','adjustment_in','sale_out','recipe_consumption')").get(...Object.values(businessDayRange(date))) as { c: number };
  const alerts = stockAlerts(ctx);
  return {
    date, sales, previousNetPaise: prev.netPaise, avgBillPaise: sales.billCount ? Math.round(sales.netPaise / sales.billCount) : 0, byHour,
    shift, upi: { matchedPaise: recon.matchedPaise, unsettledPaise: recon.unsettledPaise, mismatches: recon.mismatches, unknown: recon.unknownSettlements.length },
    pendingApprovals, openVariances, outwardCostPaise: outward.c, alerts: alerts.slice(0, 8), alertCount: alerts.length,
  };
}
