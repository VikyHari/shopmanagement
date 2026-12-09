import { useState, type ReactNode } from "react";
import { useFetch } from "../api";
import { ColumnBars, RankBars } from "../components/Bars";
import { KpiCard } from "../components/KpiCard";
import { Field, Loading, PageHeader } from "../components/ui";
import { rupees } from "../format";
import { businessDayNow } from "./Finance";

type M = Record<string, number | string | null>;
interface Flag { key: string; label: string; severity: "ok" | "warn" | "bad"; count: number; detail: string }
interface Totals { bills: number; grossPaise: number; discountPaise: number; netPaise: number; taxPaise: number; cogsPaise: number; marginPaise: number; avgBillPaise: number; itemsPerBill: number }
interface Store { storage: string; items: number; itemsWithStock: number; valuePaise: number; expiredPaise: number; lowStock: number; outOfStock: string[] }
interface Data {
  period: { from: string; to: string; days: number; previousFrom: string; previousTo: string; generatedAt: string };
  sales: {
    totals: Totals; previous: Totals; byDay: { day: string; bills: number; netPaise: number; marginPaise: number }[]; byHour: { hour: string; bills: number; netPaise: number }[];
    byWeekday: { weekday: string; bills: number; netPaise: number }[]; byPayment: M[]; bySeller: M[]; byCategory: { category: string; revenuePaise: number; marginPaise: number }[];
    topItems: { name: string; line: string; qtyMilli: number; revenueGrossPaise: number; marginPaise: number }[]; slowItems: { name: string; revenueGrossPaise: number }[];
    cancelled: { count: number; paise: number }; discounted: { count: number; paise: number };
  };
  pos: { sessions: { id: string; person: string; startedAt: string; endedAt: string | null; endReason: string | null; forceNote: string | null; endedBy: string | null; bills: number; netPaise: number }[]; billsWithoutSignIn: number; itemsOnCounter: number; notOffered: { name: string; reason: string }[]; outOfStock: string[]; noSalesInPeriod: string[]; upi: { matchedPaise: number; unsettledPaise: number; mismatches: number } };
  inventory: {
    byStorage: Store[]; unassigned: string[]; totalValuePaise: number; expiredPaise: number; alerts: { low: number; expired: number; expiring: number };
    movement: { type: string; movements: number; costPaise: number }[]; wastage: { totalCostPaise: number; byType: Record<string, { lines: number; costPaise: number }>; byStorage: { storage: string; costPaise: number }[] };
    openVariances: M[]; deadStock: { name: string; valuePaise: number }[];
  };
  purchasing: { receivedPaise: number; notInvoiced: number; invoiceDifferences: number; bySupplier: { supplier: string; receivedInPeriodPaise: number; paidInPeriodPaise: number; outstandingPaise: number }[]; payments: M[]; openOrders: number; ordersAwaitingApproval: number; totalOutstandingPaise: number };
  money: {
    cashDays: { day: string; status: string; expectedPaise: number | null; countedPaise: number | null; variancePaise: number | null; reason: string | null }[]; totalCashVariancePaise: number;
    expenses: { totalPaise: number; byCategory: Record<string, number>; byPaidVia: Record<string, number> }; supplierPaymentsPaise: number;
    owners: { capitalInPaise: number; loansInPaise: number; loansRepaidPaise: number; withdrawalsPaise: number; distributionsPaise: number; reserveHeldPaise: number };
  };
  people: Record<string, number | string>[]; flags: Flag[]; integrity: { auditChainOk: boolean; auditEntries: number; unbalancedSales: number; ledgerMismatches: number };
}

const STORE_NAME: Record<string, string> = { dry: "Dry stock", chiller: "Chiller", freezer: "Freezer", unset: "Not set yet" };
const TABS = ["Overview", "Sales", "POS", "Inventory", "Purchasing", "Money", "People", "Checks"] as const;
type Tab = (typeof TABS)[number];
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const pct = (a: number, b: number) => (b === 0 ? "—" : `${Math.round((a / b) * 100)}%`);
const change = (now: number, before: number) => (before === 0 ? (now === 0 ? "no change" : "no earlier sales to compare") : `${now >= before ? "▲" : "▼"} ${Math.abs(Math.round(((now - before) / before) * 100))}% vs earlier period`);
const stamp = (iso: string) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
const label = (s: string) => s.replaceAll("_", " ");
const SEV: Record<Flag["severity"], [string, string, string]> = { ok: ["ok", "✓", "OK"], warn: ["warn", "⚠", "Check"], bad: ["bad", "✕", "Problem"] };

