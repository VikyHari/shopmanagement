import { describe, expect, it } from "vitest";
import { actor, makeEnv } from "./helpers.js";
import { currentPrice } from "../src/catalog.js";
import { type CatalogFile, loadCatalog } from "../src/catalogload.js";

const ing = { sku: "ING-001", name: "Bun", source: "Shop", packText: "48", packPricePaise: 72000, baseUom: "pcs" as const, packSizeMilli: 48000, category: "bakery", estimate: false };
const dish = (sku: string, name: string, pricePaise: number, qtyMilli = 1000) => ({ sku, name, category: "burgers", pricePaise, recipe: { lines: [{ ingredient: "Bun", qtyMilli }], note: null } });
const file = (dishes: CatalogFile["dishes"]): CatalogFile => ({ gst: { mode: "exclusive", ratePercent: 5, reason: "Test" }, wastageBp: 500, ingredients: [ing], dishes });

describe("replacing the menu before opening (D-046)", () => {
  it("updates prices and recipes and takes dropped dishes off the menu, a few at a time", async () => {
    const env = await makeEnv();
    const owner = await actor(env, "owner1");
    const first = loadCatalog(env.ctx, owner, file([dish("DSH-001", "Burger", 12500), dish("DSH-002", "Pasta", 9900), dish("CMB-01", "Duo", 15900)]));
    const next = file([dish("DSH-001", "Burger", 10500, 2000), dish("DSH-003", "Waffle", 9900)]);
    let r, updated = 0, removed = 0;
    do { r = loadCatalog(env.ctx, owner, next, 1); updated += r.updated; removed += r.removed; } while (!r.complete);
    expect({ updated, removed }).toEqual({ updated: 1, removed: 2 });
    expect(currentPrice(env.ctx, first.ids["Burger"]!)).toBe(10500);
    const active = env.db.prepare("SELECT name FROM product WHERE active = 1 AND product_line = 'prepared' ORDER BY sku").all() as { name: string }[];
    expect(active.map((a) => a.name)).toEqual(["Burger", "Waffle"]);
    expect(loadCatalog(env.ctx, owner, next)).toMatchObject({ updated: 0, removed: 0, dishes: 0 });
  });
  it("stops when a code already belongs to a different ingredient", async () => {
    const env = await makeEnv();
    const owner = await actor(env, "owner1");
    loadCatalog(env.ctx, owner, file([dish("DSH-001", "Burger", 12500)]));
    const clash = { ...file([]), ingredients: [{ ...ing, name: "Milo powder" }] };
    expect(() => loadCatalog(env.ctx, owner, clash)).toThrow(/ING-001 is already "Bun"/);
  });
  it("takes ingredients no recipe uses off the stock lists, and brings them back when needed", async () => {
    const env = await makeEnv();
    const owner = await actor(env, "owner1");
    const cheese = { ...ing, sku: "ING-002", name: "Cheese" };
    const both = { ...file([dish("DSH-001", "Burger", 12500)]), ingredients: [ing, cheese] };
    const active = () => (env.db.prepare("SELECT name FROM product WHERE product_line = 'input' AND active = 1 ORDER BY sku").all() as { name: string }[]).map((r) => r.name);
    expect(loadCatalog(env.ctx, owner, both).retired).toBe(1);
    expect(active()).toEqual(["Bun"]);
    const toast = { ...dish("DSH-002", "Toast", 5000), recipe: { lines: [{ ingredient: "Cheese", qtyMilli: 1000 }], note: null } };
    loadCatalog(env.ctx, owner, { ...both, dishes: [...both.dishes, toast] });
    expect(active()).toEqual(["Bun", "Cheese"]);
  });
});
