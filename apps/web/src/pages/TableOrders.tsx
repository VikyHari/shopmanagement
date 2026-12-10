import QRCode from "qrcode";
import { useEffect, useState } from "react";
import { api, useFetch } from "../api";
import { useAuth } from "../auth";
import { StatusChip, type Tone } from "../components/StatusChip";
import { Card } from "../components/Tbl";
import { Field, Loading, Notice, PageHeader, errText } from "../components/ui";
import { rupees } from "../format";

interface Order { id: string; orderNo: string; table: string; phone: string; name: string | null; note: string | null; payablePaise: number; placedAt: string; status: string; statusNote: string | null; statusBy: string | null; billNo: string | null; lines: { name: string; qty: number; totalPaise: number }[] }
interface Table { id: string; label: string; token: string; active: boolean }
const TONE: Record<string, [Tone, string, string]> = { placed: ["warn", "●", "New"], accepted: ["lav", "◐", "Accepted"], ready: ["ok", "✓", "Ready"], served: ["ok", "✓", "Served"], billed: ["ok", "✓", "Billed"], rejected: ["bad", "✕", "Rejected"], cancelled: ["bad", "✕", "Cancelled"] };
const mins = (iso: string) => Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));

export default function TableOrders() {
  const { can } = useAuth();
  return (
    <>
      <PageHeader title="Table orders" sub="Orders customers send from the QR code on their table. Payment is taken here, at the counter or the table." />
      <Orders />
      {can("billing.config") && <Tables />}
    </>
  );
}

function Orders() {
  const { data, error, loading, reload } = useFetch<Order[]>("/table-orders", 8000);
  const [msg, setMsg] = useState<{ kind: "ok" | "bad"; text: string } | null>(null);
  const [pay, setPay] = useState<Record<string, { method: "cash" | "upi" | "card"; reference: string }>>({});
  const [reject, setReject] = useState<Record<string, string>>({});
  const run = async (fn: () => Promise<unknown>, ok: string) => { try { await fn(); setMsg({ kind: "ok", text: ok }); await reload(); } catch (e) { setMsg({ kind: "bad", text: errText(e) }); } };
  const step = (o: Order, status: string, note?: string) => run(() => api("POST", `/table-orders/${o.id}/status`, { status, note }), `${o.orderNo}: ${status}`);
  const p = (id: string) => pay[id] ?? { method: "upi" as const, reference: "" };
  const bill = (o: Order) => run(() => api("POST", `/table-orders/${o.id}/bill`, { payments: [{ method: p(o.id).method, amountPaise: o.payablePaise, ...(p(o.id).method !== "cash" ? { reference: p(o.id).reference } : {}) }] }), `${o.orderNo} billed`);
  return (
    <Card title="Open orders">
      <Loading error={error} loading={loading && !data} />
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
      {data && data.length === 0 && <p className="sub">No open table orders. New ones appear here by themselves.</p>}
      {data?.map((o) => {
        const [tone, icon, text] = TONE[o.status] ?? TONE.placed!;
        const canBill = ["accepted", "ready", "served"].includes(o.status);
        return (
          <div key={o.id} className="appr" style={{ display: "block" }} aria-label={`Order ${o.orderNo}`}>
            <div className="row"><b style={{ fontSize: 18 }}>Table {o.table}</b> <StatusChip tone={tone} icon={icon} text={text} /> <span className="sub">{o.orderNo} · {mins(o.placedAt)} min ago · {o.name ? `${o.name}, ` : ""}<a href={`tel:${o.phone}`}>{o.phone}</a></span></div>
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
