import { bothNames } from "../signature";
import { useEffect, useState } from "react";
import { api, newKey, useFetch } from "../api";
import { useAuth } from "../auth";
import { CafeWifi } from "../components/CafeWifi";
import PastOrders from "../components/PastOrders";
import GuestDesk from "../components/GuestDesk";
import { StatusChip, type Tone } from "../components/StatusChip";
import { Card } from "../components/Tbl";
import { Field, Loading, Notice, PageHeader, errText } from "../components/ui";
import { rupees } from "../format";

interface Line { name: string; qty: number; totalPaise: number; partnerItemId: string | null; matched: boolean; note?: string | null }
interface Order { id: string; orderNo: string; source: "qr" | "staff" | "partner" | "pos"; orderType: string; where: string; partner: string | null; partnerOrderId: string | null; told: { kind: string; told: boolean; detail: string | null }[]; takenBy: string | null; phone: string | null; name: string | null; note: string | null; payablePaise: number; placedAt: string; status: string; statusNote: string | null; statusBy: string | null; billNo: string | null; lines: Line[] }
interface PosBill { service: string | null; table: string | null; id: string; billNo: string; totalPaise: number; soldAt: string; soldBy: string | null; lines: { name: string; qty: number; totalPaise: number; note?: string | null }[] }
/** A POS bill is already paid, so it is shown as a finished order with no buttons. */
const asOrder = (b: PosBill): Order => ({ id: `pos-${b.id}`, orderNo: b.billNo, source: "pos", orderType: b.service === "dine_in" ? "dine_in" : b.service === "takeaway" ? "takeaway" : "counter", where: b.table ? `Table ${b.table}` : "Counter", partner: null, partnerOrderId: null, told: [], takenBy: b.soldBy, phone: null, name: null, note: null, payablePaise: b.totalPaise, placedAt: b.soldAt, status: "billed", statusNote: null, statusBy: null, billNo: null, lines: b.lines.map((l) => ({ name: l.name, qty: l.qty, totalPaise: l.totalPaise, partnerItemId: null, matched: true, note: l.note ?? null })) });
interface Table { id: string; label: string; token: string; active: boolean }
interface Partner { code: string; name: string; enabled: boolean; storeRef: string | null; webhook: string; secretSet: boolean; pushUrlSet: boolean; ordersReceived: number; notTold: number }
interface Item { id: string; name: string; category: string; pricePaise: number; availableMilli: number; unitLabel?: string | null }
const TONE: Record<string, [Tone, string, string]> = { placed: ["warn", "●", "New"], accepted: ["lav", "◐", "Accepted"], ready: ["ok", "✓", "Ready"], served: ["ok", "✓", "Served"], billed: ["ok", "✓", "Billed"], rejected: ["bad", "✕", "Rejected"], cancelled: ["bad", "✕", "Cancelled"] };
const mins = (iso: string) => Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
/** The label on every order: the table, TAKEAWAY, COUNTER, or the delivery partner's short code. Always words, never colour alone. */
const labelOf = (o: Order) => (o.orderType === "dine_in" ? o.where.toUpperCase() : o.orderType === "takeaway" ? "TAKEAWAY" : o.orderType === "delivery" ? (o.partner ?? "DELIVERY") : "COUNTER");

export default function Orders() {
  return (
    <>
      <PageHeader title="Orders" sub="Every order in one list: orders from the POS, customers' table QR orders, and delivery-app orders. Each has a label: its table, TAKEAWAY, or the app (SWG, ZMT). Owners connect the apps and print the QR on the Logins & setup page." />
      <Board />
      <PastOrders />
      <CafeWifi />
      <GuestDesk />
    </>
  );
}

