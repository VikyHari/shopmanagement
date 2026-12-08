import { describe, expect, it } from "vitest";
import { approvePurchaseOrder, createPurchaseOrder, receiveGoods } from "../src/purchasing.js";
import { createProduct, createRecipeVersion, setPrice, updateProduct } from "../src/catalog.js";
import { openShift } from "../src/cash.js";
import { computeTax, getBillingConfig, setBillingConfig } from "../src/billing.js";
import { businessDay } from "../src/core.js";
import { createSale, dailySales } from "../src/sales.js";
import { code, stocked } from "./fixtures.js";
import { type Env, call, signIn } from "./helpers.js";

/** Nuggets: bought in packets of N pieces, sold as 4 pieces for one price. */
async function nuggets() {
  const s = await stocked();
  const raw = createProduct(s.env.ctx, s.owner, { sku: "NUG-RAW", name: "Nuggets (frozen)", categoryCode: "chicken", productLine: "input", baseUom: "pcs", packSizeMilli: 50_000, packLabel: "packet of 50" });
  const dish = createProduct(s.env.ctx, s.owner, { sku: "NUG4", name: "Chicken Nuggets", categoryCode: "chicken", productLine: "prepared", baseUom: "pcs", saleUnitMilli: 4000, saleUnitLabel: "4 pcs" });
  createRecipeVersion(s.env.ctx, s.owner, dish, { yieldQtyMilli: 4000, lines: [{ inputProductId: raw, qtyMilli: 4000 }] }); // 4 frozen nuggets make one 4-piece order
  setPrice(s.env.ctx, s.owner, dish, 5000);
  const po = createPurchaseOrder(s.env.ctx, s.purch, { supplierId: s.supplierId, lines: [{ productId: raw, qtyOrderedMilli: 600_000, expectedCostPaise: 30_000 }] });
  approvePurchaseOrder(s.env.ctx, s.owner, po.id);
  const line = (s.env.db.prepare("SELECT id FROM po_line WHERE po_id = ?").get(po.id) as { id: string }).id;
  const get = (ref: string, l: object) => ({ poId: po.id, deliveryRef: ref, lines: [{ poLineId: line, acceptedCostPaise: 25_000, ...l }] });
  openShift(s.env.ctx, s.cash, 0);
  return { ...s, raw, dish, po, line, get };
}
const stockOf = (s: { env: Env }, id: string) =>
  (s.env.db.prepare("SELECT COALESCE((SELECT balance_after_milli FROM stock_ledger WHERE product_id = ? ORDER BY seq DESC LIMIT 1), 0) b").get(id) as { b: number }).b;

describe("count-based items: packets in, orders out, stock follows", () => {
  it("a packet-bought item must be received as packets x pieces per packet; the stock is the real piece count", async () => {
    const s = await nuggets();
    expect(await code(() => receiveGoods(s.env.ctx, s.inv, s.get("N-1", { qtyReceivedMilli: 500_000 })))).toBe("pack_count_required");
    expect(await code(() => receiveGoods(s.env.ctx, s.inv, s.get("N-1", { packs: 10, unitsPerPackMilli: 50_000, qtyReceivedMilli: 400_000 })))).toBe("bad_grn"); // total does not match
    receiveGoods(s.env.ctx, s.inv, s.get("N-1", { packs: 10, unitsPerPackMilli: 48_000, packsRejected: 1 })); // this delivery's packets held 48 each; one packet rejected
    expect(stockOf(s, s.raw)).toBe(9 * 48_000); // 432 pieces accepted
    const row = s.env.db.prepare("SELECT packs_received p, packs_rejected r, units_per_pack_milli u, qty_received_milli q, qty_rejected_milli j FROM grn_line WHERE product_id = ?").get(s.raw);
    expect(row).toEqual({ p: 10, r: 1, u: 48_000, q: 480_000, j: 48_000 });
  });

  it("selling 4 for Rs 50: each order uses 4 pieces and bills Rs 50; 3 orders = Rs 150 and 12 pieces", async () => {
    const s = await nuggets();
    receiveGoods(s.env.ctx, s.inv, s.get("N-2", { packs: 10, unitsPerPackMilli: 50_000 })); // 500 pieces
    const sale = createSale(s.env.ctx, s.cash, { lines: [{ productId: s.dish, qtyMilli: 3000 }], payments: [{ method: "cash", amountPaise: 15_000 }] });
    expect(sale.totalPaise).toBe(15_000);
    expect(stockOf(s, s.raw)).toBe(500_000 - 12_000);
    expect(s.env.db.prepare("SELECT unit_milli u, qty_milli q FROM sale_line WHERE sale_id = ?").get(sale.id)).toEqual({ u: 4000, q: 3000 });
    const cat = (await call(s.env, await signIn(s.env, "cash"), "GET", "/pos/catalog")).json() as { id: string; unitMilli: number; unitLabel: string; availableMilli: number }[];
    const n = cat.find((c) => c.id === s.dish)!;
    expect(n).toMatchObject({ unitMilli: 4000, unitLabel: "4 pcs", availableMilli: Math.floor((488_000 * 1000) / 4000) * 1 }); // 122 orders left, in milli
  });

  it("the sale unit cannot change once sold; an item can be taken off the menu but never deleted", async () => {
    const s = await nuggets();
    receiveGoods(s.env.ctx, s.inv, s.get("N-3", { packs: 10, unitsPerPackMilli: 50_000 }));
    expect(await code(() => updateProduct(s.env.ctx, s.owner, s.dish, { saleUnitMilli: 6000 }))).toBe("no_error"); // not sold yet: allowed
    updateProduct(s.env.ctx, s.owner, s.dish, { saleUnitMilli: 4000 });
    createSale(s.env.ctx, s.cash, { lines: [{ productId: s.dish, qtyMilli: 1000 }], payments: [{ method: "cash", amountPaise: 5000 }] });
    expect(await code(() => updateProduct(s.env.ctx, s.owner, s.dish, { saleUnitMilli: 6000 }))).toBe("unit_locked");
    updateProduct(s.env.ctx, s.owner, s.dish, { name: "Crispy Nuggets", active: false });
    expect(await code(() => createSale(s.env.ctx, s.cash, { lines: [{ productId: s.dish, qtyMilli: 1000 }], payments: [{ method: "cash", amountPaise: 5000 }] }))).toBe("bad_sale");
    expect(() => s.env.db.prepare("DELETE FROM product WHERE id = ?").run(s.dish)).toThrow(/cannot be deleted/);
    expect(await code(() => updateProduct(s.env.ctx, s.cash, s.dish, { name: "x" }))).toBe("forbidden");
    expect(await code(() => createProduct(s.env.ctx, s.owner, { sku: "BAD", name: "Bad", categoryCode: "chicken", productLine: "packaged", baseUom: "pcs", saleUnitMilli: 2500 }))).toBe("bad_unit");
  });
});

