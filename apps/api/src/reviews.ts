import { audit } from "./audit.js";
import type { AuthUser } from "./auth.js";
import { scorecard } from "./advisor.js";
import { AppError, type Ctx, businessDay, newId } from "./core.js";

/** Days after the first sale at which the owners sit down with the numbers. The days are the owners' own plan; nothing here is a legal rule. */
export const CHECKPOINTS = [30, 45, 60, 75, 100];
const DAY = 86_400_000;
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

/** Day 1 is the first business day with a completed sale. Until there is one, no review is due. */
export function firstTradingDay(ctx: Ctx): string | null {
  const r = ctx.db.prepare("SELECT MIN(sold_at) t FROM sale").get() as { t: string | null };
  return r.t ? businessDay(r.t) : null;
}

export function reviewPlan(ctx: Ctx) {
  const first = firstTradingDay(ctx), today = businessDay(ctx.now());
  const done = ctx.db.prepare("SELECT r.id, r.checkpoint_day cp, r.period_from, r.period_to, r.findings, r.decisions, r.reviewed_at, u.full_name by FROM business_review r JOIN user u ON u.id = r.reviewed_by ORDER BY r.rowid").all() as
    { id: string; cp: number; period_from: string; period_to: string; findings: string; decisions: string; reviewed_at: string; by: string }[];
  const dayNo = first ? Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${first}T00:00:00Z`)) / DAY) + 1 : 0;
  return {
    firstTradingDay: first, today, dayNumber: dayNo,
    checkpoints: CHECKPOINTS.map((cp) => {
      const reviews = done.filter((d) => d.cp === cp).map((d) => ({ id: d.id, periodFrom: d.period_from, periodTo: d.period_to, findings: d.findings, decisions: d.decisions, reviewedAt: d.reviewed_at, by: d.by }));
      const dueOn = first ? addDays(first, cp - 1) : null;
      return { day: cp, dueOn, status: reviews.length ? "done" : !first ? "waiting_for_first_sale" : dayNo >= cp ? "due" : "upcoming", daysToGo: first && dayNo < cp ? cp - dayNo : 0, reviews };
    }),
  };
}

/** The numbers for a checkpoint: first trading day up to the checkpoint day (or today if it is not reached yet). Read-only. */
export function reviewPack(ctx: Ctx, cp: number) {
  if (!CHECKPOINTS.includes(cp)) throw new AppError("bad_checkpoint", 400, `Checkpoint must be one of ${CHECKPOINTS.join(", ")}`);
  const first = firstTradingDay(ctx);
  if (!first) throw new AppError("no_sales_yet", 409, "No review until the first sale is recorded");
  const to = addDays(first, cp - 1) < businessDay(ctx.now()) ? addDays(first, cp - 1) : businessDay(ctx.now());
  return { checkpoint: cp, from: first, to, scorecard: scorecard(ctx, first, to) };
}

/** Owners record what they found and what they decided. Both are required: a review with no decision is not a review. */
export function recordReview(ctx: Ctx, actor: AuthUser, cp: number, findings: string, decisions: string) {
  if (!actor.permissions.has("reports.business")) throw new AppError("forbidden", 403, "Only an owner can record a business review");
  if (!findings?.trim() || !decisions?.trim()) throw new AppError("reason_required", 400, "Write what the numbers showed and what you decided to do");
  const pack = reviewPack(ctx, cp);
  const plan = reviewPlan(ctx).checkpoints.find((c) => c.day === cp)!;
  if (plan.status === "upcoming") throw new AppError("not_due", 409, `Day ${cp} has not been reached yet (${plan.daysToGo} day(s) to go)`);
  const id = newId();
  ctx.db.transaction(() => {
    ctx.db.prepare("INSERT INTO business_review (id, checkpoint_day, period_from, period_to, snapshot_json, findings, decisions, reviewed_by, reviewed_at) VALUES (?,?,?,?,?,?,?,?,?)")
      .run(id, cp, pack.from, pack.to, JSON.stringify(pack.scorecard), findings.trim(), decisions.trim(), actor.id, ctx.now());
    audit(ctx, { userId: actor.id, action: "business.review", entityType: "business_review", entityId: id, newValue: { checkpoint: cp, from: pack.from, to: pack.to } });
  })();
  return { id };
}
