import { useState } from "react";
import { api, newKey, parseRupees, useFetch } from "../api";
import { useAuth } from "../auth";
import { Field, Loading, Notice, PageHeader, errText } from "../components/ui";
import { rupees } from "../format";

interface Prod {
  id: string; sku: string; name: string; category_code: string; product_line: "prepared" | "packaged" | "input"; base_uom: "g" | "ml" | "pcs"; mrp_paise: number | null;
  perishable: number; active: number; sale_unit_milli: number; sale_unit_label: string | null; pack_size_milli: number | null; pack_label: string | null; storage_type: "dry" | "chiller" | "freezer" | null;
  min_stock_milli: number; price_paise: number | null; has_recipe: number;
}
interface Gst { gstMode: "none" | "inclusive" | "exclusive"; gstRateBp: number; setAt: string | null; setBy: string | null; reason: string | null }
interface MyApproval { id: string; actionType: string; subjectRef: string; amountPaise: number | null; status: string }
type Flash = { kind: "ok" | "bad" | "warn"; text: string } | null;

const CATEGORIES: [string, string][] = [["burgers", "Burgers"], ["fries_sides", "Fries & sides"], ["chicken_bites", "Chicken"], ["veg_snacks", "Veg snacks"], ["wraps", "Wraps"], ["sandwiches", "Sandwiches"], ["pasta", "Pasta"], ["shakes", "Shakes"], ["mocktails", "Mocktails"], ["finished", "Finished products"], ["chicken", "Chicken"], ["frozen", "Frozen food"], ["beverages", "Beverages"], ["bakery", "Bakery products"], ["snacks_packaged", "Packaged snacks"], ["dairy", "Dairy"], ["vegetables", "Vegetables"], ["raw_material", "Raw materials"], ["packaging", "Packaging"], ["cleaning", "Cleaning supplies"]];
const LINE_NAME = { prepared: "Made here", packaged: "Sold as bought", input: "Ingredient" } as const;
const whole = (t: string) => { const n = Number(t); return Number.isInteger(n) && n > 0 ? n : null; };
const gstText = (g: Gst) => (g.gstMode === "none" ? "No GST on bills" : g.gstMode === "inclusive" ? `GST ${g.gstRateBp / 100}% is included in the prices` : `GST ${g.gstRateBp / 100}% is added on top of the prices`);