function Tbl({ head, rows, num = [] }: { head: string[]; rows: ReactNode[][]; num?: number[] }) {
  if (rows.length === 0) return <p className="sub">Nothing in this period.</p>;
  return (
    <div className="scroll"><table>
      <thead><tr>{head.map((h, i) => <th key={h} className={num.includes(i) ? "n" : undefined}>{h}</th>)}</tr></thead>
      <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className={num.includes(j) ? "n" : undefined}>{c}</td>)}</tr>)}</tbody>
    </table></div>
  );
}
const Card = ({ title, children }: { title: string; children: ReactNode }) => <div className="card sec"><h2>{title}</h2>{children}</div>;
const List = ({ items, empty }: { items: string[]; empty: string }) => (items.length === 0 ? <p className="sub">{empty}</p> : <p>{items.join(" · ")}</p>);

export default function Analysis() {
  const today = businessDayNow();
  const [from, setFrom] = useState(addDays(today, -6));
  const [to, setTo] = useState(today);
  const [tab, setTab] = useState<Tab>("Overview");
  const { data: d, error, loading } = useFetch<Data>(from <= to ? `/analysis?from=${from}&to=${to}` : null);
  const preset = (a: number, b = 0) => { setFrom(addDays(today, -a)); setTo(addDays(today, -b)); };
  const monthStart = `${today.slice(0, 8)}01`;
  const bad = d?.flags.filter((f) => f.severity === "bad").length ?? 0;
  const warn = d?.flags.filter((f) => f.severity === "warn").length ?? 0;

  return (
    <>
      <PageHeader title="Analysis" sub="Sales, POS, inventory, purchasing, money and controls, all from the same ledgers">
        <button type="button" onClick={() => window.print()} disabled={!d}>Print / Save as PDF</button>
      </PageHeader>
      <div className="card toolbar">
        <div className="presets" aria-label="Period">
          <button type="button" onClick={() => preset(0)}>Today</button>
          <button type="button" onClick={() => preset(1, 1)}>Yesterday</button>
          <button type="button" onClick={() => preset(6)}>Last 7 days</button>
          <button type="button" onClick={() => preset(29)}>Last 30 days</button>
          <button type="button" onClick={() => { setFrom(monthStart); setTo(today); }}>This month</button>
        </div>
        <div className="dates">
          <Field label="From"><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label="To"><input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
        </div>
        {from > to && <p className="chip bad" role="alert"><span aria-hidden="true">⚠</span> “From” must not be after “To”</p>}
        {d && <p className="sub">{d.period.from} to {d.period.to} ({d.period.days} day{d.period.days === 1 ? "" : "s"}), compared with {d.period.previousFrom} to {d.period.previousTo}.</p>}
        <div className="tabs" role="tablist" aria-label="Analysis sections">
          {TABS.map((t) => (
            <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? "btn-p" : undefined} onClick={() => setTab(t)}>
              {t}{t === "Checks" && d ? ` (${bad ? `${bad} problem${bad > 1 ? "s" : ""}` : warn ? `${warn} to check` : "all clear"})` : ""}
            </button>
          ))}
        </div>
      </div>
      <Loading error={error} loading={loading} />
      {d && tab === "Overview" && <Overview d={d} go={setTab} />}
      {d && tab === "Sales" && <Sales d={d} />}
      {d && tab === "POS" && <Pos d={d} />}
      {d && tab === "Inventory" && <Inventory d={d} />}
      {d && tab === "Purchasing" && <Purchasing d={d} />}
      {d && tab === "Money" && <Money d={d} />}
      {d && tab === "People" && <People d={d} />}
      {d && tab === "Checks" && <Checks d={d} />}
    </>
  );
}

