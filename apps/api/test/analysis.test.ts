import { describe, expect, it } from "vitest";
import { createProduct, setPrice, updateProduct } from "../src/catalog.js";
import { openShift } from "../src/cash.js";
import { analysis } from "../src/analysis.js";
import { businessDay } from "../src/core.js";
import { createOutwardDoc } from "../src/outward.js";
import { recordExpense } from "../src/cash.js";
import { createSale } from "../src/sales.js";
import { paySupplier } from "../src/supplierpay.js";
import { code, stocked } from "./fixtures.js";
import { call, signIn } from "./helpers.js";

async function shopWithStorage() {
  const s = await stocked();
  updateProduct(s.env.ctx, s.owner, s.chicken, { storageType: "chiller" });
  updateProduct(s.env.ctx, s.owner, s.cola, { storageType: "dry" });
  createProduct(s.env.ctx, s.owner, { sku: "ICE", name: "Frozen peas", categoryCode: "frozen", productLine: "input", baseUom: "g", storageType: "freezer" });
  createProduct(s.env.ctx, s.owner, { sku: "MYS", name: "Mystery sauce", categoryCode: "raw_material", productLine: "input", baseUom: "g" }); // storage deliberately not set
  setPrice(s.env.ctx, s.owner, s.cola, 4000);
  openShift(s.env.ctx, s.cash, 100_000);
  return s;
}

