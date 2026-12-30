import { useState } from "react";
import { api, newKey, parseRupees, useFetch } from "../api";
import { CATEGORIES } from "../categories";
import { Field, Loading, Modal } from "./ui";
import { rupees } from "../format";

export interface Prod {
  id: string; sku: string; name: string; category_code: string; product_line: "prepared" | "packaged" | "input"; base_uom: "g" | "ml" | "pcs"; mrp_paise: number | null;
  perishable: number; active: number; sale_unit_milli: number; sale_unit_label: string | null; pack_size_milli: number | null; pack_label: string | null; storage_type: "dry" | "chiller" | "freezer" | null;
  min_stock_milli: number; price_paise: number | null; has_recipe: number;
  /** Thousandths of an order the shelf can make right now (1000 = one). null for ingredients and for dishes with no recipe. */
  orders_now: number | null;
  /** What is short when not even one order can be made. */
  short?: { name: string; baseUom: string; haveMilli: number; needMilli: number }[];
}
export interface MyApproval { id: string; actionType: string; subjectRef: string; amountPaise: number | null; status: string }
export type Flash = { kind: "ok" | "bad" | "warn"; text: string } | null;
export type ActFn = (fn: () => Promise<Flash | void>, ok: string) => Promise<void>;
export const whole = (t: string) => { const n = Number(t); return Number.isInteger(n) && n > 0 ? n : null; };
export const KIND_TEXT = { prepared: "Made here (needs a recipe)", packaged: "Sold as bought (e.g. bottle)", input: "Ingredient (not sold)" } as const;
export const LINE_NAME = { prepared: "Made here", packaged: "Sold as bought", input: "Ingredient" } as const;

export const STORE_LABEL = { dry: "Dry stock", chiller: "Chiller", freezer: "Freezer" } as const;

