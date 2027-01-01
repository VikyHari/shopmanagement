import type { AuthUser } from "./auth.js";
import { setBillingConfig } from "./billing.js";
import { audit } from "./audit.js";
import { createProduct, createRecipeVersion, currentPrice, getProduct, setPrice, updateProduct } from "./catalog.js";
import { type Ctx, newId } from "./core.js";
import { createSupplier } from "./purchasing.js";

export interface CatalogFile {
  gst: { mode: "none" | "inclusive" | "exclusive"; ratePercent: number; reason: string };
  wastageBp: number;
  ingredients: { sku: string; name: string; source: string; packText: string; packPricePaise: number; baseUom: "g" | "ml" | "pcs"; packSizeMilli: number; category: string; estimate: boolean }[];
  dishes: { sku: string; name: string; category: string; pricePaise: number; recipe: { lines: { ingredient: string; qtyMilli: number }[]; note: string | null } }[];
}

/** One supplier per kind of source named in the owner's costing sheet. Nothing is added that the sheet does not say. */
export const supplierFor = (source: string): string => (source.startsWith("Packaging") ? "Packaging supplier" : source.startsWith("Local market") ? "Local market" : source);

/** Loads the owner's own menu file: suppliers, ingredients (stocked inputs), dishes with their recipes and selling prices, and the GST on the bill.
 *  Already-present items (same SKU) are not added again, so running it twice adds nothing twice.
 *  Before the first bill only (D-046), the file also replaces the menu: changed prices, names, sections and recipes are applied and
 *  loaded dishes and combos that are no longer in the file are taken off the menu,
 *  and loaded ingredients that no recipe on the menu uses are taken off the stock lists unless some are in stock. Once anything has been sold, price changes need approval as usual. */
