import { useState } from "react";
import { api, useFetch } from "../api";
import { useAuth } from "../auth";
import { KpiCard } from "./KpiCard";
import { StatusChip } from "./StatusChip";
import { Card, Tbl } from "./Tbl";
import { Field, Loading, Notice, errText } from "./ui";

export interface SafetyItem { key: string; label: string; section: string; needsReading: boolean; readingKind: string | null; critical: boolean; responsibleRole: string; passRule: string; correctiveAction: string; version: number;
  state: "todo" | "done" | "failed"; done: boolean; failed: boolean; doneBy: string | null; doneAt: string | null; readingC: number | null; actionTaken: string | null; isCorrection: boolean }
export interface SafetyIssue { type: string; severity: "critical" | "warning"; sourceId: string | null; text: string; nextAction: string }
export interface Safety { day: string; items: SafetyItem[]; dailyDone: number; dailyTotal: number; stopSale: boolean; issues: SafetyIssue[]; openingGate: boolean;
  temps: { id: string; kind: string; place: string; readingC: number; inRange: boolean; actionTaken: string | null; at: string; by: string }[];
  notes: string[]; licences: { id: string; name: string; number: string; authority: string | null; expiresOn: string; daysLeft: number; status: string; required: boolean }[] }

const SAFE = { chiller: { max: 5, label: "Chiller: 5 °C or below" }, freezer: { max: -18, label: "Freezer: −18 °C or below" }, hot_hold: { min: 60, label: "Hot holding: 60 °C or above" } } as const;
type Kind = keyof typeof SAFE;
const outOfRange = (kind: Kind, c: number) => { const r = SAFE[kind]; return "max" in r ? c > r.max : c < r.min; };
const hhmm = (iso: string) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", timeStyle: "short" }).format(new Date(iso));
// the daily routine only; weekly and monthly checks are not shown
const SECTIONS: [string, string][] = [["opening", "Opening checklist"], ["during", "During the day"], ["closing", "Closing checklist"]];

