import { getApproval } from "./approvals.js";
import { audit } from "./audit.js";
import type { AuthUser } from "./auth.js";
import { AppError, type Ctx, newId } from "./core.js";
import { prorate } from "./inventory.js";

export const STORAGE = ["dry", "chiller", "freezer"] as const;
export type ProductLine = "prepared" | "packaged" | "input";

export interface NewProduct {
  sku: string;
  barcode?: string;
  name: string;
  categoryCode: string;
  productLine: ProductLine;
  baseUom: "g" | "ml" | "pcs";
  purchaseUom?: string;
  mrpPaise?: number;
  taxRateBp?: number;
  minStockMilli?: number;
  maxStockMilli?: number;
  perishable?: boolean;
  /** Base units one priced sale covers: 4 pcs for "4 nuggets for Rs 50" = 4000. Default 1 unit. */
  saleUnitMilli?: number;
  saleUnitLabel?: string;
  /** Pieces normally in one purchase packet (delivery lines must then state packets and pieces per packet). */
  packSizeMilli?: number;
  packLabel?: string;
  /** dry stock, chiller or freezer. Left unset when unknown; never guessed. */
  storageType?: "dry" | "chiller" | "freezer";
}

function checkUnits(baseUom: string, line: ProductLine, saleUnitMilli: number, packSizeMilli: number | null) {
  if (!Number.isInteger(saleUnitMilli) || saleUnitMilli <= 0) throw new AppError("bad_unit", 400, "Sale unit must be a positive whole number");
  if (line === "input" && saleUnitMilli !== 1000) throw new AppError("bad_unit", 400, "Ingredients are not sold, so they have no sale unit");
  if (packSizeMilli !== null) {
    if (!Number.isInteger(packSizeMilli) || packSizeMilli <= 0) throw new AppError("bad_unit", 400, "Pieces per packet must be a positive whole number");
    if (line === "prepared") throw new AppError("bad_unit", 400, "Prepared items are made here and are not bought in packets");
  }
  if (baseUom === "pcs" && (saleUnitMilli % 1000 !== 0 || (packSizeMilli !== null && packSizeMilli % 1000 !== 0))) {
    throw new AppError("bad_unit", 400, "Counted items must use whole pieces");
  }
}

const need = (u: AuthUser, p: string) => {
  if (!u.permissions.has(p)) throw new AppError("forbidden", 403, "You do not have permission for this");
};

