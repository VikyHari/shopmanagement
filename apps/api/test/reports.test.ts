import { describe, expect, it } from "vitest";
import { recordExpense } from "../src/cash.js";
import { createOutwardDoc } from "../src/outward.js";
import { createProduct, createRecipeVersion, setPrice } from "../src/catalog.js";
import { openShift } from "../src/cash.js";
import { businessDay } from "../src/core.js";
import { recordSupplierInvoice } from "../src/purchasing.js";
import { createSale } from "../src/sales.js";
import { stocked } from "./fixtures.js";
import { call, signIn } from "./helpers.js";

async function shop() {
  const s = await stocked();
  setPrice(s.env.ctx, s.owner, s.cola, 4000);
  const roll = createProduct(s.env.ctx, s.owner, { sku: "ROLL", name: "Chicken Roll", categoryCode: "chicken", productLine: "prepared", baseUom: "pcs" });
  createRecipeVersion(s.env.ctx, s.owner, roll, { yieldQtyMilli: 1000, lines: [{ inputProductId: s.chicken, qtyMilli: 200_000 }] });
  setPrice(s.env.ctx, s.owner, roll, 15000);
  openShift(s.env.ctx, s.cash, 0);
  return { ...s, roll };
}

describe("purchasing lists and reports", () => {
  it("PO list and detail show names, status, delivery progress and cost; only purchasing roles may read them", async () => {
    const s = await shop();
    const tok = await signIn(s.env, "purch");
    const list = (await call(s.env, tok, "GET", "/purchase-orders")).json() as { poNo: string; supplier: string; status: string; delivery: string; expectedPaise: number }[];
    expect(list).toHaveLength(2);
    expect(list[0]).toMatchObject({ supplier: "Wholesale Dealer", status: "approved", delivery: "complete" });
    const id = ((await call(s.env, tok, "GET", "/purchase-orders")).json() as { id: string }[])[1]!.id;
    const d = (await call(s.env, tok, "GET", `/purchase-orders/${id}/detail`)).json();
    expect(d.lines[0]).toMatchObject({ name: expect.any(String), acceptedMilli: d.lines[0].orderedMilli });
    expect((await call(s.env, await signIn(s.env, "cash"), "GET", "/purchase-orders")).statusCode).toBe(403);
    expect(((await call(s.env, tok, "GET", "/suppliers")).json() as unknown[]).length).toBe(1);
  });

  it("item sales: quantity, revenue, cost and margin per item, subtotalled by product line; cancelled bills excluded", async () => {
    const s = await shop();
    createSale(s.env.ctx, s.cash, { lines: [{ productId: s.cola, qtyMilli: 2000 }, { productId: s.roll, qtyMilli: 1000 }], payments: [{ method: "cash", amountPaise: 23000 }] });
    const day = businessDay(s.env.ctx.now());
    const r = (await call(s.env, await signIn(s.env, "mgr"), "GET", `/reports/item-sales?from=${day}&to=${day}`)).json();
    expect(r.items.find((i: { name: string }) => i.name === "Cola 250ml")).toMatchObject({ qtyMilli: 2000, revenueGrossPaise: 8000, cogsPaise: 5000, marginPaise: 3000, line: "packaged" });
    expect(r.items.find((i: { name: string }) => i.name === "Chicken Roll")).toMatchObject({ revenueGrossPaise: 15000, cogsPaise: 2400, marginPaise: 12600 });
    expect(r.byLine).toMatchObject({ packaged: { marginPaise: 3000 }, prepared: { marginPaise: 12600 } });
    expect((await call(s.env, await signIn(s.env, "mgr"), "GET", `/reports/item-sales?from=${day}&to=2020-01-01`)).statusCode).toBe(400);
  });

  it("purchase register flags deliveries with no invoice and invoice differences", async () => {
    const s = await shop();
    const day = businessDay(s.env.ctx.now());
    const grns = s.env.db.prepare("SELECT id, supplier_id s FROM grn ORDER BY rowid").all() as { id: string; s: string }[];
    recordSupplierInvoice(s.env.ctx, s.purch, { supplierId: grns[0]!.s, invoiceNo: "INV-1", invoiceDate: day, totalPaise: 121000, grnId: grns[0]!.id }); // chicken cost 120000
    const r = (await call(s.env, await signIn(s.env, "acct"), "GET", `/reports/purchases?from=${day}&to=${day}`)).json();
    expect(r).toMatchObject({ receivedPaise: 170000, notInvoiced: 1, differences: 1 });
    expect(r.rows[0]).toMatchObject({ status: "difference", differencePaise: 1000, invoiceNos: "INV-1" });
    expect(r.rows[1].status).toBe("not_invoiced");
  });

  it("stock valuation values batches at received cost and lists expired stock apart", async () => {
    const s = await shop();
    createSale(s.env.ctx, s.cash, { lines: [{ productId: s.cola, qtyMilli: 2000 }], payments: [{ method: "cash", amountPaise: 8000 }] });
    const v = (await call(s.env, await signIn(s.env, "audit"), "GET", "/reports/stock-valuation")).json();
    expect(v.totalPaise).toBe(120000 + 45000); // chicken untouched + 18 of 20 cola at ₹25
    expect(v.expiredPaise).toBe(0);
    s.env.clock.t = Date.parse("2026-12-15T06:00:00Z"); // chicken expiry 12-14 has passed
    const later = (await call(s.env, await signIn(s.env, "audit"), "GET", "/reports/stock-valuation")).json();
    expect(later.expiredPaise).toBe(120000);
    expect((await call(s.env, await signIn(s.env, "cash"), "GET", "/reports/stock-valuation")).statusCode).toBe(403);
  });

  it("stock ledger report lists every movement with person and source record, and totals by movement type", async () => {
    const s = await shop();
    createSale(s.env.ctx, s.cash, { lines: [{ productId: s.roll, qtyMilli: 1000 }], payments: [{ method: "cash", amountPaise: 15000 }] });
    const day = businessDay(s.env.ctx.now());
    const r = (await call(s.env, await signIn(s.env, "audit"), "GET", `/reports/stock-ledger?from=${day}&to=${day}`)).json();
    expect(r.entries.length).toBe((s.env.db.prepare("SELECT COUNT(*) c FROM stock_ledger").get() as { c: number }).c);
    expect(r.entries.every((e: { refId: string; user: string }) => e.refId && e.user)).toBe(true);
    expect(r.byType.grn_in.movements).toBe(2);
    expect(r.byType.recipe_consumption).toMatchObject({ movements: 1, costPaise: -2400 });
    expect(r.truncated).toBe(false);
    expect((await call(s.env, await signIn(s.env, "cash"), "GET", `/reports/stock-ledger?from=${day}&to=${day}`)).statusCode).toBe(403);
  });

  it("discounts and cancellations report is empty for clean days and permission-gated", async () => {
    const s = await shop();
    createSale(s.env.ctx, s.cash, { lines: [{ productId: s.cola, qtyMilli: 1000 }], payments: [{ method: "cash", amountPaise: 4000 }] });
    const day = businessDay(s.env.ctx.now());
    const r = (await call(s.env, await signIn(s.env, "acct"), "GET", `/reports/discounts-cancellations?from=${day}&to=${day}`)).json();
    expect(r.discounts).toEqual([]);
    expect(r.cancellations).toEqual([]);
    expect((await call(s.env, await signIn(s.env, "cash"), "GET", `/reports/discounts-cancellations?from=${day}&to=${day}`)).statusCode).toBe(403);
  });

  it("expense report totals by category and payment mode; wastage report costs stock that left without a sale", async () => {
    const s = await shop();
    const day = businessDay(s.env.ctx.now());
    recordExpense(s.env.ctx, s.mgr, { category: "Gas", description: "Cylinder", amountPaise: 90_000, paidVia: "upi" });
    const e = (await call(s.env, await signIn(s.env, "acct"), "GET", `/reports/expenses?from=${day}&to=${day}`)).json();
    expect(e).toMatchObject({ totalPaise: 90_000, byCategory: { Gas: 90_000 }, byPaidVia: { upi: 90_000 } });
    expect(e.rows[0]).toMatchObject({ expNo: expect.any(String), recordedBy: expect.any(String) });
    createOutwardDoc(s.env.ctx, s.inv, { docType: "wastage", reason: "dropped", reasonCode: "accidental_damage", lines: [{ productId: s.cola, qtyMilli: 2000 }] });
    const w = (await call(s.env, await signIn(s.env, "audit"), "GET", `/reports/wastage?from=${day}&to=${day}`)).json();
    expect(w.rows).toHaveLength(1);
    expect(w).toMatchObject({ totalCostPaise: 5000, byType: { wastage: { lines: 1, costPaise: 5000 } } });
    expect((await call(s.env, await signIn(s.env, "cash"), "GET", `/reports/wastage?from=${day}&to=${day}`)).statusCode).toBe(403);
  });
});
