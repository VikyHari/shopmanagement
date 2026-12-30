import { useState } from "react";
import { api, useFetch } from "../api";
import { Loading, Notice, PageHeader, errText } from "../components/ui";

interface Row { seq: number; ts: string; user_id: string; action: string; entity_type: string; entity_id: string; reason: string | null }
interface Verify { ok: boolean; checked?: number; brokenAtSeq?: number }

export default function Audit() {
  const log = useFetch<Row[]>("/audit?limit=100", 30000);
  const [res, setRes] = useState<{ kind: "ok" | "bad"; text: string } | null>(null);
  async function verify() {
    try {
      const v = await api<Verify>("GET", "/audit/verify");
      setRes(v.ok ? { kind: "ok", text: `Chain intact${v.checked !== undefined ? ` (${v.checked} entries checked)` : ""}.` } : { kind: "bad", text: `Chain BROKEN at entry ${v.brokenAtSeq ?? "?"}.` });
    } catch (e) { setRes({ kind: "bad", text: errText(e) }); }
  }
  return (
    <>
      <PageHeader title="Audit" sub="Every action, in order, tamper-evident"><button className="btn-p" type="button" onClick={() => void verify()}>Verify chain</button></PageHeader>
      {res && <Notice onClose={() => setRes(null)} kind={res.kind}>{res.text}</Notice>}
      <div className="card">
        <h2>Latest 100 entries</h2>
        <Loading error={log.error} loading={log.loading} />
        <table>
          <thead><tr><th>#</th><th>When</th><th>Action</th><th>Record</th><th>Reason</th></tr></thead>
          <tbody>
            {log.data?.map((r) => (
              <tr key={r.seq}><td>{r.seq}</td><td>{new Date(r.ts).toLocaleString("en-IN")}</td><td>{r.action}</td><td className="sub">{r.entity_type} {r.entity_id.slice(0, 8)}</td><td>{r.reason ?? ""}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
