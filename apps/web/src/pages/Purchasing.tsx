import { useState, useMemo } from "react";
import { UNITS, type BaseUom, api, fmtQty, newKey, parseRupees, useFetch } from "../api";
import { useAuth } from "../auth";
import PoDocument from "../components/PoDocument";
import { Field, Loading, Notice, PageHeader, errText } from "../components/ui";
import { rupees } from "../format";
import { FlowGuide } from "../components/FlowGuide";

interface Supplier { id: string; name: string; phone: string | null; creditDays: number }
interface Po { id: string; poNo: string; createdAt: string; supplier: string; createdBy: string; expectedPaise: number; status: string; delivery: string }
interface PoDetail { id: string; poNo: string; supplier: string; supplierId: string; status: string; lines: { poLineId: string; productId: string; name: string; baseUom: string; perishable: boolean; orderedMilli: number; acceptedMilli: number; expectedCostPaise: number; packSizeMilli: number | null; packLabel: string | null }[] }
interface Prod { id: string; name: string; base_uom: string; product_line: string; active: number }
interface Grn { id: string; grnNo: string; receivedAt: string; deliveryRef: string; supplierId: string; supplier: string; acceptedCostPaise: number; invoices: number }
type Flash = { kind: "ok" | "bad" | "warn"; text: string } | null;
type Act = (fn: () => Promise<unknown>, ok: string) => Promise<void>;

const toMilli = (text: string, uom: string) => {
  const n = Number(text);
  return Number.isFinite(n) && n > 0 ? Math.round(n * (UNITS[uom as BaseUom]?.factor ?? 1000)) : null;
};
const CHIP: Record<string, [string, string]> = { draft: ["warn", "⏳"], approved: ["ok", "✓"], cancelled: ["bad", "✕"], none: ["warn", "⏳"], partial: ["warn", "◐"], complete: ["ok", "✓"] };
const StatusChip = ({ s, label }: { s: string; label?: string }) => <span className={`chip ${CHIP[s]?.[0]}`}><span aria-hidden="true">{CHIP[s]?.[1]}</span> {label ?? s}</span>;

