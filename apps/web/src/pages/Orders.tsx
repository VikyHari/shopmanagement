import QRCode from "qrcode";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, newKey, useFetch } from "../api";
import { useAuth } from "../auth";
import { StatusChip, type Tone } from "../components/StatusChip";
import { Card } from "../components/Tbl";
import { Field, Loading, Notice, PageHeader, errText } from "../components/ui";
import { rupees } from "../format";

interface Order { id: string; orderNo: string; source: "qr" | "staff"; where: string; takenBy: string | null; phone: string | null; name: string | null; note: string | null; payablePaise: number; placedAt: string; status: string; statusNote: string | null; statusBy: string | null; billNo: string | null; lines: { name: string; qty: number; totalPaise: number }[] }
interface Table { id: string; label: string; token: string; active: boolean }
const TONE: Record<string, [Tone, string, string]> = { placed: ["warn", "●", "New"], accepted: ["lav", "◐", "Accepted"], ready: ["ok", "✓", "Ready"], served: ["ok", "✓", "Served"], billed: ["ok", "✓", "Billed"], rejected: ["bad", "✕", "Rejected"], cancelled: ["bad", "✕", "Cancelled"] };
const mins = (iso: string) => Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));

export default function Orders() {
  const { can } = useAuth();
  return (
    <>
      <PageHeader title="Orders" sub="Every order in one place: customers' own orders from the QR code and orders you take yourself. Payment is taken here, at the counter or the table." />
      <NewOrder />
      <Board />
      {can("billing.config") && <Tables />}
    </>
  );
}

function Board() {
  const { data, error, loading, reload } = useFetch<Order[]>("/orders", 8000);
  const [msg, setMsg] = useState<{ kind: "ok" | "bad"; text: string } | null>(null);
  const [pay, setPay] = useState<Record<string, { method: "cash" | "upi" | "card"; reference: string }>>({});
  const [reject, setReject] = useState<Record<string, string>>({});
  useEffect(() => { const f = () => void reload(); window.addEventListener("cipl-orders-changed", f); return () => window.removeEventListener("cipl-orders-changed", f); }, [reload]);
  const run = async (fn: () => Promise<unknown>, ok: string) => { try { await fn(); setMsg({ kind: "ok", text: ok }); await reload(); } catch (e) { setMsg({ kind: "bad", text: errText(e) }); } };
  const step = (o: Order, status: string, note?: string) => run(() => api("POST", `/orders/${o.id}/status`, { status, note }), `${o.orderNo}: ${status}`);
  const p = (id: string) => pay[id] ?? { method: "upi" as const, reference: "" };
  const bill = (o: Order) => run(() => api("POST", `/orders/${o.id}/bill`, { payments: [{ method: p(o.id).method, amountPaise: o.payablePaise, ...(p(o.id).method !== "cash" ? { reference: p(o.id).reference } : {}) }] }), `${o.orderNo} billed`);
  return (
    <Card title="Open orders">
      <Loading error={error} loading={loading && !data} />
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
      {data && data.length === 0 && <p className="sub">No open orders. New ones appear here by themselves.</p>}
      {data?.map((o) => {
        const [tone, icon, text] = TONE[o.status] ?? TONE.placed!;
        const canBill = ["accepted", "ready", "served"].includes(o.status);
        return (
          <div key={o.id} className="appr" style={{ display: "block" }} aria-label={`Order ${o.orderNo}`}>
            <div className="row"><b style={{ fontSize: 18 }}>{o.where}</b> <StatusChip tone={tone} icon={icon} text={text} /> <StatusChip tone="lav" icon={o.source === "qr" ? "▦" : "✎"} text={o.source === "qr" ? "Customer QR" : `Taken by ${o.takenBy}`} /> <span className="sub">{o.orderNo} · {mins(o.placedAt)} min ago{o.name ? ` · ${o.name}` : ""}{o.phone ? <> · <a href={`tel:${o.phone}`}>{o.phone}</a></> : null}</span></div>
            <ul>{o.lines.map((l, i) => <li key={i}>{l.qty} × {l.name}</li>)}</ul>
            {o.note && <p><b>Note:</b> {o.note}</p>}
            <p><b>{rupees(o.payablePaise)}</b> to collect{o.billNo ? ` · bill ${o.billNo}` : ""}</p>
            <div className="row">
              {o.status === "placed" && <><button type="button" className="btn-p" onClick={() => void step(o, "accepted")}>Accept</button>
                <input aria-label={`Reason to reject ${o.orderNo}`} placeholder="Reason (e.g. sold out)" value={reject[o.id] ?? ""} onChange={(e) => setReject({ ...reject, [o.id]: e.target.value })} />
                <button type="button" disabled={!reject[o.id]?.trim()} onClick={() => void step(o, "rejected", reject[o.id])}>Reject</button></>}
              {o.status === "accepted" && <button type="button" className="btn-p" onClick={() => void step(o, "ready")}>Mark ready</button>}
              {o.status === "ready" && <button type="button" className="btn-p" onClick={() => void step(o, "served")}>Mark served</button>}
              {canBill && <>
                <Field label="Paid by"><select value={p(o.id).method} onChange={(e) => setPay({ ...pay, [o.id]: { ...p(o.id), method: e.target.value as "cash" } })}><option value="upi">UPI</option><option value="cash">Cash</option><option value="card">Card</option></select></Field>
                {p(o.id).method !== "cash" && <Field label="Reference"><input aria-label={`Payment reference for ${o.orderNo}`} value={p(o.id).reference} onChange={(e) => setPay({ ...pay, [o.id]: { ...p(o.id), reference: e.target.value } })} /></Field>}
                <button type="button" onClick={() => void bill(o)} disabled={p(o.id).method !== "cash" && !p(o.id).reference.trim()}>Bill {rupees(o.payablePaise)}</button></>}
            </div>
          </div>
        );
      })}
      <p className="sub">Billing makes a normal POS sale in your name, so you must be signed in to the POS, and the cash register must be open for cash. If the price changed since the customer ordered, billing is refused and you decide what to do.</p>
    </Card>
  );
}