export default function Menu() {
  const { can } = useAuth();
  const prods = useFetch<Prod[]>("/products");
  const bill = useFetch<{ current: Gst; history: (Gst & { id: string })[] }>("/billing-config");
  const mine = useFetch<MyApproval[]>("/approvals?scope=mine");
  const [flash, setFlash] = useState<Flash>(null);
  const [editing, setEditing] = useState<Prod | "new" | null>(null);
  const [search, setSearch] = useState("");
  const [showRemoved, setShowRemoved] = useState(false);
  const [kind, setKind] = useState<"all" | Prod["product_line"]>("all");
  const all = prods.data ?? [];
  const ORDER = { prepared: 0, packaged: 1, input: 2 } as const;
  const catRank = (c: string) => { const k = CATEGORIES.findIndex(([code]) => code === c); return k < 0 ? 99 : k; };
  const base = all.filter((p) => (showRemoved || p.active === 1) && p.name.toLowerCase().includes(search.toLowerCase()));
  const count = (k: "all" | Prod["product_line"]) => base.filter((p) => k === "all" || p.product_line === k).length;
  // dishes first, then packaged items, then ingredients; inside each, by menu section, then name
  const shown = base.filter((p) => kind === "all" || p.product_line === kind).sort((a, b) => ORDER[a.product_line] - ORDER[b.product_line] || catRank(a.category_code) - catRank(b.category_code) || a.name.localeCompare(b.name));
  const catName = (c: string) => CATEGORIES.find(([code]) => code === c)?.[1] ?? c;
  const act = async (fn: () => Promise<Flash | void>, ok: string) => {
    try { const r = await fn(); setFlash(r ?? { kind: "ok", text: ok }); await Promise.all([prods.reload(), bill.reload(), mine.reload()]); }
    catch (e) { setFlash({ kind: "bad", text: errText(e) }); }
  };
  // approved price changes that have not been applied yet
  const ready = (mine.data ?? []).filter((a) => a.actionType === "price_change" && a.status === "approved").map((a) => ({ a, p: all.find((x) => x.id === a.subjectRef) })).filter((x) => x.p && x.p.price_paise !== x.a.amountPaise);

  return (
    <>
      <PageHeader title="Menu and billing" sub="Add or change items and prices, how items are counted, and the GST on the bill" />
      {flash && <Notice kind={flash.kind}>{flash.text}</Notice>}
      <Loading error={prods.error ?? bill.error} loading={prods.loading} />
      {can("billing.config") && bill.data && <GstCard cfg={bill.data.current} history={bill.data.history} act={act} />}

      {ready.length > 0 && (
        <div className="card">
          <h2>Approved price changes ready to apply</h2>
          {ready.map(({ a, p }) => (
            <div className="row" key={a.id}>
              <span><b>{p!.name}</b>: {p!.price_paise === null ? "no price" : rupees(p!.price_paise)} → {rupees(a.amountPaise ?? 0)}</span>
              <button className="btn-p" type="button" onClick={() => void act(async () => { await api("POST", `/products/${p!.id}/price`, { pricePaise: a.amountPaise, approvalId: a.id }); }, `${p!.name} price updated`)}>Apply</button>
            </div>
          ))}
        </div>
      )}

      <div className="card">
        <h2>Items</h2>
        <div className="row">
          <input type="search" aria-label="Search items" placeholder="Search items" value={search} onChange={(e) => setSearch(e.target.value)} />
          <label className="sub"><input type="checkbox" checked={showRemoved} onChange={(e) => setShowRemoved(e.target.checked)} /> Show removed items</label>
          {can("product.write") && <button className="btn-p" type="button" onClick={() => setEditing("new")}>Add item</button>}
        </div>
        <div className="row" role="group" aria-label="Show">
          {([["all", "All"], ["prepared", "Made here"], ["packaged", "Sold as bought"], ["input", "Ingredients"]] as const).map(([k, label]) => (
            <button key={k} type="button" className={`pill${kind === k ? " on" : ""}`} aria-pressed={kind === k} onClick={() => setKind(k)}>{label} <span className="sub">{count(k)}</span></button>
          ))}
        </div>
        <div className="scroll"><table className="items">
          <thead><tr><th>Item</th><th>Type</th><th className="n">Price</th><th>Sold as</th><th>Bought in</th><th>Stored in</th><th>Status</th><th /></tr></thead>
          <tbody>{shown.map((p) => (
            <tr key={p.id}>
              <td><b>{p.name}</b><div className="sub">{catName(p.category_code)} · {p.sku}</div></td>
              <td>{LINE_NAME[p.product_line]}{p.product_line === "prepared" && !p.has_recipe && <div className="chip warn"><span aria-hidden="true">⚠</span> no recipe yet</div>}</td>
              <td className="n">{p.product_line === "input" ? "—" : p.price_paise === null ? <span className="chip warn"><span aria-hidden="true">⚠</span> not set</span> : rupees(p.price_paise)}</td>
              <td>{p.product_line === "input" ? "—" : p.sale_unit_label ?? (p.base_uom === "pcs" ? "1 pc" : p.base_uom === "g" ? "1 g" : "1 ml")}</td>
              <td>{p.pack_size_milli ? (p.pack_label && /\d/.test(p.pack_label) ? p.pack_label : `${p.pack_label ?? "packet"} of ${p.pack_size_milli / 1000}`) : "—"}</td>
              <td>{p.product_line === "prepared" ? "—" : p.storage_type ? STORE_LABEL[p.storage_type] : <span className="sub">Not set</span>}</td>
              <td>{p.active === 1 ? <span className="sub">{p.product_line === "input" ? "In use" : "On the menu"}</span> : <span className="chip warn"><span aria-hidden="true">–</span> Removed</span>}</td>
              <td>{can("product.write") && <button type="button" onClick={() => setEditing(p)} aria-label={`Edit ${p.name}`}>Edit</button>}</td>
            </tr>
          ))}</tbody>
        </table></div>
        {prods.data && shown.length === 0 && <p className="sub">No items yet. Use “Add item”.</p>}
      </div>

      {editing && <ItemForm key={editing === "new" ? "new" : editing.id} item={editing === "new" ? null : editing} all={all} mine={mine.data ?? []} act={act} close={() => setEditing(null)} />}
    </>
  );
}

