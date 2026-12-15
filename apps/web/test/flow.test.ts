import { describe, expect, it } from "vitest";
import { type DayStatus, type Phase, access, landing } from "../src/flow";
import { SECTIONS } from "../src/sections";

const day = (phase: Phase, over: Partial<DayStatus> = {}): DayStatus => ({
  day: "2026-12-10", phase, operator: null, youAreOperator: false, registerOpen: phase === "trading", shiftNo: null, previousDayOpen: null,
  opening: { done: 0, total: 5 }, closing: { done: 0, total: 5 }, unverifiedDays: 0, steps: [], tomorrow: null,
  next: { path: "/safety-check", label: "Start", why: "" }, ...over,
});
const till = (p: string, d: DayStatus | null) => access(p, d, { frontline: true }).mode;
const owner = (p: string, d: DayStatus | null) => access(p, d).mode;
const ROUTINE = ["/safety-check", "/pos", "/orders", "/end-of-day"];

describe("the till login's day, stage by stage", () => {
  it("opening checks come first: nothing else is open", () => {
    for (const ph of ["idle", "opening"] as const) {
      expect(till("/safety-check", day(ph))).toBe("open");
      for (const p of ["/pos", "/orders", "/end-of-day"]) expect(till(p, day(ph))).toBe("locked");
    }
  });
  it("after the checks the POS opens (to start the day), but Orders waits for the register", () => {
    const d = day("ready");
    expect(till("/pos", d)).toBe("open");
    expect(till("/orders", d)).toBe("locked");
    expect(till("/end-of-day", d)).toBe("locked");
  });
  it("while trading, the four day screens are open", () => {
    for (const p of ROUTINE) expect(till(p, day("trading"))).toBe("open");
  });
  it("closing: selling stops, End of day stays", () => {
    const d = day("closing");
    expect(till("/pos", d)).toBe("locked");
    expect(till("/orders", d)).toBe("locked");
    expect(till("/end-of-day", d)).toBe("open");
  });
  it("closed: billing waits for tomorrow", () => {
    const d = day("closed");
    expect(till("/pos", d)).toBe("locked");
    expect(access("/pos", d, { frontline: true })).toMatchObject({ reason: expect.stringContaining("tomorrow") });
    expect(till("/end-of-day", d)).toBe("open");
  });
  it("an earlier day left open is closed on End of day", () => {
    expect(till("/end-of-day", day("closing", { previousDayOpen: "2026-12-09" }))).toBe("open");
  });
  it("owner screens, Inventory, Finance and Approvals are not part of the till's day", () => {
    for (const p of ["/", "/reports", "/staff", "/inventory", "/finance", "/approvals"]) expect(till(p, day("trading"))).toBe("hidden");
  });
  it("if the day's stage is not known, the day's screens are not locked", () => {
    for (const p of ROUTINE) expect(till(p, null)).toBe("open");
  });
});

describe("owners have every screen, always", () => {
  it("nothing is locked or hidden at any stage, whoever ran the day", () => {
    for (const ph of ["idle", "opening", "ready", "trading", "closing", "closed"] as const)
      for (const s of SECTIONS) expect(owner(s.path, day(ph, { operator: { id: "a", name: "A" }, youAreOperator: true }))).toBe("open");
  });
});

describe("where a person lands after signing in", () => {
  const can = () => true;
  it("the till login starts on the opening checks", () => {
    expect(landing(day("idle"), can, SECTIONS, { frontline: true })).toBe("/safety-check");
  });
  it("the till login's next step is the POS once the checks are done", () => {
    expect(landing(day("ready", { next: { path: "/pos", label: "", why: "" } }), can, SECTIONS, { frontline: true })).toBe("/pos");
  });
  it("an owner always lands on the dashboard", () => {
    expect(landing(day("trading", { next: { path: "/pos", label: "", why: "" } }), can, SECTIONS)).toBe("/");
  });
});