function Overview({ d, go }: { d: Data; go: (t: Tab) => void }) {
  const t = d.sales.totals, p = d.sales.previous;
  const issues = d.flags.filter((f) => f.severity !== "ok").sort((a, b) => (a.severity === b.severity ? 0 : a.severity === "bad" ? -1 : 1));
  return (
    <>
      <section className="grid kpis" style={{ marginTop: 14 }}>
        <KpiCard variant="hi" label="Net sales" value={rupees(t.netPaise)} note={change(t.netPaise, p.netPaise)} />
        <KpiCard label="Bills · average bill" value={`${t.bills} · ${rupees(t.avgBillPaise)}`} note={`${t.itemsPerBill} items per bill`} />
        <KpiCard label="Gross margin" value={rupees(t.marginPaise)} note={`${pct(t.marginPaise, t.netPaise)} of sales (sales − stock cost)`} />
        <KpiCard label="Stock on hand (at cost)" value={rupees(d.inventory.totalValuePaise)} note={d.inventory.expiredPaise ? `${rupees(d.inventory.expiredPaise)} of it expired` : "none expired"} />
        <KpiCard label="Still owed to suppliers" value={rupees(d.purchasing.totalOutstandingPaise)} note={`paid in period ${rupees(d.money.supplierPaymentsPaise)}`} />
        <KpiCard label="Cash differences at close" value={rupees(d.money.totalCashVariancePaise)} note={d.money.totalCashVariancePaise === 0 ? "drawer matched" : "see Money"} />
      </section>
      <Card title="Sales by day">
        {d.sales.byDay.length === 0 ? <p className="sub">No sales in this period.</p> : <ColumnBars label="Net sales by day" data={d.sales.byDay.map((x) => ({ label: x.day.slice(5), value: x.netPaise }))} format={rupees} />}
      </Card>
      <Card title="What needs attention">
        {issues.length === 0 ? <p><span className="chip ok"><span aria-hidden="true">✓</span> All {d.flags.length} checks are clear</span></p> : (
          <>
            <p className="sub">{d.flags.length} checks run; {d.flags.length - issues.length} clear.</p>
            {issues.slice(0, 8).map((f) => <p key={f.key}><span className={`chip ${SEV[f.severity][0]}`}><span aria-hidden="true">{SEV[f.severity][1]}</span> {SEV[f.severity][2]}</span> <b>{f.label}</b> <span className="sub">{f.detail}</span></p>)}
            <button type="button" onClick={() => go("Checks")}>See all checks</button>
          </>
        )}
      </Card>
      <Card title="Inventory by storage">
        <Tbl head={["Storage", "Items", "Stock value", "Expired", "Below minimum"]} num={[1, 2, 3, 4]} rows={d.inventory.byStorage.map((s) => [STORE_NAME[s.storage], s.items, rupees(s.valuePaise), rupees(s.expiredPaise), s.lowStock])} />
      </Card>
    </>
  );
}

