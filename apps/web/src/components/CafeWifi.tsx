import { useState } from "react";
import { api, useFetch } from "../api";
import { useAuth } from "../auth";
import { StatusChip } from "./StatusChip";
import { Card } from "./Tbl";
import { Field, Notice, errText } from "./ui";

export interface Wifi { enabled: boolean; ssid: string; password: string; registered: boolean; registeredAt: string | null; here: boolean }

/** "Customers may order only from the cafe Wi-Fi": shown to the counter (Orders) and, with the network name and password, on the setup page. */
export function CafeWifi({ details = false }: { details?: boolean }) {
  const { data, reload } = useFetch<Wifi>("/order-wifi", 30000);
  const { can } = useAuth();
  const [msg, setMsg] = useState<{ kind: "ok" | "bad"; text: string } | null>(null);
  const [edit, setEdit] = useState<{ ssid?: string; password?: string }>({});
  if (!data) return null;
  const run = async (fn: () => Promise<unknown>, ok: string) => { try { await fn(); setMsg({ kind: "ok", text: ok }); setEdit({}); await reload(); } catch (e) { setMsg({ kind: "bad", text: errText(e) }); } };
  const ssid = edit.ssid ?? data.ssid, password = edit.password ?? data.password;
  return (
    <Card title="Orders from the cafe Wi-Fi only">
      <div className="row">
        <StatusChip tone={data.enabled ? "ok" : "warn"} icon={data.enabled ? "✓" : "⊘"} text={data.enabled ? "Check is on" : "Check is off: customers can order from anywhere"} />
        {data.registered
          ? <StatusChip tone={data.here ? "ok" : "warn"} icon={data.here ? "✓" : "!"} text={data.here ? "This device is on the cafe Wi-Fi" : "This device is not on the saved cafe Wi-Fi"} />
          : <StatusChip tone="warn" icon="!" text="Cafe Wi-Fi not saved yet" />}
      </div>
      <p className="sub">Connect this device to the cafe Wi-Fi (mobile data off), then press the button. Do it again if customers on the Wi-Fi are being refused: internet providers change the address from time to time.</p>
      {msg && <Notice onClose={() => setMsg(null)} kind={msg.kind}>{msg.text}</Notice>}
      <div className="row">
        <button type="button" className={data.here ? undefined : "btn-p"} onClick={() => void run(() => api("POST", "/order-wifi/register"), "Saved as the cafe Wi-Fi")}>This is the cafe Wi-Fi</button>
        <button type="button" disabled={!data.enabled && !data.registered} onClick={() => void run(() => api("POST", "/order-wifi/enabled", { enabled: !data.enabled }), data.enabled ? "Check switched off" : "Check switched on")}>{data.enabled ? "Switch check off" : "Switch check on"}</button>
      </div>
      {details && can("billing.config") && (
        <div className="row">
          <Field label="Wi-Fi name shown to customers"><input aria-label="Wi-Fi name" maxLength={32} value={ssid} onChange={(e) => setEdit({ ...edit, ssid: e.target.value })} /></Field>
          <Field label="Wi-Fi password shown to customers"><input aria-label="Wi-Fi password" maxLength={63} value={password} onChange={(e) => setEdit({ ...edit, password: e.target.value })} /></Field>
          <button type="button" onClick={() => void run(() => api("POST", "/order-wifi/details", { ssid, password }), "Wi-Fi details saved")}>Save details</button>
        </div>
      )}
      {details && <p className="sub">Use a separate guest network for customers. Anyone who opens the order page can see this password, so never use the one for your billing devices or router.</p>}
    </Card>
  );
}