export default function Purchasing() {
  const { can } = useAuth();
  const pos = useFetch<Po[]>("/purchase-orders", 20000);
  const suppliers = useFetch<Supplier[]>("/suppliers");
  const prods = useFetch<Prod[]>(can("catalog.view") ? "/products" : null);
  const grns = useFetch<Grn[]>("/grns", 20000);
  const [flash, setFlash] = useState<Flash>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const act: Act = async (fn, ok) => {
    try { const r = (await fn()) as Flash | undefined; setFlash(r && typeof r === "object" && "kind" in r ? r : { kind: "ok", text: ok }); await Promise.all([pos.reload(), suppliers.reload(), grns.reload()]); } catch (e) { setFlash({ kind: "bad", text: errText(e) }); }
  };
  const buyable = (prods.data ?? []).filter((p) => p.active === 1 && p.product_line !== "prepared");
  return (
    <>
      <PageHeader title="Purchasing" sub="Order goods from suppliers, approve, receive them onto the shelf, and match invoices" />
      <FlowGuide here="/purchasing" />
      {flash && <Notice onClose={() => setFlash(null)} kind={flash.kind}>{flash.text}</Notice>}
      <div className="card">
        <h2>Purchase orders</h2>
        <Loading error={pos.error} loading={pos.loading} />
        {pos.data && pos.data.length === 0 && <p className="sub">No purchase orders yet.</p>}
        {pos.data && pos.data.length > 0 && (
          <table>
            <thead><tr><th>PO</th><th>Supplier</th><th className="n">Expected cost</th><th>Approval</th><th>Delivery</th><th /></tr></thead>
            <tbody>
              {pos.data.map((p) => (
                <tr key={p.id}>
                  <td>{p.poNo}<div className="sub">{p.createdBy} · {new Date(p.createdAt).toLocaleDateString("en-IN")}</div></td>
                  <td>{p.supplier}</td><td className="n">{rupees(p.expectedPaise)}</td>
                  <td><StatusChip s={p.status} /></td><td><StatusChip s={p.delivery} label={p.delivery === "none" ? "not received" : p.delivery} /></td>
                  <td><button type="button" aria-label={`View ${p.poNo}`} onClick={() => setViewing(p.id)}>View / PDF</button>{p.status === "draft" && can("purchase.approve") && <button type="button" onClick={() => void act(() => api("POST", `/purchase-orders/${p.id}/approve`, {}), `${p.poNo} approved`)}>Approve</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {viewing && <PoDocument key={viewing} id={viewing} onClose={() => setViewing(null)} />}
      {can("purchase.request") && <NewPo suppliers={suppliers.data ?? []} prods={buyable} act={act} canAddSupplier={can("supplier.write")} />}
      {can("grn.write") && <Receive pos={(pos.data ?? []).filter((p) => p.status === "approved" && p.delivery !== "complete")} act={act} />}
      {can("invoice.write") && <Invoice suppliers={suppliers.data ?? []} grns={grns.data ?? []} act={act} />}
      {can("supplier.pay.execute") && <SupplierPay act={act} />}
    </>
  );
}

function NewPo({ suppliers, prods, act, canAddSupplier }: { suppliers: Supplier[]; prods: Prod[]; act: Act; canAddSupplier: boolean }) {
  const [supplierId, setSupplierId] = useState("");
  const [lines, setLines] = useState([{ productId: "", qty: "", cost: "" }]);
  const [newSupplier, setNewSupplier] = useState("");
  const valid = supplierId && lines.every((l) => {
    const p = prods.find((x) => x.id === l.productId);
    return p && toMilli(l.qty, p.base_uom) && parseRupees(l.cost) !== null;
  });
  const set = (i: number, patch: Partial<(typeof lines)[number]>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  return (
    <div className="card">
      <h2>New purchase order</h2>
      <p className="sub">Nothing enters stock from an order. Stock is added only when goods are received below.</p>
      <div className="row">
        <Field label="Supplier"><select value={supplierId} onChange={(e) => setSupplierId(e.target.value)}><option value="">Choose…</option>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
        {canAddSupplier && (
          <>
            <Field label="Or add a supplier"><input value={newSupplier} onChange={(e) => setNewSupplier(e.target.value)} /></Field>
            <button type="button" disabled={!newSupplier.trim()} onClick={() => void act(async () => { await api("POST", "/suppliers", { name: newSupplier }); setNewSupplier(""); }, "Supplier added")}>Add supplier</button>
          </>
        )}
      </div>
      {lines.map((l, i) => {
        const p = prods.find((x) => x.id === l.productId);
        return (
          <div className="row" key={i}>
            <Field label="Item"><select value={l.productId} onChange={(e) => set(i, { productId: e.target.value })}><option value="">Choose…</option>{prods.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
            <Field label={`Quantity (${p ? UNITS[p.base_uom as BaseUom]?.label : "unit"})`}><input inputMode="decimal" value={l.qty} onChange={(e) => set(i, { qty: e.target.value })} /></Field>
            <Field label="Expected total cost (₹)"><input inputMode="decimal" value={l.cost} onChange={(e) => set(i, { cost: e.target.value })} /></Field>
          </div>
        );
      })}
      <div className="row">
        <button type="button" onClick={() => setLines([...lines, { productId: "", qty: "", cost: "" }])}>Add another item</button>
        <button className="btn-p" type="button" disabled={!valid} onClick={() => void act(async () => {
          await api("POST", "/purchase-orders", {
            supplierId, lines: lines.map((l) => {
              const p = prods.find((x) => x.id === l.productId)!;
              return { productId: l.productId, qtyOrderedMilli: toMilli(l.qty, p.base_uom)!, expectedCostPaise: parseRupees(l.cost)! };
            }),
          }, newKey());
          setLines([{ productId: "", qty: "", cost: "" }]);
        }, "Purchase order created. It needs an owner's approval before goods can be received.")}>Create order</button>
      </div>
    </div>
  );
}

function Receive({ pos, act }: { pos: Po[]; act: Act }) {
  const [poId, setPoId] = useState("");
  const detail = useFetch<PoDetail>(poId ? `/purchase-orders/${poId}/detail` : null);
  const [ref, setRef] = useState("");
  const [rows, setRows] = useState<Record<string, { got: string; rej: string; cost: string; batch: string; exp: string; packs: string; per: string; packsRej: string; temp: string; bad: boolean; qc: string }>>({});
  const row = (id: string) => rows[id] ?? { got: "", rej: "", cost: "", batch: "", exp: "", packs: "", per: "", packsRej: "", temp: "", bad: false, qc: "" };
  const checks = (r: ReturnType<typeof row>) => ({ receiptTempC: r.temp.trim() === "" ? undefined : Number(r.temp), conditionOk: r.bad ? false : undefined, qcNote: r.qc.trim() || undefined });
  const upd = (id: string, patch: Partial<ReturnType<typeof row>>) => setRows({ ...rows, [id]: { ...row(id), ...patch } });
  const d = detail.data;
  return (
    <div className="card">
      <h2>Receive goods</h2>
      <p className="sub">Only the accepted quantity enters stock. Rejected goods are recorded but never counted.</p>
      <div className="row">
        <Field label="Approved order"><select value={poId} onChange={(e) => { setPoId(e.target.value); setRows({}); }}><option value="">Choose…</option>{pos.map((p) => <option key={p.id} value={p.id}>{p.poNo} · {p.supplier}</option>)}</select></Field>
        <Field label="Supplier's delivery / challan no."><input value={ref} onChange={(e) => setRef(e.target.value)} /></Field>
      </div>
      {d && d.lines.filter((l) => l.acceptedMilli < l.orderedMilli).map((l) => {
        const r = row(l.poLineId);
        return (
          <div className="row" key={l.poLineId}>
            <div style={{ minWidth: 160 }}><b>{l.name}</b><div className="sub">ordered {fmtQty(l.orderedMilli, l.baseUom)} · already received {fmtQty(l.acceptedMilli, l.baseUom)}</div></div>
            {l.packSizeMilli ? (
              <>
                <Field label={`Packets delivered${l.packLabel ? ` (${l.packLabel})` : ""}`}><input inputMode="numeric" value={r.packs} onChange={(e) => upd(l.poLineId, { packs: e.target.value })} /></Field>
                <Field label="Pieces in each packet"><input inputMode="numeric" placeholder={String(l.packSizeMilli / 1000)} value={r.per} onChange={(e) => upd(l.poLineId, { per: e.target.value })} /></Field>
                <Field label="Packets rejected"><input inputMode="numeric" value={r.packsRej} onChange={(e) => upd(l.poLineId, { packsRej: e.target.value })} /></Field>
                {Number(r.packs) > 0 && <span className="sub">= {Number(r.packs) * Number(r.per || l.packSizeMilli / 1000) - Number(r.packsRej || 0) * Number(r.per || l.packSizeMilli / 1000)} pieces into stock</span>}
              </>
            ) : (
              <>
                <Field label={`Delivered (${UNITS[l.baseUom as BaseUom]?.label})`}><input inputMode="decimal" value={r.got} onChange={(e) => upd(l.poLineId, { got: e.target.value })} /></Field>
                <Field label="Rejected"><input inputMode="decimal" value={r.rej} onChange={(e) => upd(l.poLineId, { rej: e.target.value })} /></Field>
              </>
            )}
            <Field label="Arrival temperature (°C)"><input inputMode="decimal" aria-label={`Arrival temperature for ${l.name}`} style={{ width: 90 }} value={r.temp} onChange={(e) => upd(l.poLineId, { temp: e.target.value })} /></Field>
            <label className="row"><input type="checkbox" checked={r.bad} onChange={(e) => upd(l.poLineId, { bad: e.target.checked })} /> Packaging or condition failed</label>
            {r.bad && <Field label="What is wrong (required)"><input value={r.qc} onChange={(e) => upd(l.poLineId, { qc: e.target.value })} /></Field>}
            <Field label="Cost of accepted goods (₹)"><input inputMode="decimal" value={r.cost} onChange={(e) => upd(l.poLineId, { cost: e.target.value })} /></Field>
            <Field label="Batch no."><input value={r.batch} onChange={(e) => upd(l.poLineId, { batch: e.target.value })} /></Field>
            <Field label={l.perishable ? "Expiry date (required)" : "Expiry date"}><input type="date" value={r.exp} onChange={(e) => upd(l.poLineId, { exp: e.target.value })} /></Field>
          </div>
        );
      })}
      {d && (
        <button className="btn-p" type="button" disabled={!ref.trim()} onClick={() => void act(async () => {
          const lines = d.lines.filter((l) => (l.packSizeMilli ? Number(row(l.poLineId).packs) > 0 : toMilli(row(l.poLineId).got, l.baseUom))).map((l) => {
            const r = row(l.poLineId);
            const cost = parseRupees(r.cost || "0");
            if (cost === null) throw new Error(`Enter the cost of ${l.name} in rupees`);
            if (l.packSizeMilli) {
              const per = Number(r.per || l.packSizeMilli / 1000), packs = Number(r.packs), rejP = Number(r.packsRej || 0);
              if (![per, packs, rejP].every(Number.isInteger) || per <= 0) throw new Error(`Enter whole numbers of packets and pieces for ${l.name}`);
              return { poLineId: l.poLineId, packs, unitsPerPackMilli: per * 1000, packsRejected: rejP, acceptedCostPaise: cost, batchNo: r.batch || undefined, expiryDate: r.exp || undefined, ...checks(r) };
            }
            return { poLineId: l.poLineId, qtyReceivedMilli: toMilli(r.got, l.baseUom)!, qtyRejectedMilli: toMilli(r.rej, l.baseUom) ?? 0, acceptedCostPaise: cost, batchNo: r.batch || undefined, expiryDate: r.exp || undefined, ...checks(r) };
          });
          if (lines.length === 0) throw new Error("Enter the delivered quantity for at least one item");
          const g = await api<{ grnNo: string }>("POST", "/grns", { poId, deliveryRef: ref, lines }, newKey());
          setRows({}); setRef(""); setPoId("");
          return { kind: "ok", text: `${g.grnNo} recorded. Accepted goods are now in stock. Anything that arrived too warm or failed the condition check is on hold until another owner inspects it (Safety check page).` } as Flash;
        }, "Goods received")}>Record delivery</button>
      )}
    </div>
  );
}

function Invoice({ suppliers, grns, act }: { suppliers: Supplier[]; grns: Grn[]; act: Act }) {
  const [f, setF] = useState({ supplierId: "", grnId: "", no: "", date: new Date().toISOString().slice(0, 10), total: "" });
  const mine = grns.filter((g) => g.supplierId === f.supplierId);
  const total = parseRupees(f.total);
  return (
    <div className="card">
      <h2>Supplier invoice</h2>
      <p className="sub">Tie the invoice to a delivery to see any difference from what you accepted. The same invoice number cannot be entered twice.</p>
      <div className="row">
        <Field label="Supplier"><select value={f.supplierId} onChange={(e) => setF({ ...f, supplierId: e.target.value, grnId: "" })}><option value="">Choose…</option>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
        <Field label="Delivery (optional)"><select value={f.grnId} onChange={(e) => setF({ ...f, grnId: e.target.value })}><option value="">Not tied to a delivery</option>{mine.map((g) => <option key={g.id} value={g.id}>{g.grnNo} · {rupees(g.acceptedCostPaise)}</option>)}</select></Field>
        <Field label="Invoice no."><input value={f.no} onChange={(e) => setF({ ...f, no: e.target.value })} /></Field>
        <Field label="Invoice date"><input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
        <Field label="Invoice total (₹)"><input inputMode="decimal" value={f.total} onChange={(e) => setF({ ...f, total: e.target.value })} /></Field>
      </div>
      <button className="btn-p" type="button" disabled={!f.supplierId || !f.no.trim() || total === null} onClick={() => void act(async () => {
        const r = await api<{ priceDifferencePaise: number | null }>("POST", "/supplier-invoices", { supplierId: f.supplierId, invoiceNo: f.no, invoiceDate: f.date, totalPaise: total, grnId: f.grnId || undefined });
        const out: Flash = (r.priceDifferencePaise ? { kind: "warn", text: `Invoice recorded, but it differs from the accepted delivery cost by ${rupees(Math.abs(r.priceDifferencePaise))} (${r.priceDifferencePaise > 0 ? "invoice is higher" : "invoice is lower"}). Check with the supplier.` } : { kind: "ok", text: "Invoice recorded." });
        setF({ ...f, no: "", total: "" });
      }, "Invoice recorded")}>Record invoice</button>
    </div>
  );
}

interface Owed { supplierId: string; supplier: string; duePaise: number; paidPaise: number; outstandingPaise: number; lastPaidAt: string | null }
interface PaidRow { id: string; payNo: string; paidAt: string; supplier: string; amountPaise: number; method: string; reference: string | null; note: string | null; paidBy: string }

/** Pay a supplier by cash (out of today's drawer) or GPay (with the transaction reference). Everything is recorded and shown here. */
function SupplierPay({ act }: { act: Act }) {
  const owed = useFetch<{ rows: Owed[]; totalOutstandingPaise: number }>("/reports/supplier-outstanding", 20000);
  const paid = useFetch<PaidRow[]>("/supplier-payments", 20000);
  const [f, setF] = useState({ supplierId: "", amount: "", method: "gpay", reference: "", note: "" });
  const amt = parseRupees(f.amount);
  const row = owed.data?.rows.find((r) => r.supplierId === f.supplierId);
  // one key for what is on the form: pressing twice cannot pay twice, and any change makes a new payment
  const payKey = useMemo(newKey, [f]);
  return (
    <div className="card">
      <h2>Supplier payments</h2>
      <p className="sub">Pay by cash (it comes out of today's cash drawer) or GPay (enter the transaction reference). Every payment is recorded against the supplier and cannot be edited.</p>
      <Loading error={owed.error ?? paid.error} loading={owed.loading} />
      {owed.data && (
        <div className="scroll"><table>
          <thead><tr><th>Supplier</th><th className="n">Owed (delivered / invoiced)</th><th className="n">Paid</th><th className="n">Still to pay</th></tr></thead>
          <tbody>{owed.data.rows.map((r) => <tr key={r.supplierId}><td>{r.supplier}</td><td className="n">{rupees(r.duePaise)}</td><td className="n">{rupees(r.paidPaise)}</td><td className="n">{rupees(r.outstandingPaise)}</td></tr>)}</tbody>
          <tfoot><tr><td>Total still to pay</td><td /><td /><td className="n">{rupees(owed.data.totalOutstandingPaise)}</td></tr></tfoot>
        </table></div>
      )}
      <h2>Record a payment</h2>
      <div className="row">
        <Field label="Supplier"><select value={f.supplierId} onChange={(e) => setF({ ...f, supplierId: e.target.value })}><option value="">Choose…</option>{owed.data?.rows.map((r) => <option key={r.supplierId} value={r.supplierId}>{r.supplier}</option>)}</select></Field>
        <Field label="Amount (₹)"><input inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
        <Field label="Paid by"><select value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}><option value="gpay">GPay</option><option value="cash">Cash</option></select></Field>
        {f.method === "gpay" && <Field label="GPay transaction reference"><input value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></Field>}
        <Field label="Note (optional)"><input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
      </div>
      {row && <p className="sub">Currently owed to {row.supplier}: {rupees(row.outstandingPaise)}</p>}
      <button className="btn-p" type="button" disabled={!f.supplierId || amt === null || (f.method === "gpay" && !f.reference.trim())} onClick={() => void act(async () => {
        await api("POST", "/supplier-payments", { supplierId: f.supplierId, amountPaise: amt, method: f.method, reference: f.method === "gpay" ? f.reference : undefined, note: f.note || undefined }, payKey);
        setF({ ...f, amount: "", reference: "", note: "" });
        await Promise.all([owed.reload(), paid.reload()]);
      }, "Payment recorded")}>Record payment</button>
      {paid.data && paid.data.length > 0 && (
        <div className="scroll"><table>
          <thead><tr><th>Payment</th><th>Date</th><th>Supplier</th><th className="n">Amount</th><th>Method</th><th>Reference</th><th>Paid by</th></tr></thead>
          <tbody>{paid.data.slice(0, 20).map((r) => <tr key={r.id}><td>{r.payNo}</td><td>{r.paidAt.slice(0, 10)}</td><td>{r.supplier}</td><td className="n">{rupees(r.amountPaise)}</td><td>{r.method === "gpay" ? "GPay" : "Cash"}</td><td>{r.reference ?? "—"}</td><td>{r.paidBy}</td></tr>)}</tbody>
        </table></div>
      )}
    </div>
  );
}
