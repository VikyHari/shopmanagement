import { describe, expect, it } from "vitest";
import { call, makeEnv, signIn, PASSWORD } from "./helpers.js";
import { closeShift, openShift, verifyShift } from "../src/cash.js";
import { tickChecklist, checklistDefs } from "../src/compliance.js";
import { authenticate } from "../src/auth.js";
import { dayStatus } from "../src/day.js";

async function who(env: Awaited<ReturnType<typeof makeEnv>>, name: string) {
  return authenticate(env.ctx, await signIn(env, name))!;
}
const tickAll = (env: Awaited<ReturnType<typeof makeEnv>>, u: ReturnType<typeof authenticate> & object, section: string) => {
  for (const d of checklistDefs(env.ctx).filter((x) => x.section === section)) {
    tickChecklist(env.ctx, u, d.evidence === "reading" ? { itemKey: d.itemKey, readingC: d.readingKind === "freezer" ? -20 : d.readingKind === "hot_hold" ? 65 : 3, place: "Test" } : { itemKey: d.itemKey, result: "pass" });
  }
};

describe("the day's stage", () => {
  it("walks idle -> opening -> ready -> trading -> closing -> closed, and the next screen follows", async () => {
    const env = await makeEnv();
    const cash = await who(env, "cash"), owner = await who(env, "owner1");
    expect(dayStatus(env.ctx, cash).phase).toBe("idle");
    expect(dayStatus(env.ctx, cash).next.path).toBe("/safety-check");
    expect(dayStatus(env.ctx, cash).operator).toBeNull();

    // one opening check ticked: the day has begun, and the person doing it is running it
    const first = checklistDefs(env.ctx).find((d) => d.section === "opening" && d.evidence === "tick")!;
    tickChecklist(env.ctx, cash, { itemKey: first.itemKey, result: "pass" });
    let s = dayStatus(env.ctx, cash);
    expect(s.phase).toBe("opening");
    expect(s.operator?.name).toBe("cash");
    expect(s.youAreOperator).toBe(true);
    expect(dayStatus(env.ctx, owner).youAreOperator).toBe(false);
    expect(s.steps.find((x) => x.state === "current")?.key).toBe("open_checks");

    tickAll(env, cash, "opening");
    s = dayStatus(env.ctx, cash);
    expect(s.phase).toBe("ready");
    expect(s.next.path).toBe("/pos");

    openShift(env.ctx, cash, 100000);
    s = dayStatus(env.ctx, cash);
    expect(s.phase).toBe("trading");
    expect(s.registerOpen).toBe(true);
    expect(s.shiftNo).toBe("DAY-2026-12-10");

    const sh = env.db.prepare("SELECT id FROM shift").get() as { id: string };
    closeShift(env.ctx, cash, sh.id, 100000);
    s = dayStatus(env.ctx, cash);
    expect(s.phase).toBe("closing"); // register closed, closing checks still to do
    expect(s.next.path).toBe("/end-of-day");
    expect(s.tomorrow).not.toBeNull();

    tickAll(env, cash, "closing");
    s = dayStatus(env.ctx, cash);
    expect(s.phase).toBe("closed");
    expect(s.operator).toBeNull();
    expect(s.steps.find((x) => x.key === "verify")?.state).toBe("current");
    expect(s.tomorrow?.unverifiedDays).toBe(1);

    verifyShift(env.ctx, owner, sh.id);
    s = dayStatus(env.ctx, owner);
    expect(s.steps.every((x) => x.state === "done")).toBe(true);
    expect(s.tomorrow?.unverifiedDays).toBe(0);

    // the next business day starts again from the top
    env.clock.t += 24 * 3_600_000;
    expect(dayStatus(env.ctx, cash).phase).toBe("idle");
  });

  it("an earlier day left open comes first, whatever else is done", async () => {
    const env = await makeEnv();
    const cash = await who(env, "cash");
    openShift(env.ctx, cash, 100000);
    env.clock.t += 24 * 3_600_000;
    const s = dayStatus(env.ctx, cash);
    expect(s.phase).toBe("closing");
    expect(s.previousDayOpen).toBe("2026-12-10");
    expect(s.next.path).toBe("/end-of-day");
  });

  it("the person at the POS is the operator, and the route works for any signed-in user", async () => {
    const env = await makeEnv();
    const tok = await signIn(env, "owner1");
    await call(env, tok, "POST", "/pos/session/start", { password: PASSWORD });
    const mine = (await call(env, tok, "GET", "/day/status")).json();
    expect(mine.operator.name).toBe("owner1");
    expect(mine.youAreOperator).toBe(true);
    const other = (await call(env, await signIn(env, "owner2"), "GET", "/day/status")).json();
    expect(other.youAreOperator).toBe(false);
    expect(other.operator.name).toBe("owner1");
    expect((await call(env, "", "GET", "/day/status")).statusCode).toBe(401);
  });
});

