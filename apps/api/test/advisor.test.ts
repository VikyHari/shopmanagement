import { describe, expect, it } from "vitest";
import { costWatch, expenseClasses, getTargets, pricingAdvice, scorecard, setExpenseClass, setTarget, stockPlanning } from "../src/advisor.js";
import { createProduct, createRecipeVersion, setPrice } from "../src/catalog.js";
import { recordExpense } from "../src/cash.js";
import { addLicence, complianceToday, inSafeRange, licences, logTemperature, tickChecklist } from "../src/compliance.js";
import { businessDay } from "../src/core.js";
import { createSale } from "../src/sales.js";
import { setBillingConfig } from "../src/billing.js";
import { call, signIn } from "./helpers.js";
import { code, KG, PCS, stocked } from "./fixtures.js";

/** Cola 25 rupees cost / 40 price; a Chicken Roll (24 rupees cost / 150 price); water 10 cost / 20 price. */
async function shop() {
  const s = await stocked();
  const { ctx } = s.env;
  setPrice(ctx, s.owner, s.cola, 4000);
  const roll = createProduct(ctx, s.owner, { sku: "ROLL", name: "Chicken Roll", categoryCode: "chicken", productLine: "prepared", baseUom: "pcs" });
  createRecipeVersion(ctx, s.owner, roll, { yieldQtyMilli: 1000, lines: [{ inputProductId: s.chicken, qtyMilli: 200_000 }] });
  setPrice(ctx, s.owner, roll, 15000);
  const water = createProduct(ctx, s.owner, { sku: "WTR", name: "Water", categoryCode: "beverages", productLine: "packaged", baseUom: "pcs", mrpPaise: 2000, perishable: false });
  setPrice(ctx, s.owner, water, 2000);
  s.receive(water, 20 * PCS, 20000, "2027-06-01", "W-1");
  return { ...s, roll, water };
}

const upi = (paise: number, n = 1) => [{ method: "upi" as const, amountPaise: paise, reference: `R${n}-${Math.random().toString(36).slice(2, 7)}` }];