function Sales({ d }: { d: Data }) {
  const t = d.sales.totals;
  return (
    <>
      <Card title="Totals">
        <Tbl head={["Measure", "This period", "Earlier period"]} num={[1, 2]} rows={[
          ["Bills", t.bills, d.sales.previous.bills], ["Gross sales", rupees(t.grossPaise), rupees(d.sales.previous.grossPaise)], ["Discounts", rupees(t.discountPaise), rupees(d.sales.previous.discountPaise)],
          ["Net sales", rupees(t.netPaise), rupees(d.sales.previous.netPaise)], ["GST on bills", rupees(t.taxPaise), rupees(d.sales.previous.taxPaise)], ["Stock cost of items sold", rupees(t.cogsPaise), rupees(d.sales.previous.cogsPaise)],
          ["Gross margin", `${rupees(t.marginPaise)} (${pct(t.marginPaise, t.netPaise)})`, `${rupees(d.sales.previous.marginPaise)} (${pct(d.sales.previous.marginPaise, d.sales.previous.netPaise)})`],
          ["Average bill", rupees(t.avgBillPaise), rupees(d.sales.previous.avgBillPaise)], ["Items per bill", t.itemsPerBill, d.sales.previous.itemsPerBill],
          ["Cancelled bills", `${d.sales.cancelled.count} (${rupees(d.sales.cancelled.paise)})`, "—"], ["Discounted bills", `${d.sales.discounted.count} (${rupees(d.sales.discounted.paise)})`, "—"],
        ]} />
      </Card>
      <Card title="Net sales by day">
        {d.sales.byDay.length === 0 ? <p className="sub">No sales in this period.</p> : (
          <>
            <ColumnBars label="Net sales by day" data={d.sales.byDay.map((x) => ({ label: x.day.slice(5), value: x.netPaise }))} format={rupees} />
            <Tbl head={["Day", "Bills", "Net sales", "Margin"]} num={[1, 2, 3]} rows={d.sales.byDay.map((x) => [x.day, x.bills, rupees(x.netPaise), rupees(x.marginPaise)])} />
          </>
        )}
      </Card>
      <section className="grid cols3">
        <Card title="By hour of day">{d.sales.byHour.length === 0 ? <p className="sub">No sales.</p> : <ColumnBars label="Net sales by hour" data={d.sales.byHour.map((h) => ({ label: h.hour.slice(0, 2), value: h.netPaise }))} format={rupees} />}</Card>
        <Card title="By day of week"><RankBars data={d.sales.byWeekday.map((w) => ({ label: w.weekday, value: w.netPaise }))} format={rupees} /></Card>
        <Card title="How customers paid"><Tbl head={["Method", "Payments", "Amount"]} num={[1, 2]} rows={d.sales.byPayment.map((p) => [String(p.method).toUpperCase(), p.payments, rupees(p.paise as number)])} /></Card>
      </section>
      <Card title="By category"><Tbl head={["Category", "Sales", "Margin", "Margin %"]} num={[1, 2, 3]} rows={d.sales.byCategory.map((c) => [c.category, rupees(c.revenuePaise), rupees(c.marginPaise), pct(c.marginPaise, c.revenuePaise)])} /></Card>
      <section className="grid cols3">
        <Card title="Best sellers"><Tbl head={["Item", "Sales", "Margin"]} num={[1, 2]} rows={d.sales.topItems.map((i) => [i.name, rupees(i.revenueGrossPaise), rupees(i.marginPaise)])} /></Card>
        <Card title="Slowest sellers"><Tbl head={["Item", "Sales"]} num={[1]} rows={d.sales.slowItems.map((i) => [i.name, rupees(i.revenueGrossPaise)])} /></Card>
        <Card title="On the menu but not sold"><List items={d.pos.noSalesInPeriod} empty="Every item on the counter sold at least once." /></Card>
      </section>
      <Card title="By seller"><Tbl head={["Seller", "Bills", "Net sales", "Discounts given"]} num={[1, 2, 3]} rows={d.sales.bySeller.map((s) => [s.seller, s.bills, rupees(s.net as number), rupees(s.discounts as number)])} /></Card>
    </>
  );
}

function Pos({ d }: { d: Data }) {
  return (
    <>
      <section className="grid kpis" style={{ marginTop: 14 }}>
        <KpiCard label="Items the counter can sell" value={d.pos.itemsOnCounter} />
        <KpiCard label="Out of stock now" value={d.pos.outOfStock.length} />
        <KpiCard label="Menu items it cannot sell" value={d.pos.notOffered.length} note="no price or recipe" />
        <KpiCard label="UPI matched / unsettled" value={`${rupees(d.pos.upi.matchedPaise)} / ${rupees(d.pos.upi.unsettledPaise)}`} note={`${d.pos.upi.mismatches} mismatch(es)`} />
      </section>
      <Card title="Who was at the POS (order takers)">
        <Tbl head={["Person", "Signed in", "Signed out", "How it ended", "Bills", "Sales"]} num={[4, 5]}
          rows={d.pos.sessions.map((x) => [x.person, stamp(x.startedAt), x.endedAt ? stamp(x.endedAt) : <span key={x.id} className="chip warn"><span aria-hidden="true">●</span> Still signed in</span>,
            x.endReason === "forced" ? `Signed out by ${x.endedBy}: ${x.forceNote ?? ""}` : x.endReason === "app_logout" ? "Logged out of the app" : x.endReason === "expired" ? "Login expired" : x.endReason === "signed_out" ? "Signed out" : "", x.bills, rupees(x.netPaise)])} />
        {d.pos.billsWithoutSignIn > 0 && <p className="sub">{d.pos.billsWithoutSignIn} bill(s) in this period were rung before POS sign-in existed, so they are tied to the seller only.</p>}
      </Card>
      <Card title="Out of stock at the counter"><List items={d.pos.outOfStock} empty="Nothing is out of stock." /></Card>
      <Card title="On the menu but the counter cannot sell"><Tbl head={["Item", "Why"]} rows={d.pos.notOffered.map((n) => [n.name, n.reason])} /></Card>
      <Card title="Sales by hour (when the counter is busy)">{d.sales.byHour.length === 0 ? <p className="sub">No sales.</p> : <ColumnBars label="Bills by hour" data={d.sales.byHour.map((h) => ({ label: h.hour.slice(0, 2), value: h.bills }))} format={(v) => `${v} bills`} />}</Card>
      <Card title="Payments">
        <Tbl head={["Method", "Payments", "Amount"]} num={[1, 2]} rows={d.sales.byPayment.map((p) => [String(p.method).toUpperCase(), p.payments, rupees(p.paise as number)])} />
      </Card>
      <Card title="Cancelled and discounted bills"><p>{d.sales.cancelled.count} cancelled ({rupees(d.sales.cancelled.paise)}) · {d.sales.discounted.count} discounted ({rupees(d.sales.discounted.paise)}). Details are in Reports → Discounts and cancelled bills.</p></Card>
    </>
  );
}

