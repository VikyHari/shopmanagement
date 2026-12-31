import { useState } from "react";
import { UNITS, type BaseUom, api, fmtQty, newKey, useFetch } from "../api";
import { useAuth } from "../auth";
import { Link } from "react-router-dom";
import { FlowGuide } from "../components/FlowGuide";
import { ItemForm, LINE_NAME, type ActFn, type MyApproval, type Prod as FullProd } from "../components/ItemForm";
import { VoidGoods } from "../components/VoidGoods";
import { InventoryScore, type Score } from "../components/InventoryScore";
import { Field, Loading, Notice, PageHeader, errText } from "../components/ui";

interface StockRow { product_id: string; sku: string; name: string; product_line: string; base_uom: string; balance_milli: number; min_stock_milli: number; storage_type: "dry" | "chiller" | "freezer" | null }
interface Alert { type: string; productId: string; name: string; detail: string }
interface Prod { id: string; name: string; base_uom: string; product_line: string; active: number }
interface Variance { variance_id: string; product_name: string; variance_milli: number; system_qty_milli: number; counted_qty_milli: number; status: string; session_no: string; product_id: string }
const STORE_TAB = { all: "All", dry: "Dry stock", chiller: "Chiller", freezer: "Freezer", unset: "Not set" } as const;
type Flash = { kind: "ok" | "bad" | "warn"; text: string } | null;

const TYPES: [string, string][] = [
  ["staff_meal", "Staff meal (free)"], ["complimentary", "Complimentary (free)"], ["sample", "Sample (free)"],
  ["wastage", "Wastage"], ["damage", "Damage"], ["expiry", "Expired"], ["supplier_return", "Return to supplier"],
];
const REASON_CODES = ["overcooking", "preparation_error", "expired_food", "spoilage", "customer_return", "equipment_failure", "accidental_damage"];
const toMilli = (text: string, uom: string) => {
  const n = Number(text);
  return Number.isFinite(n) && n > 0 ? Math.round(n * (UNITS[uom as BaseUom]?.factor ?? 1000)) : null;
};
const VCHIP: Record<string, [string, string]> = { open: ["bad", "⚠"], investigating: ["warn", "⏳"], explained: ["warn", "⏳"], adjustment_requested: ["warn", "⏳"], adjusted: ["ok", "✓"] };