export function loadCatalog(ctx: Ctx, actor: AuthUser, cat: CatalogFile, maxNew = Infinity): { suppliers: number; ingredients: number; dishes: number; recipes: number; updated: number; removed: number; retired: number; gst: boolean; complete: boolean; ids: Record<string, string> } {
  const out = { suppliers: 0, ingredients: 0, dishes: 0, recipes: 0, updated: 0, removed: 0, retired: 0, gst: false, complete: false, ids: {} as Record<string, string> };
  const made = () => out.suppliers + out.ingredients + out.dishes + out.updated + out.removed + out.retired;
  const preOpening = !ctx.db.prepare("SELECT 1 x FROM sale LIMIT 1").get();
  const have = new Set((ctx.db.prepare("SELECT name FROM supplier").all() as { name: string }[]).map((r) => r.name));
  for (const n of new Set(cat.ingredients.map((i) => supplierFor(i.source)))) {
    if (!have.has(n)) {
      if (made() >= maxNew) return out; createSupplier(ctx, actor, { name: n }); out.suppliers++; }
  }
  const idOfSku = (sku: string) => (ctx.db.prepare("SELECT id FROM product WHERE sku = ?").get(sku) as { id: string } | undefined)?.id;
  for (const i of cat.ingredients) {
    let id = idOfSku(i.sku);
    // a code already used by something else would silently put the wrong ingredient into recipes
    if (id) sameItem(ctx, id, i.sku, i.name);
    if (!id) {
      if (made() >= maxNew) return out; // the live site does a few at a time; run it again for the rest
      id = createProduct(ctx, actor, { sku: i.sku, name: i.name, categoryCode: i.category, productLine: "input", baseUom: i.baseUom, packSizeMilli: i.packSizeMilli, packLabel: i.packText, perishable: i.category === "vegetables" || i.category === "dairy" });
      out.ingredients++;
    }
    out.ids[i.name] = id;
  }
  for (const d of cat.dishes) {
    let id = idOfSku(d.sku);
    if (!id) {
      if (made() >= maxNew) return out;
      id = createProduct(ctx, actor, { sku: d.sku, name: d.name, categoryCode: d.category, productLine: "prepared", baseUom: "pcs" });
      setPrice(ctx, actor, id, d.pricePaise);
      createRecipeVersion(ctx, actor, id, { yieldQtyMilli: 1000, expectedWastageBp: cat.wastageBp, note: d.recipe.note ?? undefined, lines: d.recipe.lines.map((l) => ({ inputProductId: out.ids[l.ingredient]!, qtyMilli: l.qtyMilli })) });
      out.dishes++; out.recipes++;
    } else if (!preOpening) {
      sameItem(ctx, id, d.sku, d.name);
    } else {
      const p = getProduct(ctx, id);
      const lines = d.recipe.lines.map((l) => ({ inputProductId: out.ids[l.ingredient]!, qtyMilli: l.qtyMilli }));
      const key = (x: { inputProductId: string; qtyMilli: number }[]) => x.map((l) => `${l.inputProductId}:${l.qtyMilli}`).sort().join();
      const have = ctx.db.prepare(
        `SELECT l.input_product_id inputProductId, l.qty_milli qtyMilli FROM recipe_line l WHERE l.version_id =
           (SELECT rv.id FROM recipe_version rv JOIN recipe r ON r.id = rv.recipe_id WHERE r.product_id = ? ORDER BY rv.version DESC LIMIT 1)`,
      ).all(id) as { inputProductId: string; qtyMilli: number }[];
      const details = p.name !== d.name || p.category_code !== d.category || p.active !== 1;
      const price = currentPrice(ctx, id) !== d.pricePaise;
      const recipe = key(have) !== key(lines);
      if (details || price || recipe) {
        if (made() >= maxNew) return out;
        if (details) updateProduct(ctx, actor, id, { name: d.name, categoryCode: d.category, active: true });
        if (price) replaceOpeningPrice(ctx, actor, id, d.pricePaise);
        if (recipe) createRecipeVersion(ctx, actor, id, { yieldQtyMilli: 1000, expectedWastageBp: cat.wastageBp, note: d.recipe.note ?? undefined, lines });
        out.updated++;
      }
    }
    out.ids[d.name] = id;
  }
  if (preOpening) {
    const keep = new Set(cat.dishes.map((d) => d.sku));
    const loaded = ctx.db.prepare("SELECT id, sku FROM product WHERE (sku LIKE 'DSH-%' OR sku LIKE 'CMB-%') AND active = 1").all() as { id: string; sku: string }[];
    for (const p of loaded.filter((x) => !keep.has(x.sku))) {
      if (made() >= maxNew) return out;
      updateProduct(ctx, actor, p.id, { active: false });
      out.removed++;
    }
    const used = new Set((ctx.db.prepare(
      `SELECT DISTINCT l.input_product_id id FROM recipe_line l JOIN recipe_version v ON v.id = l.version_id JOIN recipe r ON r.id = v.recipe_id JOIN product p ON p.id = r.product_id
       WHERE p.active = 1 AND v.version = (SELECT MAX(version) FROM recipe_version WHERE recipe_id = r.id)`,
    ).all() as { id: string }[]).map((x) => x.id));
    const inputs = ctx.db.prepare(
      `SELECT p.id, p.active, COALESCE((SELECT balance_after_milli FROM stock_ledger g WHERE g.product_id = p.id ORDER BY g.seq DESC LIMIT 1), 0) onHand
       FROM product p WHERE p.sku LIKE 'ING-%'`,
    ).all() as { id: string; active: number; onHand: number }[];
    for (const p of inputs) {
      const back = used.has(p.id) && p.active !== 1; // an ingredient the menu needs again
      const retire = !used.has(p.id) && p.active === 1 && p.onHand === 0;
      if (!back && !retire) continue;
      if (made() >= maxNew) return out;
      updateProduct(ctx, actor, p.id, { active: back });
      if (back) out.updated++; else out.retired++;
    }
  }
  if (!ctx.db.prepare("SELECT 1 x FROM billing_config").get()) {
    setBillingConfig(ctx, actor, { gstMode: cat.gst.mode, gstRatePercent: cat.gst.mode === "none" ? undefined : cat.gst.ratePercent, reason: cat.gst.reason });
    out.gst = true;
  }
  out.complete = true;
  return out;
}

function sameItem(ctx: Ctx, id: string, sku: string, name: string): void {
  const have = getProduct(ctx, id).name as string;
  if (have.trim().toLowerCase() !== name.trim().toLowerCase()) throw new Error(`${sku} is already "${have}", so it cannot also be "${name}". Give the new item a code that has never been used.`);
}

/** A price correction from the owners' menu file before anything has been sold. It is recorded in the audit log like any price. */
function replaceOpeningPrice(ctx: Ctx, actor: AuthUser, productId: string, pricePaise: number): void {
  if (!actor.permissions.has("product.write") || !Number.isInteger(pricePaise) || pricePaise < 0) return;
  const old = currentPrice(ctx, productId);
  const id = newId();
  ctx.db.transaction(() => {
    ctx.db.prepare("INSERT INTO product_price (id, product_id, price_paise, effective_from, approval_id, created_at, created_by) VALUES (?,?,?,?,NULL,?,?)")
      .run(id, productId, pricePaise, ctx.now(), ctx.now(), actor.id);
    audit(ctx, { userId: actor.id, action: "price.opening_menu", entityType: "product", entityId: productId, oldValue: { pricePaise: old }, newValue: { pricePaise }, relatedTxnId: id });
  })();
}
