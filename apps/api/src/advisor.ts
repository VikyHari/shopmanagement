import { audit } from "./audit.js";
import type { AuthUser } from "./auth.js";
import { getBillingConfig } from "./billing.js";
import { currentPrice, recipeCost } from "./catalog.js";
import { AppError, type Ctx, businessDay, businessDayRange, newId } from "./core.js";
import { prorate } from "./inventory.js";
import { expenseReport, itemSales, wastageAndFreeIssues } from "./reports.js";

/**
 * Business advisor: suggests prices from real costs, watches the numbers against targets, and says what to do.
 * Targets start from common food-business rules of thumb. They are GUIDELINES, not laws: the owners confirm or change them
 * (each change is kept with a reason). Nothing here changes a price or a record by itself.
 */
export interface TargetDef { key: string; label: string; defaultValue: number; unit: "bp" | "paise" | "days" | "flag"; guideline: string; higherIsBetter?: boolean }

export const TARGETS: TargetDef[] = [
  { key: "food_cost_bp", label: "Food cost (ingredients) as % of sales", defaultValue: 3000, unit: "bp", guideline: "Restaurants commonly aim for about 28% to 35%. Quick-service items with cheap ingredients can run lower; chicken-heavy items run higher." },
  { key: "wastage_bp", label: "Waste, spoilage and free issues as % of sales", defaultValue: 300, unit: "bp", guideline: "Well-run kitchens keep waste to a few percent of sales. Above about 5% is a leak to fix." },
  { key: "labour_bp", label: "Labour (salaries and wages) as % of sales", defaultValue: 3000, unit: "bp", guideline: "Often 25% to 35% of sales for a small outlet." },
  { key: "prime_bp", label: "Prime cost (food + labour) as % of sales", defaultValue: 6000, unit: "bp", guideline: "A common ceiling is 60% to 65%. If prime cost is higher, there is little left for rent and profit." },
  { key: "rent_bp", label: "Rent as % of sales", defaultValue: 1000, unit: "bp", guideline: "About 8% to 12% of sales is the usual comfort zone." },
  { key: "profit_bp", label: "Operating profit as % of sales", defaultValue: 1000, unit: "bp", guideline: "Small food outlets often earn about 5% to 15% before owners' drawings. Treat 10% as a healthy goal.", higherIsBetter: true },
  { key: "discount_bp", label: "Discounts as % of gross sales", defaultValue: 500, unit: "bp", guideline: "Discounts that exceed about 5% usually mean prices are set too high or too loosely controlled." },
  { key: "cancel_bp", label: "Cancelled bills as % of bills", defaultValue: 200, unit: "bp", guideline: "A high cancel rate can mean order mistakes or theft; investigate above about 2%." },
  { key: "gate_opening", label: "Stop food sales until every opening check is passed (1 = yes, 0 = no)", defaultValue: 0, unit: "flag", guideline: "Off until the owners decide. When on, the server refuses prepared and perishable sales until each opening check has been recorded as passed today. Unsafe temperatures and failed critical checks always stop food sales, whatever this is set to." },
  { key: "grn_temp_required", label: "Require the arrival temperature for chilled and frozen goods when receiving (1 = yes, 0 = no)", defaultValue: 0, unit: "flag", guideline: "Off until the owners decide. When on, a delivery line for an item stored in the chiller or freezer cannot be saved without a reading. A reading outside the safe range, or a failed condition check, puts the accepted stock on hold until another owner inspects it." },
  { key: "price_step_paise", label: "Round suggested prices up to the next", defaultValue: 500, unit: "paise", guideline: "Whole-rupee prices ending in 0 or 5 are easy to pay and easy to bill." },
  { key: "lead_days", label: "Days a supplier takes to deliver", defaultValue: 2, unit: "days", guideline: "Used to suggest minimum stock: daily use x (delivery days + 1 safety day)." },
];

export const EXPENSE_CLASSES = ["labour", "rent", "utilities", "marketing", "packaging", "maintenance", "admin_licences", "other"] as const;
export type ExpenseClass = (typeof EXPENSE_CLASSES)[number];

