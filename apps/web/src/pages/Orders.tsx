import QRCode from "qrcode";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, newKey, useFetch } from "../api";
import { useAuth } from "../auth";
import { StatusChip, type Tone } from "../components/StatusChip";
import { Card } from "../components/Tbl";
import { Field, Loading, Notice, PageHeader, errText } from "../components/ui";
import { rupees } from "../format";

interface Line { name: string; qty: number; totalPaise: number; partnerItemId: string | null; matched: boolean }
interface Order { id: string; orderNo: string; source: "qr" | "staff" | "partner"; orderType: string; where: string; partner: string | null; partnerOrderId: string | null; told: { kind: string; told: boolean; detail: string | null }[]; takenBy: string | null; phone: string | null; name: string | null; note: string | null; payablePaise: number; placedAt: string; status: string; statusNote: string | null; statusBy: string | null; billNo: string | null; lines: Line[] }
interface Table { id: string; label: string; token: string; active: boolean }
interface Partner { code: string; name: string; enabled: boolean; storeRef: string | null; webhook: string; secretSet: boolean; pushUrlSet: boolean; ordersReceived: number; notTold: number }
interface Item { id: string; name: string; category: string; pricePaise: number; availableMilli: number; unitLabel?: string | null }
const TONE: Record<string, [Tone, string, string]> = { placed: ["warn", "●", "New"], accepted: ["lav", "◐", "Accepted"], ready: ["ok", "✓", "Ready"], served: ["ok", "✓", "Handed over"], billed: ["ok", "✓", "Billed"], rejected: ["bad", "✕", "Rejected"], cancelled: ["bad", "✕", "Cancelled"] };
const mins = (iso: string) => Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
/** The label on every order: the table, TAKEAWAY, COUNTER, or the delivery partner's short code. Always words, never colour alone. */
const labelOf = (o: Order) => (o.orderType === "dine_in" ? o.where.toUpperCase() : o.orderType === "takeaway" ? "TAKEAWAY" : o.orderType === "delivery" ? (o.partner ?? "DELIVERY") : "COUNTER");

export default function Orders() {
  const { can } = useAuth();
  return (
    <>
      <PageHeader title="Orders" sub="Every order in one list: customers' QR orders, orders you take, and orders from delivery apps. Each has a label: its table, TAKEAWAY, COUNTER, or the app (SWG, ZMT)." />
      <Board />
      {can("billing.config") && <Partners />}
      {can("billing.config") && <Tables />}
    </>
  );
}