describe("pricing advice", () => {
  it("works out cost, food cost %, the price that hits the target, and says when the cost is unknown", async () => {
    const s = await stocked();
    const { ctx } = s.env;
    setPrice(ctx, s.owner, s.cola, 4000);
    const roll = createProduct(ctx, s.owner, { sku: "ROLL", name: "Chicken Roll", categoryCode: "chicken", productLine: "prepared", baseUom: "pcs" });
    createRecipeVersion(ctx, s.owner, roll, { yieldQtyMilli: 1000, lines: [{ inputProductId: s.chicken, qtyMilli: 200_000 }] });
    setPrice(ctx, s.owner, roll, 15000);
    createProduct(ctx, s.owner, { sku: "NEW", name: "New Item", categoryCode: "beverages", productLine: "packaged", baseUom: "pcs", mrpPaise: 1000, perishable: false });
    const day = businessDay(ctx.now());
    const a = pricingAdvice(ctx, day, day);
    const cola = a.items.find((i) => i.productId === s.cola)!;
    expect(cola.costPaise).toBe(2500);
    expect(cola.foodCostBp).toBe(6250);
    expect(cola.status).toBe("high_cost");
    expect(cola.suggestedNetPaise).toBe(8334); // 2500 / 0.30, rounded up
    expect(cola.suggestedPricePaise).toBe(8500); // rounded up to the next Rs 5
    const r = a.items.find((i) => i.productId === roll)!;
    expect(r.costPaise).toBe(2400);
    expect(r.status).toBe("ok");
    expect(a.items.find((i) => i.name === "New Item")!.status).toBe("cost_unknown");
    expect(a.menuEngineeringReady).toBe(false);
    expect(a.totals.priceProblems).toBe(1);
  });

  it("a price below cost is a loss", async () => {
    const s = await stocked();
    const { ctx } = s.env;
    setPrice(ctx, s.owner, s.cola, 2000);
    const day = businessDay(ctx.now());
    expect(pricingAdvice(ctx, day, day).items.find((i) => i.productId === s.cola)!.status).toBe("loss");
  });

  it("inclusive GST is taken out of the price before judging it", async () => {
    const s = await stocked();
    const { ctx } = s.env;
    const day = businessDay(ctx.now());
    setPrice(ctx, s.owner, s.cola, 4000);
    setBillingConfig(ctx, s.owner, { gstMode: "inclusive", gstRatePercent: 5, reason: "test" });
    const c = pricingAdvice(ctx, day, day).items.find((i) => i.productId === s.cola)!;
    expect(c.netPricePaise).toBe(3810); // 4000 / 1.05
    expect(c.foodCostBp).toBe(6562);
  });

  it("labels items Star, Plowhorse or Dog from real sales once there are enough, and adds the advice", async () => {
    const s = await shop();
    const { ctx } = s.env;
    for (let i = 0; i < 12; i++) createSale(ctx, s.cash, { lines: [{ productId: s.cola, qtyMilli: 1000 }], payments: upi(4000, i) });
    for (let i = 0; i < 6; i++) createSale(ctx, s.cash, { lines: [{ productId: s.roll, qtyMilli: 1000 }], payments: upi(15000, i) });
    for (let i = 0; i < 2; i++) createSale(ctx, s.cash, { lines: [{ productId: s.water, qtyMilli: 1000 }], payments: upi(2000, i) });
    const day = businessDay(ctx.now());
    const a = pricingAdvice(ctx, day, day);
    expect(a.menuEngineeringReady).toBe(true);
    const cls = (id: string) => a.items.find((i) => i.productId === id)!.menuClass;
    expect(cls(s.roll)).toBe("star");
    expect(cls(s.cola)).toBe("plowhorse");
    expect(cls(s.water)).toBe("dog");
    expect(a.items.find((i) => i.productId === s.cola)!.advice).toMatch(/Sells a lot but earns little/);
    expect(a.items.find((i) => i.productId === s.cola)!.extraProfitIfRepricedPaise).toBeGreaterThan(0);
  });
});

describe("supplier prices and stock planning", () => {
  it("flags an ingredient that got dearer and names the dishes it affects", async () => {
    const s = await shop();
    s.receive(s.chicken, 10 * KG, 150000, "2027-01-10", "CH-2"); // 25% dearer per kg
    const w = costWatch(s.env.ctx);
    const c = w.items.find((i) => i.productId === s.chicken)!;
    expect(c.changeBp).toBe(2500);
    expect(c.status).toBe("up");
    expect(c.affectsDishes).toEqual(["Chicken Roll"]);
    expect(c.advice).toMatch(/Chicken Roll/);
  });

  it("shows days of cover, a suggested minimum and stock that will expire before it is used", async () => {
    const s = await shop();
    const { ctx } = s.env;
    for (let i = 0; i < 6; i++) createSale(ctx, s.cash, { lines: [{ productId: s.cola, qtyMilli: 3000 }], payments: upi(12000, i) });
    const p = stockPlanning(ctx).items;
    const cola = p.find((i) => i.productId === s.cola)!;
    expect(cola.usedPerDayMilli).toBe(18_000); // 18 pcs sold on the first day of data
    expect(cola.onHandMilli).toBe(2_000);
    expect(cola.status).toBe("reorder");
    expect(cola.suggestedMinimumMilli).toBe(54_000); // 18 pcs x (2 delivery days + 1)
    expect(p.find((i) => i.productId === s.water)!.status).toBe("no_usage");
  });
});

