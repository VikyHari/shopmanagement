import { useState } from "react";
import { api, useFetch } from "../api";
import { useAuth } from "../auth";
import { Loading, Notice, PageHeader, errText } from "../components/ui";
import { rupees } from "../format";

interface Appr { id: string; actionType: string; subjectRef: string; amountPaise: number | null; reason: string; requestedByName: string; requestedAt: string; status: string; approvals: number; requiredApprovals: number }
const LABEL: Record<string, string> = {
  discount: "Discount", sale_cancel: "Cancel a sale", refund: "Refund", price_change: "Price change", purchase_order: "Purchase order",
  stock_adjust: "Stock adjustment / write-off", free_issue: "Free issue (complimentary, staff meal, sample)", expense: "Expense", supplier_payment: "Supplier payment", capital: "Capital",
};
const TONE: Record<string, [string, string]> = { pending: ["warn", "⏳"], approved: ["ok", "✓"], rejected: ["bad", "✕"] };

export default function Approvals() {
  const { can } = useAuth();
  const inbox = useFetch<Appr[]>("/approvals?scope=inbox", 15000);
  const mine = useFetch<Appr[]>("/approvals?scope=mine", 15000);
  const [flash, setFlash] = useState<{ kind: "ok" | "bad"; text: string } | null>(null);
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [why, setWhy] = useState("");
  async function decide(id: string, decision: "approved" | "rejected") {
    try {
      await api("POST", `/approvals/${id}/decision`, { decision, reason: decision === "rejected" ? why : undefined });
      setFlash({ kind: "ok", text: decision === "approved" ? "Approved" : "Rejected" }); setRejecting(null); setWhy("");
      await Promise.all([inbox.reload(), mine.reload()]);
    } catch (e) { setFlash({ kind: "bad", text: errText(e) }); }
  }
  return (
    <>
      <PageHeader title="Approvals" sub="Nobody approves their own request" />
      {flash && <Notice onClose={() => setFlash(null)} kind={flash.kind}>{flash.text}</Notice>}
      <div className="card">
        <h2>Waiting for me</h2>
        <Loading error={inbox.error} loading={inbox.loading} />
        {inbox.data && inbox.data.length === 0 && <p className="sub">Nothing is waiting for you.</p>}
        {inbox.data?.map((a) => (
          <div className="appr" key={a.id}>
            <div><b>{LABEL[a.actionType] ?? a.actionType}</b>{a.amountPaise !== null && <> · {rupees(a.amountPaise)}</>}<br />
              <span className="sub">From {a.requestedByName} · {new Date(a.requestedAt).toLocaleString("en-IN")} · {a.approvals}/{a.requiredApprovals} approved</span><br />{a.reason}</div>
            <div className="row">
              <button className="btn-p" type="button" onClick={() => void decide(a.id, "approved")}>Approve</button>
              {rejecting === a.id ? (
                <>
                  <input aria-label="Reason for rejecting" placeholder="Reason (required)" value={why} onChange={(e) => setWhy(e.target.value)} />
                  <button type="button" disabled={!why.trim()} onClick={() => void decide(a.id, "rejected")}>Confirm reject</button>
                </>
              ) : <button type="button" onClick={() => setRejecting(a.id)}>Reject</button>}
            </div>
          </div>
        ))}
      </div>
      {can("approval.request") && (
        <div className="card">
          <h2>My requests</h2>
          <Loading error={mine.error} loading={mine.loading} />
          {mine.data && mine.data.length === 0 && <p className="sub">You have not raised any requests.</p>}
          {mine.data && mine.data.length > 0 && (
            <table>
              <thead><tr><th>Request</th><th className="n">Amount</th><th>Status</th><th>ID</th></tr></thead>
              <tbody>
                {mine.data.map((a) => (
                  <tr key={a.id}>
                    <td>{LABEL[a.actionType] ?? a.actionType}<div className="sub">{a.reason}</div></td>
                    <td className="n">{a.amountPaise === null ? "—" : rupees(a.amountPaise)}</td>
                    <td><span className={`chip ${TONE[a.status]?.[0]}`}><span aria-hidden="true">{TONE[a.status]?.[1]}</span> {a.status}</span></td>
                    <td className="sub">{a.id}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </>
  );
}
