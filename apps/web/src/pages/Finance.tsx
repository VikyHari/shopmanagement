import { useState } from "react";
import { api, newKey, parseRupees, useFetch } from "../api";
import { useAuth } from "../auth";
import { Field, Loading, Notice, PageHeader, errText } from "../components/ui";
import DrawerDetail from "../components/DrawerDetail";
import { rupees } from "../format";

/** Today's business day in India (day starts 04:00 IST), as YYYY-MM-DD. */
export const businessDayNow = () => new Date(Date.now() + 330 * 60_000 - 4 * 3_600_000).toISOString().slice(0, 10);

interface Shift {
  open?: false; shiftId: string; shiftNo: string; status: string; openingFloatPaise: number; cashSalesPaise: number; cashRefundsPaise: number;
  upiSalesPaise: number; cardSalesPaise: number; cashInPaise: number; cashOutPaise: number; cashExpensesPaise: number; cashSupplierPaymentsPaise?: number; cashPartnerInPaise?: number; cashPartnerOutPaise?: number; expectedCashPaise: number;
  countedCashPaise: number | null; variancePaise: number | null; varianceReason: string | null; closedBy: string | null; verifiedBy: string | null;
}
interface CashReport { shifts: Shift[]; totalVariancePaise: number; expenses: { category: string; paidVia: string; totalPaise: number }[] }
interface Recon {
  rows: { billNo: string; reference: string; salePaise: number; settledPaise: number | null; status: string }[];
  unknownSettlements: { reference: string; amountPaise: number; settlementRef: string }[]; matchedPaise: number; unsettledPaise: number; mismatches: number;
}
type Flash = { kind: "ok" | "bad" | "warn"; text: string } | null;
const STATUS_CHIP: Record<string, [string, string]> = {
  matched: ["ok", "✓"], unsettled: ["warn", "⏳"], amount_mismatch: ["bad", "⚠"], voided_but_settled: ["bad", "⚠"], voided: ["lav", "↩"],
  open: ["warn", "⏳"], closed: ["warn", "⏳"], verified: ["ok", "✓"],
};
const Chip = ({ s }: { s: string }) => <span className={`chip ${STATUS_CHIP[s]?.[0] ?? ""}`}><span aria-hidden="true">{STATUS_CHIP[s]?.[1]}</span> {s.replaceAll("_", " ")}</span>;