/** Only a SUGGESTION shown to the owners (never used for a figure until they confirm the class). */
const SUGGEST: [RegExp, ExpenseClass][] = [
  [/salar|wage|staff|labou?r|payroll|bonus/i, "labour"], [/rent|lease/i, "rent"], [/electric|power|water|gas|lpg|cylinder|internet|phone/i, "utilities"],
  [/advert|market|promo|offer|flex|banner|social/i, "marketing"], [/packag|box|cover|bag|container|foil|carry/i, "packaging"], [/repair|maintenance|service|clean|pest/i, "maintenance"],
  [/licen[cs]e|fssai|gst|tax|registration|insurance|accounting|audit/i, "admin_licences"],
];
export const suggestClass = (category: string): ExpenseClass | null => SUGGEST.find(([re]) => re.test(category))?.[1] ?? null;

const rows = <T>(ctx: Ctx, sql: string, ...a: (string | number)[]) => ctx.db.prepare(sql).all(...a) as T[];
const row = <T>(ctx: Ctx, sql: string, ...a: (string | number)[]) => ctx.db.prepare(sql).get(...a) as T | undefined;

export function getTargets(ctx: Ctx) {
  return TARGETS.map((t) => {
    const r = row<{ value: number; set_at: string; reason: string; n: string }>(ctx,
      "SELECT t.value, t.set_at, t.reason, u.full_name n FROM business_target t JOIN user u ON u.id = t.set_by WHERE t.key = ? ORDER BY t.rowid DESC LIMIT 1", t.key);
    return { ...t, value: r?.value ?? t.defaultValue, isDefault: !r, setBy: r?.n ?? null, setAt: r?.set_at ?? null, reason: r?.reason ?? null };
  });
}
const targetOf = (ctx: Ctx) => { const m = new Map(getTargets(ctx).map((t) => [t.key, t.value])); return (k: string) => m.get(k)!; };

export function setTarget(ctx: Ctx, actor: AuthUser, key: string, value: number, reason: string): void {
  if (!actor.permissions.has("billing.config")) throw new AppError("forbidden", 403, "You do not have permission for this");
  const def = TARGETS.find((t) => t.key === key);
  if (!def) throw new AppError("bad_target", 400, "Unknown target");
  if (!Number.isInteger(value) || value < 0 || (def.unit === "bp" && value > 10000) || (def.unit === "flag" && value > 1)) throw new AppError("bad_target", 400, "Enter a valid value for this target");
  if (def.key === "price_step_paise" && value < 100) throw new AppError("bad_target", 400, "The price step must be at least one rupee");
  if (!reason.trim()) throw new AppError("reason_required", 400, "A reason is required");
  const id = newId();
  ctx.db.prepare("INSERT INTO business_target (id, key, value, set_by, set_at, reason) VALUES (?,?,?,?,?,?)").run(id, key, value, actor.id, ctx.now(), reason.trim());
  audit(ctx, { userId: actor.id, action: "advisor.target.set", entityType: "business_target", entityId: id, newValue: { key, value }, reason: reason.trim() });
}

export function expenseClasses(ctx: Ctx) {
  const cats = rows<{ category: string }>(ctx, "SELECT DISTINCT category FROM expense ORDER BY category");
  const known = new Map(rows<{ category: string; class: ExpenseClass }>(ctx, "SELECT category, class FROM expense_class ORDER BY rowid").map((r) => [r.category.toLowerCase(), r.class]));
  return cats.map((c) => ({ category: c.category, class: known.get(c.category.toLowerCase()) ?? null, suggested: suggestClass(c.category) }));
}

export function setExpenseClass(ctx: Ctx, actor: AuthUser, category: string, cls: string): void {
  if (!actor.permissions.has("billing.config")) throw new AppError("forbidden", 403, "You do not have permission for this");
  if (!(EXPENSE_CLASSES as readonly string[]).includes(cls)) throw new AppError("bad_class", 400, "Unknown expense class");
  if (!row(ctx, "SELECT 1 FROM expense WHERE category = ? COLLATE NOCASE LIMIT 1", category)) throw new AppError("not_found", 404, "No expense has that category");
  const id = newId();
  ctx.db.prepare("INSERT INTO expense_class (id, category, class, set_by, set_at) VALUES (?,?,?,?,?)").run(id, category, cls, actor.id, ctx.now());
  audit(ctx, { userId: actor.id, action: "advisor.expense_class.set", entityType: "expense_class", entityId: id, newValue: { category, class: cls } });
}

