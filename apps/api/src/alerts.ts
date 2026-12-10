import { getTargets } from "./advisor.js";
import { backupStatus } from "./autobackup.js";
import type { AuthUser } from "./auth.js";
import { type Ctx, businessDay, businessDayRange } from "./core.js";
import { safetyStatus } from "./compliance.js";
import { stockAlerts } from "./inventory.js";
import { reviewPlan } from "./reviews.js";
import { listConflicts } from "./offline.js";
import { pendingDispositions } from "./voiddisposition.js";

export interface Alert {
  id: string; severity: "critical" | "warning" | "info"; category: "safety" | "stock" | "sales" | "cash" | "control" | "system";
  title: string; detail: string; sourceType: string; sourceId: string | null; nextAction: string; link: string;
}
const RANK = { critical: 0, warning: 1, info: 2 } as const;
const rows = <T>(ctx: Ctx, sql: string, ...a: (string | number)[]) => ctx.db.prepare(sql).all(...a) as T[];
const one = <T>(ctx: Ctx, sql: string, ...a: (string | number)[]) => ctx.db.prepare(sql).get(...a) as T | undefined;
const rs = (p: number) => `₹${(p / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

/**
 * One list of what needs a person's attention now. Every alert comes from a fixed rule over recorded data (no guessing),
 * names its source record, and says the safe next step. Safety alerts are visible to everyone signed in; money and stock
 * alerts need reporting access. Alerts never change anything: they only point at where to act.
 *
 * Not covered, because the data is not recorded: repeated or duplicate-attempt sales (a retry returns the stored result and leaves no trace).
 */
export function alerts(ctx: Ctx, actor: AuthUser, openingGate = false): { day: string; alerts: Alert[]; counts: Record<Alert["severity"], number>; notCovered: string[] } {
  const day = businessDay(ctx.now());
  const out: Alert[] = [];
  const t = new Map(getTargets(ctx).map((x) => [x.key, x.value]));

  for (const i of safetyStatus(ctx, openingGate).issues) {
    out.push({ id: `safety:${i.type}:${i.sourceId ?? i.text}`, severity: i.severity, category: "safety", title: i.text, detail: i.severity === "critical" ? "Food sales are stopped until this is fixed." : "Not yet fixed.",
      sourceType: i.type === "temperature" ? "temp_log" : i.type === "check" ? "checklist_done" : i.type === "licence" ? "licence" : "checklist", sourceId: i.sourceId, nextAction: i.nextAction, link: "/safety-check" });
  }

  if (actor.permissions.has("reports.business") || actor.permissions.has("stock.view")) {
    for (const a of stockAlerts(ctx)) {
      if (a.type === "low_stock") continue; // reorder lists live in Stock planning
      out.push({ id: `stock:${a.type}:${a.sourceBatchId ?? a.productId}`, severity: a.type === "expired" ? "critical" : "warning", category: "stock", title: `${a.name}: ${a.type === "expired" ? "expired stock" : "expiring soon"}`, detail: a.detail,
        sourceType: "batch", sourceId: a.sourceBatchId ?? null, nextAction: a.type === "expired" ? "Take it off the shelf now and record a write-off (or a supplier return)." : "Use it first (FEFO), run a special, or plan a write-off.", link: "/inventory" });
    }
  }

  if (actor.permissions.has("reports.business")) {
    const { start, end } = businessDayRange(day);
    const sales = one<{ bills: number; gross: number; disc: number }>(ctx, "SELECT COUNT(*) bills, COALESCE(SUM(subtotal_paise),0) gross, COALESCE(SUM(discount_paise),0) disc FROM v_sale_status WHERE status = 'completed' AND business_day = ?", day)!;
    const voids = rows<{ id: string; bill_no: string; total_paise: number }>(ctx, "SELECT id, bill_no, total_paise FROM v_sale_status WHERE status = 'voided' AND business_day = ? ORDER BY sold_at DESC", day);
    const totalBills = sales.bills + voids.length;
    if (voids.length > 0 && totalBills >= 5 && (voids.length * 10000) / totalBills > t.get("cancel_bp")!)
      out.push({ id: `sales:voids:${day}`, severity: "warning", category: "sales", title: `Many cancelled bills today: ${voids.length} of ${totalBills}`, detail: `Above the ${(t.get("cancel_bp")! / 100).toFixed(1)}% target. Latest: ${voids[0]!.bill_no}, ${rs(voids[0]!.total_paise)}.`,
        sourceType: "sale", sourceId: voids[0]!.id, nextAction: "Ask the order takers why. Check for order mistakes or cash taken without a bill.", link: "/reports" });
    if (sales.bills >= 5 && sales.disc > 0 && (sales.disc * 10000) / sales.gross > t.get("discount_bp")!) {
      const last = one<{ id: string }>(ctx, "SELECT id FROM sale WHERE business_day = ? AND discount_paise > 0 ORDER BY sold_at DESC LIMIT 1", day);
      out.push({ id: `sales:discount:${day}`, severity: "warning", category: "sales", title: `Discounts are ${((sales.disc * 100) / sales.gross).toFixed(1)}% of today's sales`, detail: `${rs(sales.disc)} given; the target is ${(t.get("discount_bp")! / 100).toFixed(1)}% or less.`,
        sourceType: "sale", sourceId: last?.id ?? null, nextAction: "Review who is giving discounts and why. Every discount needs another owner's approval.", link: "/reports" });
    }
    const free = rows<{ id: string; doc_no: string; doc_type: string; reason: string; cost: number | null }>(ctx,
      `SELECT d.id, d.doc_no, d.doc_type, d.reason, i.total_cost_paise cost FROM outward_doc d LEFT JOIN outward_issue i ON i.doc_id = d.id WHERE d.doc_type IN ('staff_meal','complimentary','sample') AND d.requested_at >= ? AND d.requested_at < ? ORDER BY d.requested_at DESC`, start, end);
    if (free.length > 0) out.push({ id: `stock:free:${day}`, severity: "info", category: "stock", title: `${free.length} free issue(s) today (staff meals, complimentary, samples)`, detail: `Latest: ${free[0]!.doc_no}, ${free[0]!.doc_type.replace("_", " ")}, "${free[0]!.reason}".`,
      sourceType: "outward_doc", sourceId: free[0]!.id, nextAction: "Check each has a reason and an approval, and that the quantity is reasonable.", link: "/inventory" });
    const adj = rows<{ ref_id: string; user_id: string; c: number }>(ctx, "SELECT ref_id, MAX(user_id) user_id, SUM(ABS(cost_delta_paise)) c FROM stock_ledger WHERE movement_type IN ('adjustment_in','adjustment_out') AND ts >= ? AND ts < ? GROUP BY ref_id", start, end);
    if (adj.length > 0) out.push({ id: `stock:adjust:${day}`, severity: "warning", category: "stock", title: `${adj.length} stock adjustment(s) applied today`, detail: `Total value ${rs(adj.reduce((a, x) => a + x.c, 0))}.`,
      sourceType: "variance", sourceId: adj[0]!.ref_id, nextAction: "Confirm each was approved by a second person and the cause is understood.", link: "/inventory" });

    const cashVar = rows<{ id: string; shift_no: string; variance: number }>(ctx, `SELECT s.id, s.shift_no, c.variance_paise variance FROM v_shift_status s JOIN shift_close c ON c.shift_id = s.id WHERE c.variance_paise <> 0 AND s.opened_at >= ? ORDER BY s.opened_at DESC`, new Date(Date.parse(ctx.now()) - 7 * 86_400_000).toISOString());
    for (const c of cashVar) out.push({ id: `cash:variance:${c.id}`, severity: "critical", category: "cash", title: `Cash difference on ${c.shift_no.replace("DAY-", "day ")}: ${rs(c.variance)}`, detail: "Counted cash did not match the expected cash.",
      sourceType: "shift", sourceId: c.id, nextAction: "Recount, check expenses and refunds, and write the cause in the close record.", link: "/finance" });
    const old = one<{ n: number; id: string | null }>(ctx, "SELECT COUNT(*) n, MIN(id) id FROM v_shift_status WHERE status = 'open' AND opened_at < ?", start)!;
    if (old.n > 0) out.push({ id: "cash:old-open", severity: "critical", category: "cash", title: "An earlier day's cash register is still open", detail: "Sales are blocked until it is counted and closed.", sourceType: "shift", sourceId: old.id, nextAction: "Count the cash and close that day.", link: "/finance" });
    const unverified = one<{ n: number; id: string | null }>(ctx, "SELECT COUNT(*) n, MIN(s.id) id FROM v_shift_status s WHERE s.status = 'closed' AND s.opened_at < ?", start)!;
    if (unverified.n > 0) out.push({ id: "cash:unverified", severity: "warning", category: "cash", title: `${unverified.n} closed day(s) not verified by a second owner`, detail: "Reconciliation is overdue.", sourceType: "shift", sourceId: unverified.id, nextAction: "Another owner re-counts and verifies the day.", link: "/finance" });

    const variances = rows<{ variance_id: string; product_name: string; variance_milli: number }>(ctx, "SELECT variance_id, product_name, variance_milli FROM v_variance_report WHERE status <> 'adjusted'");
    if (variances.length > 0) out.push({ id: "control:variances", severity: "warning", category: "control", title: `${variances.length} stock count difference(s) not settled`, detail: `For example ${variances[0]!.product_name}. Unexplained loss or gain needs a cause.`,
      sourceType: "variance", sourceId: variances[0]!.variance_id, nextAction: "Investigate the cause and settle it with an approved adjustment.", link: "/inventory" });
    const overdue = one<{ n: number; id: string | null }>(ctx, `SELECT COUNT(*) n, MIN(r.id) id FROM approval_request r WHERE r.requested_at < ? AND NOT EXISTS (SELECT 1 FROM approval_decision d WHERE d.request_id = r.id AND d.decision = 'rejected')
      AND (SELECT COUNT(*) FROM approval_decision d WHERE d.request_id = r.id AND d.decision = 'approved') < r.required_approvals`, new Date(Date.parse(ctx.now()) - 86_400_000).toISOString())!;
    if (overdue.n > 0) out.push({ id: "control:approvals", severity: "warning", category: "control", title: `${overdue.n} approval request(s) waiting more than a day`, detail: "Someone is waiting for a decision.", sourceType: "approval_request", sourceId: overdue.id, nextAction: "Approve or reject them.", link: "/approvals" });
    const dueReview = reviewPlan(ctx).checkpoints.find((c) => c.status === "due");
    if (dueReview) out.push({ id: `control:review:${dueReview.day}`, severity: "info", category: "control", title: `Day ${dueReview.day} business review is due`, detail: "The owners agreed to review the numbers at this point and write down what they decided.",
      sourceType: "business_review", sourceId: String(dueReview.day), nextAction: "Open the review, read the scorecard, then record what you found and decided.", link: "/advisor" });
    const conflicts = listConflicts(ctx);
    if (conflicts.length > 0) out.push({ id: "sales:offline-conflicts", severity: "critical", category: "sales", title: `${conflicts.length} offline sale(s) the server could not take`, detail: `For example: ${conflicts[0]!.message}`, sourceType: "offline_conflict", sourceId: conflicts[0]!.id,
      nextAction: "Check the paper bill and the goods, then settle each one with a written decision.", link: "/pos" });
    const goods = pendingDispositions(ctx);
    if (goods.length > 0) out.push({ id: "control:void-goods", severity: "warning", category: "control", title: `${goods.length} cancelled bill line(s) with no outcome recorded`, detail: `For example ${goods[0]!.name} on ${goods[0]!.billNo}.`, sourceType: "sale_line", sourceId: goods[0]!.saleLineId,
      nextAction: "Record whether the goods were discarded or inspected for return to the shelf.", link: "/inventory" });
    const fails = one<{ n: number }>(ctx, "SELECT COUNT(*) n FROM login_attempt WHERE success = 0 AND ts >= ? AND ts < ?", start, end)!.n;
    if (fails >= 5) out.push({ id: `system:logins:${day}`, severity: "warning", category: "system", title: `${fails} failed sign-in attempts today`, detail: "More than a few mistyped passwords.", sourceType: "login_attempt", sourceId: null, nextAction: "Check the audit log. If it was not one of you, change the passwords.", link: "/audit" });
    const bk = backupStatus(ctx);
    if (bk && !bk.lastOk) out.push({ id: "system:backup", severity: "critical", category: "system", title: "The latest backup failed", detail: bk.detail, sourceType: "backup_run", sourceId: null, nextAction: "Fix the cause and run a backup. Until then a disk failure would lose data.", link: "/analysis" });
  }

  out.sort((a, b) => RANK[a.severity] - RANK[b.severity] || a.category.localeCompare(b.category));
  const counts = { critical: 0, warning: 0, info: 0 };
  for (const a of out) counts[a.severity]++;
  return { day, alerts: out, counts, notCovered: ["Duplicate or repeated sale attempts (a retried sale returns the stored result and leaves no record)."] };
}