describe("GST on the total bill", () => {
  it("is off until the owners set it; inclusive and exclusive are computed exactly and payments must match what the customer pays", async () => {
    const s = await stocked();
    setPrice(s.env.ctx, s.owner, s.cola, 4000);
    openShift(s.env.ctx, s.cash, 0);
    expect(getBillingConfig(s.env.ctx)).toMatchObject({ gstMode: "none", gstRateBp: 0 });
    expect(await code(() => setBillingConfig(s.env.ctx, s.cash, { gstMode: "inclusive", gstRatePercent: 5, reason: "x" }))).toBe("forbidden");
    expect(await code(() => setBillingConfig(s.env.ctx, s.owner, { gstMode: "exclusive", reason: "x" }))).toBe("bad_gst");
    expect(await code(() => setBillingConfig(s.env.ctx, s.owner, { gstMode: "exclusive", gstRatePercent: 5, reason: " " }))).toBe("reason_required");

    setBillingConfig(s.env.ctx, s.owner, { gstMode: "exclusive", gstRatePercent: 5, reason: "owners decision" });
    const a = createSale(s.env.ctx, s.cash, { lines: [{ productId: s.cola, qtyMilli: 3000 }], payments: [{ method: "cash", amountPaise: 12_600 }] }); // 12,000 + 5%
    expect(a).toMatchObject({ totalPaise: 12_000, taxPaise: 600, payablePaise: 12_600 });
    expect(await code(() => createSale(s.env.ctx, s.cash, { lines: [{ productId: s.cola, qtyMilli: 3000 }], payments: [{ method: "cash", amountPaise: 12_000 }] }))).toBe("payment_mismatch");

    setBillingConfig(s.env.ctx, s.owner, { gstMode: "inclusive", gstRatePercent: 5, reason: "prices include GST" });
    const b = createSale(s.env.ctx, s.cash, { lines: [{ productId: s.cola, qtyMilli: 3000 }], payments: [{ method: "cash", amountPaise: 12_000 }] });
    expect(b).toMatchObject({ totalPaise: 12_000, taxPaise: 571, payablePaise: 12_000 }); // 12000 x 5 / 105 = 571.4
    expect(s.env.db.prepare("SELECT COUNT(*) c FROM v_sale_unbalanced").get()).toEqual({ c: 0 });
    expect(s.env.db.prepare("SELECT tax_mode m, tax_rate_bp r, tax_paise t FROM sale WHERE id = ?").get(a.id)).toEqual({ m: "exclusive", r: 500, t: 600 }); // the bill keeps the GST it was made with
    const day = dailySales(s.env.ctx, businessDay(s.env.ctx.now()));
    expect(day.taxPaise).toBe(600 + 571);
    const hist = (await call(s.env, await signIn(s.env, "owner1"), "GET", "/billing-config")).json();
    expect(hist.current).toMatchObject({ gstMode: "inclusive", gstRateBp: 500 });
    expect(hist.history).toHaveLength(2);
    expect(() => s.env.db.prepare("UPDATE billing_config SET gst_rate_bp = 1").run()).toThrow(/append-only/);
  });

  it("computeTax rounds to the nearest paisa", () => {
    expect(computeTax({ gstMode: "exclusive", gstRateBp: 1800 }, 9_999)).toEqual({ taxPaise: 1800, payablePaise: 11_799 });
    expect(computeTax({ gstMode: "inclusive", gstRateBp: 1800 }, 11_800)).toEqual({ taxPaise: 1800, payablePaise: 11_800 });
    expect(computeTax({ gstMode: "none", gstRateBp: 0 }, 500)).toEqual({ taxPaise: 0, payablePaise: 500 });
  });
});