/* ------------------------------------------------------------------ pricing */

export type PriceStatus = "cost_unknown" | "loss" | "high_cost" | "ok";
export type MenuClass = "star" | "plowhorse" | "puzzle" | "dog" | "not_enough_data";

const roundUp = (v: number, step: number) => Math.ceil(v / step) * step;

const ITEM_ADVICE: Record<MenuClass, string> = {
  star: "Popular and profitable. Keep the quality and portion steady, put it first on the menu and promote it.",
  plowhorse: "Sells a lot but earns little per order. Raise the price a little, trim the portion or cost, or pair it with a high-margin add-on.",
  puzzle: "Earns well but sells slowly. Promote it, give it a better position or name, or offer it as a combo.",
  dog: "Sells slowly and earns little. Rework it, reprice it, or remove it so it stops tying up stock and attention.",
  not_enough_data: "Not enough sales yet to judge popularity. Needs more bills.",
};

/**
 * For every item the counter sells: what it costs to make, what share of the price that is, the price that would hit the food-cost target,
 * and (once there are enough sales) whether it is a Star, Plowhorse, Puzzle or Dog. Costs come from the latest received stock; an item whose
 * cost is not known says so instead of guessing.
 */
export function pricingAdvice(ctx: Ctx, from: string, to: string) {
  const t = targetOf(ctx);
  const gst = getBillingConfig(ctx);
  const target = t("food_cost_bp"), step = t("price_step_paise");
  const sold = new Map(itemSales(ctx, from, to).items.map((i) => [i.productId, i]));
  const prods = rows<{ id: string; name: string; line: string; uom: string; unit: number; label: string | null }>(ctx,
    "SELECT id, name, product_line line, base_uom uom, sale_unit_milli unit, sale_unit_label label FROM product WHERE active = 1 AND product_line IN ('prepared','packaged') ORDER BY name");

  const items = prods.map((p) => {
    const price = currentPrice(ctx, p.id);
    let costPaise: number | null = null;
    let why = "";
    if (p.line === "prepared") {
      try {
        const rc = recipeCost(ctx, p.id);
        if (rc.costKnown) costPaise = prorate(rc.totalCostPaise, p.unit, 1000);
        else why = `Missing cost for: ${rc.missingCostFor.join(", ")}. Receive that stock first.`;
      } catch { why = "No recipe yet. Add the recipe so the cost can be worked out."; }
    } else {
      const b = row<{ c: number; q: number }>(ctx, "SELECT received_cost_paise c, received_qty_milli q FROM batch WHERE product_id = ? ORDER BY rowid DESC LIMIT 1", p.id);
      if (b) costPaise = prorate(prorate(b.c, 1000, b.q), p.unit, 1000); else why = "No stock received yet, so the cost is unknown.";
    }
    const netPrice = price === null ? null : gst.gstMode === "inclusive" ? prorate(price, 10000, 10000 + gst.gstRateBp) : price;
    let status: PriceStatus = "cost_unknown";
    let foodCostBp: number | null = null, marginPaise: number | null = null, suggestedNet: number | null = null, suggestedMenu: number | null = null, advice = why;
    if (costPaise !== null && netPrice !== null) {
      foodCostBp = netPrice > 0 ? Math.round((costPaise * 10000) / netPrice) : 99999;
      marginPaise = netPrice - costPaise;
      suggestedNet = Math.ceil((costPaise * 10000) / target);
      const menu = gst.gstMode === "inclusive" ? Math.ceil((suggestedNet * (10000 + gst.gstRateBp)) / 10000) : suggestedNet;
      suggestedMenu = roundUp(menu, step);
      if (marginPaise <= 0) { status = "loss"; advice = `Each order loses money. The ingredients alone cost more than you earn. Price at about ${suggestedMenu / 100} to reach your food-cost target.`; }
      else if (foodCostBp > target) { status = "high_cost"; advice = `Ingredients take ${(foodCostBp / 100).toFixed(1)}% of the price, above your ${(target / 100).toFixed(0)}% target. A price of about ${suggestedMenu / 100} would reach the target, or reduce the portion or cost.`; }
      else { status = "ok"; advice = `Food cost ${(foodCostBp / 100).toFixed(1)}% is within your ${(target / 100).toFixed(0)}% target. Keep supplier prices under watch.`; }
    } else if (price === null && costPaise !== null) { advice = "No selling price set yet. Set one using the suggestion."; suggestedMenu = roundUp(gst.gstMode === "inclusive" ? Math.ceil((Math.ceil((costPaise * 10000) / target) * (10000 + gst.gstRateBp)) / 10000) : Math.ceil((costPaise * 10000) / target), step); }
    const s = sold.get(p.id);
    const orders = s ? Math.round(s.qtyMilli / 1000) : 0;
    return { productId: p.id, name: p.name, line: p.line, soldAs: p.label ?? (p.uom === "pcs" ? "1 pc" : `1 ${p.uom}`), pricePaise: price, netPricePaise: netPrice, costPaise, foodCostBp, marginPaise,
      status, suggestedNetPaise: suggestedNet, suggestedPricePaise: suggestedMenu, orders, revenuePaise: s?.revenueGrossPaise ?? 0, actualMarginPaise: s?.marginPaise ?? 0,
      extraProfitIfRepricedPaise: status === "loss" || status === "high_cost" ? Math.max(0, ((suggestedNet ?? 0) - (netPrice ?? 0)) * orders) : 0,
      menuClass: "not_enough_data" as MenuClass, advice };
  });

  // menu engineering: popularity vs profit per order, among items with a known cost and some sales
  const rated = items.filter((i) => i.marginPaise !== null && i.orders > 0);
  const totalOrders = rated.reduce((a, i) => a + i.orders, 0);
  const enough = rated.length >= 3 && totalOrders >= 20;
  if (enough) {
    const avgMargin = rated.reduce((a, i) => a + i.marginPaise! * i.orders, 0) / totalOrders;
    const popCut = 0.7 / rated.length;
    for (const i of rated) {
      const popular = i.orders / totalOrders >= popCut, profitable = i.marginPaise! >= avgMargin;
      i.menuClass = popular && profitable ? "star" : popular ? "plowhorse" : profitable ? "puzzle" : "dog";
      if (i.status === "ok" || i.status === "high_cost") i.advice += " " + ITEM_ADVICE[i.menuClass];
    }
  }
  return {
    from, to, targetFoodCostBp: target, priceStep: step, gst: { mode: gst.gstMode, rateBp: gst.gstRateBp }, menuEngineeringReady: enough,
    note: "Costs use the most recent received stock plus the recipe's expected wastage. Packaging, labour and rent are not in the item cost: see the scorecard. A higher price can reduce how many people buy: change one item at a time and watch the sales.",
    classLegend: ITEM_ADVICE, items,
    totals: { priceProblems: items.filter((i) => i.status === "loss" || i.status === "high_cost").length, costUnknown: items.filter((i) => i.status === "cost_unknown").length,
      extraProfitIfRepricedPaise: items.reduce((a, i) => a + i.extraProfitIfRepricedPaise, 0) },
  };
}

