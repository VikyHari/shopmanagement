import { useState } from "react";
import { api, useFetch } from "../api";
import { rupees } from "../format";
import { Card } from "./Tbl";
import { StatusChip } from "./StatusChip";
import { Field, Loading, Notice, errText } from "./ui";

interface Conflict { id: string; user: string; clientAt: string | null; code: string; message: string; sale: { expectedPayablePaise: number; lines: { productId: string; qtyMilli: number }[]; payments: { method: string; amountPaise: number; reference?: string }[] } }

/** For owners: sales rung offline that the server could not take. Each needs a written decision; nothing is deleted. */
export function OfflineConflicts() {
  const { data, error, loading, reload } = useFetch<Conflict[]>("/offline-conflicts", 30000);
  const [d, setD] = useState<Record<string, { decision: string; note: string }>>({});
  const [msg, setMsg] = useState<{ kind: "ok" | "bad"; text: string } | null>(null);
  const f = (id: string) => d[id] ?? { decision: "entered_manually", note: "" };
  const resolve = async (c: Conflict) => {
    try { await api("POST", `/offline-conflicts/${c.id}/resolve`, f(c.id)); setMsg({ kind: "ok", text: "Settled." }); await reload(); } catch (e) { setMsg({ kind: "bad", text: errText(e) }); }
  };
  if (data && data.length === 0) return null;
  return (
    <Card title="Offline sales the server could not take">
      <p className="sub">The customer already has the goods. Check the paper bill and the stock, then write what was done. The person who rang the sale cannot settle it.</p>
      <Loading error={error} loading={loading} />
      {msg && <Notice onClose={() => setMsg(null)} kind={msg.kind}>{msg.text}</Notice>}
      {data?.map((c) => (
        <div key={c.id} className="appr">
          <div style={{ flex: "1 1 300px" }}><StatusChip tone="bad" icon="✕" text={c.code.replaceAll("_", " ")} /> <b>{rupees(c.sale.expectedPayablePaise)}</b> by {c.user}
            <div className="sub">{c.message}</div><div className="sub">{c.sale.lines.length} item line(s) · {c.sale.payments.map((p) => `${p.method} ${rupees(p.amountPaise)}${p.reference ? ` ${p.reference}` : ""}`).join(", ")}</div></div>
          <span className="row">
            <Field label="Decision"><select value={f(c.id).decision} onChange={(e) => setD({ ...d, [c.id]: { ...f(c.id), decision: e.target.value } })}>
              <option value="entered_manually">Entered / settled manually</option><option value="not_honoured">Not honoured</option><option value="duplicate_of_paper">Duplicate of a paper bill</option></select></Field>
            <Field label="What did you check and do?"><input aria-label={`Note for offline sale ${c.id}`} value={f(c.id).note} onChange={(e) => setD({ ...d, [c.id]: { ...f(c.id), note: e.target.value } })} /></Field>
            <button type="button" disabled={!f(c.id).note.trim()} onClick={() => void resolve(c)}>Settle</button>
          </span>
        </div>
      ))}
    </Card>
  );
}
