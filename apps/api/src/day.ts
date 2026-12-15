// Where the working day stands, worked out from the records that already exist (checklist ticks, the day's cash register,
// the POS sign-in). Nothing is stored here, so it can never disagree with the ledgers. The screens use it to show the
// order of the day: opening checks -> start the day -> trading -> closing -> closed, and to lock what is not needed now.
import { getApproval } from "./approvals.js";
import type { AuthUser } from "./auth.js";
import { type Ctx, businessDay } from "./core.js";
import { complianceToday } from "./compliance.js";
import { stockAlerts } from "./inventory.js";
import { currentPosSession } from "./possession.js";

export type DayPhase = "idle" | "opening" | "ready" | "trading" | "closing" | "closed";
export type StepState = "done" | "current" | "todo";

export interface DayStep { key: string; label: string; state: StepState; detail: string }
export interface DayStatus {
  day: string;
  phase: DayPhase;
  /** The person running the till or the routine right now; owner screens stay hidden from them while the day is in progress. */
  operator: { id: string; name: string } | null;
  youAreOperator: boolean;
  registerOpen: boolean;
  shiftNo: string | null;
  previousDayOpen: string | null;
  opening: { done: number; total: number };
  closing: { done: number; total: number };
  unverifiedDays: number;
  steps: DayStep[];
  next: { path: string; label: string; why: string };
  /** The owner who last said they are using the shared super admin login today. */
  inCharge: { name: string; at: string } | null;
  /** What tomorrow's opening will need, shown once the day is closed. */
  tomorrow: { lowStock: number; openCountDifferences: number; pendingApprovals: number; unverifiedDays: number } | null;
}

interface ShiftRow { id: string; shift_no: string; status: "open" | "closed" | "verified"; opened_at: string; opened_by: string }

