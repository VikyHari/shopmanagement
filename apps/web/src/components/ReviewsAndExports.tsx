import { useState } from "react";
import { api, useFetch } from "../api";
import { Card } from "./Tbl";
import { StatusChip } from "./StatusChip";
import { Field, Loading, Notice, errText } from "./ui";

interface Review { id: string; periodFrom: string; periodTo: string; findings: string; decisions: string; reviewedAt: string; by: string }
interface Plan { firstTradingDay: string | null; dayNumber: number; checkpoints: { day: number; dueOn: string | null; status: "done" | "due" | "upcoming" | "waiting_for_first_sale"; daysToGo: number; reviews: Review[] }[] }
const TEXT: Record<string, [string, string, string]> = { done: ["ok", "✓", "Done"], due: ["warn", "!", "Due now"], upcoming: ["unknown", "…", "Upcoming"], waiting_for_first_sale: ["unknown", "…", "Starts after the first sale"] };

function Pack({ day }: { day: number }) {
  const { data, error, loading } = useFetch<{ scorecard: { kpis: { key: string; label: string; valueText: string; status: string }[] } }>(`/reviews/${day}/pack`);
  if (!data) return <Loading error={error} loading={loading} />;
  return <ul>{data.scorecard.kpis.map((k) => <li key={k.key}>{k.label}: <b>{k.valueText}</b> ({k.status === "ok" ? "on target" : k.status === "unknown" ? "not enough data" : "needs attention"})</li>)}</ul>;
}

/** Owners look at the scorecard at fixed days after the first sale, then write what they found and what they decided. */
export function Reviews() {
  const { data, error, loading, reload } = useFetch<Plan>("/reviews");
  const [open, setOpen] = useState<number | null>(null);
  const [f, setF] = useState({ findings: "", decisions: "" });
  const [msg, setMsg] = useState<{ kind: "ok" | "bad"; text: string } | null>(null);
  if (!data) return <Loading error={error} loading={loading} />;
  const save = async (day: number) => {
    try { await api("POST", `/reviews/${day}`, f); setMsg({ kind: "ok", text: `Day ${day} review recorded.` }); setOpen(null); setF({ findings: "", decisions: "" }); await reload(); } catch (e) { setMsg({ kind: "bad", text: errText(e) }); }
  };
  return (
    <Card title="Reviews at 30, 45, 60, 75 and 100 days">
      <p className="sub">{data.firstTradingDay ? `Counted from the first sale on ${data.firstTradingDay}. Today is day ${data.dayNumber}.` : "No sale has been recorded yet, so no review is due."} These days are the owners' plan, not a rule.</p>
      {msg && <Notice onClose={() => setMsg(null)} kind={msg.kind}>{msg.text}</Notice>}
      {data.checkpoints.map((c) => {
        const [tone, icon, text] = TEXT[c.status]!;
        return (
          <div key={c.day} className="appr" style={{ display: "block" }}>
            <b>Day {c.day}</b> <StatusChip tone={tone as "ok"} icon={icon} text={text} /> {c.dueOn && <span className="sub">due {c.dueOn}{c.daysToGo > 0 ? `, ${c.daysToGo} day(s) to go` : ""}</span>}
            {c.reviews.map((r) => <p key={r.id} className="sub">Reviewed {r.reviewedAt.slice(0, 10)} by {r.by} for {r.periodFrom} to {r.periodTo}. Found: {r.findings} Decided: {r.decisions}</p>)}
            {c.status === "due" && open !== c.day && <p><button type="button" className="btn-p" onClick={() => setOpen(c.day)}>Review day {c.day}</button></p>}
            {open === c.day && (
              <div>
                <Pack day={c.day} />
                <Field label="What did the numbers show?"><textarea aria-label={`Findings for day ${c.day}`} rows={3} value={f.findings} onChange={(e) => setF({ ...f, findings: e.target.value })} /></Field>
                <Field label="What will you do about it?"><textarea aria-label={`Decisions for day ${c.day}`} rows={3} value={f.decisions} onChange={(e) => setF({ ...f, decisions: e.target.value })} /></Field>
                <button type="button" className="btn-p" disabled={!f.findings.trim() || !f.decisions.trim()} onClick={() => void save(c.day)}>Record review</button> <button type="button" onClick={() => setOpen(null)}>Cancel</button>
              </div>
            )}
          </div>
        );
      })}
    </Card>
  );
}

const NAMES: [string, string][] = [["item-sales", "Item sales"], ["purchases", "Purchases"], ["expenses", "Expenses"], ["wastage", "Waste and free issues"], ["discounts", "Discounts"], ["cancellations", "Cancelled bills"], ["stock-ledger", "Stock ledger"]];

/** Read-only CSV copies of reports for the accountant. Money is in paise and quantities in thousandths, so nothing is rounded. */
export function Exports({ from, to }: { from: string; to: string }) {
  return (
    <Card title={`Download as spreadsheet (CSV), ${from} to ${to}`}>
      <p className="sub">Each download is recorded against you. Amounts are in paise (100 paise = ₹1) and quantities in thousandths, exactly as stored.</p>
      <div className="row">{NAMES.map(([k, l]) => <a key={k} className="btn" href={`/api/exports/${k}?from=${from}&to=${to}`} download>{l}</a>)}</div>
    </Card>
  );
}