export default function Finance() {
  const { can } = useAuth();
  const [date, setDate] = useState(businessDayNow());
  const [flash, setFlash] = useState<Flash>(null);
  const current = useFetch<Shift>("/shifts/current", 15000);
  const showReports = can("cash.verify", "reports.business", "reports.finance");
  const report = useFetch<CashReport>(showReports ? `/reports/cash-close?date=${date}` : null);
  const [detail, setDetail] = useState<string | null>(null);
  const recon = useFetch<Recon>(showReports ? `/reports/upi-reconciliation?date=${date}` : null);
  const act = async (fn: () => Promise<unknown>, ok: string, after?: () => void) => {
    try { await fn(); setFlash({ kind: "ok", text: ok }); after?.(); await Promise.all([current.reload(), report.reload(), recon.reload()]); } catch (e) { setFlash({ kind: "bad", text: errText(e) }); }
  };
  return (
    <>
      <PageHeader title="Finance" sub="Cash drawer, expenses and UPI reconciliation" />
      {flash && <Notice onClose={() => setFlash(null)} kind={flash.kind}>{flash.text}</Notice>}
      {can("cash.close") && <ShiftCard current={current.data} err={current.error} act={act} setFlash={setFlash} />}
      {can("expense.write") && <ExpenseCard act={act} />}
      {can("capital.record") && <OwnerMoney act={act} />}
      {showReports && (
        <>
          <div className="card">
            <h2>Business day</h2>
            <Field label="Date"><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          </div>
          {detail && <DrawerDetail key={detail} shiftId={detail} onClose={() => setDetail(null)} />}
          <div className="card">
            <h2>Daily cash close</h2>
            <Loading error={report.error} loading={report.loading} />
            {report.data && (report.data.shifts.length === 0 ? <p className="sub">No cash register for this day.</p> : (
              <table>
                <thead><tr><th>Day</th><th className="n">Expected</th><th className="n">Counted</th><th className="n">Variance</th><th>Closed by</th><th>Status</th><th /></tr></thead>
                <tbody>
                  {report.data.shifts.map((s) => (
                    <tr key={s.shiftId}>
                      <td>{s.shiftNo}</td>
                      <td className="n">{s.status === "open" ? "—" : rupees(s.expectedCashPaise)}</td>
                      <td className="n">{s.countedCashPaise === null ? "—" : rupees(s.countedCashPaise)}</td>
                      <td className="n">{s.variancePaise === null ? "—" : <span className={s.variancePaise === 0 ? "ok" : "bad"}>{s.variancePaise === 0 ? "✓ " : "⚠ "}{rupees(s.variancePaise)}</span>}{s.varianceReason && <div className="sub">{s.varianceReason}</div>}</td>
                      <td>{s.closedBy ?? "—"}</td>
                      <td><Chip s={s.status} /></td>
                      <td><button type="button" aria-label={`Details of ${s.shiftNo}`} onClick={() => setDetail(s.shiftId!)}>Details / PDF</button>{s.status === "closed" && can("cash.verify") && <button type="button" onClick={() => void act(() => api("POST", `/shifts/${s.shiftId}/verify`, {}), `${s.shiftNo} verified`)}>Verify</button>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ))}
            {report.data && report.data.expenses.length > 0 && (
              <table><thead><tr><th>Expense category</th><th>Paid via</th><th className="n">Total</th></tr></thead>
                <tbody>{report.data.expenses.map((e) => <tr key={e.category + e.paidVia}><td>{e.category}</td><td>{e.paidVia}</td><td className="n">{rupees(e.totalPaise)}</td></tr>)}</tbody></table>
            )}
          </div>
          <div className="card">
            <h2>UPI reconciliation</h2>
            <Loading error={recon.error} loading={recon.loading} />
            {recon.data && (
              <>
                <p className="sub">Matched {rupees(recon.data.matchedPaise)} · Not yet settled {rupees(recon.data.unsettledPaise)} · Problems {recon.data.mismatches + recon.data.unknownSettlements.length}</p>
                <table>
                  <thead><tr><th>Bill</th><th>Reference</th><th className="n">Sale</th><th className="n">Settled</th><th>Status</th></tr></thead>
                  <tbody>
                    {recon.data.rows.map((r) => (
                      <tr key={r.reference}><td>{r.billNo}</td><td>{r.reference}</td><td className="n">{rupees(r.salePaise)}</td><td className="n">{r.settledPaise === null ? "—" : rupees(r.settledPaise)}</td><td><Chip s={r.status} /></td></tr>
                    ))}
                    {recon.data.unknownSettlements.map((u) => (
                      <tr key={u.reference}><td>—</td><td>{u.reference}</td><td className="n">—</td><td className="n">{rupees(u.amountPaise)}</td><td><span className="chip bad"><span aria-hidden="true">⚠</span> no matching sale</span></td></tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}
            {can("cash.verify") && <ImportCard date={date} act={act} />}
          </div>
        </>
      )}
    </>
  );
}

type Act = (fn: () => Promise<unknown>, ok: string, after?: () => void) => Promise<void>;

function ShiftCard({ current, err, act, setFlash }: { current: Shift | null; err: Error | null; act: Act; setFlash: (f: Flash) => void }) {
  const [counted, setCounted] = useState("");
  const [reason, setReason] = useState("");
  const [dep, setDep] = useState({ kind: "bank_deposit", amount: "", reference: "", reason: "" });
  const isOpen = current && current.open !== false;
  return (
    <div className="card">
      <h2>My till</h2>
      <Loading error={err as never} loading={false} />
      {current && !isOpen && <p className="sub">Today's cash register is not open. Start the day from the POS screen.</p>}
      {isOpen && current && (
        <>
          <table>
            <tbody>
              <tr><td>Day</td><td className="n">{current.shiftNo}</td></tr>
              <tr><td>Opening cash</td><td className="n">{rupees(current.openingFloatPaise)}</td></tr>
              <tr><td>Cash sales</td><td className="n">{rupees(current.cashSalesPaise)}</td></tr>
              <tr><td>UPI / card sales (not in the drawer)</td><td className="n">{rupees(current.upiSalesPaise + current.cardSalesPaise)}</td></tr>
              <tr><td>Owners' cash in · out</td><td className="n">{rupees(current.cashPartnerInPaise ?? 0)} · {rupees(current.cashPartnerOutPaise ?? 0)}</td></tr>
              <tr><td>Cash paid to suppliers</td><td className="n">{rupees(current.cashSupplierPaymentsPaise ?? 0)}</td></tr>
              <tr><td>Cash expenses · bank deposits</td><td className="n">{rupees(current.cashExpensesPaise)} · {rupees(current.cashOutPaise)}</td></tr>
            </tbody>
          </table>
          <p className="sub">Count the drawer first. If it does not match, you are told the difference.</p>
          <h2>Bank deposit or top-up</h2>
          <div className="row">
            <select aria-label="Movement type" value={dep.kind} onChange={(e) => setDep({ ...dep, kind: e.target.value })}><option value="bank_deposit">Bank deposit (cash out)</option><option value="float_topup">Change top-up (cash in)</option></select>
            <input aria-label="Movement amount" placeholder="₹" inputMode="decimal" value={dep.amount} onChange={(e) => setDep({ ...dep, amount: e.target.value })} />
            {dep.kind === "bank_deposit" && <input aria-label="Deposit slip number" placeholder="Slip no." value={dep.reference} onChange={(e) => setDep({ ...dep, reference: e.target.value })} />}
            <input aria-label="Movement reason" placeholder="Reason" value={dep.reason} onChange={(e) => setDep({ ...dep, reason: e.target.value })} />
            <button type="button" onClick={() => {
              const amt = parseRupees(dep.amount);
              if (!amt) return setFlash({ kind: "bad", text: "Enter the amount in rupees" });
              void act(() => api("POST", "/cash-movements", { kind: dep.kind, amountPaise: amt, reference: dep.reference || undefined, reason: dep.reason }, newKey()), "Recorded", () => setDep({ ...dep, amount: "", reference: "", reason: "" }));
            }}>Record</button>
          </div>
          <h2>Close the day</h2>
          <div className="row">
            <Field label="Cash counted in the drawer (₹)"><input inputMode="decimal" value={counted} onChange={(e) => setCounted(e.target.value)} /></Field>
            <Field label="Reason (if it does not match)"><input value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
            <button className="btn-p" type="button" onClick={() => {
              const c = parseRupees(counted);
              if (c === null) return setFlash({ kind: "bad", text: "Enter the counted cash in rupees" });
              void act(async () => {
                const r = await api<{ expectedCashPaise: number; variancePaise: number }>("POST", `/shifts/${current.shiftId}/close`, { countedCashPaise: c, reason: reason || undefined });
                setFlash({ kind: r.variancePaise === 0 ? "ok" : "warn", text: `Closed. Expected ${rupees(r.expectedCashPaise)}, counted ${rupees(c)}, difference ${rupees(r.variancePaise)}.` });
              }, "Day closed");
            }}>Close the day</button>
          </div>
        </>
      )}
    </div>
  );
}

function ExpenseCard({ act }: { act: Act }) {
  const [f, setF] = useState({ category: "", description: "", amount: "", paidVia: "cash", receiptRef: "", approvalId: "" });
  const [msg, setMsg] = useState<string | null>(null);
  const amt = parseRupees(f.amount);
  return (
    <div className="card">
      <h2>Record an expense</h2>
      <div className="row">
        <Field label="Category"><input list="exp-cats" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} /></Field>
        <datalist id="exp-cats"><option value="Gas" /><option value="Cleaning" /><option value="Repairs" /><option value="Packaging" /><option value="Transport" /></datalist>
        <Field label="What for"><input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        <Field label="Amount (₹)"><input inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
        <Field label="Paid via"><select value={f.paidVia} onChange={(e) => setF({ ...f, paidVia: e.target.value })}><option value="cash">Cash (from drawer)</option><option value="upi">UPI</option><option value="bank">Bank</option></select></Field>
        <Field label="Receipt / bill no."><input value={f.receiptRef} onChange={(e) => setF({ ...f, receiptRef: e.target.value })} /></Field>
        <Field label="Approval ID (large expenses)"><input value={f.approvalId} onChange={(e) => setF({ ...f, approvalId: e.target.value })} /></Field>
      </div>
      <div className="row">
        <button className="btn-p" type="button" onClick={() => void act(
          () => api("POST", "/expenses", { category: f.category, description: f.description, amountPaise: amt, paidVia: f.paidVia, receiptRef: f.receiptRef || undefined, approvalId: f.approvalId || undefined }, newKey()),
          "Expense recorded", () => setF({ ...f, description: "", amount: "", receiptRef: "", approvalId: "" }))} disabled={!amt}>Save expense</button>
        <button type="button" disabled={!amt} onClick={() => void act(async () => {
          const r = await api<{ id: string }>("POST", "/approvals", { actionType: "expense", subjectRef: f.category || "expense", amountPaise: amt, reason: f.description || "expense" }, newKey());
          setMsg(`Approval requested. Once an owner approves it, paste this ID above: ${r.id}`);
        }, "Approval requested")}>Request approval</button>
      </div>
      {msg && <p className="sub">{msg}</p>}
    </div>
  );
}

function ImportCard({ date, act }: { date: string; act: Act }) {
  const [text, setText] = useState("");
  const [ref, setRef] = useState("");
  return (
    <details>
      <summary>Import a settlement statement</summary>
      <Field label="Statement reference"><input value={ref} onChange={(e) => setRef(e.target.value)} /></Field>
      <Field label="Lines: one per row as reference,amount in rupees">
        <textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} placeholder={"UPI-123,250.00\nUPI-124,80"} />
      </Field>
      <button type="button" onClick={() => void act(() => {
        const lines = text.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => {
          const [reference, amount] = l.split(",");
          const amountPaise = parseRupees((amount ?? "").trim());
          if (!reference || amountPaise === null) throw new Error(`Bad line: ${l}`);
          return { reference: reference.trim(), amountPaise };
        });
        return api("POST", "/upi-settlements", { settlementRef: ref, settlementDate: date, lines });
      }, "Settlement imported", () => setText(""))}>Import</button>
    </details>
  );
}

interface OwnerRow { partnerId: string; partner: string; capitalInPaise: number; loanOutstandingPaise: number; drawingsPaise: number; distributionsPaise: number }
interface CapEntry { entryNo: string; recordedAt: string; partner: string; kind: string; amountPaise: number; method: string; reference: string | null; recordedBy: string }
interface MyReq { id: string; actionType: string; subjectRef: string; amountPaise: number | null; status: string; approvals: number; requiredApprovals: number }
const KINDS: Record<string, string> = { capital_in: "Capital put in", loan_in: "Loan from owner", loan_repayment: "Loan repaid to owner", drawing: "Owner withdrawal", profit_distribution: "Profit distribution (all three owners)" };

/** Owners' money in and out. Every entry is approved by another owner first; profit distribution and the reserve need all three. */
function OwnerMoney({ act }: { act: Act }) {
  const { me } = useAuth();
  const st = useFetch<{ partners: OwnerRow[]; entries: CapEntry[]; reserveBalancePaise: number }>("/reports/partner-accounts", 30000);
  const mine = useFetch<MyReq[]>("/approvals?scope=mine");
  const [f, setF] = useState({ partnerId: "", kind: "capital_in", amount: "", method: "gpay", reference: "", note: "" });
  const [reqId, setReqId] = useState<string | null>(null);
  const [rf, setRf] = useState({ direction: "to_reserve", amount: "", reason: "" });
  const [rReq, setRReq] = useState<string | null>(null);
  const amt = parseRupees(f.amount);
  const ramt = parseRupees(rf.amount);
  const req = mine.data?.find((r) => r.id === reqId);
  const rreq = mine.data?.find((r) => r.id === rReq);
  const needAll = f.kind === "profit_distribution";
  const status = (r?: MyReq) => (r ? <span className={`chip ${r.status === "approved" ? "ok" : r.status === "rejected" ? "bad" : "warn"}`}><span aria-hidden="true">{r.status === "approved" ? "✓" : r.status === "rejected" ? "✕" : "⏳"}</span> {r.status} ({r.approvals} of {r.requiredApprovals})</span> : null);
  return (
    <div className="card">
      <h2>Owners' money</h2>
      <p className="sub">Capital, loans, withdrawals and profit distribution. Another owner must approve each entry first; profit distribution and the reserve need all three owners.</p>
      <Loading error={st.error} loading={st.loading} />
      {st.data && (
        <div className="scroll"><table>
          <thead><tr><th>Owner</th><th className="n">Capital put in</th><th className="n">Loan still owed to them</th><th className="n">Withdrawn</th><th className="n">Profit received</th></tr></thead>
          <tbody>{st.data.partners.map((p) => <tr key={p.partnerId}><td>{p.partner}</td><td className="n">{rupees(p.capitalInPaise)}</td><td className="n">{rupees(p.loanOutstandingPaise)}</td><td className="n">{rupees(p.drawingsPaise)}</td><td className="n">{rupees(p.distributionsPaise)}</td></tr>)}</tbody>
          <tfoot><tr><td>Reserve held</td><td className="n" colSpan={4}>{rupees(st.data.reserveBalancePaise)}</td></tr></tfoot>
        </table></div>
      )}
      <h2>Record owner money</h2>
      <div className="row">
        <Field label="Owner"><select value={f.partnerId} onChange={(e) => { setF({ ...f, partnerId: e.target.value }); setReqId(null); }}><option value="">Choose…</option>{st.data?.partners.map((p) => <option key={p.partnerId} value={p.partnerId}>{p.partner}{p.partnerId === me?.id ? " (me)" : ""}</option>)}</select></Field>
        <Field label="What happened"><select value={f.kind} onChange={(e) => { setF({ ...f, kind: e.target.value }); setReqId(null); }}>{Object.entries(KINDS).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></Field>
        <Field label="Amount (₹)"><input inputMode="decimal" value={f.amount} onChange={(e) => { setF({ ...f, amount: e.target.value }); setReqId(null); }} /></Field>
        <Field label="Paid by"><select value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}><option value="gpay">GPay</option><option value="bank">Bank</option><option value="cash">Cash (today's drawer)</option></select></Field>
        {f.method !== "cash" && <Field label="Transaction reference"><input value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></Field>}
        <Field label="Note"><input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
      </div>
      <div className="row">
        <button type="button" disabled={!f.partnerId || amt === null || !!reqId} onClick={() => void act(async () => {
          const r = await api<{ id: string }>("POST", "/approvals", { actionType: "capital", subjectRef: f.partnerId, amountPaise: amt, reason: `${KINDS[f.kind]}: ${f.note || "owner money"}`, requiredApprovals: needAll ? 2 : 1 }, newKey());
          setReqId(r.id); await mine.reload();
        }, needAll ? "Sent to the other two owners for approval" : "Sent to another owner for approval")}>Ask for approval</button>
        {reqId && <button type="button" onClick={() => void mine.reload()}>Check status</button>}
        {status(req)}
        <button className="btn-p" type="button" disabled={req?.status !== "approved" || (f.method !== "cash" && !f.reference.trim())} onClick={() => void act(async () => {
          await api("POST", "/capital-entries", { partnerId: f.partnerId, kind: f.kind, amountPaise: amt, method: f.method, reference: f.method === "cash" ? undefined : f.reference, note: f.note || undefined, approvalId: reqId }, newKey());
          setReqId(null); setF({ ...f, amount: "", reference: "", note: "" }); await Promise.all([st.reload(), mine.reload()]);
        }, "Recorded")}>Record</button>
      </div>
      <h2>Reserve (all three owners)</h2>
      <div className="row">
        <Field label="Move"><select value={rf.direction} onChange={(e) => { setRf({ ...rf, direction: e.target.value }); setRReq(null); }}><option value="to_reserve">Set aside into reserve</option><option value="from_reserve">Release from reserve</option></select></Field>
        <Field label="Amount (₹)"><input inputMode="decimal" value={rf.amount} onChange={(e) => { setRf({ ...rf, amount: e.target.value }); setRReq(null); }} /></Field>
        <Field label="Reason"><input value={rf.reason} onChange={(e) => setRf({ ...rf, reason: e.target.value })} /></Field>
      </div>
      <div className="row">
        <button type="button" disabled={ramt === null || !rf.reason.trim() || !!rReq} onClick={() => void act(async () => {
          const r = await api<{ id: string }>("POST", "/approvals", { actionType: "capital", subjectRef: "reserve", amountPaise: ramt, reason: `Reserve: ${rf.reason}`, requiredApprovals: 2 }, newKey());
          setRReq(r.id); await mine.reload();
        }, "Sent to the other two owners for approval")}>Ask for approval</button>
        {rReq && <button type="button" onClick={() => void mine.reload()}>Check status</button>}
        {status(rreq)}
        <button className="btn-p" type="button" disabled={rreq?.status !== "approved"} onClick={() => void act(async () => {
          await api("POST", "/reserve-movements", { direction: rf.direction, amountPaise: ramt, reason: rf.reason, approvalId: rReq }, newKey());
          setRReq(null); setRf({ ...rf, amount: "", reason: "" }); await Promise.all([st.reload(), mine.reload()]);
        }, "Reserve updated")}>Record</button>
      </div>
      {st.data && st.data.entries.length > 0 && (
        <div className="scroll"><table>
          <thead><tr><th>Entry</th><th>Date</th><th>Owner</th><th>Type</th><th className="n">Amount</th><th>Paid by</th><th>Reference</th><th>Recorded by</th></tr></thead>
          <tbody>{st.data.entries.slice(0, 20).map((e) => <tr key={e.entryNo}><td>{e.entryNo}</td><td>{e.recordedAt.slice(0, 10)}</td><td>{e.partner}</td><td>{KINDS[e.kind] ?? e.kind}</td><td className="n">{rupees(e.amountPaise)}</td><td>{e.method}</td><td>{e.reference ?? "—"}</td><td>{e.recordedBy}</td></tr>)}</tbody>
        </table></div>
      )}
    </div>
  );
}