function Board() {
  const { data: open, error, loading, reload } = useFetch<Order[]>("/orders", 12000);
  const pos = useFetch<PosBill[]>("/orders/pos", 12000);
  const data = open && [...open, ...(pos.data ?? []).map(asOrder)].sort((a, b) => Date.parse(b.placedAt) - Date.parse(a.placedAt));
  const cat = useFetch<Item[]>("/pos/catalog", 60000);
  const { can } = useAuth();
  const [msg, setMsg] = useState<{ kind: "ok" | "bad"; text: string } | null>(null);
  const [pay, setPay] = useState<Record<string, { method: "cash" | "upi" | "card"; reference: string }>>({});
  const [reject, setReject] = useState<Record<string, string>>({});
  const [match, setMatch] = useState<Record<string, string>>({});
  useEffect(() => { const f = () => void reload(); window.addEventListener("cipl-orders-changed", f); return () => window.removeEventListener("cipl-orders-changed", f); }, [reload]);
  const run = async (fn: () => Promise<unknown>, ok: string) => { try { await fn(); setMsg({ kind: "ok", text: ok }); await reload(); } catch (e) { setMsg({ kind: "bad", text: errText(e) }); } };
  const step = (o: Order, status: string, note?: string) => run(() => api("POST", `/orders/${o.id}/status`, { status, note }), `${o.orderNo}: ${status}`);
  const p = (id: string) => pay[id] ?? { method: "upi" as const, reference: "" };
  const bill = (o: Order) => run(() => api("POST", `/orders/${o.id}/bill`, { payments: o.partner ? [] : [{ method: p(o.id).method, amountPaise: o.payablePaise, ...(p(o.id).method !== "cash" ? { reference: p(o.id).reference } : {}) }] }), `${o.orderNo} billed`);
  const untold = data?.reduce((a, o) => a + o.told.filter((t) => !t.told).length, 0) ?? 0;
  return (
    <Card title="Orders">
      <div className="row">
        {untold > 0 && <button type="button" onClick={() => void run(async () => { await api("POST", "/delivery/send"); }, "Tried to tell the delivery apps")}>Tell delivery apps now ({untold} waiting)</button>}
      </div>
      <Loading error={error} loading={loading && !data} />
      {msg && <Notice onClose={() => setMsg(null)} kind={msg.kind}>{msg.text}</Notice>}
      {data && data.length === 0 && <p className="sub">No open orders. New ones appear here by themselves.</p>}
      <ul className="olist" aria-label="Open orders">
        {data?.map((o) => {
          const [tone, icon, base] = TONE[o.status] ?? TONE.placed!;
          const toServe = !o.partner && o.source !== "pos" && o.status === "billed";
          const text = o.partner && o.status === "served" ? "Handed to rider" : toServe ? "Paid, to serve" : base;
          // our own orders are paid first and then served; a delivery-app order is accepted first
          const canBill = !o.billNo && (o.partner ? ["accepted", "ready", "served"] : ["placed", "accepted", "ready", "served"]).includes(o.status);
          const unmatched = o.lines.filter((l) => !l.matched);
          return (
            <li key={o.id} className="orow" aria-label={`Order ${o.orderNo}`}>
              <div className="row">
                <span className="olabel" aria-label={`Label ${labelOf(o)}`}>{labelOf(o)}</span>
                <StatusChip tone={tone} icon={icon} text={text} />
                <b>{o.orderNo}</b>
                <span className="sub">{mins(o.placedAt)} min ago · {o.source === "qr" ? "customer QR" : o.source === "pos" ? `rung up by ${o.takenBy}` : o.source === "partner" ? `from ${o.partner}` : `taken by ${o.takenBy}`}{o.name ? ` · ${o.name}` : ""}{o.phone ? <> · <a href={`tel:${o.phone}`}>{o.phone}</a></> : null}</span>
                <b style={{ marginLeft: "auto" }}>{rupees(o.payablePaise)}{o.billNo ? ` · ${o.billNo}` : ""}</b>
              </div>
              <div>{o.lines.map((l, i) => <span key={i} className="sub">{i > 0 ? ", " : ""}{l.qty} × {bothNames(l.name)}{l.note ? ` (${l.note})` : ""}</span>)}{o.note ? <span> · <b>Note:</b> {o.note}</span> : null}</div>
              {unmatched.length > 0 && (
                <div className="row" role="group" aria-label={`Match items for ${o.orderNo}`}>
                  {unmatched.map((l) => (
                    <span key={l.partnerItemId} className="row"><StatusChip tone="warn" icon="!" text={`${l.name} is not matched to one of our items`} />
                      {can("billing.config") || can("product.write")
                        ? <><select aria-label={`Our item for ${l.name}`} value={match[l.partnerItemId!] ?? ""} onChange={(e) => setMatch({ ...match, [l.partnerItemId!]: e.target.value })}><option value="">Choose our item</option>{cat.data?.map((i) => <option key={i.id} value={i.id}>{bothNames(i.name)}</option>)}</select>
                          <button type="button" disabled={!match[l.partnerItemId!]} onClick={() => void run(() => api("POST", "/delivery/map", { partnerCode: o.partner, partnerItemId: l.partnerItemId, productId: match[l.partnerItemId!] }), `${l.name} matched`)}>Match</button></>
                        : <span className="sub">An owner must match it.</span>}</span>
                  ))}
                </div>
              )}
              {o.told.length > 0 && <div className="row">{o.told.map((t) => <StatusChip key={t.kind} tone={t.told ? "ok" : "warn"} icon={t.told ? "✓" : "!"} text={t.told ? `${o.partner} told: ${t.kind}` : `${o.partner} NOT told yet: ${t.kind}${t.detail ? ` (${t.detail})` : ""}`} />)}</div>}
              <div className="row">
                {o.status === "placed" && <>{o.partner && <button type="button" className="btn-p" onClick={() => void step(o, "accepted")}>Accept</button>}
                  <input aria-label={`Reason to reject ${o.orderNo}`} placeholder="Reason (e.g. sold out)" value={reject[o.id] ?? ""} onChange={(e) => setReject({ ...reject, [o.id]: e.target.value })} />
                  <button type="button" disabled={!reject[o.id]?.trim()} onClick={() => void step(o, "rejected", reject[o.id])}>Reject</button></>}
                {o.partner && o.status === "accepted" && <button type="button" className="btn-p" onClick={() => void step(o, "ready")}>Food ready</button>}
                {o.partner && o.status === "ready" && <button type="button" className="btn-p" onClick={() => void step(o, "served")}>Handed to rider</button>}
                {toServe && <button type="button" className="btn-p" onClick={() => void step(o, "served")}>Mark served</button>}
                {canBill && !o.partner && <>
                  <Field label="Paid by"><select value={p(o.id).method} onChange={(e) => setPay({ ...pay, [o.id]: { ...p(o.id), method: e.target.value as "cash" } })}><option value="upi">UPI</option><option value="cash">Cash</option><option value="card">Card</option></select></Field>
                  {p(o.id).method !== "cash" && <Field label="Reference"><input aria-label={`Payment reference for ${o.orderNo}`} value={p(o.id).reference} onChange={(e) => setPay({ ...pay, [o.id]: { ...p(o.id), reference: e.target.value } })} /></Field>}
                  <button type="button" onClick={() => void bill(o)} disabled={p(o.id).method !== "cash" && !p(o.id).reference.trim()}>Bill {rupees(o.payablePaise)}</button></>}
                {canBill && o.partner && <button type="button" onClick={() => void bill(o)}>Record sale (paid by {o.partner}) {rupees(o.payablePaise)}</button>}
              </div>
            </li>
          );
        })}
      </ul>
      <p className="sub">Billing makes a normal sale in your name, so you must be signed in to the POS. A delivery-app order is paid to the shop by the app: if its price is not the same as ours, recording the sale is refused and an owner decides what to do.</p>
    </Card>
  );
}

/** Take an order yourself. The type is chosen from a list, and the order lands in the same list, already accepted. */
