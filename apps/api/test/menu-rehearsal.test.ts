import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { actor, call, makeEnv, signIn } from "./helpers.js";
import { type CatalogFile, loadCatalog, supplierFor } from "../src/catalogload.js";
import { checklistDefs, tickChecklist } from "../src/compliance.js";
import { computeTax } from "../src/billing.js";
import { closeShift, openShift, verifyShift } from "../src/cash.js";
import { dayStatus } from "../src/day.js";

// The owner's real menu and costs live in private/ (never committed). Without that file this rehearsal is skipped.
const FILE = new URL("../../../private/catalog.json", import.meta.url);
const run = existsSync(FILE) ? describe : describe.skip;

run("one full trading day with the Moon :11 Cafe menu: buy, receive, sell, give out, close", () => {
  it("works end to end and the numbers agree with the owner's costing sheet", async () => {
    const cat = JSON.parse(readFileSync(FILE, "utf8")) as CatalogFile & { dishes: { sheetCostPaise: number }[] };
    type Dish = CatalogFile["dishes"][number] & { sheetCostPaise: number };
    const env = await makeEnv();
    const J = async (user: string, method: "GET" | "POST", url: string, body?: unknown) => {
      const r = await call(env, await signIn(env, user), method, url, body, { "idempotency-key": `rh-${++seq}-${Math.random().toString(36).slice(2)}` });
      if (r.statusCode >= 300) throw new Error(`${user} ${method} ${url} -> ${r.statusCode} ${r.body}`);
      return r.json();
    };
    let seq = 0;
    const report: Record<string, unknown> = {};

    // 1. load the menu
    const owner = await actor(env, "owner1");
    const loaded = loadCatalog(env.ctx, owner, cat);
    report.loaded = { suppliers: loaded.suppliers, ingredients: loaded.ingredients, dishes: loaded.dishes, recipes: loaded.recipes, gst: loaded.gst };
    expect(loaded.ingredients).toBe(cat.ingredients.length);
    expect(loaded.dishes).toBe(cat.dishes.length);
    expect(loadCatalog(env.ctx, owner, cat)).toMatchObject({ suppliers: 0, ingredients: 0, dishes: 0, gst: false }); // running it again adds nothing

    // 2. purchase + inward: one pack of every ingredient, one order per supplier; a different login approves; goods received by pack
    const suppliers = (await J("purch", "GET", "/suppliers")) as { id: string; name: string }[];
    const sid = (n: string) => suppliers.find((s) => s.name === n)!.id;
    const bySupplier = new Map<string, typeof cat.ingredients>();
    for (const i of cat.ingredients) bySupplier.set(supplierFor(i.source), [...(bySupplier.get(supplierFor(i.source)) ?? []), i]);
    // packs to buy = what one of every dish uses, rounded up to whole packs
    const need = new Map<string, number>();
    for (const d of cat.dishes) for (const l of d.recipe.lines) need.set(l.ingredient, (need.get(l.ingredient) ?? 0) + l.qtyMilli);
    const packsOf = (i: (typeof cat.ingredients)[number]) => Math.max(1, Math.ceil((need.get(i.name) ?? 0) / i.packSizeMilli));
    let spendPaise = 0;
    for (const [name, items] of bySupplier) {
      const po = (await J("purch", "POST", "/purchase-orders", { supplierId: sid(name), note: "Rehearsal: enough packs for one of every dish", lines: items.map((i) => ({ productId: loaded.ids[i.name], qtyOrderedMilli: i.packSizeMilli * packsOf(i), expectedCostPaise: i.packPricePaise * packsOf(i) })) })) as { id: string };
      await J("owner2", "POST", `/purchase-orders/${po.id}/approve`);
      const detail = (await J("inv", "GET", `/purchase-orders/${po.id}`)) as { lines: { poLineId: string; productId: string }[] };
      const lines = detail.lines.map((l) => {
        const i = items.find((x) => loaded.ids[x.name] === l.productId)!;
        return { poLineId: l.poLineId, packs: packsOf(i), unitsPerPackMilli: i.packSizeMilli, acceptedCostPaise: i.packPricePaise * packsOf(i), ...(["vegetables", "dairy", "frozen"].includes(i.category) ? { expiryDate: "2026-12-20" } : {}) };
      });
      await J("inv", "POST", "/grns", { poId: po.id, deliveryRef: `REHEARSAL-${name}`, lines });
      spendPaise += items.reduce((a, i) => a + i.packPricePaise * packsOf(i), 0);
    }
    report.purchasedPaise = spendPaise;
    const stock = (await J("inv", "GET", "/stock")) as Record<string, unknown>[]; console.log("STOCK ROW", JSON.stringify(stock[0]), stock.length);
    expect(stock.length).toBeGreaterThanOrEqual(cat.ingredients.length);

    // 3. the day: opening checks, register, one of every dish sold (cash), a staff meal and some wastage given out, closing checks, count, close
    const cash = await actor(env, "cash");
    for (const sec of ["opening", "during", "closing"]) {
      for (const d of checklistDefs(env.ctx).filter((x) => x.section === sec)) {
        tickChecklist(env.ctx, cash, d.evidence === "reading" ? { itemKey: d.itemKey, readingC: d.readingKind === "freezer" ? -20 : d.readingKind === "hot_hold" ? 65 : 3, place: "Test" } : { itemKey: d.itemKey, result: "pass" });
      }
      if (sec === "opening") expect(dayStatus(env.ctx, cash).phase).toBe("ready");
      if (sec === "opening") openShift(env.ctx, cash, 200000);
    }
    // the bill total is what the customer pays: the price, plus GST when the owner has chosen to add it on top
    const pay = (price: number) => computeTax({ gstMode: cat.gst.mode, gstRateBp: Math.round(cat.gst.ratePercent * 100) }, price).payablePaise;
    const bills: { totalPaise?: number; netPaise?: number; taxPaise?: number }[] = [];
    let billed = 0;
    for (const d of cat.dishes) {
      const sale = (await J("cash", "POST", "/sales", { lines: [{ productId: loaded.ids[d.name], qtyMilli: 1000 }], payments: [pay(d.pricePaise) % 2 ? { method: "upi", amountPaise: pay(d.pricePaise), reference: `RHRSL-${d.sku}` } : { method: "cash", amountPaise: pay(d.pricePaise) }], service: "dine_in", tableLabel: "T1" })) as { totalPaise?: number; netPaise?: number; taxPaise?: number };
      bills.push(sale); billed += d.pricePaise;
    }
    report.bills = bills.length;
    report.billedPaise = billed;
    expect(bills.length).toBe(cat.dishes.length);

    const doc = (await J("inv", "POST", "/outward-docs", { docType: "wastage", reason: "Rehearsal: bun dropped", reasonCode: "accidental_damage", lines: [{ productId: loaded.ids["Burger Bun"], qtyMilli: 1000 }] })) as { id: string };
    const meal = (await J("inv", "POST", "/outward-docs", { docType: "staff_meal", reason: "Rehearsal: staff meal", recipient: "Staff", lines: [{ productId: loaded.ids["Veeba Eggless Professional Mayo"], qtyMilli: 100000 }] })) as { id: string };
    report.outward = [doc, meal];
    report.mealStatus = (await J("inv", "GET", `/outward-docs/${meal.id}`));

    const shift = env.db.prepare("SELECT id FROM shift").get() as { id: string };
    const cashSales = cat.dishes.filter((d) => !(pay(d.pricePaise) % 2)).reduce((a, d) => a + pay(d.pricePaise), 0);
    closeShift(env.ctx, cash, shift.id, 200000 + cashSales);
    expect(dayStatus(env.ctx, cash).phase).toBe("closed");
    verifyShift(env.ctx, await actor(env, "owner2"), shift.id);

    // 4. the numbers: stock used by the dishes costs what the owner's sheet says (to the rupee per dish, summed)
    const cogs = (env.db.prepare("SELECT COALESCE(SUM(-cost_delta_paise),0) c FROM stock_ledger WHERE movement_type = 'recipe_consumption'").get() as { c: number }).c;
    const sheet = (cat.dishes as Dish[]).reduce((a, d) => a + d.sheetCostPaise, 0);
    report.stockCostOfSalesPaise = cogs; report.sheetIngredientCostPaise = sheet;
    expect(Math.abs(cogs - sheet) / sheet).toBeLessThan(0.08); // wastage allowance (5%) is added by the sheet, not consumed at sale
    const audit = (await J("audit", "GET", "/audit/verify")) as { ok: boolean };
    expect(audit.ok).toBe(true);
    console.log("REHEARSAL REPORT", JSON.stringify(report, null, 1));
  }, 120_000);

  it("the live loader works a few items at a time and finishes with the same result", async () => {
    const cat = JSON.parse(readFileSync(FILE, "utf8")) as CatalogFile;
    const env = await makeEnv();
    const owner = await actor(env, "owner1");
    let rounds = 0, r;
    do { r = loadCatalog(env.ctx, owner, cat, 12); rounds++; } while (!r.complete && rounds < 40);
    expect(r.complete).toBe(true);
    expect(rounds).toBeGreaterThan(5);
    expect((env.db.prepare("SELECT COUNT(*) n FROM product").get() as { n: number }).n).toBe(cat.ingredients.length + cat.dishes.length);
    expect((env.db.prepare("SELECT COUNT(*) n FROM recipe").get() as { n: number }).n).toBe(cat.dishes.length);
    expect((env.db.prepare("SELECT COUNT(*) n FROM billing_config").get() as { n: number }).n).toBe(1);
  });
});
