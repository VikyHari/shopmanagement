import { useMemo, useRef, useState } from "react";
import { api, newKey, parseRupees, useFetch } from "../api";
import { useAuth } from "../auth";
import { Field, Loading, Notice, PageHeader, errText } from "../components/ui";
import { rupees } from "../format";

interface Item { id: string; sku: string; name: string; category: string; line: string; pricePaise: number; availableMilli: number; unitMilli?: number; unitLabel?: string | null }
interface Gst { gstMode: "none" | "inclusive" | "exclusive"; gstRateBp: number }
interface ShiftNow { open?: false; shiftId?: string; shiftNo?: string }
interface Pay { method: "cash" | "upi" | "card"; amount: string; reference: string }
interface MyApproval { id: string; actionType: string; amountPaise: number | null; status: string; reason: string }
interface Done { billNo: string; totalPaise: number }

export default function Pos() {
  const { can } = useAuth();
  const catalog = useFetch<Item[]>("/pos/catalog", 20000);
  const shift = useFetch<ShiftNow>("/shifts/current", 20000);
  const mine = useFetch<MyApproval[]>("/approvals?scope=mine");
  const billing = useFetch<{ current: Gst }>("/billing-config");
  const [cart, setCart] = useState<Record<string, number>>({});
  const [search, setSearch] = useState("");
  const [pays, setPays] = useState<Pay[]>([{ method: "cash", amount: "", reference: "" }]);
  const [discText, setDiscText] = useState("");
  const [discApproval, setDiscApproval] = useState<string | null>(null);
  const [discReason, setDiscReason] = useState("");
  const [msg, setMsg] = useState<{ kind: "ok" | "bad" | "warn"; text: string } | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const [busy, setBusy] = useState(false);
  const [float, setFloat] = useState("");
  const saleKey = useRef(newKey()); // one key per ticket: a double tap or retry cannot ring it twice

  const items = catalog.data ?? [];
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const lines = Object.entries(cart).map(([id, qty]) => ({ item: byId.get(id)!, qty })).filter((l) => l.item);
  const subtotal = lines.reduce((a, l) => a + l.item.pricePaise * l.qty, 0);
  const discount = parseRupees(discText || "0") ?? 0;
  const total = subtotal - discount;
  const gst: Gst = billing.data?.current ?? { gstMode: "none", gstRateBp: 0 };
  // same rounding as the server: the bill is the server's figure, this only previews it
  const tax = gst.gstMode === "none" ? 0 : gst.gstMode === "inclusive" ? Math.round((total * gst.gstRateBp) / (10000 + gst.gstRateBp)) : Math.round((total * gst.gstRateBp) / 10000);
  const payable = gst.gstMode === "exclusive" ? total + tax : total;
  const paid = pays.reduce((a, p) => a + (parseRupees(p.amount) ?? 0), 0);
  const approval = mine.data?.find((a) => a.id === discApproval);
  const ready = lines.length > 0 && paid === payable && total >= 0 && (discount === 0 || approval?.status === "approved");
  const shown = items.filter((i) => i.name.toLowerCase().includes(search.toLowerCase()));

  const add = (i: Item, d: number) =>
    setCart((c) => {
      const next = Math.max(0, Math.min((c[i.id] ?? 0) + d, Math.floor(i.availableMilli / 1000)));
      const { [i.id]: _, ...rest } = c;
      return next === 0 ? rest : { ...rest, [i.id]: next };
    });
  const reset = () => { setCart({}); setPays([{ method: "cash", amount: "", reference: "" }]); setDiscText(""); setDiscApproval(null); setDiscReason(""); saleKey.current = newKey(); };

  async function openShift() {
    const p = parseRupees(float || "0");
    if (p === null) return setMsg({ kind: "bad", text: "Enter the opening cash as rupees, e.g. 1000" });
    try { await api("POST", "/shifts", { openingFloatPaise: p }); setMsg(null); await shift.reload(); } catch (e) { setMsg({ kind: "bad", text: errText(e) }); }
  }
  async function requestDiscount() {
    try {
      const r = await api<{ id: string }>("POST", "/approvals", { actionType: "discount", subjectRef: "counter", amountPaise: discount, reason: discReason || "discount" }, newKey());
      setDiscApproval(r.id); await mine.reload();
      setMsg({ kind: "warn", text: "Discount sent to a partner. Tap “Check status” once they decide." });
    } catch (e) { setMsg({ kind: "bad", text: errText(e) }); }
  }
  async function charge() {
    setBusy(true);
    try {
      const body = {
        lines: lines.map((l) => ({ productId: l.item.id, qtyMilli: l.qty * 1000 })),
        payments: pays.filter((p) => (parseRupees(p.amount) ?? 0) > 0).map((p) => ({ method: p.method, amountPaise: parseRupees(p.amount)!, reference: p.reference || undefined })),
        ...(discount > 0 ? { discountPaise: discount, discountApprovalId: discApproval! } : {}),
      };
      const r = await api<Done & { totalPaise: number }>("POST", "/sales", body, saleKey.current);
      setDone({ billNo: r.billNo, totalPaise: (r as { payablePaise?: number }).payablePaise ?? r.totalPaise });
      setMsg(null); reset(); await catalog.reload(); await shift.reload();
    } catch (e) { setMsg({ kind: "bad", text: errText(e) }); } finally { setBusy(false); }
  }
  const payRest = (idx: number) => setPays((ps) => ps.map((p, i) => (i === idx ? { ...p, amount: String((payable - ps.reduce((a, q, j) => a + (j === idx ? 0 : parseRupees(q.amount) ?? 0), 0)) / 100) } : p)));

  if (!can("pos.sell")) return null;
  const shiftOpen = shift.data && shift.data.open !== false;
  return (
    <>
      <PageHeader title="POS" sub={shiftOpen ? `Day ${shift.data?.shiftNo?.replace("DAY-", "")} open` : "Day not started"} />
      <Loading error={catalog.error ?? shift.error} loading={catalog.loading} />
      {done && <Notice kind="ok">Bill {done.billNo} · {rupees(done.totalPaise)} recorded.</Notice>}
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
      {!shiftOpen && shift.data && (
        <div className="card" style={{ marginBottom: 14 }}>
          <h2>Open the till</h2>
          <p className="sub">Cash sales need the day to be started (opening cash entered once). UPI and card sales can be taken without it. There is one cash register per day.</p>
          <div className="row">
            <Field label="Opening cash (₹)"><input inputMode="decimal" value={float} onChange={(e) => setFloat(e.target.value)} /></Field>
            <button className="btn-p" type="button" onClick={() => void openShift()}>Start the day</button>
          </div>
        </div>
      )}
      <div className="pos">
        <section aria-label="Items">
          <input type="search" placeholder="Search items" aria-label="Search items" value={search} onChange={(e) => setSearch(e.target.value)} className="search" />
          <div className="tiles">
            {shown.map((i) => {
              const out = i.availableMilli < 1000;
              return (
                <button key={i.id} type="button" className="tile" disabled={out} onClick={() => add(i, 1)} aria-label={`Add ${i.name}`}>
                  <b>{i.name}</b>
                  {i.unitLabel && <span className="sub">{i.unitLabel} per order</span>}
                  <span className="price">{rupees(i.pricePaise)}</span>
                  {out ? <span className="chip bad"><span aria-hidden="true">✕</span> Out of stock</span>
                    : <span className="sub">{Math.floor(i.availableMilli / 1000)} available</span>}
                </button>
              );
            })}
            {catalog.data && shown.length === 0 && <p className="sub">No items. Items appear here once they have a price (and a recipe, for prepared items).</p>}
          </div>
        </section>
        <aside className="card cart" aria-label="Current bill">
          <h2>Current bill</h2>
          {lines.length === 0 && <p className="sub">Tap an item to add it.</p>}
          {lines.map((l) => (
            <div className="cart-line" key={l.item.id}>
              <span>{l.item.name}{l.item.unitLabel ? ` (${l.item.unitLabel})` : ""}<br /><span className="sub">{rupees(l.item.pricePaise)} {l.item.unitLabel ? "per order" : "each"}</span></span>
              <span className="qty">
                <button type="button" aria-label={`Remove one ${l.item.name}`} onClick={() => add(l.item, -1)}>−</button>
                <b>{l.qty}</b>
                <button type="button" aria-label={`Add one ${l.item.name}`} onClick={() => add(l.item, 1)}>+</button>
              </span>
              <span className="n">{rupees(l.item.pricePaise * l.qty)}</span>
            </div>
          ))}
          <div className="totals">
            <div><span>Subtotal</span><span>{rupees(subtotal)}</span></div>
            {discount > 0 && <div><span>Discount</span><span>−{rupees(discount)}</span></div>}
            {gst.gstMode === "exclusive" && <div><span>GST {gst.gstRateBp / 100}%</span><span>{rupees(tax)}</span></div>}
            <div className="grand"><span>Total</span><span>{rupees(payable)}</span></div>
            {gst.gstMode === "inclusive" && <div className="sub"><span>Includes GST {gst.gstRateBp / 100}%</span><span>{rupees(tax)}</span></div>}
          </div>

          <details>
            <summary>Discount (needs a partner's approval)</summary>
            <Field label="Discount (₹)"><input inputMode="decimal" value={discText} onChange={(e) => { setDiscText(e.target.value); setDiscApproval(null); }} /></Field>
            <Field label="Reason"><input value={discReason} onChange={(e) => setDiscReason(e.target.value)} /></Field>
            <div className="row">
              <button type="button" disabled={discount <= 0 || !!discApproval} onClick={() => void requestDiscount()}>Request approval</button>
              {discApproval && <button type="button" onClick={() => void mine.reload()}>Check status</button>}
              {discApproval && approval && <span className={`chip ${approval.status === "approved" ? "ok" : approval.status === "rejected" ? "bad" : "warn"}`}>
                <span aria-hidden="true">{approval.status === "approved" ? "✓" : approval.status === "rejected" ? "✕" : "⏳"}</span> {approval.status}</span>}
            </div>
          </details>

          <h2 style={{ marginTop: 12 }}>Payment</h2>
          {pays.map((p, idx) => (
            <div className="row" key={idx}>
              <select aria-label={`Payment ${idx + 1} method`} value={p.method} onChange={(e) => setPays(pays.map((q, i) => (i === idx ? { ...q, method: e.target.value as Pay["method"] } : q)))}>
                <option value="cash">Cash</option><option value="upi">UPI</option><option value="card">Card</option>
              </select>
              <input aria-label={`Payment ${idx + 1} amount`} inputMode="decimal" placeholder="₹" value={p.amount} onChange={(e) => setPays(pays.map((q, i) => (i === idx ? { ...q, amount: e.target.value } : q)))} />
              {p.method !== "cash" && <input aria-label={`Payment ${idx + 1} reference`} placeholder="Txn ref" value={p.reference} onChange={(e) => setPays(pays.map((q, i) => (i === idx ? { ...q, reference: e.target.value } : q)))} />}
              <button type="button" onClick={() => payRest(idx)} aria-label={`Fill payment ${idx + 1} with the remaining amount`}>Full</button>
            </div>
          ))}
          <div className="row">
            <button type="button" onClick={() => setPays([...pays, { method: "upi", amount: "", reference: "" }])}>Split payment</button>
            {pays.length > 1 && <button type="button" onClick={() => setPays(pays.slice(0, -1))}>Remove last</button>}
          </div>
          <p className="sub">Paid {rupees(paid)} of {rupees(Math.max(payable, 0))}{paid !== payable && lines.length > 0 ? " — amounts must match exactly" : ""}</p>
          <button className="btn-p big" type="button" disabled={!ready || busy} onClick={() => void charge()}>{busy ? "Saving…" : `Charge ${rupees(Math.max(payable, 0))}`}</button>
          {lines.length > 0 && <button type="button" onClick={reset} style={{ marginTop: 8 }}>Clear bill</button>}
        </aside>
      </div>
    </>
  );
}
