import { pendingDispositions } from "./voiddisposition.js";
import { backupStatus } from "./autobackup.js";
import { verifyChain } from "./audit.js";
import { AppError, type Ctx, businessDay, businessDayRange } from "./core.js";
import { posSessionReport } from "./possession.js";
import { stockAlerts } from "./inventory.js";
import { expenseReport, itemSales, listPurchaseOrders, purchaseRegister, stockValuation, userActivity, wastageAndFreeIssues } from "./reports.js";
import { supplierBalances } from "./supplierpay.js";
import { upiReconciliation } from "./upi.js";
import { posCatalog } from "./views.js";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const addDays = (d: string, n: number) => { const t = new Date(`${d}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;

type Row = Record<string, number | string | null>;
export interface Flag { key: string; label: string; severity: "ok" | "warn" | "bad"; count: number; detail: string }

/**
 * One page that reads every part of the business for a date range: sales, POS, inventory by storage type, purchasing and
 * suppliers, cash and owners' money, and a list of control checks. Everything is read from the same ledgers as the reports;
 * a check that finds nothing says so ("ok"), so a missing section can never be mistaken for a clean one.
 */
export function analysis(ctx: Ctx, from: string, to: string) {
  if (!DATE.test(from) || !DATE.test(to) || from > to) throw new AppError("bad_date", 400, "from and to must be YYYY-MM-DD dates, from <= to");
  const days = daysBetween(from, to);
  if (days > 366) throw new AppError("bad_range", 400, "Choose a period of up to one year");
  const prevTo = addDays(from, -1), prevFrom = addDays(prevTo, -(days - 1));
  const { start, end } = { start: businessDayRange(from).start, end: businessDayRange(to).end };
  const all = (sql: string, ...a: (string | number)[]) => ctx.db.prepare(sql).all(...a) as Row[];
  const one = (sql: string, ...a: (string | number)[]) => ctx.db.prepare(sql).get(...a) as Row;
  const today = businessDay(ctx.now());

  // ---------------- sales ----------------
  const salesTotals = (f: string, t: string) => {
    const r = one("SELECT COUNT(*) bills, COALESCE(SUM(subtotal_paise),0) gross, COALESCE(SUM(discount_paise),0) discount, COALESCE(SUM(total_paise),0) net, COALESCE(SUM(tax_paise),0) tax FROM v_sale_status WHERE status = 'completed' AND business_day BETWEEN ? AND ?", f, t);
    const cogs = one("SELECT COALESCE(SUM(c.cogs_paise),0) c FROM v_sale_cogs c JOIN v_sale_status s ON s.id = c.sale_id WHERE s.status = 'completed' AND s.business_day BETWEEN ? AND ?", f, t).c as number;
    const items = one("SELECT COALESCE(SUM(1),0) n FROM sale_line l JOIN v_sale_status s ON s.id = l.sale_id WHERE s.status = 'completed' AND s.business_day BETWEEN ? AND ?", f, t).n as number;
    const bills = r.bills as number, net = r.net as number;
    return { bills, grossPaise: r.gross as number, discountPaise: r.discount as number, netPaise: net, taxPaise: r.tax as number, cogsPaise: cogs, marginPaise: net - cogs, avgBillPaise: bills ? Math.round(net / bills) : 0, itemsPerBill: bills ? Math.round((items / bills) * 10) / 10 : 0 };
  };
  const totals = salesTotals(from, to);
  const previous = salesTotals(prevFrom, prevTo);
  const byDay = all(
    `SELECT s.business_day day, COUNT(*) bills, SUM(s.total_paise) net, COALESCE(SUM((SELECT c.cogs_paise FROM v_sale_cogs c WHERE c.sale_id = s.id)),0) cogs
     FROM v_sale_status s WHERE s.status = 'completed' AND s.business_day BETWEEN ? AND ? GROUP BY s.business_day ORDER BY s.business_day`, from, to,
  ).map((r) => ({ day: r.day as string, bills: r.bills as number, netPaise: r.net as number, marginPaise: (r.net as number) - (r.cogs as number) }));
  const hourMap = new Map<number, { bills: number; netPaise: number }>();
  for (const r of all("SELECT sold_at, total_paise FROM v_sale_status WHERE status = 'completed' AND business_day BETWEEN ? AND ?", from, to)) {
    const h = new Date(Date.parse(r.sold_at as string) + 330 * 60_000).getUTCHours();
    const k = h < 4 ? h + 24 : h;
    const c = hourMap.get(k) ?? { bills: 0, netPaise: 0 };
    c.bills += 1; c.netPaise += r.total_paise as number; hourMap.set(k, c);
  }
  const byHour = [...hourMap.entries()].sort((a, b) => a[0] - b[0]).map(([k, v]) => ({ hour: `${String(k % 24).padStart(2, "0")}:00`, ...v }));
  const byWeekday = Array.from({ length: 7 }, (_, i) => ({ weekday: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][i]!, bills: 0, netPaise: 0 }));
  for (const d of byDay) { const w = byWeekday[new Date(`${d.day}T00:00:00Z`).getUTCDay()]!; w.bills += d.bills; w.netPaise += d.netPaise; }
  const byPayment = all("SELECT p.method, COUNT(*) payments, SUM(p.amount_paise) paise FROM sale_payment p JOIN v_sale_status s ON s.id = p.sale_id WHERE s.status = 'completed' AND s.business_day BETWEEN ? AND ? GROUP BY p.method ORDER BY paise DESC", from, to);
  const bySeller = all("SELECT u.full_name seller, COUNT(*) bills, SUM(s.total_paise) net, SUM(s.discount_paise) discounts FROM v_sale_status s JOIN user u ON u.id = s.sold_by WHERE s.status = 'completed' AND s.business_day BETWEEN ? AND ? GROUP BY s.sold_by ORDER BY net DESC", from, to);
  const byCategory = all(
    `SELECT COALESCE(c.name, p.category_code) category, SUM(l.line_total_paise) revenue,
            COALESCE(SUM((SELECT -SUM(g.cost_delta_paise) FROM stock_ledger g WHERE g.ref_type = 'sale_line' AND g.ref_id = l.id)),0) cogs
     FROM sale_line l JOIN v_sale_status s ON s.id = l.sale_id JOIN product p ON p.id = l.product_id LEFT JOIN product_category c ON c.code = p.category_code
     WHERE s.status = 'completed' AND s.business_day BETWEEN ? AND ? GROUP BY p.category_code ORDER BY revenue DESC`, from, to,
  ).map((r) => ({ category: r.category as string, revenuePaise: r.revenue as number, marginPaise: (r.revenue as number) - (r.cogs as number) }));
  const items = itemSales(ctx, from, to).items;
  const voided = one("SELECT COUNT(*) n, COALESCE(SUM(total_paise),0) t FROM v_sale_status WHERE status = 'voided' AND business_day BETWEEN ? AND ?", from, to);
  const discounted = one("SELECT COUNT(*) n, COALESCE(SUM(discount_paise),0) t FROM v_sale_status WHERE status = 'completed' AND discount_paise > 0 AND business_day BETWEEN ? AND ?", from, to);

  // ---------------- POS: what the counter can and cannot sell ----------------
  const catalog = posCatalog(ctx);
  const sellable = all("SELECT p.id, p.name, p.product_line line, (SELECT COUNT(*) FROM recipe r WHERE r.product_id = p.id) has_recipe, (SELECT COUNT(*) FROM product_price x WHERE x.product_id = p.id) has_price FROM product p WHERE p.active = 1 AND p.product_line IN ('prepared','packaged')");
  const offered = new Set(catalog.map((c) => c.id));
  const notOffered = sellable.filter((p) => !offered.has(p.id as string)).map((p) => ({ name: p.name as string, reason: !p.has_price ? "no price set" : p.line === "prepared" && !p.has_recipe ? "no recipe" : "not available" }));
  const outOfStock = catalog.filter((c) => c.availableMilli < 1000).map((c) => c.name);
  const sold = new Set(items.map((i) => i.productId));
  const noSales = catalog.filter((c) => !sold.has(c.id)).map((c) => c.name);

  // ---------------- inventory by storage type ----------------
  const val = stockValuation(ctx);
  const STORES = ["dry", "chiller", "freezer"] as const;
  const alerts = stockAlerts(ctx);
  const stockRows = all("SELECT b.product_id id, b.name, b.balance_milli bal, b.min_stock_milli min, p.storage_type storage, p.product_line line FROM v_stock_balance b JOIN product p ON p.id = b.product_id WHERE p.active = 1 AND p.product_line <> 'prepared'");
  const alertIds = (type: string) => new Set(alerts.filter((a) => a.type === type).map((a) => a.productId));
  const lowIds = alertIds("low_stock");
  const byStorage = [...STORES, "unset" as const].map((s) => {
    const inStore = stockRows.filter((r) => (s === "unset" ? !r.storage : r.storage === s));
    const batches = val.batches.filter((b) => (s === "unset" ? !b.storage : b.storage === s));
    return {
      storage: s, items: inStore.length, itemsWithStock: inStore.filter((r) => (r.bal as number) > 0).length, valuePaise: batches.reduce((a, b) => a + b.valuePaise, 0),
      expiredPaise: batches.filter((b) => b.expired).reduce((a, b) => a + b.valuePaise, 0), lowStock: inStore.filter((r) => lowIds.has(r.id as string)).length,
      outOfStock: inStore.filter((r) => (r.bal as number) <= 0).map((r) => r.name as string),
    };
  });
  const unassigned = stockRows.filter((r) => !r.storage).map((r) => r.name as string);
  const movement = all("SELECT movement_type type, COUNT(*) movements, SUM(ABS(cost_delta_paise)) cost FROM stock_ledger WHERE ts >= ? AND ts < ? GROUP BY movement_type ORDER BY cost DESC", start, end)
    .map((r) => ({ type: r.type as string, movements: r.movements as number, costPaise: r.cost as number }));
  const waste = wastageAndFreeIssues(ctx, from, to);
  const wasteByStorage = all(
    `SELECT COALESCE(p.storage_type,'unset') storage, SUM(-g.cost_delta_paise) cost FROM stock_ledger g JOIN product p ON p.id = g.product_id
     WHERE g.ref_type = 'outward_doc' AND g.ts >= ? AND g.ts < ? GROUP BY COALESCE(p.storage_type,'unset')`, start, end,
  ).map((r) => ({ storage: r.storage as string, costPaise: r.cost as number }));
  const variancesOpen = all("SELECT product_name name, variance_milli v, status FROM v_variance_report WHERE status <> 'adjusted'");
  const cutoff = new Date(Date.parse(ctx.now()) - 30 * 86_400_000).toISOString();
  const valueByProduct = new Map<string, number>();
  for (const b of val.batches) valueByProduct.set(b.productId, (valueByProduct.get(b.productId) ?? 0) + b.valuePaise);
  const deadStock = all(
    `SELECT b.product_id id, b.name FROM v_stock_balance b JOIN product p ON p.id = b.product_id WHERE p.active = 1 AND p.product_line <> 'prepared' AND b.balance_milli > 0
       AND NOT EXISTS (SELECT 1 FROM stock_ledger g WHERE g.product_id = b.product_id AND g.qty_delta_milli < 0 AND g.ts >= ?)`, cutoff,
  ).map((r) => ({ name: r.name as string, valuePaise: valueByProduct.get(r.id as string) ?? 0 })).sort((a, b) => b.valuePaise - a.valuePaise).slice(0, 20);

  // ---------------- purchasing and suppliers ----------------
  const reg = purchaseRegister(ctx, from, to);
  const balances = supplierBalances(ctx);
  const paidInPeriod = new Map(all("SELECT supplier_id id, SUM(amount_paise) t FROM supplier_payment WHERE paid_at >= ? AND paid_at < ? GROUP BY supplier_id", start, end).map((r) => [r.id as string, r.t as number]));
  const receivedInPeriod = new Map(all("SELECT g.supplier_id id, SUM(l.accepted_cost_paise) t FROM grn g JOIN grn_line l ON l.grn_id = g.id WHERE g.received_at >= ? AND g.received_at < ? GROUP BY g.supplier_id", start, end).map((r) => [r.id as string, r.t as number]));
  const bySupplier = balances.map((b) => ({ supplier: b.supplier, receivedInPeriodPaise: receivedInPeriod.get(b.supplierId) ?? 0, paidInPeriodPaise: paidInPeriod.get(b.supplierId) ?? 0, outstandingPaise: b.outstandingPaise }));
  const payByMethod = all("SELECT method, COUNT(*) payments, SUM(amount_paise) paise FROM supplier_payment WHERE paid_at >= ? AND paid_at < ? GROUP BY method", start, end);
  const pos = listPurchaseOrders(ctx) as { status: string; delivery: string }[];
  const openPos = pos.filter((p) => p.status === "approved" && p.delivery !== "complete").length;
  const draftPos = pos.filter((p) => p.status === "draft").length;

  // ---------------- cash, expenses, owners' money ----------------
  const cashDays = all(
    `SELECT s.shift_no day, s.status, c.expected_cash_paise expected, c.counted_cash_paise counted, c.variance_paise variance, c.reason
     FROM v_shift_status s LEFT JOIN shift_close c ON c.shift_id = s.id WHERE s.opened_at >= ? AND s.opened_at < ? ORDER BY s.opened_at`, start, end,
  ).map((r) => ({ day: r.day as string, status: r.status as string, expectedPaise: r.expected as number | null, countedPaise: r.counted as number | null, variancePaise: r.variance as number | null, reason: r.reason as string | null }));
  const exp = expenseReport(ctx, from, to);
  const owner = (kind: string) => one("SELECT COALESCE(SUM(amount_paise),0) t FROM capital_entry WHERE kind = ? AND recorded_at >= ? AND recorded_at < ?", kind, start, end).t as number;
  const reserve = one("SELECT COALESCE(SUM(CASE direction WHEN 'to_reserve' THEN amount_paise ELSE -amount_paise END),0) b FROM reserve_movement").b as number;
  let upiMatched = 0, upiUnsettled = 0, upiMismatch = 0;
  for (let i = 0; i < Math.min(days, 92); i++) {
    const r = upiReconciliation(ctx, addDays(from, i));
    upiMatched += r.matchedPaise; upiUnsettled += r.unsettledPaise; upiMismatch += r.mismatches;
  }

  // ---------------- who was at the POS ----------------
  const posSessions = posSessionReport(ctx, start, end);
  const billsWithoutSignIn = one("SELECT COUNT(*) n FROM sale WHERE business_day BETWEEN ? AND ? AND pos_session_id IS NULL", from, to).n as number;

  // ---------------- people ----------------
  const people = userActivity(ctx, from, to).users.map((u) => ({
    name: u.fullName, bills: u.bills, netSalesPaise: u.netSalesPaise, discountsGivenPaise: u.discountsGivenPaise, billsCancelled: u.billsCancelled,
    freeIssueDocs: u.freeIssueDocs, writeOffDocs: u.writeOffDocs, expensesRecorded: u.expensesRecorded, countsRecorded: u.countsRecorded, approvalsGiven: u.approvalsGiven, failedLogins: u.failedLogins,
  }));

  // ---------------- control checks: every one reports, so a clean result is visible ----------------
  const flag = (key: string, label: string, count: number, bad: boolean, detail: string): Flag => ({ key, label, severity: count === 0 ? "ok" : bad ? "bad" : "warn", count, detail: count === 0 ? "Nothing to flag" : detail });
  const openShift = one("SELECT COUNT(*) n FROM v_shift_status WHERE status = 'open' AND opened_at < ?", businessDayRange(today).start).n as number;
  const unverified = cashDays.filter((d) => d.status === "closed").length;
  const cashVar = cashDays.filter((d) => (d.variancePaise ?? 0) !== 0);
  const pendingApprovals = one(
    `SELECT COUNT(*) n FROM approval_request r WHERE NOT EXISTS (SELECT 1 FROM approval_decision d WHERE d.request_id = r.id AND d.decision = 'rejected')
       AND (SELECT COUNT(*) FROM approval_decision d WHERE d.request_id = r.id AND d.decision = 'approved') < r.required_approvals`,
  ).n as number;
  const oldPending = one(
    `SELECT COUNT(*) n FROM approval_request r WHERE r.requested_at < ? AND NOT EXISTS (SELECT 1 FROM approval_decision d WHERE d.request_id = r.id AND d.decision = 'rejected')
       AND (SELECT COUNT(*) FROM approval_decision d WHERE d.request_id = r.id AND d.decision = 'approved') < r.required_approvals`, new Date(Date.parse(ctx.now()) - 86_400_000).toISOString(),
  ).n as number;
  const failedLogins = one("SELECT COUNT(*) n FROM login_attempt WHERE success = 0 AND ts >= ? AND ts < ?", start, end).n as number;
  const chain = verifyChain(ctx);
  const unbalanced = one("SELECT COUNT(*) n FROM v_sale_unbalanced").n as number;
  const ledgerMismatch = one(
    `SELECT COUNT(*) n FROM v_stock_balance b WHERE b.balance_milli <> COALESCE((SELECT SUM(remaining_milli) FROM v_batch_balance x WHERE x.product_id = b.product_id), 0)
       AND NOT EXISTS (SELECT 1 FROM stock_ledger g WHERE g.product_id = b.product_id AND g.batch_id IS NULL)`,
  ).n as number;
  const expiredCount = alerts.filter((a) => a.type === "expired").length;
  const expiringCount = alerts.filter((a) => a.type === "expiring").length;
  const bk = backupStatus(ctx);
  const backupProblem = !bk
    ? { count: process.env.NODE_ENV === "production" ? 1 : 0, detail: "No backup has been recorded yet" }
    : !bk.lastOk ? { count: 1, detail: `The latest backup attempt failed: ${bk.detail}` }
    : Date.parse(ctx.now()) - Date.parse(bk.lastOkAt ?? bk.lastRunAt) > 26 * 3_600_000 ? { count: 1, detail: `The last good backup was at ${bk.lastOkAt}, more than 26 hours ago` }
    : { count: 0, detail: "" };
  const flags: Flag[] = [
    flag("audit_chain", "Audit trail is unbroken", chain.ok ? 0 : 1, true, chain.ok ? "" : `Broken at entry ${chain.brokenAtSeq}: ${chain.reason}`),
    flag("backups", "Automatic backups are running and verified", backupProblem.count, true, backupProblem.detail),
    flag("unbalanced_sales", "Every bill's payments add up", unbalanced, true, `${unbalanced} bill(s) whose payments do not match the total`),
    flag("stock_reconciles", "Stock ledger matches batch balances", ledgerMismatch, true, `${ledgerMismatch} item(s) where the ledger and the batches disagree`),
    flag("old_open_day", "Earlier day left open", openShift, true, "An earlier day's cash register is still open; it must be counted and closed"),
    flag("void_goods", "Goods of cancelled bills accounted for", pendingDispositions(ctx).length, false, `${pendingDispositions(ctx).length} cancelled bill line(s) with no recorded outcome (discard or return to shelf)`),
    flag("unverified_days", "Closed days not yet verified by a second owner", unverified, false, `${unverified} day(s) closed but not verified`),
    flag("cash_variance", "Cash differences at close", cashVar.length, true, `${cashVar.length} day(s) with a cash difference, ${cashVar.reduce((a, d) => a + (d.variancePaise ?? 0), 0)} paise in total`),
    flag("count_variances", "Stock count differences not yet settled", variancesOpen.length, false, `${variancesOpen.length} difference(s) still open`),
    flag("expired_stock", "Expired stock on the shelf", expiredCount, true, `${expiredCount} batch(es) expired and still counted`),
    flag("expiring_stock", "Stock expiring within 3 days", expiringCount, false, `${expiringCount} batch(es) about to expire`),
    flag("low_stock", "Items below minimum stock", lowIds.size, false, `${lowIds.size} item(s) below their minimum`),
    flag("no_storage", "Items with no storage type (dry, chiller or freezer)", unassigned.length, false, `${unassigned.length} item(s): ${unassigned.slice(0, 5).join(", ")}${unassigned.length > 5 ? "…" : ""}`),
    flag("not_sellable", "Menu items the counter cannot sell", notOffered.length, false, notOffered.slice(0, 5).map((n) => `${n.name} (${n.reason})`).join(", ")),
    flag("discounts", "Discounts given", discounted.n as number, false, `${discounted.n} bill(s), ${discounted.t} paise`),
    flag("cancelled", "Cancelled bills", voided.n as number, false, `${voided.n} bill(s), ${voided.t} paise`),
    flag("free_issues", "Stock used without a sale (waste, staff meals, free items)", waste.rows.length, false, `${waste.rows.length} line(s), cost ${waste.totalCostPaise} paise`),
    flag("pending_approvals", "Approvals waiting", pendingApprovals, false, `${pendingApprovals} waiting${oldPending ? `, ${oldPending} for over a day` : ""}`),
    flag("not_invoiced", "Deliveries with no supplier invoice", reg.notInvoiced, false, `${reg.notInvoiced} delivery(ies) not invoiced`),
    flag("invoice_differences", "Invoices that differ from what was accepted", reg.differences, true, `${reg.differences} invoice(s) differ`),
    flag("upi", "UPI payments not matched to settlements", upiMismatch + (upiUnsettled > 0 ? 1 : 0), false, `unsettled ${upiUnsettled} paise, ${upiMismatch} mismatch(es)`),
    flag("failed_logins", "Failed sign-ins", failedLogins, false, `${failedLogins} failed sign-in(s)`),
  ];

  return {
    period: { from, to, days, previousFrom: prevFrom, previousTo: prevTo, generatedAt: ctx.now() },
    sales: {
      totals, previous, byDay, byHour, byWeekday, byPayment, bySeller, byCategory,
      topItems: items.slice(0, 10), slowItems: [...items].reverse().slice(0, 5),
      cancelled: { count: voided.n as number, paise: voided.t as number }, discounted: { count: discounted.n as number, paise: discounted.t as number },
    },
    pos: { sessions: posSessions, billsWithoutSignIn, itemsOnCounter: catalog.length, notOffered, outOfStock, noSalesInPeriod: noSales, upi: { matchedPaise: upiMatched, unsettledPaise: upiUnsettled, mismatches: upiMismatch } },
    inventory: {
      byStorage, unassigned, totalValuePaise: val.totalPaise, expiredPaise: val.expiredPaise, alerts: { low: lowIds.size, expired: expiredCount, expiring: expiringCount },
      movement, wastage: { totalCostPaise: waste.totalCostPaise, byType: waste.byType, byStorage: wasteByStorage }, openVariances: variancesOpen, deadStock,
    },
    purchasing: { receivedPaise: reg.receivedPaise, notInvoiced: reg.notInvoiced, invoiceDifferences: reg.differences, bySupplier, payments: payByMethod, openOrders: openPos, ordersAwaitingApproval: draftPos, totalOutstandingPaise: balances.reduce((a, b) => a + b.outstandingPaise, 0) },
    money: {
      cashDays, totalCashVariancePaise: cashDays.reduce((a, d) => a + (d.variancePaise ?? 0), 0),
      expenses: { totalPaise: exp.totalPaise, byCategory: exp.byCategory, byPaidVia: exp.byPaidVia },
      supplierPaymentsPaise: payByMethod.reduce((a, r) => a + (r.paise as number), 0),
      owners: { capitalInPaise: owner("capital_in"), loansInPaise: owner("loan_in"), loansRepaidPaise: owner("loan_repayment"), withdrawalsPaise: owner("drawing"), distributionsPaise: owner("profit_distribution"), reserveHeldPaise: reserve },
    },
    people, flags, integrity: { auditChainOk: chain.ok, auditEntries: chain.checked, unbalancedSales: unbalanced, ledgerMismatches: ledgerMismatch },
  };
}