describe("analysis page", () => {
  it("storage type is dry, chiller or freezer; invalid values are refused and unset items are reported, not guessed", async () => {
    const s = await shopWithStorage();
    expect(await code(() => updateProduct(s.env.ctx, s.owner, s.cola, { storageType: "warm" as "dry" }))).toBe("bad_storage");
    const day = businessDay(s.env.ctx.now());
    const a = analysis(s.env.ctx, day, day);
    const by = Object.fromEntries(a.inventory.byStorage.map((x) => [x.storage, x]));
    expect(by.chiller).toMatchObject({ items: 1, valuePaise: 120_000 }); // 10 kg chicken
    expect(by.dry).toMatchObject({ items: 1, valuePaise: 50_000 }); // 20 cola
    expect(by.freezer).toMatchObject({ items: 1, valuePaise: 0, itemsWithStock: 0 });
    expect(by.unset).toMatchObject({ items: 1 });
    expect(a.inventory.unassigned).toEqual(["Mystery sauce"]);
    expect(a.inventory.totalValuePaise).toBe(170_000);
    expect(a.flags.find((f) => f.key === "no_storage")).toMatchObject({ severity: "warn", count: 1 });
  });

  it("covers sales, margin, payments, categories, hours, waste, expenses, supplier payments and cash in one read", async () => {
    const s = await shopWithStorage();
    createSale(s.env.ctx, s.cash, { lines: [{ productId: s.cola, qtyMilli: 3000 }], payments: [{ method: "cash", amountPaise: 8000 }, { method: "upi", amountPaise: 4000, reference: "U1" }] });
    createOutwardDoc(s.env.ctx, s.inv, { docType: "wastage", reason: "dropped", reasonCode: "accidental_damage", lines: [{ productId: s.cola, qtyMilli: 2000 }] });
    recordExpense(s.env.ctx, s.mgr, { category: "Gas", description: "cylinder", amountPaise: 60_000, paidVia: "cash" });
    paySupplier(s.env.ctx, s.owner, { supplierId: s.supplierId, amountPaise: 20_000, method: "gpay", reference: "G1" });
    const day = businessDay(s.env.ctx.now());
    const a = analysis(s.env.ctx, day, day);

    expect(a.sales.totals).toMatchObject({ bills: 1, netPaise: 12_000, cogsPaise: 7_500, marginPaise: 4_500, avgBillPaise: 12_000, taxPaise: 0 });
    expect(a.sales.byDay).toEqual([{ day, bills: 1, netPaise: 12_000, marginPaise: 4_500 }]);
    expect(a.sales.byPayment.map((p) => [p.method, p.paise])).toEqual(expect.arrayContaining([["cash", 8000], ["upi", 4000]]));
    expect(a.sales.byCategory[0]).toMatchObject({ category: "Beverages", revenuePaise: 12_000, marginPaise: 4_500 });
    expect(a.sales.byHour).toHaveLength(1);
    expect(a.sales.topItems[0]).toMatchObject({ name: "Cola 250ml", qtyMilli: 3000 });
    expect(a.sales.byWeekday.reduce((x, d) => x + d.netPaise, 0)).toBe(12_000);
    expect(a.sales.previous.netPaise).toBe(0);

    expect(a.inventory.wastage.totalCostPaise).toBe(5_000); // 2 cola at 25
    expect(a.inventory.wastage.byStorage).toEqual([{ storage: "dry", costPaise: 5_000 }]);
    expect(a.inventory.movement.map((m) => m.type)).toEqual(expect.arrayContaining(["grn_in", "sale_out", "wastage"]));
    expect(a.money.expenses).toMatchObject({ totalPaise: 60_000, byCategory: { Gas: 60_000 } });
    expect(a.money.supplierPaymentsPaise).toBe(20_000);
    expect(a.purchasing.totalOutstandingPaise).toBe(150_000);
    expect(a.purchasing.bySupplier[0]).toMatchObject({ receivedInPeriodPaise: 170_000, paidInPeriodPaise: 20_000, outstandingPaise: 150_000 });
    expect(a.pos.upi.unsettledPaise).toBe(4_000);
    expect(a.people.some((p) => p.bills === 1)).toBe(true);
    expect(a.integrity).toMatchObject({ auditChainOk: true, unbalancedSales: 0, ledgerMismatches: 0 });
  });

  it("every control check reports; a clean system shows ok, and real problems show as warn or bad", async () => {
    const s = await shopWithStorage();
    const day = businessDay(s.env.ctx.now());
    let a = analysis(s.env.ctx, day, day);
    const sev = (k: string) => a.flags.find((f) => f.key === k)?.severity;
    expect(a.flags.length).toBeGreaterThanOrEqual(19);
    expect(sev("audit_chain")).toBe("ok");
    expect(sev("expired_stock")).toBe("ok");
    expect(sev("cancelled")).toBe("ok");
    s.env.clock.t = Date.parse("2026-12-15T06:00:00Z"); // chicken expired on the 14th; the earlier day's register is still open
    a = analysis(s.env.ctx, "2026-12-15", "2026-12-15");
    expect(sev("expired_stock")).toBe("bad");
    expect(sev("old_open_day")).toBe("bad");
    expect(a.inventory.expiredPaise).toBe(120_000);
    expect(a.inventory.byStorage.find((x) => x.storage === "chiller")!.expiredPaise).toBe(120_000);
  });

  it("compares with the previous period, validates the range, and the API enforces permissions", async () => {
    const s = await shopWithStorage();
    createSale(s.env.ctx, s.cash, { lines: [{ productId: s.cola, qtyMilli: 1000 }], payments: [{ method: "cash", amountPaise: 4000 }] });
    const day = businessDay(s.env.ctx.now());
    const owner = await signIn(s.env, "owner1");
    const r = await call(s.env, owner, "GET", `/analysis?from=${day}&to=${day}`);
    expect(r.statusCode).toBe(200);
    expect(r.json().period).toMatchObject({ days: 1 });
    expect((await call(s.env, owner, "GET", "/analysis?from=2026-12-10&to=2026-12-01")).statusCode).toBe(400);
    expect((await call(s.env, owner, "GET", "/analysis?from=2024-01-01&to=2026-12-31")).statusCode).toBe(400); // longer than a year
    expect((await call(s.env, await signIn(s.env, "cash"), "GET", `/analysis?from=${day}&to=${day}`)).statusCode).toBe(403);
    const next = new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    s.env.clock.t += 86_400_000;
    const two = analysis(s.env.ctx, day, next);
    expect(two.sales.totals.netPaise).toBe(4_000);
    expect(two.period).toMatchObject({ days: 2, previousTo: addDay(day, -1) });
    expect(analysis(s.env.ctx, next, next).sales.previous.netPaise).toBe(4_000); // yesterday's sales are the comparison
  });
});

const addDay = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