export function ItemForm({ item, all, mine, act, close, newLines, flash }: { item: Prod | null; all: Prod[]; mine: MyApproval[]; act: ActFn; close: () => void; /** the page's latest message, so a failed save is shown inside the form */ flash?: Flash; /** the kinds of item this screen may add (the first is the default) */ newLines?: Prod["product_line"][] }) {
  const isNew = item === null;
  const [f, setF] = useState({
    name: item?.name ?? "", line: item?.product_line ?? newLines?.[0] ?? "prepared", uom: item?.base_uom ?? "pcs", category: item?.category_code ?? "finished",
    price: item?.price_paise != null ? String(item.price_paise / 100) : "", unit: item ? String(item.sale_unit_milli / 1000) : "1", unitLabel: item?.sale_unit_label ?? "",
    pack: item?.pack_size_milli ? String(item.pack_size_milli / 1000) : "", packLabel: item?.pack_label ?? "", mrp: item?.mrp_paise ? String(item.mrp_paise / 100) : "",
    perishable: item?.perishable === 1, reason: "", storage: item?.storage_type ?? "",
  });
  const kinds = newLines ?? (["prepared", "packaged", "input"] as Prod["product_line"][]);
  const sellable = f.line !== "input";
  const price = f.price.trim() === "" ? null : parseRupees(f.price);
  const unit = whole(f.unit);
  const pack = f.pack.trim() === "" ? null : whole(f.pack);
  const mrp = f.mrp.trim() === "" ? null : parseRupees(f.mrp);
  const countBased = f.uom === "pcs";
  const invalid = !f.name.trim() || (sellable && (price === null && f.price.trim() !== "")) || (sellable && unit === null) || (f.pack.trim() !== "" && pack === null) || (f.mrp.trim() !== "" && mrp === null) || (isNew && f.line !== "prepared" && f.storage === "");
  const pending = item && mine.some((a) => a.actionType === "price_change" && a.subjectRef === item.id && a.status === "pending");

  async function save() {
    if (isNew) {
      const sku = `ITM-${Date.now().toString(36).toUpperCase()}`;
      const body = {
        sku, name: f.name.trim(), categoryCode: f.category, productLine: f.line, baseUom: f.uom, perishable: f.perishable,
        ...(f.storage ? { storageType: f.storage } : {}),
        ...(sellable && mrp ? { mrpPaise: mrp } : {}),
        ...(sellable && unit && unit !== 1 ? { saleUnitMilli: unit * 1000, saleUnitLabel: f.unitLabel || `${unit} ${f.uom}` } : {}),
        ...(f.line !== "prepared" && pack ? { packSizeMilli: pack * 1000, packLabel: f.packLabel || undefined } : {}),
      };
      const r = await api<{ id: string }>("POST", "/products", body);
      if (sellable && price !== null) await api("POST", `/products/${r.id}/price`, { pricePaise: price });
      return { kind: "ok", text: f.line === "prepared" ? `${f.name} added. Add its recipe so stock is deducted when it is sold (Edit, then Recipe).` : `${f.name} added.` } as Flash;
    }
    const patch: Record<string, unknown> = { name: f.name.trim(), categoryCode: f.category, perishable: f.perishable, mrpPaise: sellable ? mrp : null };
    if (sellable && unit !== null && unit * 1000 !== item.sale_unit_milli) patch.saleUnitMilli = unit * 1000;
    if (sellable) patch.saleUnitLabel = f.unitLabel || null;
    if (f.line !== "prepared") { patch.packSizeMilli = pack === null ? null : pack * 1000; patch.packLabel = f.packLabel || null; }
    if (f.line !== "prepared") patch.storageType = f.storage === "" ? null : f.storage;
    await api("PATCH", `/products/${item.id}`, patch);
    if (sellable && price !== null && price !== item.price_paise) {
      if (item.price_paise === null) { await api("POST", `/products/${item.id}/price`, { pricePaise: price }); return { kind: "ok", text: "Saved." } as Flash; }
      await api("POST", "/approvals", { actionType: "price_change", subjectRef: item.id, amountPaise: price, reason: f.reason || `Price change for ${item.name}` }, newKey());
      return { kind: "warn", text: "Saved. The new price needs another owner's approval (Approvals screen). It will show here as ready to apply once approved." } as Flash;
    }
    return { kind: "ok", text: "Saved." } as Flash;
  }

  const title = isNew ? (f.line === "input" && kinds.length === 1 ? "Add ingredient" : "Add item") : `Edit ${item.name}`;
  const buttons = (
    <>
      <button className="btn-p" type="button" disabled={invalid} onClick={() => void act(async () => { const r = await save(); if (!(r && r.kind === "bad")) close(); return r; }, "Saved")}>{isNew ? (f.line === "input" && kinds.length === 1 ? "Add ingredient" : "Add item") : "Save changes"}</button>
      <button type="button" onClick={close}>Cancel</button>
      {!isNew && item.active === 1 && <button type="button" onClick={() => void act(async () => { await api("PATCH", `/products/${item.id}`, { active: false }); close(); }, `${item.name} removed from the menu. Its history is kept.`)}>Remove from menu</button>}
      {!isNew && item.active === 0 && <button type="button" onClick={() => void act(async () => { await api("PATCH", `/products/${item.id}`, { active: true }); close(); }, `${item.name} is back on the menu`)}>Put back on menu</button>}
    </>
  );
  return (
    <Modal title={title} onClose={close} footer={buttons}>
      {flash?.kind === "bad" && <p className="chip bad notice" role="alert"><span aria-hidden="true">⚠</span> {flash.text}</p>}
      <div className="row">
        <Field label="Item name"><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        {f.line !== "prepared" && <Field label="Stored in"><select value={f.storage} onChange={(e) => setF({ ...f, storage: e.target.value as typeof f.storage })}><option value="">{isNew ? "Choose…" : "Not set"}</option><option value="dry">Dry stock</option><option value="chiller">Chiller</option><option value="freezer">Freezer</option></select></Field>}
        {isNew && kinds.length > 1 && <Field label="Type"><select value={f.line} onChange={(e) => setF({ ...f, line: e.target.value as Prod["product_line"] })}>{kinds.map((k) => <option key={k} value={k}>{KIND_TEXT[k]}</option>)}</select></Field>}
        {isNew && <Field label="Counted in"><select value={f.uom} onChange={(e) => setF({ ...f, uom: e.target.value as Prod["base_uom"] })}><option value="pcs">Pieces</option><option value="g">Grams</option><option value="ml">Millilitres</option></select></Field>}
        <Field label="Category"><select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{CATEGORIES.map(([c, n]) => <option key={c} value={c}>{n}</option>)}</select></Field>
      </div>
      {sellable && (
        <div className="row">
          <Field label="Selling price (₹)"><input inputMode="decimal" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} /></Field>
          {countBased && <Field label={`Pieces in one order (price is for this many)`}><input inputMode="numeric" value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })} /></Field>}
          {countBased && <Field label="Order label (e.g. 4 pcs)"><input value={f.unitLabel} onChange={(e) => setF({ ...f, unitLabel: e.target.value })} /></Field>}
          <Field label="MRP (₹, optional)"><input inputMode="decimal" value={f.mrp} onChange={(e) => setF({ ...f, mrp: e.target.value })} /></Field>
        </div>
      )}
      {sellable && countBased && unit !== null && price !== null && <p className="sub">Example: 1 order = {unit} {unit === 1 ? "piece" : "pieces"} for {rupees(price)}. Stock falls by {unit} per order sold.</p>}
      {f.line !== "prepared" && (
        <div className="row">
          <Field label={countBased ? "Pieces in one purchase packet (optional)" : "Pack size (optional)"}><input inputMode="numeric" placeholder="e.g. 50" value={f.pack} onChange={(e) => setF({ ...f, pack: e.target.value })} /></Field>
          <Field label="Packet name (optional)"><input placeholder="e.g. packet" value={f.packLabel} onChange={(e) => setF({ ...f, packLabel: e.target.value })} /></Field>
        </div>
      )}
      {f.pack.trim() !== "" && f.line !== "prepared" && <p className="sub">When goods arrive, the receiver must enter how many packets came and how many pieces each packet really holds, so stock always matches the real count.</p>}
      <div className="row">
        <label className="sub"><input type="checkbox" checked={f.perishable} onChange={(e) => setF({ ...f, perishable: e.target.checked })} /> Perishable (expiry date needed on delivery)</label>
        {!isNew && sellable && price !== item.price_paise && item.price_paise !== null && <Field label="Reason for price change"><input value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>}
      </div>
      {pending && <p className="chip warn"><span aria-hidden="true">⏳</span> A price change is already waiting for approval</p>}
      {!isNew && item.product_line === "prepared" && <Recipe item={item} all={all} act={act} />}
    </Modal>
  );
}

