import { describe, expect, it } from "vitest";
import { type DayStatus, type Phase, access, landing } from "../src/flow";
import { SECTIONS } from "../src/sections";

const day = (phase: Phase, over: Partial<DayStatus> = {}): DayStatus => ({
  day: "2026-12-10", phase, operator: null, youAreOperator: false, registerOpen: phase === "trading", shiftNo: null, previousDayOpen: null,
  opening: { done: 0, total: 5 }, closing: { done: 0, total: 5 }, unverifiedDays: 0, steps: [], tomorrow: null,
  next: { path: "/safety-check", label: "Start", why: "" }, ...over,
});
const mode = (p: string, d: DayStatus | null) => access(p, d).mode;
const ROUTINE = ["/safety-check", "/pos", "/orders", "/end-of-day"];

describe("which screens are open at each stage", () => {
  it("opening checks come first: nothing else in the daily routine is open", () => {
    for (const ph of ["idle", "opening"] as const) {
      expect(mode("/safety-check", day(ph))).toBe("open");
      for (const p of ["/pos", "/orders", "/end-of-day", "/inventory", "/finance"]) expect(mode(p, day(ph))).toBe("locked");
    }
  });
  it("after the checks the POS opens (to start the day), but Orders waits for the register", () => {
    const d = day("ready");
    expect(mode("/pos", d)).toBe("open");
    expect(mode("/orders", d)).toBe("locked");
    expect(mode("/end-of-day", d)).toBe("locked");
  });
  it("while trading, POS and Orders (the two monitors), and the support screens, are open", () => {
    for (const p of [...ROUTINE, "/inventory", "/finance", "/approvals"]) expect(mode(p, day("trading"))).toBe("open");
  });
  it("closing: selling stops, wrap-up screens stay", () => {
    const d = day("closing");
    expect(mode("/pos", d)).toBe("locked");
    expect(mode("/orders", d)).toBe("locked");
    expect(mode("/end-of-day", d)).toBe("open");
    expect(mode("/finance", d)).toBe("open");
  });
  it("closed: only the wrap-up and verification screens; billing waits for tomorrow", () => {
    const d = day("closed");
    expect(mode("/pos", d)).toBe("locked");
    expect(access("/pos", d)).toMatchObject({ reason: expect.stringContaining("tomorrow") });
    expect(mode("/end-of-day", d)).toBe("open");
    expect(mode("/finance", d)).toBe("open");
  });
  it("an earlier day left open is closed on Finance, even before the day starts", () => {
    expect(mode("/finance", day("closing", { previousDayOpen: "2026-12-09" }))).toBe("open");
  });
  it("if the day's stage is not known, nobody is locked out", () => {
    for (const s of SECTIONS) expect(mode(s.path, null)).toBe("open");
  });
});

describe("owner screens", () => {
  const OWNER = ["/", "/reports", "/analysis", "/advisor", "/audit", "/menu", "/purchasing", "/connections"];
  it("are open before the day starts and after it is closed", () => {
    for (const ph of ["idle", "closed"] as const) for (const p of OWNER) expect(mode(p, day(ph))).toBe("open");
  });
  it("are hidden from the person running the day, in every working stage", () => {
    for (const ph of ["opening", "ready", "trading", "closing"] as const)
      for (const p of OWNER) expect(mode(p, day(ph, { operator: { id: "me", name: "Me" }, youAreOperator: true }))).toBe("hidden");
  });
  it("are open to a different owner signed in on their own login", () => {
    for (const p of OWNER) expect(mode(p, day("trading", { operator: { id: "a", name: "A" }, youAreOperator: false }))).toBe("open");
  });
  it("stay hidden from everyone when nobody is known to be running the day", () => {
    expect(mode("/reports", day("closing", { operator: null }))).toBe("hidden");
  });
});

describe("where a person lands after signing in", () => {
  const can = () => true;
  it("the person who starts the day lands on the opening checks", () => {
    expect(landing(day("idle"), can, SECTIONS)).toBe("/safety-check");
  });
  it("the next step is the POS once the checks are done", () => {
    expect(landing(day("ready", { next: { path: "/pos", label: "", why: "" }, operator: { id: "a", name: "A" }, youAreOperator: true }), can, SECTIONS)).toBe("/pos");
  });
  it("a second owner arriving mid-day lands on the dashboard, not the till", () => {
    expect(landing(day("trading", { next: { path: "/pos", label: "", why: "" }, operator: { id: "a", name: "A" }, youAreOperator: false }), can, SECTIONS)).toBe("/");
  });
  it("a person without POS rights is sent to the first screen they may use", () => {
    const noPos = (...p: string[]) => p.some((x) => x !== "pos.sell"); // "can" means: holds any one of these
    expect(landing(day("trading", { next: { path: "/pos", label: "", why: "" }, operator: { id: "a", name: "A" }, youAreOperator: true }), noPos, SECTIONS)).toBe("/safety-check");
  });
});
