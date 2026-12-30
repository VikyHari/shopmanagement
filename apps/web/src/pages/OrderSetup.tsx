import QRCode from "qrcode";
import { useEffect, useState } from "react";
import { api, useFetch } from "../api";
import { StatusChip } from "../components/StatusChip";
import { CafeWifi, type Wifi } from "../components/CafeWifi";
import { Card } from "../components/Tbl";
import { Field, Loading, Notice, PageHeader, errText } from "../components/ui";

interface Table { id: string; label: string; token: string; active: boolean }
interface Partner { code: string; name: string; enabled: boolean; storeRef: string | null; webhook: string; secretSet: boolean; pushUrlSet: boolean; ordersReceived: number; notTold: number }

/** Owners only: how orders get in. The delivery-app connections, the shop QR code, and the tables customers can choose. The Orders page shows orders and nothing else. */
export default function OrderSetup() {
  return (
    <>
      <PageHeader title="Logins and connections" sub="Connect the delivery apps, print the shop QR code, and choose the tables customers can pick. Orders themselves are on the Orders page." />
      <Partners />
      <CafeWifi details />
      <Tables />
    </>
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
      {msg && <Notice onClose={() => setMsg(null)} kind={msg.kind}>{msg.text}</Notice>}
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

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
function Qr({ url, label }: { url: string; label: string }) {
  const wifi = useFetch<Wifi>("/order-wifi").data;
  const [src, setSrc] = useState("");
  useEffect(() => { void QRCode.toDataURL(url, { margin: 2, width: 320 }).then(setSrc).catch(() => setSrc("")); }, [url]);
  const print = () => {
    const w = window.open("", "_blank", "width=420,height=560");
    if (!w) return;
    w.document.write(`<title>${label}</title><body style="font-family:sans-serif;text-align:center"><h1>${label}</h1><img src="${src}" width="300" height="300" alt="QR code">${wifi?.ssid ? `<p>First join our Wi-Fi: <b>${esc(wifi.ssid)}</b>${wifi.password ? `<br>Password: <b>${esc(wifi.password)}</b>` : ""}</p>` : ""}<p>Scan with your phone camera, choose your table and order</p><p style="font-size:12px;color:#555">Payment is made at the counter or your table</p></body>`);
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
        {msg && <Notice onClose={() => setMsg(null)} kind={msg.kind}>{msg.text}</Notice>}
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