describe("targets, expense classes and the scorecard", () => {
  it("shows unknown until there is enough data, then judges against targets; never guesses an unclassified expense", async () => {
    const s = await shop();
    const { ctx } = s.env;
    const day = businessDay(ctx.now());
    expect(scorecard(ctx, day, day).kpis.every((k) => k.status === "unknown")).toBe(true);
    for (let i = 0; i < 10; i++) createSale(ctx, s.cash, { lines: [{ productId: s.cola, qtyMilli: 1000 }], payments: upi(4000, i) });
    recordExpense(ctx, s.mgr, { category: "Salary", description: "cook", amountPaise: 12000, paidVia: "bank" });
    let sc = scorecard(ctx, day, day);
    const k = (key: string) => sc.kpis.find((x) => x.key === key)!;
    expect(k("food_cost").valueBp).toBe(6250);
    expect(k("food_cost").status).toBe("bad");
    expect(k("labour").status).toBe("unknown"); // Salary is not classified yet
    expect(sc.unclassifiedExpenses).toEqual([{ category: "Salary", paise: 12000 }]);
    expect(expenseClasses(ctx)).toEqual([{ category: "Salary", class: null, suggested: "labour" }]);

    setExpenseClass(ctx, s.owner, "Salary", "labour");
    sc = scorecard(ctx, day, day);
    expect(k("labour").valueBp).toBe(3000); // 12,000 of 40,000
    expect(k("labour").status).toBe("ok");
    expect(k("prime_cost").valueBp).toBe(9250);
    expect(k("prime_cost").status).toBe("bad");
    expect(sc.breakEvenSalesPerDayPaise).toBeGreaterThan(0);
  });

  it("only an owner changes a target; each change keeps its reason; bad values are refused", async () => {
    const s = await stocked();
    const { ctx } = s.env;
    expect(await code(() => setTarget(ctx, s.cash, "food_cost_bp", 2500, "x"))).toBe("forbidden");
    expect(await code(() => setTarget(ctx, s.owner, "food_cost_bp", 2500, " "))).toBe("reason_required");
    expect(await code(() => setTarget(ctx, s.owner, "food_cost_bp", 20000, "too big"))).toBe("bad_target");
    expect(await code(() => setTarget(ctx, s.owner, "nope", 1, "x"))).toBe("bad_target");
    expect(getTargets(ctx).find((t) => t.key === "food_cost_bp")).toMatchObject({ value: 3000, isDefault: true });
    setTarget(ctx, s.owner, "food_cost_bp", 3200, "chicken costs more");
    expect(getTargets(ctx).find((t) => t.key === "food_cost_bp")).toMatchObject({ value: 3200, isDefault: false, reason: "chicken costs more" });
    expect(() => s.env.db.prepare("DELETE FROM business_target").run()).toThrow(/append-only/);
  });

  it("over the API: the playbook is readable by any signed-in person; the advisor needs reporting access", async () => {
    const s = await stocked();
    const day = businessDay(s.env.ctx.now());
    const cash = await signIn(s.env, "cash");
    const pb = (await call(s.env, cash, "GET", "/playbook")).json();
    expect(pb.sections.map((x: { id: string }) => x.id)).toEqual(expect.arrayContaining(["operations", "cost", "safety", "sales", "people", "pricing", "start"]));
    expect(pb.sections.every((x: { dos: string[]; donts: string[] }) => x.dos.length > 3 && x.donts.length > 3)).toBe(true);
    expect((await call(s.env, cash, "GET", `/advisor/pricing?from=${day}&to=${day}`)).statusCode).toBe(403);
    const owner = await signIn(s.env, "owner1");
    expect((await call(s.env, owner, "GET", `/advisor/pricing?from=${day}&to=${day}`)).statusCode).toBe(200);
    expect((await call(s.env, owner, "GET", "/advisor/targets")).json().targets.length).toBeGreaterThan(5);
  });
});