/* ------------------------------------------------------------------ supplier prices */

/** Ingredient and packaged-item prices from your suppliers: is the latest delivery dearer than before, and which dishes does that hit? */
export function costWatch(ctx: Ctx) {
  const prods = rows<{ id: string; name: string }>(ctx, "SELECT id, name FROM product WHERE product_line IN ('input','packaged') AND active = 1 ORDER BY name");
  const out = prods.flatMap((p) => {
    const b = rows<{ c: number; q: number; at: string }>(ctx, "SELECT received_cost_paise c, received_qty_milli q, received_at at FROM batch WHERE product_id = ? ORDER BY rowid DESC LIMIT 6", p.id).map((x) => ({ unit: prorate(x.c, 1000, x.q), at: x.at }));
    if (b.length < 2) return [];
    const latest = b[0]!.unit, prev = b[1]!.unit;
    const earlier = b.slice(1), avg = Math.round(earlier.reduce((a, x) => a + x.unit, 0) / earlier.length);
    const changeBp = prev > 0 ? Math.round(((latest - prev) * 10000) / prev) : 0;
    const dishes = rows<{ name: string }>(ctx,
      `SELECT DISTINCT pr.name FROM recipe_line l JOIN recipe_version v ON v.id = l.version_id JOIN recipe r ON r.id = v.recipe_id JOIN product pr ON pr.id = r.product_id
       WHERE l.input_product_id = ? AND v.version = (SELECT MAX(version) FROM recipe_version WHERE recipe_id = r.id) AND pr.active = 1`, p.id).map((d) => d.name);
    return [{ productId: p.id, name: p.name, latestUnitPaise: latest, previousUnitPaise: prev, averageEarlierUnitPaise: avg, changeBp, lastReceivedAt: b[0]!.at, affectsDishes: dishes,
      status: changeBp >= 500 ? "up" : changeBp <= -500 ? "down" : "steady",
      advice: changeBp >= 500 ? `Cost rose ${(changeBp / 100).toFixed(1)}% since the last delivery. Ask the supplier why, compare another supplier, and re-check the price of ${dishes.length ? dishes.join(", ") : "dishes using it"}.` : changeBp <= -500 ? "Cost fell. Good time to buy a little more if it keeps." : "Steady." }];
  });
  return { note: "Unit cost is per kg, litre or piece as bought. A 5% change or more is flagged.", items: out.sort((a, b) => b.changeBp - a.changeBp) };
}