export function createProduct(ctx: Ctx, actor: AuthUser, p: NewProduct): string {
  need(actor, "product.write");
  if (!p.name.trim() || !p.sku.trim()) throw new AppError("bad_product", 400, "SKU and name are required");
  checkUnits(p.baseUom, p.productLine, p.saleUnitMilli ?? 1000, p.packSizeMilli ?? null);
  if (p.storageType !== undefined && !STORAGE.includes(p.storageType)) throw new AppError("bad_storage", 400, "Storage must be dry, chiller or freezer");
  if (p.productLine === "input" && p.mrpPaise !== undefined) throw new AppError("bad_product", 400, "Inputs are not sold and have no MRP");
  const purchaseUom = p.purchaseUom ?? p.baseUom;
  const dim = (code: string) => (ctx.db.prepare("SELECT dimension d FROM uom WHERE code = ?").get(code) as { d: string } | undefined)?.d;
  if (!dim(purchaseUom)) throw new AppError("bad_uom", 400, `Unknown unit: ${purchaseUom}`);
  if (dim(purchaseUom) !== dim(p.baseUom)) throw new AppError("bad_uom", 400, "Purchase unit must measure the same thing as the base unit");
  const cat = ctx.db.prepare("SELECT 1 x FROM product_category WHERE code = ?").get(p.categoryCode);
  if (!cat) throw new AppError("bad_category", 400, `Unknown category: ${p.categoryCode}`);
  const id = newId();
  try {
    ctx.db.transaction(() => {
      ctx.db
        .prepare(
          `INSERT INTO product (id, sku, barcode, name, category_code, product_line, base_uom, purchase_uom, mrp_paise, tax_rate_bp,
             min_stock_milli, max_stock_milli, perishable, created_at, created_by, sale_unit_milli, sale_unit_label, pack_size_milli, pack_label, storage_type) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        )
        .run(id, p.sku.trim(), p.barcode ?? null, p.name.trim(), p.categoryCode, p.productLine, p.baseUom, purchaseUom, p.mrpPaise ?? null,
          p.taxRateBp ?? 0, p.minStockMilli ?? 0, p.maxStockMilli ?? null, p.perishable ? 1 : 0, ctx.now(), actor.id,
          p.saleUnitMilli ?? 1000, p.saleUnitLabel?.trim() || null, p.packSizeMilli ?? null, p.packLabel?.trim() || null, p.storageType ?? null);
      audit(ctx, { userId: actor.id, action: "product.create", entityType: "product", entityId: id, newValue: { ...p } });
    })();
  } catch (e) {
    if (e instanceof Error && /UNIQUE constraint failed: product\.(sku|barcode)/.test(e.message)) throw new AppError("duplicate_product", 409, "SKU or barcode already exists");
    if (e instanceof Error && /CHECK constraint failed/.test(e.message)) throw new AppError("bad_product", 400, "Invalid product values (check MRP, stock levels, tax rate)");
    throw e;
  }
  return id;
}

export interface ProductRow {
  storage_type: string | null; sale_unit_milli: number; sale_unit_label: string | null; pack_size_milli: number | null; pack_label: string | null;
  id: string; sku: string; name: string; category_code: string; product_line: ProductLine; base_uom: string;
  purchase_uom: string; mrp_paise: number | null; perishable: number; active: number; min_stock_milli: number;
}

export function getProduct(ctx: Ctx, id: string): ProductRow {
  const r = ctx.db.prepare("SELECT * FROM product WHERE id = ?").get(id) as ProductRow | undefined;
  if (!r) throw new AppError("not_found", 404, "Product not found");
  return r;
}

/** Price in force at `at` (default now): latest effective_from not in the future. */
export function currentPrice(ctx: Ctx, productId: string, at: string = ctx.now()): number | null {
  const r = ctx.db
    .prepare("SELECT price_paise p FROM product_price WHERE product_id = ? AND effective_from <= ? ORDER BY effective_from DESC, rowid DESC LIMIT 1")
    .get(productId, at) as { p: number } | undefined;
  return r?.p ?? null;
}

/**
 * First price: product.write. Any later change (or any price above MRP) needs an APPROVED price_change request
 * for this product whose amount equals the new price. One approval authorises one change only.
 */
export function setPrice(ctx: Ctx, actor: AuthUser, productId: string, pricePaise: number, approvalId?: string): string {
  need(actor, "product.write");
  if (!Number.isInteger(pricePaise) || pricePaise < 0) throw new AppError("bad_price", 400, "Price must be integer paise >= 0");
  const product = getProduct(ctx, productId);
  if (product.product_line === "input") throw new AppError("bad_price", 400, "Inputs are not sold and have no selling price");
  const hasPrior = ctx.db.prepare("SELECT 1 x FROM product_price WHERE product_id = ?").get(productId) !== undefined;
  const aboveMrp = product.mrp_paise !== null && pricePaise > product.mrp_paise;
  if (hasPrior || aboveMrp) {
    if (!approvalId) throw new AppError("approval_required", 403, aboveMrp ? "Selling above MRP needs an approved price_change request" : "Changing a price needs an approved price_change request");
    const a = getApproval(ctx, approvalId);
    if (a.actionType !== "price_change" || a.subjectRef !== productId || a.amountPaise !== pricePaise) {
      throw new AppError("approval_mismatch", 403, "Approval does not match this product and price");
    }
    if (a.status !== "approved") throw new AppError("approval_required", 403, `Approval is ${a.status}`);
  }
  const old = currentPrice(ctx, productId);
  const id = newId();
  try {
    ctx.db.transaction(() => {
      ctx.db
        .prepare("INSERT INTO product_price (id, product_id, price_paise, effective_from, approval_id, created_at, created_by) VALUES (?,?,?,?,?,?,?)")
        .run(id, productId, pricePaise, ctx.now(), approvalId ?? null, ctx.now(), actor.id);
      audit(ctx, { userId: actor.id, action: "price.set", entityType: "product", entityId: productId, oldValue: { pricePaise: old }, newValue: { pricePaise }, approvalId: approvalId ?? null, relatedTxnId: id });
    })();
  } catch (e) {
    if (e instanceof Error && /UNIQUE constraint failed: product_price\.approval_id/.test(e.message)) throw new AppError("approval_used", 409, "This approval has already been used");
    throw e;
  }
  return id;
}

export interface NewRecipe {
  yieldQtyMilli: number;
  expectedWastageBp?: number;
  note?: string;
  lines: { inputProductId: string; qtyMilli: number }[];
}

/** Recipes are never edited: every change is a new version (FR-PRD-04/05). */
export function createRecipeVersion(ctx: Ctx, actor: AuthUser, productId: string, r: NewRecipe): { versionId: string; version: number } {
  need(actor, "product.write");
  const product = getProduct(ctx, productId);
  if (product.product_line !== "prepared") throw new AppError("bad_recipe", 400, "Only prepared products have recipes");
  if (r.lines.length === 0) throw new AppError("bad_recipe", 400, "A recipe needs at least one ingredient");
  const seen = new Set<string>();
  for (const l of r.lines) {
    if (seen.has(l.inputProductId)) throw new AppError("bad_recipe", 400, "Duplicate ingredient in recipe");
    seen.add(l.inputProductId);
    const inp = ctx.db.prepare("SELECT product_line pl FROM product WHERE id = ?").get(l.inputProductId) as { pl: string } | undefined;
    if (!inp) throw new AppError("bad_recipe", 400, `Unknown ingredient ${l.inputProductId}`);
    if (inp.pl !== "input") throw new AppError("bad_recipe", 400, "Recipe lines must be stocked inputs (ingredients/packaging)");
  }
  const versionId = newId();
  let version = 1;
  ctx.db.transaction(() => {
    let recipe = ctx.db.prepare("SELECT id FROM recipe WHERE product_id = ?").get(productId) as { id: string } | undefined;
    if (!recipe) {
      recipe = { id: newId() };
      ctx.db.prepare("INSERT INTO recipe (id, product_id, created_at) VALUES (?,?,?)").run(recipe.id, productId, ctx.now());
    }
    version = ((ctx.db.prepare("SELECT MAX(version) m FROM recipe_version WHERE recipe_id = ?").get(recipe.id) as { m: number | null }).m ?? 0) + 1;
    ctx.db
      .prepare("INSERT INTO recipe_version (id, recipe_id, version, yield_qty_milli, expected_wastage_bp, note, created_at, created_by) VALUES (?,?,?,?,?,?,?,?)")
      .run(versionId, recipe.id, version, r.yieldQtyMilli, r.expectedWastageBp ?? 0, r.note ?? null, ctx.now(), actor.id);
    for (const l of r.lines) ctx.db.prepare("INSERT INTO recipe_line (version_id, input_product_id, qty_milli) VALUES (?,?,?)").run(versionId, l.inputProductId, l.qtyMilli);
    audit(ctx, { userId: actor.id, action: "recipe.version", entityType: "product", entityId: productId, newValue: { version, ...r }, relatedTxnId: versionId });
  })();
  return { versionId, version };
}

export interface RecipeCost {
  version: number;
  yieldQtyMilli: number;
  expectedWastageBp: number;
  note: string | null;
  costKnown: boolean;
  missingCostFor: string[];
  lines: { inputProductId: string; name: string; qtyMilli: number; costPaise: number | null }[];
  ingredientCostPaise: number;
  wastageAllowancePaise: number;
  totalCostPaise: number;
  pricePaise: number | null;
  marginPaise: number | null;
  foodCostBp: number | null; // total cost as basis points of selling price
}

/** Cost roll-up from each input's most recent received batch (FR-PRD-04). Never guesses a cost it does not have. */
export function recipeCost(ctx: Ctx, productId: string, version?: number): RecipeCost {
  const rv = ctx.db
    .prepare(
      `SELECT rv.id, rv.version, rv.expected_wastage_bp bp, rv.yield_qty_milli y, rv.note FROM recipe_version rv JOIN recipe r ON r.id = rv.recipe_id
       WHERE r.product_id = ? ${version ? "AND rv.version = ?" : ""} ORDER BY rv.version DESC LIMIT 1`,
    )
    .get(...(version ? [productId, version] : [productId])) as { id: string; version: number; bp: number; y: number; note: string | null } | undefined;
  if (!rv) throw new AppError("not_found", 404, "Recipe not found");
  const lines = ctx.db
    .prepare("SELECT l.input_product_id id, p.name, l.qty_milli q FROM recipe_line l JOIN product p ON p.id = l.input_product_id WHERE l.version_id = ? ORDER BY p.name")
    .all(rv.id) as { id: string; name: string; q: number }[];
  let sum = 0;
  const missing: string[] = [];
  const outLines = lines.map((l) => {
    const b = ctx.db
      .prepare("SELECT received_cost_paise c, received_qty_milli q FROM batch WHERE product_id = ? ORDER BY rowid DESC LIMIT 1")
      .get(l.id) as { c: number; q: number } | undefined;
    if (!b) { missing.push(l.name); return { inputProductId: l.id, name: l.name, qtyMilli: l.q, costPaise: null }; }
    const cost = prorate(b.c, l.q, b.q);
    sum += cost;
    return { inputProductId: l.id, name: l.name, qtyMilli: l.q, costPaise: cost };
  });
  // costs below are PER ONE SOLD UNIT (1000 milli-units), scaled from the recipe's yield
  const perUnit = (v: number) => prorate(v, 1000, rv.y);
  const wastage = perUnit(prorate(sum, rv.bp, 10000));
  sum = perUnit(sum);
  const total = sum + wastage;
  const price = currentPrice(ctx, productId);
  return {
    version: rv.version, yieldQtyMilli: rv.y, expectedWastageBp: rv.bp, note: rv.note, costKnown: missing.length === 0, missingCostFor: missing, lines: outLines,
    ingredientCostPaise: sum, wastageAllowancePaise: wastage, totalCostPaise: total, pricePaise: price,
    marginPaise: price !== null && missing.length === 0 ? price - total : null,
    foodCostBp: price && missing.length === 0 ? Math.round((total * 10000) / price) : null,
  };
}

export interface ProductPatch {
  name?: string; categoryCode?: string; barcode?: string | null; mrpPaise?: number | null; minStockMilli?: number; maxStockMilli?: number | null;
  perishable?: boolean; saleUnitMilli?: number; saleUnitLabel?: string | null; packSizeMilli?: number | null; packLabel?: string | null;
  /** false = take it off the menu / stop buying it. Products are never deleted, so history stays complete. */
  active?: boolean;
  storageType?: "dry" | "chiller" | "freezer" | null;
}

/** Edit a product. SKU, type and base unit never change (stock history depends on them); the sale unit is locked once it has been sold. */
export function updateProduct(ctx: Ctx, actor: AuthUser, id: string, patch: ProductPatch): ProductRow {
  need(actor, "product.write");
  const before = getProduct(ctx, id);
  const sets: string[] = []; const vals: (string | number | null)[] = [];
  const set = (col: string, v: string | number | null) => { sets.push(`${col} = ?`); vals.push(v); };
  if (patch.name !== undefined) { if (!patch.name.trim()) throw new AppError("bad_product", 400, "Name is required"); set("name", patch.name.trim()); }
  if (patch.categoryCode !== undefined) {
    if (!ctx.db.prepare("SELECT 1 x FROM product_category WHERE code = ?").get(patch.categoryCode)) throw new AppError("bad_category", 400, `Unknown category: ${patch.categoryCode}`);
    set("category_code", patch.categoryCode);
  }
  if (patch.barcode !== undefined) set("barcode", patch.barcode?.trim() || null);
  if (patch.mrpPaise !== undefined) {
    if (patch.mrpPaise !== null && before.product_line === "input") throw new AppError("bad_product", 400, "Inputs are not sold and have no MRP");
    set("mrp_paise", patch.mrpPaise);
  }
  if (patch.minStockMilli !== undefined) set("min_stock_milli", patch.minStockMilli);
  if (patch.maxStockMilli !== undefined) set("max_stock_milli", patch.maxStockMilli);
  if (patch.perishable !== undefined) set("perishable", patch.perishable ? 1 : 0);
  if (patch.active !== undefined) set("active", patch.active ? 1 : 0);
  if (patch.storageType !== undefined) {
    if (patch.storageType !== null && !STORAGE.includes(patch.storageType)) throw new AppError("bad_storage", 400, "Storage must be dry, chiller or freezer");
    set("storage_type", patch.storageType);
  }
  const unit = patch.saleUnitMilli ?? before.sale_unit_milli;
  const pack = patch.packSizeMilli !== undefined ? patch.packSizeMilli : before.pack_size_milli;
  if (patch.saleUnitMilli !== undefined && patch.saleUnitMilli !== before.sale_unit_milli) {
    if (ctx.db.prepare("SELECT 1 x FROM sale_line WHERE product_id = ? LIMIT 1").get(id)) {
      throw new AppError("unit_locked", 409, "This item has already been sold, so its sale unit cannot change. Add it as a new item instead, and take this one off the menu.");
    }
  }
  checkUnits(before.base_uom, before.product_line, unit, pack);
  if (patch.saleUnitMilli !== undefined) set("sale_unit_milli", patch.saleUnitMilli);
  if (patch.saleUnitLabel !== undefined) set("sale_unit_label", patch.saleUnitLabel?.trim() || null);
  if (patch.packSizeMilli !== undefined) set("pack_size_milli", patch.packSizeMilli);
  if (patch.packLabel !== undefined) set("pack_label", patch.packLabel?.trim() || null);
  if (sets.length === 0) throw new AppError("nothing_to_change", 400, "Nothing to change");
  try {
    ctx.db.transaction(() => {
      ctx.db.prepare(`UPDATE product SET ${sets.join(", ")} WHERE id = ?`).run(...vals, id);
      audit(ctx, { userId: actor.id, action: patch.active === false && before.active === 1 ? "product.deactivate" : "product.update", entityType: "product", entityId: id, oldValue: before, newValue: patch });
    })();
  } catch (e) {
    if (e instanceof Error && /UNIQUE constraint failed: product\.barcode/.test(e.message)) throw new AppError("duplicate_product", 409, "That barcode is already used");
    if (e instanceof Error && /CHECK constraint failed/.test(e.message)) throw new AppError("bad_product", 400, "Invalid product values (check MRP and stock levels)");
    throw e;
  }
  return getProduct(ctx, id);
}