function GstCard({ cfg, history, act }: { cfg: Gst; history: (Gst & { id: string })[]; act: (fn: () => Promise<Flash | void>, ok: string) => Promise<void> }) {
  const [mode, setMode] = useState<Gst["gstMode"]>(cfg.gstMode);
  const [rate, setRate] = useState(cfg.gstMode === "none" ? "" : String(cfg.gstRateBp / 100));
  const [reason, setReason] = useState("");
  const pct = Number(rate);
  const bad = (mode !== "none" && !(pct > 0 && pct <= 100)) || !reason.trim();
  return (
    <div className="card">
      <h2>GST on the bill</h2>
      <p className="sub">Now: <b>{gstText(cfg)}</b>{cfg.setBy ? ` (set by ${cfg.setBy})` : ""}. Bills keep the GST that applied when they were made.</p>
      <div className="row">
        <Field label="GST"><select value={mode} onChange={(e) => setMode(e.target.value as Gst["gstMode"])}><option value="none">No GST</option><option value="inclusive">Prices already include GST</option><option value="exclusive">Add GST on top of prices</option></select></Field>
        {mode !== "none" && <Field label="GST rate (%)"><input inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} /></Field>}
        <Field label="Reason for the change"><input value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        <button className="btn-p" type="button" disabled={bad} onClick={() => void act(async () => { await api("POST", "/billing-config", { gstMode: mode, gstRatePercent: mode === "none" ? undefined : pct, reason }); setReason(""); }, "Bill settings saved")}>Save</button>
      </div>
      {history.length > 1 && (
        <details><summary>Earlier settings</summary>
          <table><tbody>{history.slice(1).map((h) => <tr key={h.id}><td>{(h.setAt ?? "").slice(0, 10)}</td><td>{gstText(h)}</td><td>{h.setBy}</td><td className="sub">{h.reason}</td></tr>)}</tbody></table>
        </details>
      )}
    </div>
  );
}

const STORE_LABEL = { dry: "Dry stock", chiller: "Chiller", freezer: "Freezer" } as const;

