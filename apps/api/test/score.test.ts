import { describe, expect, it } from "vitest";
import { createOutwardDoc } from "../src/outward.js";
import { openShift } from "../src/cash.js";
import { createProduct, createRecipeVersion, setPrice } from "../src/catalog.js";
import { createSale } from "../src/sales.js";
import { inventoryScore } from "../src/score.js";
import { recordCount, startCount } from "../src/stockcount.js";
import { KG, stocked } from "./fixtures.js";
import { call, signIn } from "./helpers.js";

describe("inventory score", () => {
  it("scores waste and unexplained shortage out of 10, without counting the same loss twice", async () => {
    const s = await stocked();
    expect(inventoryScore(s.env.ctx)).toMatchObject({ waste: { score: null }, shortage: { score: null, counted: 0 } });

    // normal cooking: 7.5 kg of chicken (₹900) used
    const bowl = createProduct(s.env.ctx, s.owner, { sku: "BOWL", name: "Chicken Bowl", categoryCode: "chicken", productLine: "prepared", baseUom: "pcs" });
    createRecipeVersion(s.env.ctx, s.owner, bowl, { yieldQtyMilli: 1000, lines: [{ inputProductId: s.chicken, qtyMilli: 7.5 * KG }] });
    setPrice(s.env.ctx, s.owner, bowl, 100_000);
    openShift(s.env.ctx, s.cash, 0);
    createSale(s.env.ctx, s.cash, { lines: [{ productId: bowl, qtyMilli: 1000 }], payments: [{ method: "cash", amountPaise: 100_000 }] });
    createOutwardDoc(s.env.ctx, s.inv, { docType: "wastage", reason: "dropped", reasonCode: "accidental_damage", lines: [{ productId: s.cola, qtyMilli: 2000 }] });
    expect(inventoryScore(s.env.ctx)).toMatchObject({ waste: { score: 5.3, costPaise: 5000 }, shortage: { score: null } });

    // 20 bought, 2 wasted, 16 on the shelf: 2 are missing. Counting again must not double it.
    for (let i = 0; i < 2; i++) recordCount(s.env.ctx, s.inv, startCount(s.env.ctx, s.inv).id, s.cola, 16_000);
    expect(inventoryScore(s.env.ctx)).toMatchObject({ waste: { score: 5 }, shortage: { score: 5, costPaise: 5000, counted: 1, items: [{ qtyMilli: 2000 }] } });

    // found on a recount: it was a miscount, so no shortage
    recordCount(s.env.ctx, s.inv, startCount(s.env.ctx, s.inv).id, s.cola, 18_000);
    expect(inventoryScore(s.env.ctx)).toMatchObject({ shortage: { score: 0, items: [] } });

    s.env.clock.t += 31 * 86_400_000;
    expect(inventoryScore(s.env.ctx)).toMatchObject({ waste: { score: null }, shortage: { score: null } });
    expect((await call(s.env, await signIn(s.env, "cash"), "GET", "/reports/inventory-score")).statusCode).toBe(403);
  });
});
