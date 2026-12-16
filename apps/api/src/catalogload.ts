import type { AuthUser } from "./auth.js";
import { setBillingConfig } from "./billing.js";
import { createProduct, createRecipeVersion, setPrice } from "./catalog.js";
import type { Ctx } from "./core.js";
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
 *  Already-present items (same SKU) are skipped, so running it twice adds nothing twice. Every record goes through the normal rules and the audit log. */
export function loadCatalog(ctx: Ctx, actor: AuthUser, cat: CatalogFile, maxNew = Infinity): { suppliers: number; ingredients: number; dishes: number; recipes: number; gst: boolean; complete: boolean; ids: Record<string, string> } {
  const out = { suppliers: 0, ingredients: 0, dishes: 0, recipes: 0, gst: false, complete: false, ids: {} as Record<string, string> };
  const made = () => out.suppliers + out.ingredients + out.dishes;
  const have = new Set((ctx.db.prepare("SELECT name FROM supplier").all() as { name: string }[]).map((r) => r.name));
  for (const n of new Set(cat.ingredients.map((i) => supplierFor(i.source)))) {
    if (!have.has(n)) {
      if (made() >= maxNew) return out; createSupplier(ctx, actor, { name: n }); out.suppliers++; }
  }
  const idOfSku = (sku: string) => (ctx.db.prepare("SELECT id FROM product WHERE sku = ?").get(sku) as { id: string } | undefined)?.id;
  for (const i of cat.ingredients) {
    let id = idOfSku(i.sku);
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
    }
    out.ids[d.name] = id;
  }
  if (!ctx.db.prepare("SELECT 1 x FROM billing_config").get()) {
    setBillingConfig(ctx, actor, { gstMode: cat.gst.mode, gstRatePercent: cat.gst.mode === "none" ? undefined : cat.gst.ratePercent, reason: cat.gst.reason });
    out.gst = true;
  }
  out.complete = true;
  return out;
}