describe("staff logins", () => {
  it("an owner lists staff and creates a cashier who then has the whole day's work and nothing more", async () => {
    const env = await makeEnv();
    const tok = await signIn(env, "owner1");
    const made = await call(env, tok, "POST", "/users", { username: "till-1", fullName: "Till One", password: "a-long-test-password", roles: ["cashier"] });
    expect(made.statusCode).toBe(201);
    const list = (await call(env, tok, "GET", "/users")).json() as { username: string; roles: string[]; active: boolean }[];
    expect(list.find((u) => u.username === "till-1")).toMatchObject({ roles: ["cashier"], active: true });
    expect(JSON.stringify(list)).not.toMatch(/password|hash/i);
    // the new cashier can run the day end to end but cannot manage users
    const ct = await signIn(env, "cash");
    expect((await call(env, ct, "GET", "/users")).statusCode).toBe(403);
    const me = (await call(env, ct, "GET", "/me")).json() as { permissions: string[] };
    for (const p of ["pos.sell", "cash.close", "stock.count"]) expect(me.permissions).toContain(p);
    for (const p of ["user.manage", "reports.business", "cash.verify"]) expect(me.permissions).not.toContain(p);
  });
});

describe("shared super admin login", () => {
  it("holds every owner right, must name an owner, and that name is the one shown as in charge for the day", async () => {
    const env = await makeEnv();
    const tok = await signIn(env, "owner1");
    expect((await call(env, tok, "POST", "/users", { username: "super", fullName: "Super Admin", password: "a-long-test-password", roles: ["super_admin"] })).statusCode).toBe(201);
    const st = await signIn(env, "super", "a-long-test-password");
    const me = (await call(env, st, "GET", "/me")).json() as { permissions: string[] };
    for (const p of ["user.manage", "reports.business", "cash.verify", "stock.adjust.approve", "purchase.approve"]) expect(me.permissions).toContain(p);
    for (const p of ["pos.sell", "stock.count", "cash.close"]) expect(me.permissions).not.toContain(p); // the day's work is the cashier's
    const choices = (await call(env, st, "GET", "/acting/choices")).json() as { names: string[] };
    expect(choices.names.length).toBeGreaterThan(0);
    expect((await call(env, st, "POST", "/acting", { name: "Somebody Else" })).statusCode).toBe(400);
    expect((await call(env, tok, "GET", "/acting/choices")).statusCode).toBe(403); // a personal owner login is never asked
    const name = choices.names[0]!;
    expect((await call(env, st, "POST", "/acting", { name })).statusCode).toBe(200);
    const key = ((await call(env, st, "GET", "/safety/today")).json().items as { key: string; section: string; needsReading: boolean }[]).find((i) => i.section === "opening" && !i.needsReading)!.key;
    expect((await call(env, st, "POST", "/safety/checklist", { itemKey: key, result: "pass" })).statusCode).toBe(403); // the super admin watches the day, it does not record it
    expect((await call(env, st, "GET", "/tables")).statusCode).toBe(200); // but it sets the tables up, so it must be able to see them
    const ct = await signIn(env, "cash");
    expect((await call(env, ct, "POST", "/safety/checklist", { itemKey: key, result: "pass" })).statusCode).toBe(200);
    expect((await call(env, st, "GET", "/safety/today")).statusCode).toBe(200); // but it can read the report
    expect((await call(env, st, "POST", "/shifts", { openingFloatPaise: 100000 })).statusCode).toBe(403);
    const d = (await call(env, st, "GET", "/day/status")).json() as { inCharge: { name: string } | null; operator: { name: string } | null };
    expect(d.inCharge?.name).toBe(name);
    expect(d.operator?.name).toBe("cash"); // the cashier is running the day
  });
});