describe("food safety records", () => {
  it("accepts safe readings, refuses an unsafe one without an action, and records it permanently", async () => {
    const s = await stocked();
    const { ctx } = s.env;
    expect(inSafeRange("chiller", 40)).toBe(true);
    expect(inSafeRange("chiller", 60)).toBe(false);
    expect(inSafeRange("freezer", -180)).toBe(true);
    expect(inSafeRange("freezer", -100)).toBe(false);
    expect(inSafeRange("hot_hold", 590)).toBe(false);
    expect(logTemperature(ctx, s.cash, { kind: "chiller", place: "Chiller 1", readingC: 3.5 }).inRange).toBe(true);
    expect(await code(() => logTemperature(ctx, s.cash, { kind: "chiller", place: "Chiller 1", readingC: 9 }))).toBe("action_required");
    expect(await code(() => logTemperature(ctx, s.cash, { kind: "chiller", place: "", readingC: 3 }))).toBe("place_required");
    expect(await code(() => logTemperature(ctx, s.cash, { kind: "oven", place: "x", readingC: 3 }))).toBe("bad_kind");
    expect(logTemperature(ctx, s.cash, { kind: "freezer", place: "Freezer 1", readingC: -12, actionTaken: "Door was open; closed it and rechecked in 30 min" }).inRange).toBe(false);
    const t = complianceToday(ctx);
    expect(t.tempsToday).toBe(2);
    expect(t.outOfRangeToday).toBe(1);
    expect(t.problems[0]).toMatch(/Freezer 1 was -12 degrees C/);
    expect(() => s.env.db.prepare("UPDATE temp_log SET reading_c10 = 0").run()).toThrow(/append-only/);
  });

  it("ticks each checklist item once a day under a name, and a reading item needs the reading", async () => {
    const s = await stocked();
    const { ctx } = s.env;
    expect(tickChecklist(ctx, s.cash, { itemKey: "open_handwash" }).already).toBe(false);
    expect(tickChecklist(ctx, s.owner, { itemKey: "open_handwash" }).already).toBe(true);
    expect(await code(() => tickChecklist(ctx, s.cash, { itemKey: "open_chiller_temp" }))).toBe("reading_required");
    expect(await code(() => tickChecklist(ctx, s.cash, { itemKey: "nope" }))).toBe("bad_item");
    // a reading item is range-checked and also lands in the temperature log
    expect(await code(() => tickChecklist(ctx, s.cash, { itemKey: "open_chiller_temp", readingC: 8 }))).toBe("action_required");
    expect(tickChecklist(ctx, s.cash, { itemKey: "open_chiller_temp", readingC: 3, place: "Chiller 1" }).inRange).toBe(true);
    expect(complianceToday(ctx).temps).toMatchObject([{ kind: "chiller", place: "Chiller 1", readingC: 3, inRange: true }]);
    const t = complianceToday(ctx);
    expect(t.items.find((i) => i.key === "open_handwash")).toMatchObject({ done: true, doneBy: "cash" });
    expect(t.dailyDone).toBe(2);
  });

  it("warns before a licence expires and when it has expired; a renewal replaces the old record in view", async () => {
    const s = await stocked();
    const { ctx } = s.env;
    expect(complianceToday(ctx).notes[0]).toMatch(/No licence is recorded/);
    expect(await code(() => addLicence(ctx, s.cash, { name: "FSSAI", number: "1", expiresOn: "2027-01-01" }))).toBe("forbidden");
    expect(await code(() => addLicence(ctx, s.owner, { name: "FSSAI", number: "1", expiresOn: "01/01/2027" }))).toBe("bad_date");
    addLicence(ctx, s.owner, { name: "FSSAI licence", number: "10020001", authority: "State", expiresOn: "2026-12-30" }); // 20 days from the fixture date
    addLicence(ctx, s.owner, { name: "Trade licence", number: "T-9", expiresOn: "2026-12-01" });
    const l = licences(ctx);
    expect(l.find((x) => x.name === "FSSAI licence")!.status).toBe("expiring");
    expect(l.find((x) => x.name === "Trade licence")!.status).toBe("expired");
    expect(complianceToday(ctx).problems.join(" ")).toMatch(/Trade licence expired.*Renew immediately/);
    addLicence(ctx, s.owner, { name: "FSSAI licence", number: "10020001", expiresOn: "2027-12-30" });
    expect(licences(ctx).find((x) => x.name === "FSSAI licence")!.status).toBe("valid");
  });
});