interface SavedRecipe { yieldQtyMilli: number; expectedWastageBp: number; note: string | null; lines: { inputProductId: string; qtyMilli: number }[] }

/** Recipe: what stock ONE ORDER uses. It opens showing what is saved; every change becomes a new version and old bills keep theirs. */
function Recipe(props: { item: Prod; all: Prod[]; act: ActFn }) {
  const saved = useFetch<SavedRecipe>(props.item.has_recipe ? `/products/${props.item.id}/recipe-cost` : null);
  if (props.item.has_recipe && !saved.data) return <Loading error={saved.error} loading={saved.loading} />;
  return <RecipeRows {...props} saved={saved.data} />;
}

function RecipeRows({ item, all, act, saved }: { item: Prod; all: Prod[]; act: ActFn; saved: SavedRecipe | null }) {
  const inputs = all.filter((p) => p.product_line === "input" && p.active === 1);
  const order = item.sale_unit_milli; // what one order is, e.g. 6 pieces
  const [rows, setRows] = useState<{ id: string; qty: string }[]>(() => saved
    ? saved.lines.map((l) => ({ id: l.inputProductId, qty: String(Math.round((l.qtyMilli * order) / saved.yieldQtyMilli) / 1000) }))
    : [{ id: "", qty: "" }]);
  const ok = rows.every((r) => r.id && Number(r.qty) > 0) && rows.length > 0;
  const unitName = (uom: string) => (uom === "pcs" ? "pieces" : uom);
  const orderText = item.base_uom === "pcs" && order !== 1000 ? `one order of ${order / 1000} pieces` : "one order";
  return (
    <div>
      <h2>Recipe for {orderText} {item.has_recipe ? "" : "(none yet: this item cannot be sold until it has one)"}</h2>
      <p className="sub">Enter what {orderText} uses altogether. This much leaves the stock each time one is sold.</p>
      {rows.map((r, i) => {
        const inp = inputs.find((x) => x.id === r.id);
        return (
          <div className="row" key={i}>
            <Field label="Ingredient"><select value={r.id} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, id: e.target.value } : x)))}><option value="">Choose…</option>{inputs.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
            <Field label={`Used in one order (${inp ? unitName(inp.base_uom) : "unit"})`}><input inputMode="decimal" value={r.qty} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)))} /></Field>
            {rows.length > 1 && <button type="button" aria-label={`Remove ${inp?.name ?? "ingredient"}`} onClick={() => setRows(rows.filter((_, j) => j !== i))}>Remove</button>}
          </div>
        );
      })}
      <div className="row">
        <button type="button" onClick={() => setRows([...rows, { id: "", qty: "" }])}>Add ingredient</button>
        <button className="btn-p" type="button" disabled={!ok} onClick={() => void act(async () => {
          await api("POST", `/products/${item.id}/recipe`, {
            yieldQtyMilli: order, expectedWastageBp: saved?.expectedWastageBp ?? 0, note: saved?.note ?? undefined,
            lines: rows.map((r) => ({ inputProductId: r.id, qtyMilli: Math.round(Number(r.qty) * 1000) })),
          });
        }, "Recipe saved")}>Save recipe</button>
      </div>
    </div>
  );
}
