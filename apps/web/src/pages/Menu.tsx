import { bothNames } from "../signature";
import { catName, catRank } from "../categories";
import { useState } from "react";
import { Link } from "react-router-dom";
import { api, useFetch, fmtQty } from "../api";
import { useAuth } from "../auth";
import { FlowGuide } from "../components/FlowGuide";
import { ItemForm, LINE_NAME, type ActFn, type Flash, type MyApproval, type Prod } from "../components/ItemForm";
import { Field, Loading, Notice, PageHeader, errText } from "../components/ui";
import { rupees } from "../format";

interface Gst { gstMode: "none" | "inclusive" | "exclusive"; gstRateBp: number; setAt: string | null; setBy: string | null; reason: string | null }

const gstText = (g: Gst) => (g.gstMode === "none" ? "No GST on bills" : g.gstMode === "inclusive" ? `GST ${g.gstRateBp / 100}% is included in the prices` : `GST ${g.gstRateBp / 100}% is added on top of the prices`);

type Sell = "ready" | "out" | "recipe" | "price";
/** Can this item be billed right now, and if not, what is missing? */
function sellState(p: Prod): Sell {
  if (p.price_paise === null) return "price";
  if (p.product_line === "prepared" && !p.has_recipe) return "recipe";
  return (p.orders_now ?? 0) >= 1000 ? "ready" : "out";
}

function shortText(p: Prod): string {
  const s = p.short ?? [];
  if (!s.length) return `${p.product_line === "prepared" ? "Buy its ingredients" : "Buy it"} to sell it`;
  const more = s.length > 3 ? ` and ${s.length - 3} more` : "";
  return `Short of ${s.slice(0, 3).map((x) => `${x.name} (have ${fmtQty(x.haveMilli, x.baseUom)}, one order needs ${fmtQty(x.needMilli, x.baseUom)})`).join("; ")}${more}`;
}