export function dayStatus(ctx: Ctx, user: AuthUser): DayStatus {
  const day = businessDay(ctx.now());
  const c = complianceToday(ctx, day, false);
  const opening = c.items.filter((i) => i.section === "opening");
  const closing = c.items.filter((i) => i.section === "closing");
  const openingDone = opening.filter((i) => i.state === "done").length;
  const closingDone = closing.filter((i) => i.state === "done").length;
  const openingComplete = openingDone === opening.length;
  const closingComplete = closingDone === closing.length;

  const openShift = ctx.db.prepare("SELECT id, shift_no, status, opened_at, opened_by FROM v_shift_status WHERE status = 'open' LIMIT 1").get() as ShiftRow | undefined;
  const todayShift = ctx.db.prepare("SELECT id, shift_no, status, opened_at, opened_by FROM v_shift_status WHERE shift_no = ?").get(`DAY-${day}`) as ShiftRow | undefined;
  const previousDayOpen = openShift && businessDay(openShift.opened_at) !== day ? businessDay(openShift.opened_at) : null;
  const pos = currentPosSession(ctx);
  const unverifiedDays = (ctx.db.prepare("SELECT COUNT(*) c FROM v_shift_status WHERE status = 'closed'").get() as { c: number }).c;
  const anyActivity = openingDone > 0 || c.tempsToday > 0 || !!pos || !!todayShift;

  let phase: DayPhase;
  if (openShift && !previousDayOpen) phase = "trading";
  else if (previousDayOpen) phase = "closing"; // an earlier day was never closed: that comes first, nothing else is needed
  else if (todayShift) phase = closingComplete ? "closed" : "closing";
  else if (!anyActivity) phase = "idle";
  else phase = openingComplete ? "ready" : "opening";

  // who is "running the day": the person at the POS, else whoever did the latest routine action today
  const names = new Map((ctx.db.prepare("SELECT id, full_name FROM user").all() as { id: string; full_name: string }[]).map((u) => [u.id, u.full_name]));
  const acts: { id: string; at: string }[] = [];
  if (pos) acts.push({ id: pos.userId, at: "9999" });
  const lastTick = ctx.db.prepare("SELECT done_by, done_at FROM checklist_done WHERE business_day = ? ORDER BY rowid DESC LIMIT 1").get(day) as { done_by: string; done_at: string } | undefined;
  if (lastTick) acts.push({ id: lastTick.done_by, at: lastTick.done_at });
  if (todayShift) acts.push({ id: todayShift.opened_by, at: todayShift.opened_at });
  const closer = todayShift ? (ctx.db.prepare("SELECT closed_by, closed_at FROM shift_close WHERE shift_id = ?").get(todayShift.id) as { closed_by: string; closed_at: string } | undefined) : undefined;
  if (closer) acts.push({ id: closer.closed_by, at: closer.closed_at });
  const lead = acts.sort((a, b) => (a.at < b.at ? 1 : -1))[0];
  // the shared super admin login is asked "which owner are you?"; the latest answer today is the name shown for it
  const inCharge = ctx.db.prepare("SELECT user_id, acting_name, at FROM in_charge WHERE business_day = ? ORDER BY at DESC, rowid DESC LIMIT 1").get(day) as { user_id: string; acting_name: string; at: string } | undefined;
  const nameOf = (id: string) => (inCharge && inCharge.user_id === id ? inCharge.acting_name : names.get(id) ?? "");
  const operator = phase === "idle" || phase === "closed" || !lead ? null : { id: lead.id, name: nameOf(lead.id) };

  const registerClosed = !!todayShift && todayShift.status !== "open";
  const flags = [
    { key: "open_checks", label: "Opening checks", done: openingComplete && anyActivity, detail: `${openingDone} of ${opening.length} done` },
    { key: "start_day", label: "Start the day: sign in to the POS and open the register", done: !!todayShift, detail: todayShift ? todayShift.shift_no : "not started" },
    { key: "trading", label: "Trading: POS and Orders", done: registerClosed, detail: registerClosed ? "finished" : previousDayOpen ? `${previousDayOpen} still open` : openShift ? "open now" : "waiting" },
    { key: "close_checks", label: "Closing checks and shelf check", done: closing.length === 0 ? registerClosed : closingComplete, detail: `${closingDone} of ${closing.length} done` },
    { key: "close_cash", label: "Count the cash and close the register", done: registerClosed, detail: registerClosed ? "closed" : "not closed" },
    { key: "verify", label: "A second owner verifies the day", done: todayShift?.status === "verified", detail: todayShift?.status === "verified" ? "verified" : unverifiedDays > 0 ? `${unverifiedDays} day(s) waiting` : "nothing waiting" },
  ];
  const firstTodo = flags.findIndex((f) => !f.done);
  const steps: DayStep[] = flags.map((f, i) => ({ key: f.key, label: f.label, detail: f.detail, state: f.done ? "done" : i === firstTodo ? "current" : "todo" }));

  const next = ((): DayStatus["next"] => {
    if (previousDayOpen) return { path: "/end-of-day", label: "Close the earlier day", why: `The cash register of ${previousDayOpen} is still open. Count and close it before anything else.` };
    switch (phase) {
      case "idle": return { path: "/safety-check", label: "Start the day", why: "Begin with the opening checks." };
      case "opening": return { path: "/safety-check", label: "Finish the opening checks", why: `${opening.length - openingDone} opening check(s) are still to do.` };
      case "ready": return { path: "/pos", label: "Open the register and sign in to the POS", why: "The opening checks are done. Start the day on the POS screen." };
      case "trading": return { path: "/pos", label: "Take orders", why: "The day is open." };
      case "closing": return { path: "/end-of-day", label: "Finish the end of day", why: "Closing checks, shelf check, then count the cash." };
      default: return { path: "/end-of-day", label: "The day is closed", why: "Everything is done. The store is ready for tomorrow." };
    }
  })();

  let tomorrow: DayStatus["tomorrow"] = null;
  if (phase === "closed" || phase === "closing") {
    const pendingApprovals = (ctx.db.prepare("SELECT id FROM approval_request").all() as { id: string }[]).filter((r) => getApproval(ctx, r.id).status === "pending").length;
    tomorrow = {
      lowStock: stockAlerts(ctx).filter((a) => a.type === "low_stock").length,
      openCountDifferences: (ctx.db.prepare("SELECT COUNT(*) c FROM v_variance_report WHERE status <> 'adjusted'").get() as { c: number }).c,
      pendingApprovals, unverifiedDays,
    };
  }

  return {
    day, phase, operator, youAreOperator: !!operator && operator.id === user.id, registerOpen: !!openShift, shiftNo: todayShift?.shift_no ?? openShift?.shift_no ?? null,
    previousDayOpen, opening: { done: openingDone, total: opening.length }, closing: { done: closingDone, total: closing.length }, unverifiedDays, steps, next, tomorrow, inCharge: inCharge ? { name: inCharge.acting_name, at: inCharge.at } : null,
  };
}