function Inventory({ d }: { d: Data }) {
  const inv = d.inventory;
  return (
    <>
      <section className="grid kpis" style={{ marginTop: 14 }}>
        {inv.byStorage.map((s) => <KpiCard key={s.storage} label={STORE_NAME[s.storage]!} value={rupees(s.valuePaise)} note={`${s.itemsWithStock} of ${s.items} items in stock${s.expiredPaise ? ` · ${rupees(s.expiredPaise)} expired` : ""}`} />)}
      </section>
      <Card title="Stock by storage type">
        <Tbl head={["Storage", "Items", "In stock", "Out of stock", "Below minimum", "Value at cost", "Expired value"]} num={[1, 2, 3, 4, 5, 6]}
          rows={inv.byStorage.map((s) => [STORE_NAME[s.storage], s.items, s.itemsWithStock, s.outOfStock.length, s.lowStock, rupees(s.valuePaise), rupees(s.expiredPaise)])} />
        {inv.byStorage.filter((s) => s.outOfStock.length > 0).map((s) => <p key={s.storage}><b>{STORE_NAME[s.storage]}</b> out of stock: <span className="sub">{s.outOfStock.join(", ")}</span></p>)}
        {inv.unassigned.length > 0 && <p className="chip warn"><span aria-hidden="true">⚠</span> {inv.unassigned.length} item(s) have no storage type: {inv.unassigned.join(", ")}. Set it in Menu &amp; billing.</p>}
      </Card>
      <Card title="Alerts"><p>{inv.alerts.low} below minimum · {inv.alerts.expiring} expiring within 3 days · {inv.alerts.expired} expired</p></Card>
      <section className="grid cols3">
        <Card title="Stock used without a sale">
          <p>Total cost {rupees(inv.wastage.totalCostPaise)}</p>
          <Tbl head={["Type", "Lines", "Cost"]} num={[1, 2]} rows={Object.entries(inv.wastage.byType).map(([k, v]) => [label(k), v.lines, rupees(v.costPaise)])} />
          <Tbl head={["Storage", "Cost"]} num={[1]} rows={inv.wastage.byStorage.map((s) => [STORE_NAME[s.storage] ?? s.storage, rupees(s.costPaise)])} />
        </Card>
        <Card title="Every stock movement in the period"><Tbl head={["Type", "Movements", "Cost"]} num={[1, 2]} rows={inv.movement.map((m) => [label(m.type), m.movements, rupees(m.costPaise)])} /></Card>
        <Card title="Count differences still open"><Tbl head={["Item", "Difference", "Status"]} rows={inv.openVariances.map((v) => [v.name, `${(v.v as number) / 1000}`, label(String(v.status))])} /></Card>
      </section>
      <Card title="Not used for 30 days (stock sitting)"><Tbl head={["Item", "Value at cost"]} num={[1]} rows={inv.deadStock.map((x) => [x.name, rupees(x.valuePaise)])} /></Card>
    </>
  );
}

function Purchasing({ d }: { d: Data }) {
  const p = d.purchasing;
  return (
    <>
      <section className="grid kpis" style={{ marginTop: 14 }}>
        <KpiCard label="Goods received (at cost)" value={rupees(p.receivedPaise)} />
        <KpiCard label="Still owed to suppliers" value={rupees(p.totalOutstandingPaise)} />
        <KpiCard label="Deliveries not invoiced" value={p.notInvoiced} note={`${p.invoiceDifferences} invoice difference(s)`} />
        <KpiCard label="Orders" value={`${p.openOrders} open`} note={`${p.ordersAwaitingApproval} awaiting approval`} />
      </section>
      <Card title="By supplier"><Tbl head={["Supplier", "Received in period", "Paid in period", "Still to pay"]} num={[1, 2, 3]} rows={p.bySupplier.map((s) => [s.supplier, rupees(s.receivedInPeriodPaise), rupees(s.paidInPeriodPaise), rupees(s.outstandingPaise)])} /></Card>
      <Card title="Supplier payments by method"><Tbl head={["Method", "Payments", "Amount"]} num={[1, 2]} rows={p.payments.map((x) => [x.method === "gpay" ? "GPay" : "Cash", x.payments, rupees(x.paise as number)])} /></Card>
    </>
  );
}