function Board() {
  const { data, error, loading, reload } = useFetch<Order[]>("/orders", 8000);
  const cat = useFetch<Item[]>("/pos/catalog", 60000);
  const { can } = useAuth();
  const [msg, setMsg] = useState<{ kind: "ok" | "bad"; text: string } | null>(null);
  const [pay, setPay] = useState<Record<string, { method: "cash" | "upi" | "card"; reference: string }>>({});
  const [reject, setReject] = useState<Record<string, string>>({});
  const [match, setMatch] = useState<Record<string, string>>({});
  const [adding, setAdding] = useState(false);
  useEffect(() => { const f = () => void reload(); window.addEventListener("cipl-orders-changed", f); return () => window.removeEventListener("cipl-orders-changed", f); }, [reload]);
  const run = async (fn: () => Promise<unknown>, ok: string) => { try { await fn(); setMsg({ kind: "ok", text: ok }); await reload(); } catch (e) { setMsg({ kind: "bad", text: errText(e) }); } };
  const step = (o: Order, status: string, note?: string) => run(() => api("POST", `/orders/${o.id}/status`, { status, note }), `${o.orderNo}: ${status}`);
  const p = (id: string) => pay[id] ?? { method: "upi" as const, reference: "" };
  const bill = (o: Order) => run(() => api("POST", `/orders/${o.id}/bill`, { payments: o.partner ? [] : [{ method: p(o.id).method, amountPaise: o.payablePaise, ...(p(o.id).method !== "cash" ? { reference: p(o.id).reference } : {}) }] }), `${o.orderNo} billed`);
  const untold = data?.reduce((a, o) => a + o.told.filter((t) => !t.told).length, 0) ?? 0;
  return (
    <Card title="Orders">
      <div className="row">
        <button type="button" className="btn-p" aria-expanded={adding} onClick={() => setAdding(!adding)}>{adding ? "Close new order" : "+ New order"}</button>
        {untold > 0 && <button type="button" onClick={() => void run(async () => { await api("POST", "/delivery/send"); }, "Tried to tell the delivery apps")}>Tell delivery apps now ({untold} waiting)</button>}
      </div>
      {adding && <NewOrder items={cat.data ?? []} onDone={(t) => { setMsg({ kind: "ok", text: t }); setAdding(false); void reload(); }} />}
      <Loading error={error} loading={loading && !data} />
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
      {data && data.length === 0 && <p className="sub">No open orders. New ones appear here by themselves.</p>}
      <ul className="olist" aria-label="Open orders">
        {data?.map((o) => {
          const [tone, icon, text] = TONE[o.status] ?? TONE.placed!;
          const canBill = ["accepted", "ready", "served"].includes(o.status);
          const unmatched = o.lines.filter((l) => !l.matched);
          return (
            <li key={o.id} className="orow" aria-label={`Order ${o.orderNo}`}>
              <div className="row">
                <span className="olabel" aria-label={`Label ${labelOf(o)}`}>{labelOf(o)}</span>
                <StatusChip tone={tone} icon={icon} text={text} />
                <b>{o.orderNo}</b>
                <span className="sub">{mins(o.placedAt)} min ago · {o.source === "qr" ? "customer QR" : o.source === "partner" ? `from ${o.partner}` : `taken by ${o.takenBy}`}{o.name ? ` · ${o.name}` : ""}{o.phone ? <> · <a href={`tel:${o.phone}`}>{o.phone}</a></> : null}</span>
                <b style={{ marginLeft: "auto" }}>{rupees(o.payablePaise)}{o.billNo ? ` · ${o.billNo}` : ""}</b>
              </div>
              <div>{o.lines.map((l, i) => <span key={i} className="sub">{i > 0 ? ", " : ""}{l.qty} × {l.name}</span>)}{o.note ? <span> · <b>Note:</b> {o.note}</span> : null}</div>
              {unmatched.length > 0 && (
                <div className="row" role="group" aria-label={`Match items for ${o.orderNo}`}>
                  {unmatched.map((l) => (
                    <span key={l.partnerItemId} className="row"><StatusChip tone="warn" icon="!" text={`${l.name} is not matched to one of our items`} />
                      {can("billing.config") || can("product.write")
                        ? <><select aria-label={`Our item for ${l.name}`} value={match[l.partnerItemId!] ?? ""} onChange={(e) => setMatch({ ...match, [l.partnerItemId!]: e.target.value })}><option value="">Choose our item</option>{cat.data?.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</select>
                          <button type="button" disabled={!match[l.partnerItemId!]} onClick={() => void run(() => api("POST", "/delivery/map", { partnerCode: o.partner, partnerItemId: l.partnerItemId, productId: match[l.partnerItemId!] }), `${l.name} matched`)}>Match</button></>
                        : <span className="sub">An owner must match it.</span>}</span>
                  ))}
                </div>
              )}
              {o.told.length > 0 && <div className="row">{o.told.map((t) => <StatusChip key={t.kind} tone={t.told ? "ok" : "warn"} icon={t.told ? "✓" : "!"} text={t.told ? `${o.partner} told: ${t.kind}` : `${o.partner} NOT told yet: ${t.kind}${t.detail ? ` (${t.detail})` : ""}`} />)}</div>}
              <div className="row">
                {o.status === "placed" && <><button type="button" className="btn-p" onClick={() => void step(o, "accepted")}>Accept</button>
                  <input aria-label={`Reason to reject ${o.orderNo}`} placeholder="Reason (e.g. sold out)" value={reject[o.id] ?? ""} onChange={(e) => setReject({ ...reject, [o.id]: e.target.value })} />
                  <button type="button" disabled={!reject[o.id]?.trim()} onClick={() => void step(o, "rejected", reject[o.id])}>Reject</button></>}
                {o.status === "accepted" && <button type="button" className="btn-p" onClick={() => void step(o, "ready")}>{o.partner ? "Food ready" : "Mark ready"}</button>}
                {o.status === "ready" && <button type="button" className="btn-p" onClick={() => void step(o, "served")}>{o.partner ? "Handed to rider" : "Mark served"}</button>}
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
function NewOrder({ items, onDone }: { items: Item[]; onDone: (text: string) => void }) {
  const tables = useFetch<Table[]>("/tables");
  const [type, setType] = useState<"dine_in" | "takeaway" | "counter">("dine_in");
  const [table, setTable] = useState(""), [phone, setPhone] = useState(""), [name, setName] = useState(""), [note, setNote] = useState("");
  const [cart, setCart] = useState<Record<string, number>>({});
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const key = useRef(newKey());
  const open = tables.data?.filter((t) => t.active) ?? [];
  const total = useMemo(() => items.reduce((a, i) => a + (cart[i.id] ?? 0) * i.pricePaise, 0), [items, cart]);
  const count = Object.values(cart).reduce((a, n) => a + n, 0);
  const change = (i: Item, d: number) => setCart((c) => { const n = Math.max(0, Math.min((c[i.id] ?? 0) + d, Math.floor(i.availableMilli / 1000))); const { [i.id]: _, ...rest } = c; return n ? { ...rest, [i.id]: n } : rest; });
  const ready = count > 0 && (type !== "dine_in" || table !== "");
  async function send() {
    setBusy(true); setErr(null);
    try {
      const r = await api<{ orderNo: string }>("POST", "/orders", { orderType: type, table: type === "dine_in" ? table : undefined, phone: phone || undefined, name: name || undefined, note: note || undefined, clientKey: key.current, lines: Object.entries(cart).map(([productId, qty]) => ({ productId, qty })) });
      key.current = newKey();
      onDone(`Order ${r.orderNo} sent. It is in the list below.`);
    } catch (e) { setErr(errText(e)); } finally { setBusy(false); }
  }
  return (
    <div className="card" aria-label="New order">
      <div className="row">
        <Field label="Order for"><select aria-label="Order type" value={type} onChange={(e) => setType(e.target.value as "dine_in")}><option value="dine_in">A table</option><option value="takeaway">Takeaway</option><option value="counter">Counter</option></select></Field>
        {type === "dine_in" && <Field label="Table"><select aria-label="Table" value={table} onChange={(e) => setTable(e.target.value)}><option value="">Choose the table</option>{open.map((t) => <option key={t.id} value={t.label}>{t.label}</option>)}</select></Field>}
        <Field label="Customer name (optional)"><input aria-label="Customer name" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Phone (optional)"><input aria-label="Customer phone" inputMode="numeric" value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
        <Field label="Note for the kitchen"><input aria-label="Order note" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} /></Field>
      </div>
      <div className="grid cols3">
        {items.map((i) => {
          const left = Math.floor(i.availableMilli / 1000);
          return (
            <div key={i.id} className="cust-item"><div><b>{i.name}</b>{i.unitLabel ? <span className="sub"> · {i.unitLabel}</span> : null}<div className="sub">{rupees(i.pricePaise)} · {left > 0 ? `${left} available` : "Sold out"}</div></div>
              <div className="row"><button type="button" aria-label={`Remove one ${i.name}`} disabled={!cart[i.id]} onClick={() => change(i, -1)}>−</button><span style={{ minWidth: 22, textAlign: "center" }}>{cart[i.id] ?? 0}</span><button type="button" aria-label={`Add one ${i.name}`} disabled={left <= (cart[i.id] ?? 0)} onClick={() => change(i, 1)}>+</button></div></div>
          );
        })}
      </div>
      {err && <Notice kind="bad">{err}</Notice>}
      <div className="row"><b>{count} item(s) · {rupees(total)}</b><button type="button" className="btn-p" disabled={!ready || busy} onClick={() => void send()}>{busy ? "Sending…" : "Send order"}</button></div>
      {type === "dine_in" && count > 0 && !table && <p className="sub">Choose the table first.</p>}
    </div>
  );
}

/** Owners: switch a delivery app on, give its restaurant id, and see whether the server link is ready. No password or key is typed or kept here. */
function Partners() {
  const { data, error, loading, reload } = useFetch<Partner[]>("/delivery/partners");
  const [msg, setMsg] = useState<{ kind: "ok" | "bad"; text: string } | null>(null);
  const [ref, setRef] = useState<Record<string, string>>({});
  const [add, setAdd] = useState({ code: "", name: "" });
  const run = async (fn: () => Promise<unknown>, ok: string) => { try { await fn(); setMsg({ kind: "ok", text: ok }); await reload(); } catch (e) { setMsg({ kind: "bad", text: errText(e) }); } };
  return (
    <Card title="Food delivery apps">
      <p className="sub">When an app is switched on, its orders arrive here by themselves, labelled with its short code. What we tell the app (accepted, rejected, food ready) is sent from here too. The link needs the app's own approval and details; see docs/DELIVERY_PARTNERS.md.</p>
      <Loading error={error} loading={loading && !data} />
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
      <ul className="olist" aria-label="Delivery apps">
        {data?.map((d) => (
          <li key={d.code} className="orow" aria-label={`Delivery app ${d.code}`}>
            <div className="row"><span className="olabel">{d.code}</span><b>{d.name}</b>
              <StatusChip tone={d.enabled ? "ok" : "warn"} icon={d.enabled ? "✓" : "⊘"} text={d.enabled ? "On" : "Off"} />
              <StatusChip tone={d.secretSet ? "ok" : "warn"} icon={d.secretSet ? "✓" : "!"} text={d.secretSet ? "Secret set on server" : "Secret not set on server"} />
              <StatusChip tone={d.pushUrlSet ? "ok" : "warn"} icon={d.pushUrlSet ? "✓" : "!"} text={d.pushUrlSet ? "Reply address set" : "Reply address not set"} />
              <span className="sub">{d.ordersReceived} order(s) received{d.notTold > 0 ? ` · ${d.notTold} message(s) not delivered` : ""}</span></div>
            <p className="sub" style={{ wordBreak: "break-all" }}>Give the app this address for orders: {d.webhook}</p>
            <div className="row">
              <Field label="Restaurant id given by the app"><input aria-label={`Restaurant id for ${d.code}`} value={ref[d.code] ?? d.storeRef ?? ""} onChange={(e) => setRef({ ...ref, [d.code]: e.target.value })} /></Field>
              <button type="button" onClick={() => void run(() => api("POST", `/delivery/partners/${d.code}`, { storeRef: ref[d.code] ?? d.storeRef ?? "" }), "Saved")}>Save id</button>
              <button type="button" className={d.enabled ? undefined : "btn-p"} onClick={() => void run(() => api("POST", `/delivery/partners/${d.code}`, { enabled: !d.enabled }), d.enabled ? `${d.code} switched off` : `${d.code} switched on`)}>{d.enabled ? "Switch off" : "Switch on"}</button>
            </div>
          </li>
        ))}
      </ul>
      <div className="row"><Field label="Short code (2 to 5 letters)"><input aria-label="New app short code" maxLength={5} value={add.code} onChange={(e) => setAdd({ ...add, code: e.target.value.toUpperCase() })} /></Field>
        <Field label="App name"><input aria-label="New app name" value={add.name} onChange={(e) => setAdd({ ...add, name: e.target.value })} /></Field>
        <button type="button" disabled={!add.code || !add.name} onClick={() => void run(async () => { await api("POST", "/delivery/partners", add); setAdd({ code: "", name: "" }); }, "App added (it is off until you switch it on)")}>Add another app</button></div>
    </Card>
  );
}

function Qr({ url, label }: { url: string; label: string }) {
  const [src, setSrc] = useState("");
  useEffect(() => { void QRCode.toDataURL(url, { margin: 2, width: 320 }).then(setSrc).catch(() => setSrc("")); }, [url]);
  const print = () => {
    const w = window.open("", "_blank", "width=420,height=560");
    if (!w) return;
    w.document.write(`<title>${label}</title><body style="font-family:sans-serif;text-align:center"><h1>${label}</h1><img src="${src}" width="300" height="300" alt="QR code"><p>Scan with your phone camera, choose your table and order</p><p style="font-size:12px;color:#555">Payment is made at the counter or your table</p></body>`);
    w.document.close(); w.focus(); w.print();
  };
  return <div>{src ? <img src={src} width={160} height={160} alt={`QR code: ${label}`} /> : <p className="sub">Making QR…</p>}<div><button type="button" onClick={print} disabled={!src}>Print QR</button></div></div>;
}

function Tables() {
  const tables = useFetch<Table[]>("/tables");
  const qr = useFetch<{ token: string; active: boolean }>("/shop-qr");
  const [label, setLabel] = useState("");
  const [msg, setMsg] = useState<{ kind: "ok" | "bad"; text: string } | null>(null);
  const run = async (fn: () => Promise<unknown>, ok: string) => { try { await fn(); setMsg({ kind: "ok", text: ok }); await Promise.all([tables.reload(), qr.reload()]); } catch (e) { setMsg({ kind: "bad", text: errText(e) }); } };
  const url = qr.data ? `${window.location.origin}/t/${qr.data.token}` : "";
  return (
    <>
      <Card title="The shop QR code (one for every table)">
        <p className="sub">Print this one QR and put it on every table, or at the door. The customer scans it and chooses their table on their phone. If it is photographed and misused, rotate it: the old printed QR stops working at once.</p>
        <Loading error={qr.error} loading={qr.loading && !qr.data} />
        {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
        {qr.data && <>
          {!qr.data.active && <p><StatusChip tone="bad" icon="⊘" text="Switched off: customers cannot order" /></p>}
          <Qr url={url} label="Order from your table" />
          <p className="sub" style={{ wordBreak: "break-all" }}>{url}</p>
          <div className="row">
            <button type="button" onClick={() => void run(() => api("POST", "/shop-qr/active", { active: !qr.data!.active }), qr.data!.active ? "Ordering switched off" : "Ordering switched on")}>{qr.data.active ? "Switch ordering off" : "Switch ordering on"}</button>
            <button type="button" onClick={() => void run(() => api("POST", "/shop-qr/rotate"), "New QR made. Reprint it.")}>Rotate QR</button>
          </div>
        </>}
      </Card>
      <Card title="Tables customers can choose from">
        <Loading error={tables.error} loading={tables.loading && !tables.data} />
        <div className="row"><Field label="New table name or number"><input aria-label="New table name" value={label} maxLength={12} onChange={(e) => setLabel(e.target.value)} /></Field>
          <button type="button" className="btn-p" disabled={!label.trim()} onClick={() => void run(async () => { await api("POST", "/tables", { label }); setLabel(""); }, "Table added")}>Add table</button></div>
        <div className="row">{tables.data?.map((t) => (
          <span key={t.id} className="card" aria-label={`Table ${t.label}`}><b>{t.label}</b> {!t.active && <StatusChip tone="bad" icon="⊘" text="Off" />}{" "}
            <button type="button" onClick={() => void run(() => api("POST", `/tables/${t.id}/active`, { active: !t.active }), t.active ? "Table switched off" : "Table switched on")}>{t.active ? "Switch off" : "Switch on"}</button></span>
        ))}</div>
      </Card>
    </>
  );
}
