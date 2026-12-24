import { Link } from "react-router-dom";
import { useFetch } from "../api";
import { KpiCard } from "../components/KpiCard";
import { SalesChart } from "../components/SalesChart";
import { StatusChip } from "../components/StatusChip";
import { SetupChecklist } from "../components/SetupChecklist";
import { AlertFeed } from "../components/AlertFeed";
import { CancelledBills } from "../components/CancelledBills";
import { useAuth } from "../auth";
import { Loading, PageHeader } from "../components/ui";
import { rupees } from "../format";

interface Dash {
  date: string; previousNetPaise: number; avgBillPaise: number; pendingApprovals: number; openVariances: number; outwardCostPaise: number; alertCount: number;
  sales: { billCount: number; grossPaise: number; discountPaise: number; netPaise: number; cogsPaise: number; marginPaise: number; byMethod: Record<string, number>; voidedCount: number; voidedPaise: number };
  byHour: { hour: string; salesPaise: number; previousPaise: number }[];
  shift: { shiftNo: string; expectedCashPaise: number } | null;
  upi: { matchedPaise: number; unsettledPaise: number; mismatches: number; unknown: number };
  alerts: { type: string; name: string; detail: string }[];
}

export default function Dashboard() {
  const { can } = useAuth();
  const { data: d, error, loading } = useFetch<Dash>("/dashboard", 30000);
  const delta = d && d.previousNetPaise > 0 ? Math.round(((d.sales.netPaise - d.previousNetPaise) / d.previousNetPaise) * 100) : null;
  const cash = d?.sales.byMethod.cash ?? 0, upi = d?.sales.byMethod.upi ?? 0, card = d?.sales.byMethod.card ?? 0;
  const total = cash + upi + card;
  const pct = (v: number) => (total === 0 ? 0 : Math.round((v / total) * 100));
  return (
    <>
      <PageHeader title="Partner dashboard" sub={d ? `Business day ${d.date} · every figure comes from the same ledgers as the reports` : "Business day"} />
      <SetupChecklist />
      <AlertFeed limit={5} />
      {(can("reports.business") || can("audit.view")) && <CancelledBills />}
      <Loading error={error} loading={loading} />
      {d && (
        <>
          <section className="grid kpis" aria-label="Key figures">
            <KpiCard variant="hi" label="Today's sales" value={rupees(d.sales.netPaise)}
              note={delta === null ? `${d.sales.billCount} · no comparison yet` : `${delta >= 0 ? "▲" : "▼"} ${Math.abs(delta)}% vs yesterday · ${d.sales.billCount} ${d.sales.billCount === 1 ? "bill" : "bills"}`} />
            <KpiCard label="Bills · Average bill" value={`${d.sales.billCount} · ${rupees(d.avgBillPaise)}`} note={d.sales.discountPaise > 0 ? `Discounts ${rupees(d.sales.discountPaise)}` : "No discounts"} />
            <KpiCard label="Cash in drawer (expected)" value={d.shift ? rupees(d.shift.expectedCashPaise) : "—"}
              note={d.shift ? <StatusChip tone="warn" icon="⏳" text={`Day ${d.shift.shiftNo.replace("DAY-", "")} open, not yet counted`} /> : <StatusChip tone="lav" icon="–" text="No shift open" />} />
            <KpiCard label="Gross margin (sales − stock cost)" value={rupees(d.sales.marginPaise)} note={`Cost of stock used ${rupees(d.sales.cogsPaise)}`} />
          </section>

          <section className="grid cols">
            <div className="card">
              <h2>Sales by hour</h2>
              {d.byHour.length === 0 ? <p className="sub">No sales yet today.</p> : (
                <>
                  <SalesChart data={d.byHour.map((h) => ({ hour: h.hour.slice(0, 2), sales: h.salesPaise, previous: h.previousPaise }))} />
                  <div className="legend">
                    <span><b style={{ color: "var(--accent-text)" }}>■</b> Today (lemon)</span>
                    <span><b className="lav">┄</b> Yesterday (lavender)</span>
                  </div>
                </>
              )}
            </div>
            <div className="card">
              <h2>Payment split</h2>
              {total === 0 ? <p className="sub">No payments yet today.</p> : (
                <>
                  <div className="bar" role="img" aria-label={`Cash ${pct(cash)} percent, UPI ${pct(upi)} percent, card ${pct(card)} percent`}>
                    <span style={{ width: `${pct(cash)}%`, background: "var(--lemon)" }} />
                    <span style={{ width: `${pct(upi)}%`, background: "var(--lavender)" }} />
                    <span style={{ width: `${pct(card)}%`, background: "var(--muted)" }} />
                  </div>
                  <div className="legend"><span>■ Cash {rupees(cash)}</span><span>■ UPI {rupees(upi)}</span><span>■ Card {rupees(card)}</span></div>
                </>
              )}
              <table>
                <thead><tr><th>UPI vs settlement</th><th className="n">Status</th></tr></thead>
                <tbody>
                  <tr><td>Matched {rupees(d.upi.matchedPaise)}</td><td className="n"><StatusChip tone="ok" icon="✓" text="Matched" /></td></tr>
                  <tr><td>Not yet settled {rupees(d.upi.unsettledPaise)}</td><td className="n">{d.upi.unsettledPaise > 0 ? <StatusChip tone="warn" icon="⏳" text="Waiting" /> : <StatusChip tone="ok" icon="✓" text="None" />}</td></tr>
                  <tr><td>Mismatches / unexplained</td><td className="n">{d.upi.mismatches + d.upi.unknown > 0 ? <StatusChip tone="bad" icon="⚠" text={`${d.upi.mismatches + d.upi.unknown} to check`} /> : <StatusChip tone="ok" icon="✓" text="None" />}</td></tr>
                </tbody>
              </table>
            </div>
          </section>

          <section className="grid cols3">
            <div className="card">
              <h2>Inventory alerts</h2>
              {d.alerts.length === 0 ? <StatusChip tone="ok" icon="✓" text="No alerts" /> : d.alerts.map((a, i) => (
                <div className="blk" key={i}><StatusChip tone={a.type === "expiring" ? "warn" : "bad"} icon={a.type === "low_stock" ? "▼" : "⏳"} text={a.type.replace("_", " ")} /> <b>{a.name}</b><div className="sub">{a.detail}</div></div>
              ))}
              {d.alertCount > d.alerts.length && <p className="sub">+ {d.alertCount - d.alerts.length} more in <Link to="/inventory">Inventory</Link></p>}
            </div>
            <div className="card">
              <h2>Controls</h2>
              <table><tbody>
                <tr><td>Waiting for approval</td><td className="n">{d.pendingApprovals > 0 ? <Link to="/approvals"><StatusChip tone="warn" icon="⏳" text={`${d.pendingApprovals} pending`} /></Link> : <StatusChip tone="ok" icon="✓" text="None" />}</td></tr>
                <tr><td>Open stock count differences</td><td className="n">{d.openVariances > 0 ? <Link to="/inventory"><StatusChip tone="bad" icon="⚠" text={`${d.openVariances} open`} /></Link> : <StatusChip tone="ok" icon="✓" text="None" />}</td></tr>
                <tr><td>Cancelled bills today</td><td className="n">{d.sales.voidedCount > 0 ? <StatusChip tone="lav" icon="↩" text={`${d.sales.voidedCount} · ${rupees(d.sales.voidedPaise)}`} /> : "0"}</td></tr>
                <tr><td>Stock given away or written off</td><td className="n">{rupees(d.outwardCostPaise)}</td></tr>
              </tbody></table>
            </div>
            <div className="card ai-card">
              <h2 className="lav">✦ AI assistant</h2>
              <p className="sub">Not built yet. When it arrives it will only explain and suggest from these same records, show its source transactions, and never approve anything.</p>
            </div>
          </section>
        </>
      )}
    </>
  );
}