export default function Inventory() {
  const { can } = useAuth();
  const stock = useFetch<StockRow[]>(can("stock.view") ? "/stock" : null, 20000);
  const alerts = useFetch<Alert[]>(can("stock.view") ? "/stock/alerts" : null, 20000);
  const prods = useFetch<FullProd[]>(can("catalog.view") ? "/products" : null);
  const mine = useFetch<MyApproval[]>(can("product.write") ? "/approvals?scope=mine" : null);
  const [editing, setEditing] = useState<FullProd | "new" | null>(null);
  const vars = useFetch<Variance[]>(can("stock.view") ? "/variances" : null, 20000);
  const [flash, setFlash] = useState<Flash>(null);
  const score = useFetch<Score>(can("reports.business", "reports.finance", "reports.stock", "audit.view") ? "/reports/inventory-score" : null, 20000);
  const [store, setStore] = useState<"all" | "dry" | "chiller" | "freezer" | "unset">("all");
  const refresh = () => Promise.all([stock.reload(), alerts.reload(), vars.reload(), prods.reload(), score.reload()]);
  const act = async (fn: () => Promise<unknown>, ok: string) => {
    try { await fn(); setFlash({ kind: "ok", text: ok }); await refresh(); } catch (e) { setFlash({ kind: "bad", text: errText(e) }); }
  };
  const list = (prods.data ?? []).filter((p) => p.active === 1);
  // the item form can answer with its own message (for example "needs approval")
  const itemAct: ActFn = async (fn, ok) => {
    try { const r = await fn(); setFlash(r ?? { kind: "ok", text: ok }); await refresh(); await mine.reload(); } catch (e) { setFlash({ kind: "bad", text: errText(e) }); }
  };
  const byId = new Map((prods.data ?? []).map((p) => [p.id, p]));
  const shelf = (stock.data ?? []).filter((r) => r.product_line !== "prepared" && byId.get(r.product_id)?.active !== 0);

  return (
    <>
      <PageHeader title="Inventory" sub="What is on the shelf right now. Goods appear here once they are received in Purchasing">
        {can("product.write") && <button className="btn-p" type="button" onClick={() => { setFlash(null); setEditing("new"); }}>Add ingredient</button>}
      </PageHeader>
      <FlowGuide here="/inventory" />
      {flash && <Notice onClose={() => setFlash(null)} kind={flash.kind}>{flash.text}</Notice>}
      {score.data?.waste && <InventoryScore s={score.data} />}
      {can("stock.view") && (
        <section className="grid cols">
          <div className="card">
            <h2>Stock on hand</h2>
            <p className="sub">Ingredients and items you sell as bought. Dishes made here use up their ingredients when sold, so they are not listed. An item with nothing on the shelf needs a purchase order. <Link to="/purchasing">Order goods</Link>.</p>
            <Loading error={stock.error} loading={stock.loading} />
            <div className="row" role="tablist" aria-label="Storage type">
              {(["all", "dry", "chiller", "freezer", "unset"] as const).map((k) => (
                <button key={k} type="button" role="tab" aria-selected={store === k} className={store === k ? "btn-p" : undefined} onClick={() => setStore(k)}>{STORE_TAB[k]}</button>
              ))}
            </div>
            <table>
              <thead><tr><th>Item</th><th>Type</th><th>Stored in</th><th className="n">On hand</th><th /><th /></tr></thead>
              <tbody>
                {shelf.filter((r) => store === "all" || (store === "unset" ? r.storage_type === null : r.storage_type === store)).map((r) => {
                  const low = r.min_stock_milli > 0 && r.balance_milli < r.min_stock_milli;
                  return (
                    <tr key={r.product_id}>
                      <td>{r.name}<div className="sub">{r.sku}</div></td><td>{LINE_NAME[r.product_line as keyof typeof LINE_NAME] ?? r.product_line}</td><td>{r.storage_type ? STORE_TAB[r.storage_type] : "Not set"}</td>
                      <td className="n">{r.balance_milli <= 0 ? <span className="chip bad"><span aria-hidden="true">▼</span> None</span> : fmtQty(r.balance_milli, r.base_uom)}</td>
                      <td>{low && r.balance_milli > 0 && <span className="chip bad"><span aria-hidden="true">▼</span> Low</span>}</td>
                      <td>{can("product.write") && byId.get(r.product_id) && <button type="button" onClick={() => { setFlash(null); setEditing(byId.get(r.product_id)!); }} aria-label={`Edit ${r.name}`}>Edit</button>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {stock.data && shelf.length === 0 && <p className="sub">Nothing here yet. Add your ingredients, then buy them in Purchasing.</p>}
          </div>
          <div className="card">
            <h2>Alerts</h2>
            <Loading error={alerts.error} loading={alerts.loading} />
            {alerts.data && alerts.data.length === 0 && <p className="sub"><span className="chip ok"><span aria-hidden="true">✓</span> No alerts</span></p>}
            {alerts.data?.map((a, i) => (
              <div className="blk" key={i}>
                <span className={`chip ${a.type === "expiring" ? "warn" : "bad"}`}><span aria-hidden="true">{a.type === "low_stock" ? "▼" : "⏳"}</span> {a.type.replace("_", " ")}</span>{" "}
                <b>{a.name}</b><div className="sub">{a.detail}</div>
              </div>
            ))}
          </div>
        </section>
      )}
      {editing && <ItemForm key={editing === "new" ? "new" : editing.id} item={editing === "new" ? null : editing} all={prods.data ?? []} mine={mine.data ?? []} act={itemAct} close={() => setEditing(null)} flash={flash} newLines={["input"]} />}
      {can("outward.request") && <OutwardCard prods={list} act={act} />}
      {can("stock.count") && <CountCard prods={list} act={act} setFlash={setFlash} />}
      {can("stock.view") && (
        <div className="card">
          <h2>Count differences</h2>
          <Loading error={vars.error} loading={vars.loading} />
          {vars.data && vars.data.length === 0 && <p className="sub">No differences recorded.</p>}
          {vars.data && vars.data.length > 0 && (
            <table>
              <thead><tr><th>Item</th><th className="n">System</th><th className="n">Counted</th><th className="n">Difference</th><th>Status</th><th /></tr></thead>
              <tbody>
                {vars.data.map((v) => <VarRow key={v.variance_id} v={v} uom={(prods.data ?? []).find((p) => p.id === v.product_id)?.base_uom ?? "pcs"} act={act} />)}
              </tbody>
            </table>
          )}
        </div>
      )}
      {can("pos.sell", "stock.count", "sale.cancel.approve") && <VoidGoods />}
    </>
  );
}

type Act = (fn: () => Promise<unknown>, ok: string) => Promise<void>;

function VarRow({ v, uom, act }: { v: Variance; uom: string; act: Act }) {
  const { can } = useAuth();
  const [reason, setReason] = useState("");
  const base = `/variances/${v.variance_id}`;
  return (
    <tr>
      <td>{v.product_name}<div className="sub">{v.session_no}</div></td>
      <td className="n">{fmtQty(v.system_qty_milli, uom)}</td><td className="n">{fmtQty(v.counted_qty_milli, uom)}</td>
      <td className="n"><span className={v.variance_milli < 0 ? "bad" : "warn"}>{v.variance_milli < 0 ? "▼ " : "▲ "}{fmtQty(Math.abs(v.variance_milli), uom)}</span></td>
      <td><span className={`chip ${VCHIP[v.status]?.[0]}`}><span aria-hidden="true">{VCHIP[v.status]?.[1]}</span> {v.status.replaceAll("_", " ")}</span></td>
      <td>
        {(v.status === "open" || v.status === "investigating") && can("stock.count", "stock.adjust.approve") && (
          <div className="row">
            <input aria-label="Explanation" placeholder="Explain why" value={reason} onChange={(e) => setReason(e.target.value)} />
            <button type="button" disabled={!reason.trim()} onClick={() => void act(() => api("POST", `${base}/status`, { status: "explained", reason }), "Explanation recorded")}>Explain</button>
          </div>
        )}
        {v.status === "explained" && <button type="button" onClick={() => void act(() => api("POST", `${base}/request-adjustment`, {}), "Adjustment approved or sent for approval. Apply it once approved.")}>Request adjustment</button>}
        {v.status === "adjustment_requested" && <button type="button" onClick={() => void act(() => api("POST", `${base}/apply-adjustment`, {}), "Stock adjusted")}>Apply approved adjustment</button>}
      </td>
    </tr>
  );
}

function OutwardCard({ prods, act }: { prods: Prod[]; act: Act }) {
  const [f, setF] = useState({ docType: "wastage", productId: "", qty: "", reason: "", reasonCode: "spoilage", recipient: "" });
  const p = prods.find((x) => x.id === f.productId);
  const qty = p ? toMilli(f.qty, p.base_uom) : null;
  const free = ["staff_meal", "complimentary", "sample"].includes(f.docType);
  const writeOff = ["wastage", "damage", "expiry"].includes(f.docType);
  return (
    <div className="card">
      <h2>Stock going out without a sale</h2>
      <p className="sub">Free items, supplier returns and large write-offs need an owner's or partner's approval; if you are one, they go through at once. Nothing leaves stock without it.</p>
      <div className="row">
        <Field label="Type"><select value={f.docType} onChange={(e) => setF({ ...f, docType: e.target.value })}>{TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
        <Field label="Item"><select value={f.productId} onChange={(e) => setF({ ...f, productId: e.target.value })}><option value="">Choose…</option>{prods.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
        <Field label={`Quantity (${p ? UNITS[p.base_uom as BaseUom]?.label : "unit"})`}><input inputMode="decimal" value={f.qty} onChange={(e) => setF({ ...f, qty: e.target.value })} /></Field>
        {writeOff && <Field label="Reason code"><select value={f.reasonCode} onChange={(e) => setF({ ...f, reasonCode: e.target.value })}>{REASON_CODES.map((r) => <option key={r} value={r}>{r.replaceAll("_", " ")}</option>)}</select></Field>}
        {(f.docType === "complimentary" || f.docType === "sample") && <Field label="Who is it for"><input value={f.recipient} onChange={(e) => setF({ ...f, recipient: e.target.value })} /></Field>}
        <Field label="Reason"><input value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>
      </div>
      <button className="btn-p" type="button" disabled={!p || !qty || !f.reason.trim()} onClick={() => void act(async () => {
        const r = await api<{ status: string; docNo: string }>("POST", "/outward-docs", {
          docType: f.docType, reason: f.reason, reasonCode: writeOff ? f.reasonCode : undefined, recipient: f.recipient || undefined, lines: [{ productId: f.productId, qtyMilli: qty }],
        }, newKey());
        setF({ ...f, qty: "", reason: "", recipient: "" });
        if (r.status === "pending_approval") throw new Error(`${r.docNo} is waiting for approval. Stock has not moved yet.`);
      }, "Recorded and issued")}>Submit</button>
      {free && <p className="sub">Free items are capped per person per day and never use expired stock.</p>}
    </div>
  );
}

function CountCard({ prods, act, setFlash }: { prods: Prod[]; act: Act; setFlash: (f: Flash) => void }) {
  const [session, setSession] = useState<string | null>(null);
  const [productId, setProductId] = useState("");
  const [qty, setQty] = useState("");
  const p = prods.find((x) => x.id === productId);
  const counted = p ? (qty === "0" ? 0 : toMilli(qty, p.base_uom)) : null;
  return (
    <div className="card">
      <h2>Physical count</h2>
      <p className="sub">Count what is on the shelf. The system quantity is shown only after you submit.</p>
      {!session ? (
        <button type="button" onClick={() => void act(async () => setSession((await api<{ id: string }>("POST", "/counts", {})).id), "Count started")}>Start a count</button>
      ) : (
        <div className="row">
          <Field label="Item"><select value={productId} onChange={(e) => setProductId(e.target.value)}><option value="">Choose…</option>{prods.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
          <Field label={`Counted (${p ? UNITS[p.base_uom as BaseUom]?.label : "unit"})`}><input inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} /></Field>
          <button className="btn-p" type="button" disabled={!p || counted === null} onClick={() => void act(async () => {
            const r = await api<{ systemQtyMilli: number; varianceMilli: number }>("POST", `/counts/${session}/lines`, { productId, countedQtyMilli: counted });
            setFlash(r.varianceMilli === 0
              ? { kind: "ok", text: `${p!.name}: matches the system (${fmtQty(r.systemQtyMilli, p!.base_uom)}).` }
              : { kind: "warn", text: `${p!.name}: system says ${fmtQty(r.systemQtyMilli, p!.base_uom)}; difference ${fmtQty(Math.abs(r.varianceMilli), p!.base_uom)} ${r.varianceMilli < 0 ? "short" : "extra"}. Recorded as a count difference.` });
            setQty(""); setProductId("");
          }, "Count saved")}>Save count</button>
          <button type="button" onClick={() => setSession(null)}>Finish count</button>
        </div>
      )}
    </div>
  );
}