function Money({ d }: { d: Data }) {
  const m = d.money;
  return (
    <>
      <section className="grid kpis" style={{ marginTop: 14 }}>
        <KpiCard label="Expenses" value={rupees(m.expenses.totalPaise)} />
        <KpiCard label="Paid to suppliers" value={rupees(m.supplierPaymentsPaise)} />
        <KpiCard label="Cash differences" value={rupees(m.totalCashVariancePaise)} />
        <KpiCard label="Reserve held" value={rupees(m.owners.reserveHeldPaise)} />
      </section>
      <Card title="Daily cash register"><Tbl head={["Day", "Status", "Expected", "Counted", "Difference", "Reason"]} num={[2, 3, 4]} rows={m.cashDays.map((c) => [c.day, c.status, c.expectedPaise === null ? "—" : rupees(c.expectedPaise), c.countedPaise === null ? "—" : rupees(c.countedPaise), c.variancePaise === null ? "—" : rupees(c.variancePaise), c.reason ?? ""])} /></Card>
      <section className="grid cols3">
        <Card title="Expenses by category"><Tbl head={["Category", "Amount"]} num={[1]} rows={Object.entries(m.expenses.byCategory).map(([k, v]) => [k, rupees(v)])} /></Card>
        <Card title="Expenses by how paid"><Tbl head={["Paid by", "Amount"]} num={[1]} rows={Object.entries(m.expenses.byPaidVia).map(([k, v]) => [k, rupees(v)])} /></Card>
        <Card title="Owners' money in the period">
          <Tbl head={["Entry", "Amount"]} num={[1]} rows={[["Capital put in", rupees(m.owners.capitalInPaise)], ["Loans from owners", rupees(m.owners.loansInPaise)], ["Loans repaid", rupees(m.owners.loansRepaidPaise)], ["Withdrawals", rupees(m.owners.withdrawalsPaise)], ["Profit distributed", rupees(m.owners.distributionsPaise)]]} />
        </Card>
      </section>
    </>
  );
}

function People({ d }: { d: Data }) {
  return (
    <Card title="What each owner did">
      <Tbl head={["Person", "Bills", "Net sales", "Discounts given", "Cancelled", "Free issues", "Write-offs", "Expenses", "Counts", "Approvals given", "Failed sign-ins"]} num={[1, 2, 3, 4, 5, 6, 7, 8, 9, 10]}
        rows={d.people.map((p) => [p.name, p.bills, rupees(p.netSalesPaise as number), rupees(p.discountsGivenPaise as number), p.billsCancelled, p.freeIssueDocs, p.writeOffDocs, p.expensesRecorded, p.countsRecorded, p.approvalsGiven, p.failedLogins])} />
      <p className="sub">The full list of every action each person recorded is in Reports → Activity by person.</p>
    </Card>
  );
}

function Checks({ d }: { d: Data }) {
  const order = { bad: 0, warn: 1, ok: 2 } as const;
  const flags = [...d.flags].sort((a, b) => order[a.severity] - order[b.severity]);
  return (
    <>
      <Card title="Integrity">
        <p><span className={`chip ${d.integrity.auditChainOk ? "ok" : "bad"}`}><span aria-hidden="true">{d.integrity.auditChainOk ? "✓" : "✕"}</span> Audit trail {d.integrity.auditChainOk ? "unbroken" : "BROKEN"}</span> {d.integrity.auditEntries} entries checked · {d.integrity.unbalancedSales} unbalanced bills · {d.integrity.ledgerMismatches} stock mismatches</p>
      </Card>
      <Card title={`All ${d.flags.length} checks`}>
        <Tbl head={["Result", "Check", "Count", "Detail"]} num={[2]} rows={flags.map((f) => [<span key={f.key} className={`chip ${SEV[f.severity][0]}`}><span aria-hidden="true">{SEV[f.severity][1]}</span> {SEV[f.severity][2]}</span>, f.label, f.count, f.detail])} />
      </Card>
    </>
  );
}
