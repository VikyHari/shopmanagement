import { describe, expect, it } from "vitest";
import { requestApproval } from "../src/approvals.js";
import { createProduct, createRecipeVersion, setPrice } from "../src/catalog.js";
import { openShift } from "../src/cash.js";
import { createSale } from "../src/sales.js";
import { KG, stocked } from "./fixtures.js";
import { call, signIn } from "./helpers.js";

async function shop() {
  const s = await stocked();
  setPrice(s.env.ctx, s.owner, s.cola, 4000);
  const roll = createProduct(s.env.ctx, s.owner, { sku: "ROLL", name: "Chicken Roll", categoryCode: "chicken", productLine: "prepared", baseUom: "pcs" });
  createRecipeVersion(s.env.ctx, s.owner, roll, { yieldQtyMilli: 1000, lines: [{ inputProductId: s.chicken, qtyMilli: 200_000 }] });
  setPrice(s.env.ctx, s.owner, roll, 15000);
  openShift(s.env.ctx, s.cash, 100000);
  return { ...s, roll };
}

describe("screen views", () => {
  it("POS catalog offers only priced items with a recipe and says how many can be sold", async () => {
    const s = await shop();
    createProduct(s.env.ctx, s.owner, { sku: "NP", name: "Unpriced", categoryCode: "beverages", productLine: "packaged", baseUom: "pcs" });
    const r = await call(s.env, await signIn(s.env, "cash"), "GET", "/pos/catalog");
    const items = r.json() as { name: string; pricePaise: number; availableMilli: number }[];
    expect(items.map((i) => i.name)).toEqual(["Chicken Roll", "Cola 250ml"]);
    expect(items.find((i) => i.name === "Cola 250ml")).toMatchObject({ pricePaise: 4000, availableMilli: 20_000 });
    expect(items.find((i) => i.name === "Chicken Roll")).toMatchObject({ pricePaise: 15000, availableMilli: 50_000 }); // 10 kg / 200 g
    expect((await call(s.env, await signIn(s.env, "inv"), "GET", "/pos/catalog")).statusCode).toBe(403);
  });

  it("approval inbox shows only what the user can decide and did not raise", async () => {
    const s = await shop();
    requestApproval(s.env.ctx, s.cash, { actionType: "discount", subjectRef: "c", amountPaise: 500, reason: "regular" });
    requestApproval(s.env.ctx, s.cash, { actionType: "expense", subjectRef: "c", amountPaise: 500, reason: "x" });
    const mgr = (await call(s.env, await signIn(s.env, "mgr"), "GET", "/approvals")).json() as { actionType: string }[];
    expect(mgr.map((a) => a.actionType)).toEqual(["discount"]); // partner decides discounts, not expenses
    const owner = (await call(s.env, await signIn(s.env, "owner1"), "GET", "/approvals")).json() as { actionType: string; requestedByName: string }[];
    expect(owner.map((a) => a.actionType).sort()).toEqual(["discount", "expense"]);
    expect(owner[0]!.requestedByName).toBe("cash");
    expect((await call(s.env, await signIn(s.env, "cash"), "GET", "/approvals")).json()).toEqual([]);
    expect(((await call(s.env, await signIn(s.env, "cash"), "GET", "/approvals?scope=mine")).json() as unknown[]).length).toBe(2);
  });

  it("dashboard figures come from the ledgers, and only partners may read them", async () => {
    const s = await shop();
    createSale(s.env.ctx, s.cash, { lines: [{ productId: s.cola, qtyMilli: 2000 }], payments: [{ method: "cash", amountPaise: 8000 }] });
    createSale(s.env.ctx, s.cash, { lines: [{ productId: s.roll, qtyMilli: 1000 }], payments: [{ method: "upi", amountPaise: 15000, reference: "U-1" }] });
    requestApproval(s.env.ctx, s.cash, { actionType: "discount", subjectRef: "c", amountPaise: 1, reason: "x" });
    const d = (await call(s.env, await signIn(s.env, "mgr"), "GET", "/dashboard")).json();
    expect(d).toMatchObject({
      sales: { billCount: 2, netPaise: 23000, byMethod: { cash: 8000, upi: 15000 } },
      avgBillPaise: 11500, pendingApprovals: 1, shift: { expectedCashPaise: 108000 }, upi: { unsettledPaise: 15000 },
    });
    expect(d.byHour.length).toBeGreaterThan(0);
    expect(d.byHour.reduce((a: number, h: { salesPaise: number }) => a + h.salesPaise, 0)).toBe(23000);
    expect((await call(s.env, await signIn(s.env, "cash"), "GET", "/dashboard")).statusCode).toBe(403);
    expect(KG).toBe(1_000_000);
  });
});