describe("owner names (audit only, no login)", () => {
  it("the super admin's name list comes from owner names, so it works with no owner login at all", async () => {
    const env = await makeEnv();
    const tok = await signIn(env, "owner1");
    expect((await call(env, tok, "POST", "/owner-names", { name: "Lakshman" })).statusCode).toBe(201);
    expect((await call(env, tok, "POST", "/owner-names", { name: "lakshman" })).statusCode).toBe(409);
    await call(env, tok, "POST", "/users", { username: "super", fullName: "Super Admin", password: "a-long-test-password", roles: ["super_admin"] });
    const st = await signIn(env, "super", "a-long-test-password");
    expect(((await call(env, st, "GET", "/acting/choices")).json() as { names: string[] }).names).toContain("Lakshman");
    expect((await call(env, st, "POST", "/acting", { name: "Lakshman" })).statusCode).toBe(200);
    const list = (await call(env, st, "GET", "/owner-names")).json() as { id: string; name: string }[];
    expect((await call(env, st, "POST", `/owner-names/${list[0]!.id}/off`, {})).statusCode).toBe(200);
    expect(((await call(env, st, "GET", "/acting/choices")).json() as { names: string[] }).names).not.toContain("Lakshman");
  });
});

describe("blind cash count and wording fix", () => {
  it("the cashier's data does not carry the expected cash while the register is open; the super admin sees it", async () => {
    const env = await makeEnv();
    const cash = await who(env, "cash");
    openShift(env.ctx, cash, 100000);
    const ct = await signIn(env, "cash");
    const mine = (await call(env, ct, "GET", "/shifts/current")).json() as { expectedCashPaise: number | null; openingFloatPaise: number };
    expect(mine.expectedCashPaise).toBeNull();
    expect(mine.openingFloatPaise).toBe(100000);
    const ot = await signIn(env, "owner1");
    expect(((await call(env, ot, "GET", "/shifts/current")).json() as { expectedCashPaise: number }).expectedCashPaise).toBe(100000);
  });
  it("an old opening-cash wording is replaced by a new version, once", async () => {
    const env = await makeEnv();
    const ot = await signIn(env, "owner1");
    await call(env, ot, "GET", "/safety/today");
    const stamp = (v: number, label: string) => env.db.prepare("UPDATE checklist_def SET label = ? WHERE item_key = 'open_cash_float' AND version = ?").run(label, v);
    env.db.exec("DROP TRIGGER IF EXISTS checklist_def_no_update");
    stamp(1, "Cash register started with the opening cash counted");
    await call(env, ot, "GET", "/safety/today"); await call(env, ot, "GET", "/safety/today");
    const rowsNow = env.db.prepare("SELECT version, label FROM checklist_def WHERE item_key = 'open_cash_float' ORDER BY version").all() as { version: number; label: string }[];
    expect(rowsNow.map((r) => r.version)).toEqual([1, 2]);
    expect(rowsNow[1]!.label).toBe("Opening cash counted and ready to put in the register");
  });
});

describe("setup checklist", () => {
  it("lists what a new shop still has to enter, without inventing anything; the till login cannot read it", async () => {
    const env = await makeEnv();
    const owner = await signIn(env, "owner1");
    const r = (await call(env, owner, "GET", "/setup/status")).json() as { steps: { key: string; done: boolean }[]; total: number };
    expect(r.total).toBe(10);
    const by = Object.fromEntries(r.steps.map((x) => [x.key, x.done]));
    expect(by.gst).toBe(false);
    expect(by.licence).toBe(false);
    const cash = await signIn(env, "cash");
    expect((await call(env, cash, "GET", "/setup/status")).statusCode).toBe(403);
  });
});