export default function Menu() {
  const { can } = useAuth();
  const prods = useFetch<Prod[]>("/products");
  const bill = useFetch<{ current: Gst; history: (Gst & { id: string })[] }>("/billing-config");
  const mine = useFetch<MyApproval[]>("/approvals?scope=mine");
  const [flash, setFlash] = useState<Flash>(null);
  const [editing, setEditing] = useState<Prod | "new" | null>(null);
  const [search, setSearch] = useState("");
  const [showRemoved, setShowRemoved] = useState(false);
  const [kind, setKind] = useState<"all" | "prepared" | "packaged" | "need">("all");
  const all = prods.data ?? [];
  // the menu is only what you SELL. Ingredients are bought, not sold, so they live on the Inventory screen.
  const selling = all.filter((p) => p.product_line !== "input");
  const base = selling.filter((p) => (showRemoved || p.active === 1) && bothNames(p.name).toLowerCase().includes(search.toLowerCase()));
  const need = (p: Prod) => p.active === 1 && sellState(p) !== "ready";
  const count = (k: typeof kind) => base.filter((p) => (k === "all" ? true : k === "need" ? need(p) : p.product_line === k)).length;
  const ORDER = { prepared: 0, packaged: 1, input: 2 } as const;
  const shown = base.filter((p) => (kind === "all" ? true : kind === "need" ? need(p) : p.product_line === kind)).sort((a, b) => ORDER[a.product_line] - ORDER[b.product_line] || catRank(a.category_code) - catRank(b.category_code) || a.name.localeCompare(b.name));
  const live = selling.filter((p) => p.active === 1);
  const ready = live.filter((p) => sellState(p) === "ready").length;
  const outN = live.filter((p) => sellState(p) === "out").length;

  const act: ActFn = async (fn, ok) => {
    try { const r = await fn(); setFlash(r ?? { kind: "ok", text: ok }); await Promise.all([prods.reload(), bill.reload(), mine.reload()]); }
    catch (e) { setFlash({ kind: "bad", text: errText(e) }); }
  };
  // approved price changes that have not been applied yet
  const applyNow = (mine.data ?? []).filter((a) => a.actionType === "price_change" && a.status === "approved").map((a) => ({ a, p: all.find((x) => x.id === a.subjectRef) })).filter((x) => x.p && x.p.price_paise !== x.a.amountPaise);

  return (
    <>
      <PageHeader title="Menu and billing" sub="What you sell, its price, and the GST on the bill">
        {can("product.write") && <button className="btn-p" type="button" onClick={() => { setFlash(null); setEditing("new"); }}>Add item</button>}
      </PageHeader>
      <FlowGuide here="/menu" />
      {flash && <Notice onClose={() => setFlash(null)} kind={flash.kind}>{flash.text}</Notice>}
      <Loading error={prods.error ?? bill.error} loading={prods.loading} />
      {prods.data && live.length > 0 && (
        <p className="menusum" role="status">
          <b>{ready} of {live.length}</b> items can be billed right now.
          {outN > 0 && <> <b>{outN}</b> {outN === 1 ? "is" : "are"} out of stock. The menu is your price list, so they stay here, but the till will not sell them until the goods are bought and received. {can("purchase.request", "grn.write") && <Link to="/purchasing">Buy goods now</Link>}</>}
        </p>
      )}

      {applyNow.length > 0 && (
        <div className="card">
          <h2>Approved price changes ready to apply</h2>
          {applyNow.map(({ a, p }) => (
            <div className="row" key={a.id}>
              <span><b>{p!.name}</b>: {p!.price_paise === null ? "no price" : rupees(p!.price_paise)} → {rupees(a.amountPaise ?? 0)}</span>
              <button className="btn-p" type="button" onClick={() => void act(async () => { await api("POST", `/products/${p!.id}/price`, { pricePaise: a.amountPaise, approvalId: a.id }); }, `${p!.name} price updated`)}>Apply</button>
            </div>
          ))}
        </div>
      )}

      <div className="card">
        <h2>What you sell</h2>
        <div className="row">
          <input type="search" aria-label="Search items" placeholder="Search items" value={search} onChange={(e) => setSearch(e.target.value)} />
          <label className="sub"><input type="checkbox" checked={showRemoved} onChange={(e) => setShowRemoved(e.target.checked)} /> Show removed items</label>
        </div>
        <div className="row" role="group" aria-label="Show">
          {([["all", "All"], ["prepared", "Made here"], ["packaged", "Sold as bought"], ["need", "Cannot be billed yet"]] as const).map(([k, label]) => (
            <button key={k} type="button" className={`pill${kind === k ? " on" : ""}`} aria-pressed={kind === k} onClick={() => setKind(k)}>{label} <span className="sub">{count(k)}</span></button>
          ))}
        </div>
        <div className="scroll"><table className="items">
          <thead><tr><th>Item</th><th>Type</th><th className="n">Price</th><th>Sold as</th><th>Can be billed?</th><th /></tr></thead>
          <tbody>{shown.map((p) => {
            const st = sellState(p);
            return (
              <tr key={p.id} className={p.active === 1 ? undefined : "removed"}>
                <td><b>{bothNames(p.name)}</b><div className="sub">{catName(p.category_code)} · {p.sku}</div></td>
                <td>{LINE_NAME[p.product_line]}</td>
                <td className="n">{p.price_paise === null ? <span className="sub">Not set</span> : rupees(p.price_paise)}</td>
                <td>{p.sale_unit_label ?? (p.base_uom === "pcs" ? "1 pc" : p.base_uom === "g" ? "1 g" : "1 ml")}</td>
                <td>{p.active !== 1 ? <span className="chip warn"><span aria-hidden="true">–</span> Removed</span>
                  : st === "ready" ? <span className="chip ok"><span aria-hidden="true">✓</span> Yes</span>
                  : st === "out" ? <><span className="chip bad"><span aria-hidden="true">▼</span> Out of stock</span><div className="sub">{shortText(p)}</div></>
                  : st === "recipe" ? <><span className="chip warn"><span aria-hidden="true">⚠</span> No recipe yet</span><div className="sub">Edit, then add the recipe</div></>
                  : <><span className="chip warn"><span aria-hidden="true">⚠</span> No price yet</span><div className="sub">Edit and set a price</div></>}</td>
                <td>{can("product.write") && <button type="button" onClick={() => { setFlash(null); setEditing(p); }} aria-label={`Edit ${p.name}`}>Edit</button>}</td>
              </tr>
            );
          })}</tbody>
        </table></div>
        {prods.data && shown.length === 0 && <p className="sub">{kind === "need" ? "Everything on the menu can be billed." : "No items yet. Use “Add item”."}</p>}
        <p className="sub">Ingredients (flour, oil, packaging…) are bought, not sold, so they are kept with the stock. <Link to="/inventory">See the ingredients</Link>.</p>
      </div>

      {can("billing.config") && bill.data && <GstCard cfg={bill.data.current} history={bill.data.history} act={act} />}

      {editing && <ItemForm key={editing === "new" ? "new" : editing.id} item={editing === "new" ? null : editing} all={all} mine={mine.data ?? []} act={act} close={() => setEditing(null)} flash={flash} newLines={["prepared", "packaged"]} />}
    </>
  );
}

function GstCard({ cfg, history, act }: { cfg: Gst; history: (Gst & { id: string })[]; act: ActFn }) {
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