function ItemForm({ item, all, mine, act, close }: { item: Prod | null; all: Prod[]; mine: MyApproval[]; act: (fn: () => Promise<Flash | void>, ok: string) => Promise<void>; close: () => void }) {
  const isNew = item === null;
  const [f, setF] = useState({
    name: item?.name ?? "", line: item?.product_line ?? "prepared", uom: item?.base_uom ?? "pcs", category: item?.category_code ?? "finished",
    price: item?.price_paise != null ? String(item.price_paise / 100) : "", unit: item ? String(item.sale_unit_milli / 1000) : "1", unitLabel: item?.sale_unit_label ?? "",
    pack: item?.pack_size_milli ? String(item.pack_size_milli / 1000) : "", packLabel: item?.pack_label ?? "", mrp: item?.mrp_paise ? String(item.mrp_paise / 100) : "",
    perishable: item?.perishable === 1, reason: "", storage: item?.storage_type ?? "",
  });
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

  return (
    <div className="card">
      <h2>{isNew ? "Add item" : `Edit ${item.name}`}</h2>
      <div className="row">
        <Field label="Item name"><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        {f.line !== "prepared" && <Field label="Stored in"><select value={f.storage} onChange={(e) => setF({ ...f, storage: e.target.value as typeof f.storage })}><option value="">{isNew ? "Choose…" : "Not set"}</option><option value="dry">Dry stock</option><option value="chiller">Chiller</option><option value="freezer">Freezer</option></select></Field>}
        {isNew && <Field label="Type"><select value={f.line} onChange={(e) => setF({ ...f, line: e.target.value as Prod["product_line"] })}><option value="prepared">Made here (needs a recipe)</option><option value="packaged">Sold as bought (e.g. bottle)</option><option value="input">Ingredient (not sold)</option></select></Field>}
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
      <div className="row">
        <button className="btn-p" type="button" disabled={invalid} onClick={() => void act(async () => { const r = await save(); if (!(r && r.kind === "bad")) close(); return r; }, "Saved")}>{isNew ? "Add item" : "Save changes"}</button>
        <button type="button" onClick={close}>Cancel</button>
        {!isNew && item.active === 1 && <button type="button" onClick={() => void act(async () => { await api("PATCH", `/products/${item.id}`, { active: false }); close(); }, `${item.name} removed from the menu. Its history is kept.`)}>Remove from menu</button>}
        {!isNew && item.active === 0 && <button type="button" onClick={() => void act(async () => { await api("PATCH", `/products/${item.id}`, { active: true }); close(); }, `${item.name} is back on the menu`)}>Put back on menu</button>}
      </div>
      {!isNew && item.product_line === "prepared" && <Recipe item={item} all={all} act={act} />}
    </div>
  );
}

/** Recipe: what stock one batch uses. Every change becomes a new version; old bills keep the version they used. */
function Recipe({ item, all, act }: { item: Prod; all: Prod[]; act: (fn: () => Promise<Flash | void>, ok: string) => Promise<void> }) {
  const inputs = all.filter((p) => p.product_line === "input" && p.active === 1);
  const [yieldQty, setYield] = useState("1");
  const [rows, setRows] = useState<{ id: string; qty: string }[]>([{ id: "", qty: "" }]);
  const ok = whole(yieldQty) !== null && rows.every((r) => r.id && Number(r.qty) > 0) && rows.length > 0;
  return (
    <div>
      <h2>Recipe {item.has_recipe ? "(saving creates a new version)" : "(none yet: this item cannot be sold until it has one)"}</h2>
      <div className="row"><Field label={`One batch makes (${item.base_uom === "pcs" ? "pieces" : item.base_uom})`}><input inputMode="numeric" value={yieldQty} onChange={(e) => setYield(e.target.value)} /></Field></div>
      {rows.map((r, i) => {
        const inp = inputs.find((x) => x.id === r.id);
        return (
          <div className="row" key={i}>
            <Field label="Ingredient"><select value={r.id} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, id: e.target.value } : x)))}><option value="">Choose…</option>{inputs.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
            <Field label={`Quantity used (${inp ? (inp.base_uom === "pcs" ? "pieces" : inp.base_uom) : "unit"})`}><input inputMode="decimal" value={r.qty} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)))} /></Field>
          </div>
        );
      })}
      <div className="row">
        <button type="button" onClick={() => setRows([...rows, { id: "", qty: "" }])}>Add ingredient</button>
        <button className="btn-p" type="button" disabled={!ok} onClick={() => void act(async () => {
          await api("POST", `/products/${item.id}/recipe`, { yieldQtyMilli: whole(yieldQty)! * 1000, lines: rows.map((r) => ({ inputProductId: r.id, qtyMilli: Math.round(Number(r.qty) * 1000) })) });
        }, "Recipe saved")}>Save recipe</button>
      </div>
    </div>
  );
}