/* ------------------------------------------------------------------ stock planning */

/** How fast each stocked item is used, how many days it will last, and a suggested minimum. Also warns about stock that will expire before it can be used. */
export function stockPlanning(ctx: Ctx) {
  const t = targetOf(ctx);
  const lead = t("lead_days");
  const today = businessDay(ctx.now());
  const since = new Date(Date.parse(ctx.now()) - 14 * 86_400_000).toISOString();
  const prods = rows<{ id: string; name: string; line: string; uom: string; min: number; bal: number }>(ctx,
    "SELECT b.product_id id, b.name, b.product_line line, b.base_uom uom, b.min_stock_milli min, b.balance_milli bal FROM v_stock_balance b JOIN product p ON p.id = b.product_id WHERE p.active = 1 AND b.product_line IN ('input','packaged') ORDER BY b.name");
  const items = prods.map((p) => {
    const used = row<{ u: number | null; first: string | null }>(ctx,
      "SELECT -SUM(qty_delta_milli) u, MIN(ts) first FROM stock_ledger WHERE product_id = ? AND qty_delta_milli < 0 AND movement_type <> 'supplier_return' AND ts >= ?", p.id, since);
    const everFirst = row<{ f: string | null }>(ctx, "SELECT MIN(ts) f FROM stock_ledger WHERE product_id = ?", p.id)?.f ?? null;
    const windowDays = everFirst ? Math.max(1, Math.min(14, Math.ceil((Date.parse(ctx.now()) - Date.parse(everFirst)) / 86_400_000))) : 14;
    const daily = used?.u ? Math.round(used.u / windowDays) : 0;
    const cover = daily > 0 ? Math.round((p.bal / daily) * 10) / 10 : null;
    const suggestedMin = daily > 0 ? Math.ceil(daily * (lead + 1)) : null;
    const nearest = row<{ d: string; rem: number }>(ctx, "SELECT expiry_date d, remaining_milli rem FROM v_batch_balance WHERE product_id = ? AND remaining_milli > 0 AND expiry_date IS NOT NULL ORDER BY expiry_date LIMIT 1", p.id);
    let atRisk = 0;
    if (nearest && daily > 0) {
      const days = Math.max(0, Math.floor((Date.parse(`${nearest.d}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000));
      atRisk = Math.max(0, nearest.rem - daily * days);
    }
    let status: "out" | "reorder" | "ok" | "no_usage" | "expiry_risk" = "ok";
    let advice = "Enough for now.";
    if (p.bal <= 0) { status = "out"; advice = "Out of stock. Order now: sales of dishes using it will be blocked."; }
    else if (daily === 0) { status = "no_usage"; advice = "Not used in the last 14 days. Do not buy more; check whether it is still needed."; }
    else if (cover !== null && cover <= lead) { status = "reorder"; advice = `Lasts about ${cover} day(s) and a delivery takes ${lead}. Order now.`; }
    else if (atRisk > 0) { status = "expiry_risk"; advice = `About ${Math.round(atRisk / 10) / 100} ${p.uom === "pcs" ? "pcs" : p.uom === "g" ? "kg" : "L"} may expire before it is used. Use it first, run an offer, or buy less next time.`; }
    return { productId: p.id, name: p.name, uom: p.uom, onHandMilli: p.bal, usedPerDayMilli: daily, daysOfCover: cover, minimumMilli: p.min, suggestedMinimumMilli: suggestedMin,
      minimumLooksWrong: suggestedMin !== null && (p.min === 0 || p.min < suggestedMin * 0.5 || p.min > suggestedMin * 3), nearestExpiry: nearest?.d ?? null, atRiskMilli: atRisk, status, advice };
  });
  return { leadDays: lead, note: "Daily use is the average of the last 14 days (or since the first stock movement). Suggested minimum = daily use x (delivery days + 1 safety day). Set the minimum in Menu and billing.", items };
}

/* ------------------------------------------------------------------ scorecard */

export type Status = "ok" | "warn" | "bad" | "unknown";
export interface Kpi { key: string; label: string; valueBp: number | null; valueText: string; targetText: string; status: Status; why: string; action: string }

const pc = (bp: number) => `${(bp / 100).toFixed(1)}%`;
const ratio = (a: number, b: number) => (b <= 0 ? null : Math.round((a * 10000) / b));

/** The numbers that decide whether a food business survives, against the targets, with what to do when one is off. */
export function scorecard(ctx: Ctx, from: string, to: string) {
  const t = targetOf(ctx);
  const { start, end } = { start: businessDayRange(from).start, end: businessDayRange(to).end };
  const s = row<{ bills: number; gross: number; disc: number; net: number; tax: number }>(ctx,
    "SELECT COUNT(*) bills, COALESCE(SUM(subtotal_paise),0) gross, COALESCE(SUM(discount_paise),0) disc, COALESCE(SUM(total_paise),0) net, COALESCE(SUM(tax_paise),0) tax FROM v_sale_status WHERE status = 'completed' AND sold_at >= ? AND sold_at < ?", start, end)!;
  const cogs = row<{ c: number }>(ctx, "SELECT COALESCE(SUM(c.cogs_paise),0) c FROM v_sale_cogs c JOIN v_sale_status x ON x.id = c.sale_id WHERE x.status = 'completed' AND x.sold_at >= ? AND x.sold_at < ?", start, end)!.c;
  const voided = row<{ n: number }>(ctx, "SELECT COUNT(*) n FROM v_sale_status WHERE status = 'voided' AND sold_at >= ? AND sold_at < ?", start, end)!.n;
  const waste = wastageAndFreeIssues(ctx, from, to).totalCostPaise;
  const exp = expenseReport(ctx, from, to);
  const classes = new Map(expenseClasses(ctx).map((c) => [c.category.toLowerCase(), c.class]));
  const unclassified = Object.entries(exp.byCategory).filter(([c]) => !classes.get(c.toLowerCase()));
  const byClass: Record<string, number> = {};
  for (const [c, v] of Object.entries(exp.byCategory)) { const k = classes.get(c.toLowerCase()); if (k) byClass[k] = (byClass[k] ?? 0) + v; }
  const days = Math.max(1, Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1);
  const sales = s.net, enough = s.bills >= 10;
  const unk = (key: string, label: string, targetText: string, why: string, action: string, valueText = "Not enough data yet"): Kpi => ({ key, label, valueBp: null, valueText, targetText, status: "unknown", why, action });
  const judge = (v: number, goal: number, higherIsBetter = false): Status => (higherIsBetter ? (v >= goal ? "ok" : v >= goal * 0.6 ? "warn" : "bad") : (v <= goal ? "ok" : v <= goal * 1.15 ? "warn" : "bad"));
  const kpis: Kpi[] = [];
  const need = "Needs at least 10 bills in the period.";

  const fc = enough ? ratio(cogs, sales) : null;
  kpis.push(fc === null ? unk("food_cost", "Food cost", `${pc(t("food_cost_bp"))} or less`, "Ingredient cost eaten by the food you sold, as a share of sales. The biggest lever on profit.", need)
    : { key: "food_cost", label: "Food cost", valueBp: fc, valueText: pc(fc), targetText: `${pc(t("food_cost_bp"))} or less`, status: judge(fc, t("food_cost_bp")), why: "Ingredient cost of what you sold, as a share of sales. The biggest lever on profit.", action: "Check the Pricing tab: raise prices of high-cost items, trim portions, and compare supplier prices." });

  const gm = enough ? ratio(sales - cogs, sales) : null;
  kpis.push(gm === null ? unk("gross_margin", "Gross margin", "Higher is better", "What is left of each rupee after ingredients.", need)
    : { key: "gross_margin", label: "Gross margin", valueBp: gm, valueText: pc(gm), targetText: `${pc(10000 - t("food_cost_bp"))} or more`, status: judge(gm, 10000 - t("food_cost_bp"), true), why: "What is left of each rupee after ingredients. It must pay for staff, rent, power and profit.", action: "Improve with better prices and less waste, not by cutting quality." });

  const wp = enough ? ratio(waste, sales) : null;
  kpis.push(wp === null ? unk("wastage", "Waste and free issues", `${pc(t("wastage_bp"))} or less`, "Stock thrown away, spoiled, eaten by staff or given free.", need)
    : { key: "wastage", label: "Waste and free issues", valueBp: wp, valueText: pc(wp), targetText: `${pc(t("wastage_bp"))} or less`, status: judge(wp, t("wastage_bp")), why: "Stock thrown away, spoiled, eaten by staff or given free. It is money you paid for and never earned.", action: "Look at the reasons in Analysis > Inventory. Cook in smaller batches, use oldest stock first (FIFO), and cut over-ordering." });

  const dp = enough ? ratio(s.disc, s.gross) : null;
  kpis.push(dp === null ? unk("discounts", "Discounts", `${pc(t("discount_bp"))} or less`, "Discounts reduce profit one-for-one.", need)
    : { key: "discounts", label: "Discounts", valueBp: dp, valueText: pc(dp), targetText: `${pc(t("discount_bp"))} or less`, status: judge(dp, t("discount_bp")), why: "Every discount comes straight off profit. Frequent discounts train customers to wait for them.", action: "Keep discounts for a reason (a campaign or a complaint), approved by another owner, and review who gives them." });

  const cb = s.bills + voided > 0 && enough ? ratio(voided, s.bills + voided) : null;
  kpis.push(cb === null ? unk("cancelled", "Cancelled bills", `${pc(t("cancel_bp"))} or less`, "Cancelled bills can hide mistakes or theft.", need)
    : { key: "cancelled", label: "Cancelled bills", valueBp: cb, valueText: pc(cb), targetText: `${pc(t("cancel_bp"))} or less`, status: judge(cb, t("cancel_bp")), why: "Cancelled bills can hide order mistakes or theft.", action: "Check who cancels and why (Reports > Discounts and cancelled bills). Retrain on taking orders." });

  const classNote = unclassified.length ? `${unclassified.length} expense categor${unclassified.length === 1 ? "y is" : "ies are"} not classified yet (${unclassified.slice(0, 3).map(([c]) => c).join(", ")}). Classify them in the Setup tab.` : "";
  const cost = (key: string, label: string, goalKey: string, cls: ExpenseClass, why: string, action: string): Kpi => {
    if (!enough) return unk(key, label, `${pc(t(goalKey))} or less`, why, need);
    if (unclassified.length > 0 && !byClass[cls]) return unk(key, label, `${pc(t(goalKey))} or less`, why, classNote || action, "Classify expenses first");
    const v = ratio(byClass[cls] ?? 0, sales)!;
    return { key, label, valueBp: v, valueText: pc(v), targetText: `${pc(t(goalKey))} or less`, status: judge(v, t(goalKey)), why, action };
  };
  const labour = cost("labour", "Labour", "labour_bp", "labour", "Salaries and wages as a share of sales. Too high means too many paid hours for the sales.", "Match the number of staff to the busy hours (Analysis > POS shows the busy hours). Train for speed.");
  const rent = cost("rent", "Rent", "rent_bp", "rent", "Rent as a share of sales. A fixed cost: it only falls when sales rise.", "Raise sales (menu, delivery, timing) or renegotiate. Do not sign a rent you cannot cover at your lowest-sales month.");
  kpis.push(labour, rent);

  const prime = labour.valueBp !== null && fc !== null ? fc + labour.valueBp : null;
  kpis.push(prime === null ? unk("prime_cost", "Prime cost (food + labour)", `${pc(t("prime_bp"))} or less`, "The two biggest costs together. The best single health check of a food business.", "Needs food cost and classified labour expenses.", labour.valueBp === null ? "Classify labour expenses first" : "Not enough data yet")
    : { key: "prime_cost", label: "Prime cost (food + labour)", valueBp: prime, valueText: pc(prime), targetText: `${pc(t("prime_bp"))} or less`, status: judge(prime, t("prime_bp")), why: "The two biggest costs together. The best single health check of a food business.", action: "If high, fix food cost first (price, portions, waste), then staffing." });

  const opex = Object.values(byClass).reduce((a, v) => a + v, 0);
  const profitBp = enough && unclassified.length === 0 && exp.totalPaise > 0 ? ratio(sales - cogs - exp.totalPaise, sales) : null;
  kpis.push(profitBp === null ? unk("profit", "Operating profit (estimate)", `${pc(t("profit_bp"))} or more`, "What the business keeps after ingredients and all recorded expenses, before owners' drawings.", classNote || "Needs sales and recorded expenses for the period.", "Needs complete expenses")
    : { key: "profit", label: "Operating profit (estimate)", valueBp: profitBp, valueText: pc(profitBp), targetText: `${pc(t("profit_bp"))} or more`, status: judge(profitBp, t("profit_bp"), true), why: "What the business keeps after ingredients and all recorded expenses, before owners' drawings. It is only as complete as the expenses you record.", action: "Record every expense. If profit is thin, raise prices on loss-making items first." });

  // break-even: sales per day needed to cover the recorded running costs at today's gross margin
  const gmRatio = enough && sales > 0 ? (sales - cogs) / sales : null;
  const breakEvenPerDay = gmRatio && gmRatio > 0 && exp.totalPaise > 0 && unclassified.length === 0 ? Math.round(exp.totalPaise / days / gmRatio) : null;
  const avgPerDay = Math.round(sales / days);
  return {
    from, to, days, bills: s.bills, netSalesPaise: sales, cogsPaise: cogs, wastePaise: waste, expensesPaise: exp.totalPaise,
    avgBillPaise: s.bills ? Math.round(sales / s.bills) : 0, avgSalesPerDayPaise: avgPerDay, breakEvenSalesPerDayPaise: breakEvenPerDay,
    breakEvenNote: breakEvenPerDay === null ? "Break-even needs enough sales and all expense categories classified." : avgPerDay >= breakEvenPerDay ? "You are selling above break-even per day on average." : "You are selling below break-even per day on average: each day costs more than it earns.",
    unclassifiedExpenses: unclassified.map(([category, paise]) => ({ category, paise })), expenseByClass: byClass, operatingCostsPaise: opex, kpis,
    attention: kpis.filter((k) => k.status === "bad" || k.status === "warn").length,
  };
}