/** Today's safety and opening check: what is done, what failed, what is unsafe, and what to do about each. The server enforces the stop-sale; this screen explains it. */
export function SafetyPanel() {
  const { can } = useAuth();
  const owner = can("reports.business", "billing.config"); // a till login sees only the day's checks and temperatures
  const doer = can("pos.sell", "stock.count", "cash.close"); // only whoever works the day records its checks; everyone else watches
  const { data: d, error, loading, reload } = useFetch<Safety>("/safety/today", 30000);
  const [msg, setMsg] = useState<{ kind: "ok" | "bad" | "warn"; text: string } | null>(null);
  const [t, setT] = useState({ kind: "chiller" as Kind, place: "", reading: "", action: "" });
  const [lic, setLic] = useState({ name: "", number: "", authority: "", expiresOn: "", required: false });
  const [rd, setRd] = useState<Record<string, { reading: string; action: string; place: string; fail: boolean }>>({});
  const reading = t.reading.trim() === "" ? null : Number(t.reading);
  const bad = reading !== null && Number.isFinite(reading) && outOfRange(t.kind, reading);
  const run = async (fn: () => Promise<{ inRange?: boolean; result?: string } | void>, okText: string) => {
    try { const r = await fn(); setMsg(r && (r.inRange === false || r.result === "fail") ? { kind: "warn", text: "Recorded as FAILED. It stays open until a new passing record is made. Act on it now." } : { kind: "ok", text: okText }); await reload(); }
    catch (e) { setMsg({ kind: "bad", text: errText(e) }); }
  };
  if (!d) return <Loading error={error} loading={loading} />;
  const field = (i: SafetyItem) => rd[i.key] ?? { reading: "", action: "", place: "", fail: false };
  const setField = (i: SafetyItem, v: Partial<ReturnType<typeof field>>) => setRd({ ...rd, [i.key]: { ...field(i), ...v } });
  const critical = d.issues.filter((x) => x.severity === "critical");
  const warnings = d.issues.filter((x) => x.severity === "warning");

  const row = (i: SafetyItem) => {
    const f = field(i);
    const kind = (i.readingKind ?? "chiller") as Kind;
    const over = f.reading !== "" && Number.isFinite(Number(f.reading)) && outOfRange(kind, Number(f.reading));
    return (
      <div key={i.key} className="appr">
        <div style={{ flex: "1 1 320px" }}>
          {i.state === "done" ? <StatusChip tone="ok" icon="✓" text="Done" /> : i.state === "failed" ? <StatusChip tone="bad" icon="✕" text="FAILED" /> : <StatusChip tone="lav" icon="○" text="To do" />} {i.label}
          {i.critical && <span className="sub"> · critical: a failure stops food sales</span>}
          <div className="sub">Passes when: {i.passRule} · Responsible: {i.responsibleRole}</div>
          {i.state !== "todo" && <div className="sub">{i.doneBy}, {hhmm(i.doneAt!)}{i.readingC !== null ? `, ${i.readingC} °C` : ""}{i.actionTaken ? ` · action: ${i.actionTaken}` : ""}{i.isCorrection ? " · correction" : ""}</div>}
          {i.state === "failed" && <div role="alert"><b>What to do:</b> {i.correctiveAction}</div>}
        </div>
        {doer && !i.done && !i.needsReading && (
          <span className="row">
            {f.fail && <Field label="Corrective action"><input aria-label={`Corrective action for ${i.label}`} value={f.action} onChange={(e) => setField(i, { action: e.target.value })} /></Field>}
            {!f.fail && <button type="button" onClick={() => void run(() => api("POST", "/safety/checklist", { itemKey: i.key, result: "pass" }), "Ticked.")} aria-label={`Done: ${i.label}`}>Pass</button>}
            {!f.fail && <button type="button" onClick={() => setField(i, { fail: true })} aria-label={`Fail: ${i.label}`}>Failed</button>}
            {f.fail && <button type="button" className="btn-p" disabled={!f.action.trim()} onClick={() => void run(() => api("POST", "/safety/checklist", { itemKey: i.key, result: "fail", actionTaken: f.action }), "Failure recorded.")}>Record failure</button>}
          </span>
        )}
        {doer && !i.done && i.needsReading && (
          <span className="row">
            <Field label="Which one"><input style={{ width: 110 }} value={f.place} placeholder={kind === "freezer" ? "Freezer 1" : kind === "chiller" ? "Chiller 1" : "Dish"} onChange={(e) => setField(i, { place: e.target.value })} /></Field>
            <Field label="°C"><input inputMode="decimal" aria-label={`Reading for ${i.label}`} style={{ width: 80 }} value={f.reading} onChange={(e) => setField(i, { reading: e.target.value })} /></Field>
            {over && <Field label="Out of range: what did you do?"><input value={f.action} onChange={(e) => setField(i, { action: e.target.value })} /></Field>}
            <button type="button" disabled={!f.reading || (over && !f.action.trim())} onClick={() => void run(() => api("POST", "/safety/checklist", { itemKey: i.key, readingC: Number(f.reading), place: f.place || undefined, actionTaken: f.action || undefined }), "Recorded.")}>Record</button>
          </span>
        )}
        {i.state === "failed" && i.needsReading && <span className="sub">Record a new in-range reading to clear it.</span>}
      </div>
    );
  };

  return (
    <>
      {msg && <Notice onClose={() => setMsg(null)} kind={msg.kind}>{msg.text}</Notice>}
      {d.stopSale && (
        <div className="card sec stopsale" role="alert" aria-label="Food sales stopped">
          <h2><StatusChip tone="bad" icon="⛔" text="FOOD SALES STOPPED" /></h2>
          <p>Prepared and perishable items cannot be sold until each problem below is fixed with a new passing record. A note alone does not clear it. You can still record readings and checks here.</p>
        </div>
      )}
      {critical.length > 0 && <div className="card sec" role="alert"><h2>Must be fixed now</h2>{critical.map((p) => <p key={`${p.type}${p.sourceId}${p.text}`}><StatusChip tone="bad" icon="✕" text="Critical" /> <b>{p.text}</b><br /><span className="sub">Next: {p.nextAction}</span></p>)}</div>}
      {warnings.length > 0 && <div className="card sec"><h2>Needs attention</h2>{warnings.map((p) => <p key={`${p.type}${p.sourceId}${p.text}`}><StatusChip tone="warn" icon="⚠" text="Check" /> {p.text}<br /><span className="sub">Next: {p.nextAction}</span></p>)}</div>}
      {d.issues.length === 0 && <Notice kind="ok">Nothing unsafe or overdue is recorded. This is based only on the records made today, not a guarantee.</Notice>}
      {!d.openingGate && <p className="sub">Rule: incomplete opening checks only warn for now. The owners can make them stop food sales in Business advisor › Setup.</p>}
      {d.notes.map((n) => <Notice key={n} kind="warn">{n}</Notice>)}
      <section className="grid kpis sec">
        <KpiCard variant="hi" label="Today's routine" value={`${d.dailyDone} / ${d.dailyTotal}`} note="opening, during the day and closing" />
        <KpiCard label="Temperature readings today" value={d.temps.length} note={d.temps.length === 0 ? "none yet: record at least morning and evening" : `${d.temps.filter((x) => !x.inRange).length} out of range`} />
      </section>
      {!doer && <Notice kind="warn">Monitoring view. The cashier records the day's checks and temperatures; you can see them here as they are done.</Notice>}
      {doer && <Card title="Record a temperature">
        <form className="row" onSubmit={(e) => { e.preventDefault(); void run(() => api("POST", "/safety/temperature", { kind: t.kind, place: t.place, readingC: reading, actionTaken: t.action || undefined }), "Recorded.").then(() => setT({ ...t, reading: "", action: "" })); }}>
          <Field label="What"><select value={t.kind} onChange={(e) => setT({ ...t, kind: e.target.value as Kind })}>{Object.entries(SAFE).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select></Field>
          <Field label="Which one (e.g. Chiller 1)"><input value={t.place} onChange={(e) => setT({ ...t, place: e.target.value })} /></Field>
          <Field label="Reading (°C)"><input inputMode="decimal" value={t.reading} onChange={(e) => setT({ ...t, reading: e.target.value })} /></Field>
          {bad && <Field label="Out of range: what did you do?"><input value={t.action} onChange={(e) => setT({ ...t, action: e.target.value })} placeholder="moved stock, called repair, discarded..." /></Field>}
          <button type="submit" className="btn-p" disabled={!t.place.trim() || reading === null || !Number.isFinite(reading) || (bad && !t.action.trim())}>Record</button>
        </form>
        {bad && <p className="chip bad"><span aria-hidden="true">✕</span> {SAFE[t.kind].label}. Food sales will stop until a new reading for this place is in range.</p>}
        <Tbl head={["Time", "What", "Which", "Reading", "Result", "Action", "By"]} num={[3]} empty="No readings yet today." rows={d.temps.map((x) => [hhmm(x.at), x.kind.replace("_", " "), x.place, `${x.readingC} °C`, x.inRange ? <StatusChip key="o" tone="ok" icon="✓" text="OK" /> : <StatusChip key="b" tone="bad" icon="✕" text="Out of range" />, x.actionTaken ?? "", x.by])} />
      </Card>}
      {SECTIONS.map(([k, label]) => <Card key={k} title={label}>{d.items.filter((i) => i.section === k).map(row)}</Card>)}
      {owner && <HoldsCard run={run} />}
      {owner && <PlacesCard run={run} canEdit={can("billing.config")} />}
      {owner && <Card title="Licences and permits">
        <Tbl head={["Licence", "Number", "Issued by", "Expires", "Status"]} empty="No licences recorded yet." rows={d.licences.map((l) => [<span key="n">{l.name}{l.required && <span className="sub"> · required to trade</span>}</span>, l.number, l.authority ?? "", l.expiresOn,
          l.status === "valid" ? <StatusChip key="s" tone="ok" icon="✓" text={`Valid, ${l.daysLeft} days left`} /> : l.status === "expiring" ? <StatusChip key="s" tone="warn" icon="⚠" text={`Expires in ${l.daysLeft} days`} /> : <StatusChip key="s" tone="bad" icon="✕" text="EXPIRED" />])} />
        {can("billing.config") && (
          <form className="row" onSubmit={(e) => { e.preventDefault(); void run(() => api("POST", "/safety/licences", { name: lic.name, number: lic.number, authority: lic.authority || undefined, expiresOn: lic.expiresOn, required: lic.required }), "Licence recorded.").then(() => setLic({ name: "", number: "", authority: "", expiresOn: "", required: false })); }}>
            <Field label="Licence (e.g. FSSAI licence)"><input value={lic.name} onChange={(e) => setLic({ ...lic, name: e.target.value })} /></Field>
            <Field label="Number"><input value={lic.number} onChange={(e) => setLic({ ...lic, number: e.target.value })} /></Field>
            <Field label="Issued by"><input value={lic.authority} onChange={(e) => setLic({ ...lic, authority: e.target.value })} /></Field>
            <Field label="Expires on"><input type="date" value={lic.expiresOn} onChange={(e) => setLic({ ...lic, expiresOn: e.target.value })} /></Field>
            <label className="row"><input type="checkbox" checked={lic.required} onChange={(e) => setLic({ ...lic, required: e.target.checked })} /> Required to trade (expiry stops food sales)</label>
            <button type="submit" disabled={!lic.name.trim() || !lic.number.trim() || !lic.expiresOn}>Add licence</button>
          </form>
        )}
        <p className="sub">To renew, add the licence again with the new expiry date. The old record stays as history. Check with the local food safety office which licences apply to you.</p>
      </Card>}
    </>
  );
}

type Run = (fn: () => Promise<{ inRange?: boolean; result?: string } | void>, okText: string) => Promise<void>;
interface Held { batchId: string; name: string; batchNo: string | null; expiryDate: string | null; remainingMilli: number; uom: string; source: string; reason: string; by: string; at: string }

function HoldsCard({ run }: { run: Run }) {
  const { can } = useAuth();
  const held = useFetch<Held[]>("/quarantine", 30000);
  const stock = useFetch<{ product_id: string; name: string; product_line: string }[]>(can("stock.view") ? "/stock" : null);
  const [insp, setInsp] = useState<Record<string, string>>({});
  const [r, setR] = useState({ productId: "", batchNo: "", reason: "" });
  const go = (fn: () => Promise<void>, ok: string) => run(async () => { await fn(); await held.reload(); }, ok);
  return (
    <Card title="Stock on hold (quarantine and recall)">
      <p className="sub">Held stock cannot be sold or given out. To free it, a different owner inspects it and writes what they found. To get rid of it, record a write-off or supplier return in Inventory.</p>
      <Loading error={held.error} loading={held.loading} />
      {held.data && held.data.length === 0 && <p className="sub">Nothing is on hold.</p>}
      {held.data?.map((h) => (
        <div key={h.batchId} className="appr">
          <div style={{ flex: "1 1 300px" }}><StatusChip tone="warn" icon="⏸" text="On hold" /> <b>{h.name}</b> {h.batchNo ? `· batch ${h.batchNo}` : ""} · {h.remainingMilli / 1000} left{h.expiryDate ? ` · expires ${h.expiryDate}` : ""}
            <div className="sub">{h.source}: {h.reason} ({h.by}, {hhmm(h.at)})</div></div>
          {can("stock.adjust.approve") && <span className="row">
            <Field label="Inspection: what did you find?"><input aria-label={`Inspection for ${h.name}`} value={insp[h.batchId] ?? ""} onChange={(e) => setInsp({ ...insp, [h.batchId]: e.target.value })} /></Field>
            <button type="button" disabled={!(insp[h.batchId] ?? "").trim()} onClick={() => void go(() => api("POST", "/quarantine/release", { batchId: h.batchId, inspection: insp[h.batchId] }), "Released.")}>Release</button></span>}
        </div>
      ))}
      <form className="row" onSubmit={(e) => { e.preventDefault(); void go(() => api("POST", "/recall", { productId: r.productId, batchNo: r.batchNo || undefined, reason: r.reason }), "Held.").then(() => setR({ productId: "", batchNo: "", reason: "" })); }}>
        <Field label="Hold or recall an item"><select value={r.productId} onChange={(e) => setR({ ...r, productId: e.target.value })}><option value="">Choose…</option>{stock.data?.map((p) => <option key={p.product_id} value={p.product_id}>{p.name}</option>)}</select></Field>
        <Field label="Batch no. (blank = all batches)"><input value={r.batchNo} onChange={(e) => setR({ ...r, batchNo: e.target.value })} /></Field>
        <Field label="Why"><input value={r.reason} onChange={(e) => setR({ ...r, reason: e.target.value })} placeholder="supplier notice, complaint, finding" /></Field>
        <button type="submit" disabled={!r.productId || !r.reason.trim()}>Put on hold</button>
      </form>
    </Card>
  );
}

function PlacesCard({ run, canEdit }: { run: Run; canEdit: boolean }) {
  const pl = useFetch<{ id: string; name: string; kind: string; retired: boolean }[]>("/safety/places");
  const [n, setN] = useState({ name: "", kind: "chiller" });
  const go = (fn: () => Promise<void>, ok: string) => run(async () => { await fn(); await pl.reload(); }, ok);
  const active = pl.data?.filter((p) => !p.retired) ?? [];
  return (
    <Card title="Named chillers, freezers and hot-holding places">
      <p className="sub">{active.length === 0 ? "No places are named yet, so any name is accepted for a reading. Name them so a typing mistake cannot hide a problem." : "Readings must use one of these names."}</p>
      <Tbl head={["Name", "Kind", ""]} empty="None yet." rows={active.map((p) => [p.name, p.kind.replace("_", " "), canEdit ? <button key="r" type="button" onClick={() => void go(() => api("POST", "/safety/places", { name: p.name, kind: p.kind, retired: true }), "Retired.")}>Retire</button> : ""])} />
      {canEdit && <form className="row" onSubmit={(e) => { e.preventDefault(); void go(() => api("POST", "/safety/places", n), "Added.").then(() => setN({ name: "", kind: "chiller" })); }}>
        <Field label="Name (e.g. Chiller 1)"><input value={n.name} onChange={(e) => setN({ ...n, name: e.target.value })} /></Field>
        <Field label="Kind"><select value={n.kind} onChange={(e) => setN({ ...n, kind: e.target.value })}><option value="chiller">Chiller</option><option value="freezer">Freezer</option><option value="hot_hold">Hot holding</option></select></Field>
        <button type="submit" disabled={!n.name.trim()}>Add place</button>
      </form>}
    </Card>
  );
}