interface Item { id: string; name: string; category: string; pricePaise: number; availableMilli: number; unitLabel?: string | null }
/** Take an order yourself (customer at a table, takeaway, or at the counter). It goes on the same board and is already accepted. */
function NewOrder() {
  const cat = useFetch<Item[]>("/pos/catalog", 30000);
  const tables = useFetch<Table[]>("/tables");
  const [type, setType] = useState<"dine_in" | "takeaway" | "counter">("dine_in");
  const [table, setTable] = useState(""), [phone, setPhone] = useState(""), [name, setName] = useState(""), [note, setNote] = useState("");
  const [cart, setCart] = useState<Record<string, number>>({});
  const [msg, setMsg] = useState<{ kind: "ok" | "bad"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const key = useRef(newKey());
  const items = cat.data ?? [];
  const open = tables.data?.filter((t) => t.active) ?? [];
  const total = useMemo(() => items.reduce((a, i) => a + (cart[i.id] ?? 0) * i.pricePaise, 0), [items, cart]);
  const count = Object.values(cart).reduce((a, n) => a + n, 0);
  const change = (i: Item, d: number) => setCart((c) => { const n = Math.max(0, Math.min((c[i.id] ?? 0) + d, Math.floor(i.availableMilli / 1000))); const { [i.id]: _, ...rest } = c; return n ? { ...rest, [i.id]: n } : rest; });
  const ready = count > 0 && (type !== "dine_in" || table !== "");
  async function send() {
    setBusy(true); setMsg(null);
    try {
      const r = await api<{ orderNo: string }>("POST", "/orders", { orderType: type, table: type === "dine_in" ? table : undefined, phone: phone || undefined, name: name || undefined, note: note || undefined, clientKey: key.current, lines: Object.entries(cart).map(([productId, qty]) => ({ productId, qty })) });
      setMsg({ kind: "ok", text: `Order ${r.orderNo} sent. It is on the board below.` });
      setCart({}); setNote(""); setName(""); setPhone(""); key.current = newKey();
      window.dispatchEvent(new Event("cipl-orders-changed"));
    } catch (e) { setMsg({ kind: "bad", text: errText(e) }); } finally { setBusy(false); }
  }
  return (
    <Card title="Take a new order">
      <div className="row" role="group" aria-label="Order type">
        {([["dine_in", "At a table"], ["takeaway", "Takeaway"], ["counter", "Counter"]] as const).map(([k, l]) => <button key={k} type="button" aria-pressed={type === k} className={type === k ? "btn-p" : undefined} onClick={() => setType(k)}>{l}</button>)}
      </div>
      {type === "dine_in" && <Field label="Table"><select aria-label="Table" value={table} onChange={(e) => setTable(e.target.value)}><option value="">Choose the table</option>{open.map((t) => <option key={t.id} value={t.label}>{t.label}</option>)}</select></Field>}
      <div className="row">
        <Field label="Customer name (optional)"><input aria-label="Customer name" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Phone (optional)"><input aria-label="Customer phone" inputMode="numeric" value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
        <Field label="Note for the kitchen"><input aria-label="Order note" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} /></Field>
      </div>
      <Loading error={cat.error} loading={cat.loading && !cat.data} />
      <div className="grid cols3">
        {items.map((i) => {
          const left = Math.floor(i.availableMilli / 1000);
          return (
            <div key={i.id} className="cust-item"><div><b>{i.name}</b>{i.unitLabel ? <span className="sub"> · {i.unitLabel}</span> : null}<div className="sub">{rupees(i.pricePaise)} · {left > 0 ? `${left} available` : "Sold out"}</div></div>
              <div className="row"><button type="button" aria-label={`Remove one ${i.name}`} disabled={!cart[i.id]} onClick={() => change(i, -1)}>−</button><span style={{ minWidth: 22, textAlign: "center" }}>{cart[i.id] ?? 0}</span><button type="button" aria-label={`Add one ${i.name}`} disabled={left <= (cart[i.id] ?? 0)} onClick={() => change(i, 1)}>+</button></div></div>
          );
        })}
      </div>
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
      <div className="row"><b>{count} item(s) · {rupees(total)}</b><button type="button" className="btn-p" disabled={!ready || busy} onClick={() => void send()}>{busy ? "Sending…" : "Send order"}</button></div>
      {type === "dine_in" && count > 0 && !table && <p className="sub">Choose the table first.</p>}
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
