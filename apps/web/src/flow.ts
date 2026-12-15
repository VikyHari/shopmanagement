// The order of the working day, and which screens are open at each stage. Pure functions: easy to test, no screen code here.
// This guides and locks the screens. The server still enforces its own rules (safety gate, one register per day, approvals).

export type Phase = "idle" | "opening" | "ready" | "trading" | "closing" | "closed";
export interface DayStep { key: string; label: string; state: "done" | "current" | "todo"; detail: string }
export interface DayStatus {
  day: string; phase: Phase; operator: { id: string; name: string } | null; youAreOperator: boolean; registerOpen: boolean; shiftNo: string | null; previousDayOpen: string | null;
  opening: { done: number; total: number }; closing: { done: number; total: number }; unverifiedDays: number; steps: DayStep[];
  next: { path: string; label: string; why: string };
  tomorrow: { lowStock: number; openCountDifferences: number; pendingApprovals: number; unverifiedDays: number } | null;
}

/** Screens that are not part of running the day. They stay hidden from the person running it. */
export const OWNER_SCREENS = ["/", "/reports", "/analysis", "/advisor", "/audit", "/menu", "/purchasing", "/connections", "/staff"];

/** A till login (cashier) runs the day on four screens only: opening checks, POS, Orders, End of day. */
const FRONTLINE_HIDDEN = ["/inventory", "/finance", "/approvals"];

/** The daily routine and its support screens, by stage. */
const OPEN_IN: Record<Phase, string[]> = {
  idle: ["/safety-check"],
  opening: ["/safety-check"],
  ready: ["/safety-check", "/pos"],
  trading: ["/safety-check", "/pos", "/orders", "/inventory", "/finance", "/approvals", "/end-of-day"],
  closing: ["/safety-check", "/end-of-day", "/inventory", "/finance", "/approvals"],
  closed: ["/end-of-day", "/finance", "/approvals"],
};
const WORKING: Phase[] = ["opening", "ready", "trading", "closing"];

export type Access = { mode: "open" } | { mode: "locked" | "hidden"; reason: string };

export function access(path: string, day: DayStatus | null | undefined, opts: { frontline?: boolean } = {}): Access {
  if (opts.frontline && FRONTLINE_HIDDEN.includes(path)) return { mode: "hidden", reason: "This screen is for the owners. Your day is on four screens: Safety check, POS, Orders and End of day." };
  if (!day) return { mode: "open" }; // status not known (loading, or the server could not be reached): do not lock anyone out
  if (OWNER_SCREENS.includes(path)) {
    if (!WORKING.includes(day.phase)) return { mode: "open" };
    if (day.operator && !day.youAreOperator) return { mode: "open" }; // another owner, on their own login
    return { mode: "hidden", reason: "Owner screens are closed while the day is being run on this login. To see them, an owner signs in with their own account on another computer or window. They also open once the day is closed." };
  }
  if (day.previousDayOpen && path === "/finance") return { mode: "open" };
  if (OPEN_IN[day.phase].includes(path)) return { mode: "open" };
  return { mode: "locked", reason: lockReason(path, day) };
}

function lockReason(path: string, day: DayStatus): string {
  const how = `${day.next.label}: ${day.next.why}`;
  switch (day.phase) {
    case "idle": case "opening": return `Not yet. The day has not started. ${how}`;
    case "ready": return `Not yet. The register is not open, so orders cannot be taken. ${how}`;
    case "closing": return `Not now. The register is closed and the day is being wrapped up. ${how}`;
    case "closed": return path === "/pos" || path === "/orders" ? "The day is closed. Billing and orders open again with tomorrow's opening checks." : `The day is closed. ${how}`;
    default: return how;
  }
}

/** Where a person should land right after signing in. */
export function landing(day: DayStatus, can: (...p: string[]) => boolean, sections: { path: string; perms: string[] }[], opts: { frontline?: boolean } = {}): string {
  const usable = (p: string) => access(p, day, opts).mode === "open" && sections.some((s) => s.path === p && can(...s.perms));
  if (day.operator && !day.youAreOperator && usable("/")) return "/"; // a second owner arrives to look at the figures, not to run the till
  if (usable(day.next.path)) return day.next.path;
  const first = ["/safety-check", "/end-of-day", "/inventory", "/finance", "/approvals", "/"].find(usable);
  return first ?? "/";
}
