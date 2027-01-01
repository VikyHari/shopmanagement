import { describe, expect, it } from "vitest";
import { actor, makeEnv } from "./helpers.js";
import { type CatalogFile, loadCatalog } from "../src/catalogload.js";
import { clearUnusedStock } from "../src/cleartrade.js";
import { balanceOf, postLedger } from "../src/inventory.js";

const ing = (sku: string, name: string) => ({ sku, name, source: "Shop", packText: "48", packPricePaise: 72000, baseUom: "pcs" as const, packSizeMilli: 48000, category: "bakery", estimate: false });
const file: CatalogFile = {
  gst: { mode: "exclusive", ratePercent: 5, reason: "Test" }, wastageBp: 500, ingredients: [ing("ING-001", "Bun"), ing("ING-002", "Waffle mix")],
  dishes: [{ sku: "DSH-001", name: "Burger", category: "burgers", pricePaise: 8900, recipe: { lines: [{ ingredient: "Bun", qtyMilli: 1000 }], note: null } }],
};

describe("clearing trial stock of ingredients the menu does not use", () => {
  it("lists first, then clears only those, and keeps the menu's stock", async () => {
    const env = await makeEnv();
    const owner = await actor(env, "owner1");
    const { ids } = loadCatalog(env.ctx, owner, { ...file, dishes: [] }); // both ingredients on the list
    loadCatalog(env.ctx, owner, { ...file, ingredients: [file.ingredients[0]!] });
    const bun = ids["Bun"]!, mix = ids["Waffle mix"]!;
    env.db.prepare("UPDATE product SET active = 1 WHERE id IN (?, ?)").run(bun, mix);
    env.db.exec("DROP TRIGGER stock_ledger_adjustment_approved; DROP TRIGGER " + (env.db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND sql LIKE '%ledger reference does not exist%'").get() as { name: string }).name); // test setup only: put stock in without an approved count
    for (const id of [bun, mix]) env.ctx.db.transaction(() => { postLedger(env.ctx, { productId: id, qtyDeltaMilli: 5000, movementType: "adjustment_in", refType: "variance", refId: "trial", userId: owner.id }); })();

    expect(clearUnusedStock(env.ctx, owner.id, false).items).toEqual([{ name: "Waffle mix", inStock: true }]);
    expect(balanceOf(env.ctx, mix)).toBe(5000); // listing changes nothing

    expect(clearUnusedStock(env.ctx, owner.id, true)).toMatchObject({ stockRecords: 1 });
    expect([balanceOf(env.ctx, bun), balanceOf(env.ctx, mix)]).toEqual([5000, 0]);
    expect(env.db.prepare("SELECT active FROM product WHERE id = ?").get(mix)).toEqual({ active: 0 });
    expect(() => env.db.prepare("DELETE FROM stock_ledger").run()).toThrow(); // the ledger is protected again
    expect(clearUnusedStock(env.ctx, owner.id, true).items).toEqual([]);
  });
});
