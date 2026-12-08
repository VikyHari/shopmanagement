import { useEffect, useMemo, useState } from "react";
import { fmtQty, useFetch } from "../api";
import { useAuth } from "../auth";
import { Field, Loading, PageHeader } from "../components/ui";
import { rupees } from "../format";
import { businessDayNow } from "./Finance";

type Cell = string | number | { paise: number };
interface Table { columns: string[]; rows: Cell[][]; summary?: string[] }
interface Def {
  id: string; label: string; perms: string[]; params: "date" | "range" | "none";
  url: (p: { date: string; from: string; to: string }) => string; table: (d: any) => Table; // eslint-disable-line @typescript-eslint/no-explicit-any
}
const P = (paise: number): Cell => ({ paise });
const when = (iso: string) => new Date(iso).toLocaleString("en-IN");

const REPORTS: Def[] = [
  {
    id: "daily-sales", label: "Daily sales", perms: ["reports.business", "reports.finance"], params: "date", url: ({ date }) => `/reports/daily-sales?date=${date}`,
    table: (d) => ({
      columns: ["Measure", "Amount"],
      rows: [["Bills", d.billCount], ["Gross sales", P(d.grossPaise)], ["Discounts", P(d.discountPaise)], ["Net sales", P(d.netPaise)], ["Cost of stock sold", P(d.cogsPaise)], ["Margin", P(d.marginPaise)],
        ...Object.entries(d.byMethod as Record<string, number>).map(([m, v]) => [`Paid by ${m}`, P(v)]), ["Cancelled bills", `${d.voidedCount} (${rupees(d.voidedPaise)})`],
        ...d.bySeller.map((s: { seller: string; bills: number; netPaise: number }) => [`Seller: ${s.seller}`, `${s.bills} bills · ${rupees(s.netPaise)}`])],
    }),
  },
  {
    id: "item-sales", label: "Item-wise sales and margin", perms: ["reports.business", "reports.finance"], params: "range", url: ({ from, to }) => `/reports/item-sales?from=${from}&to=${to}`,
    table: (d) => ({
      columns: ["Item", "Line", "Quantity (milli-units)", "Sales", "Cost", "Margin"],
      rows: d.items.map((i: { name: string; line: string; qtyMilli: number; revenueGrossPaise: number; cogsPaise: number; marginPaise: number }) => [i.name, i.line, i.qtyMilli, P(i.revenueGrossPaise), P(i.cogsPaise), P(i.marginPaise)]),
      summary: [...Object.entries(d.byLine as Record<string, { revenueGrossPaise: number; marginPaise: number }>).map(([l, v]) => `${l}: sales ${rupees(v.revenueGrossPaise)}, margin ${rupees(v.marginPaise)}`), `Bill discounts (not in item figures): ${rupees(d.billDiscountsPaise)}`],
    }),
  },
  {
    id: "stock-valuation", label: "Stock on hand and value", perms: ["reports.business", "reports.finance", "reports.stock"], params: "none", url: () => "/reports/stock-valuation",
    table: (d) => ({
      columns: ["Item", "Batch", "Expiry", "On hand", "Value at cost", "Status"],
      rows: d.batches.map((b: { name: string; batchNo: string | null; expiry: string | null; remainingMilli: number; uom: string; valuePaise: number; expired: boolean }) => [b.name, b.batchNo ?? "—", b.expiry ?? "—", fmtQty(b.remainingMilli, b.uom), P(b.valuePaise), b.expired ? "⚠ expired" : "✓ in date"]),
      summary: [`Total stock value ${rupees(d.totalPaise)}`, `Of which expired ${rupees(d.expiredPaise)}`],
    }),
  },
  {
    id: "outward", label: "Stock out without a sale", perms: ["stock.view"], params: "date", url: ({ date }) => `/reports/outward-without-sale?date=${date}`,
    table: (d) => ({
      columns: ["Time", "Type", "Item", "Quantity (milli-units)", "Cost", "Document", "By", "Approved by", "Reason"],
      rows: d.rows.map((r: { ts: string; movementType: string; product: string; qtyMilli: number; costPaise: number; docNo: string | null; byUser: string; approvedBy: string | null; reason: string | null }) => [when(r.ts), r.movementType.replaceAll("_", " "), r.product, r.qtyMilli, P(r.costPaise), r.docNo ?? "—", r.byUser, r.approvedBy ?? "not required", r.reason ?? ""]),
      summary: [`Total cost ${rupees(d.totalCostPaise)}`],
    }),
  },
  {
    id: "variances", label: "Stock count differences", perms: ["stock.view"], params: "none", url: () => "/variances",
    table: (d) => ({
      columns: ["Item", "Count", "System", "Counted", "Difference", "Status"],
      rows: d.map((v: { product_name: string; session_no: string; system_qty_milli: number; counted_qty_milli: number; variance_milli: number; status: string }) => [v.product_name, v.session_no, v.system_qty_milli, v.counted_qty_milli, v.variance_milli, v.status.replaceAll("_", " ")]),
    }),
  },
  {
    id: "cash-close", label: "Cash close", perms: ["cash.verify", "reports.business", "reports.finance"], params: "date", url: ({ date }) => `/reports/cash-close?date=${date}`,
    table: (d) => ({
      columns: ["Day", "Opening", "Cash sales", "Expenses", "Deposits", "Expected", "Counted", "Variance", "Reason", "Closed by", "Verified by"],
      rows: d.shifts.map((s: Record<string, number | string | null>) => [s.shiftNo as string, P(s.openingFloatPaise as number), P(s.cashSalesPaise as number), P(s.cashExpensesPaise as number), P(s.cashOutPaise as number), s.status === "open" ? "—" : P(s.expectedCashPaise as number), s.countedCashPaise === null ? "—" : P(s.countedCashPaise as number), s.variancePaise === null ? "—" : P(s.variancePaise as number), (s.varianceReason as string) ?? "", (s.closedBy as string) ?? "—", (s.verifiedBy as string) ?? "not yet"]),
      summary: [`Total variance ${rupees(d.totalVariancePaise)}`, ...d.expenses.map((e: { category: string; paidVia: string; totalPaise: number }) => `Expense ${e.category} (${e.paidVia}): ${rupees(e.totalPaise)}`)],
    }),
  },
  {
    id: "upi", label: "UPI reconciliation", perms: ["cash.verify", "reports.business", "reports.finance"], params: "date", url: ({ date }) => `/reports/upi-reconciliation?date=${date}`,
    table: (d) => ({
      columns: ["Bill", "Reference", "Sale", "Settled", "Status"],
      rows: [...d.rows.map((r: { billNo: string; reference: string; salePaise: number; settledPaise: number | null; status: string }) => [r.billNo, r.reference, P(r.salePaise), r.settledPaise === null ? "—" : P(r.settledPaise), r.status.replaceAll("_", " ")]),
        ...d.unknownSettlements.map((u: { reference: string; amountPaise: number }) => ["—", u.reference, "—", P(u.amountPaise), "no matching sale"])],
      summary: [`Matched ${rupees(d.matchedPaise)}`, `Not yet settled ${rupees(d.unsettledPaise)}`, `Problems ${d.mismatches + d.unknownSettlements.length}`],
    }),
  },
  {
    id: "purchases", label: "Purchases and invoices", perms: ["reports.business", "reports.finance", "reports.purchase"], params: "range", url: ({ from, to }) => `/reports/purchases?from=${from}&to=${to}`,
    table: (d) => ({
      columns: ["Delivery", "Date", "Supplier", "Challan", "Received cost", "Invoiced", "Invoice no.", "Status"],
      rows: d.rows.map((r: { grnNo: string; receivedAt: string; supplier: string; deliveryRef: string; receivedCostPaise: number; invoicedPaise: number | null; invoiceNos: string | null; status: string }) => [r.grnNo, when(r.receivedAt), r.supplier, r.deliveryRef, P(r.receivedCostPaise), r.invoicedPaise === null ? "—" : P(r.invoicedPaise), r.invoiceNos ?? "—", r.status.replaceAll("_", " ")]),
      summary: [`Received ${rupees(d.receivedPaise)}`, `Not invoiced ${d.notInvoiced}`, `Invoice differences ${d.differences}`],
    }),
  },
  {
    id: "stock-ledger", label: "Stock movements (ledger)", perms: ["reports.business", "reports.finance", "reports.stock", "audit.view"], params: "range", url: ({ from, to }) => `/reports/stock-ledger?from=${from}&to=${to}`,
    table: (d) => ({
      columns: ["Time", "Item", "Movement", "Quantity", "Stock cost", "Balance after", "Source record", "By", "Reason"],
      rows: d.entries.map((e: { ts: string; product: string; movementType: string; qtyMilli: number; uom: string; costPaise: number; balanceAfterMilli: number; refType: string; refId: string; user: string; reason: string | null }) => [e.ts.replace("T", " ").slice(0, 19), e.product, e.movementType, fmtQty(e.qtyMilli, e.uom), P(e.costPaise), fmtQty(e.balanceAfterMilli, e.uom), `${e.refType} ${e.refId}`, e.user, e.reason ?? "—"]),
      summary: [...Object.entries(d.byType as Record<string, { movements: number; costPaise: number }>).map(([t, v]) => `${t}: ${v.movements} movements, cost ${rupees(v.costPaise)}`), ...(d.truncated ? ["Showing the first 2000 movements; narrow the dates to see the rest."] : [])],
    }),
  },
  {
    id: "discounts-cancellations", label: "Discounts and cancelled bills", perms: ["reports.business", "reports.finance", "audit.view"], params: "range", url: ({ from, to }) => `/reports/discounts-cancellations?from=${from}&to=${to}`,
    table: (d) => ({
      columns: ["Type", "Bill", "Time", "Amount", "Given / cancelled by", "Approval", "Reason"],
      rows: [
        ...d.discounts.map((x: { billNo: string; soldAt: string; discountPaise: number; seller: string; approvedBy: string | null; approvalId: string }) => ["Discount", x.billNo, x.soldAt.replace("T", " ").slice(0, 19), P(x.discountPaise), x.seller, `${x.approvedBy ?? "—"} (${x.approvalId})`, "—"]),
        ...d.cancellations.map((x: { billNo: string; voidedAt: string; totalPaise: number; cancelledBy: string; approvalId: string; reason: string }) => ["Cancelled", x.billNo, x.voidedAt.replace("T", " ").slice(0, 19), P(x.totalPaise), x.cancelledBy, x.approvalId, x.reason]),
      ],
      summary: [`${d.discounts.length} discounted bills, ${d.cancellations.length} cancelled bills`],
    }),
  },
  {
    id: "expenses", label: "Expenses by category", perms: ["reports.business", "reports.finance", "audit.view"], params: "range", url: ({ from, to }) => `/reports/expenses?from=${from}&to=${to}`,
    table: (d) => ({
      columns: ["Expense", "Time", "Category", "Description", "Amount", "Paid via", "Recorded by", "Approval"],
      rows: d.rows.map((e: { expNo: string; at: string; category: string; description: string; amountPaise: number; paidVia: string; recordedBy: string; approvalId: string | null }) => [e.expNo, e.at.replace("T", " ").slice(0, 19), e.category, e.description, P(e.amountPaise), e.paidVia, e.recordedBy, e.approvalId ?? "not needed"]),
      summary: [`Total ${rupees(d.totalPaise)}`, ...Object.entries(d.byCategory as Record<string, number>).map(([c, v]) => `${c}: ${rupees(v)}`), ...Object.entries(d.byPaidVia as Record<string, number>).map(([m, v]) => `Paid by ${m}: ${rupees(v)}`)],
    }),
  },
  {
    id: "wastage", label: "Wastage and free issues", perms: ["reports.business", "reports.finance", "reports.stock", "audit.view"], params: "range", url: ({ from, to }) => `/reports/wastage?from=${from}&to=${to}`,
    table: (d) => ({
      columns: ["Document", "Type", "Item", "Quantity", "Stock cost", "Reason", "Recipient", "Issued by", "Approval"],
      rows: d.rows.map((r: { docNo: string; movementType: string; product: string; qtyMilli: number; uom: string; costPaise: number; reasonCode: string | null; reason: string; recipient: string | null; issuedBy: string; approvalId: string | null }) => [r.docNo, r.movementType, r.product, fmtQty(r.qtyMilli, r.uom), P(r.costPaise), r.reasonCode ? `${r.reasonCode}: ${r.reason}` : r.reason, r.recipient ?? "—", r.issuedBy, r.approvalId ?? "not needed"]),
      summary: [`Total stock cost ${rupees(d.totalCostPaise)}`, ...Object.entries(d.byType as Record<string, { lines: number; costPaise: number }>).map(([t, v]) => `${t}: ${v.lines} lines, ${rupees(v.costPaise)}`)],
    }),
  },
  {
    id: "supplier-outstanding", label: "Supplier outstanding", perms: ["supplier.pay.execute", "reports.business", "reports.finance", "audit.view"], params: "none", url: () => "/reports/supplier-outstanding",
    table: (d) => ({
      columns: ["Supplier", "Delivered / invoiced", "Paid", "Still to pay", "Last payment"],
      rows: d.rows.map((x: { supplier: string; duePaise: number; paidPaise: number; outstandingPaise: number; lastPaidAt: string | null }) => [x.supplier, P(x.duePaise), P(x.paidPaise), P(x.outstandingPaise), x.lastPaidAt ? x.lastPaidAt.slice(0, 10) : "—"]),
      summary: [`Total still to pay ${rupees(d.totalOutstandingPaise)}`, "Owed = invoice total where an invoice is recorded, otherwise the accepted delivery cost; less every cash and GPay payment."],
    }),
  },
  {
    id: "partner-accounts", label: "Owners' accounts and reserve", perms: ["capital.record", "capital.approve", "reports.finance", "audit.view"], params: "none", url: () => "/reports/partner-accounts",
    table: (d) => ({
      columns: ["Owner", "Capital put in", "Loans put in", "Loans repaid", "Loan still owed", "Withdrawn", "Profit received"],
      rows: d.partners.map((p: { partner: string; capitalInPaise: number; loanInPaise: number; loanRepaidPaise: number; loanOutstandingPaise: number; drawingsPaise: number; distributionsPaise: number }) => [p.partner, P(p.capitalInPaise), P(p.loanInPaise), P(p.loanRepaidPaise), P(p.loanOutstandingPaise), P(p.drawingsPaise), P(p.distributionsPaise)]),
      summary: [`Reserve held ${rupees(d.reserveBalancePaise)}`, "Every entry was approved by another owner; profit distribution and reserve moves by all three."],
    }),
  },
  {
    id: "user-activity", label: "Activity by person", perms: ["reports.business", "audit.view"], params: "range", url: ({ from, to }) => `/reports/user-activity?from=${from}&to=${to}`,
    table: (d) => ({
      columns: ["Person", "Login", "Bills", "Net sales", "Discounts given", "Bills cancelled", "Free-issue docs", "Write-off docs", "Stock out cost", "Counts", "Expenses", "Expense total", "Deliveries", "Orders", "Approvals asked", "Approved", "Rejected", "Shifts opened", "Shifts closed", "Sign-ins", "Failed sign-ins", "Recorded actions"],
      rows: d.users.map((u: Record<string, number | string>) => [u.fullName as string, u.username as string, u.bills as number, P(u.netSalesPaise as number), P(u.discountsGivenPaise as number), u.billsCancelled as number, u.freeIssueDocs as number, u.writeOffDocs as number, P(u.stockOutCostPaise as number), u.countsRecorded as number, u.expensesRecorded as number, P(u.expensesPaise as number), u.deliveriesReceived as number, u.ordersCreated as number, u.approvalsRequested as number, u.approvalsGiven as number, u.approvalsRejected as number, u.shiftsOpened as number, u.shiftsClosed as number, u.logins as number, u.failedLogins as number, u.auditActions as number]),
      summary: ["One row per personal login. Pick a person below to see every action they recorded."],
    }),
  },
];

const show = (c: Cell) => (typeof c === "object" ? rupees(c.paise) : String(c));
const csvCell = (c: Cell) => `"${(typeof c === "object" ? (c.paise / 100).toFixed(2) : String(c)).replaceAll('"', '""')}"`;
export interface ReportMeta { title: string; period: string; generatedAt: string; generatedBy: string }
const metaLines = (m: ReportMeta): Cell[][] => [["Report", m.title], ["Period", m.period], ["Generated", m.generatedAt], ["Generated by", m.generatedBy]];
export const toCsv = (t: Table, m?: ReportMeta) => [...(m ? [...metaLines(m), []] : []), t.columns as Cell[], ...t.rows].map((r) => r.map((c) => csvCell(c)).join(",")).join("\r\n");

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** Excel workbook (SpreadsheetML): money is a real number in rupees, everything else text; report details sit above the table. */
export function toExcelXml(t: Table, m: ReportMeta): string {
  const cell = (c: Cell) => (typeof c === "number" ? `<Cell><Data ss:Type="Number">${c}</Data></Cell>` : typeof c === "object" ? `<Cell ss:StyleID="m"><Data ss:Type="Number">${(c.paise / 100).toFixed(2)}</Data></Cell>` : `<Cell><Data ss:Type="String">${xml(String(c))}</Data></Cell>`);
  const row = (cs: Cell[]) => `<Row>${cs.map(cell).join("")}</Row>`;
  const rows = [...metaLines(m).map(row), "<Row/>", row(t.columns), ...t.rows.map(row), ...(t.summary && t.summary.length ? ["<Row/>", ...t.summary.map((s) => row([s]))] : [])];
  return `<?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Styles><Style ss:ID="m"><NumberFormat ss:Format="#,##0.00"/></Style></Styles><Worksheet ss:Name="Report"><Table>${rows.join("")}</Table></Worksheet></Workbook>`;
}

interface Trail { seq: number; ts: string; action: string; entityType: string; entityId: string; reason: string | null }
interface PersonRow { userId: string; fullName: string }

function PersonTrail({ from, to }: { from: string; to: string }) {
  const people = useFetch<{ users: PersonRow[] }>(`/reports/user-activity?from=${from}&to=${to}`);
  const [uid, setUid] = useState("");
  const trail = useFetch<Trail[]>(uid ? `/reports/user-activity/${uid}?from=${from}&to=${to}` : null);
  return (
    <div className="card" style={{ marginTop: 14 }}>
      <h2>Everything one person recorded</h2>
      <Field label="Person">
        <select value={uid} onChange={(e) => setUid(e.target.value)}><option value="">Choose…</option>{people.data?.users.map((u) => <option key={u.userId} value={u.userId}>{u.fullName}</option>)}</select>
      </Field>
      <Loading error={trail.error} loading={false} />
      {trail.data && (trail.data.length === 0 ? <p className="sub">No recorded actions in this period.</p> : (
        <div className="scroll"><table>
          <thead><tr><th>#</th><th>When</th><th>Action</th><th>Record</th><th>Reason</th></tr></thead>
          <tbody>{trail.data.map((t) => <tr key={t.seq}><td>{t.seq}</td><td>{when(t.ts)}</td><td>{t.action}</td><td className="sub">{t.entityType} {t.entityId.slice(0, 8)}</td><td>{t.reason ?? ""}</td></tr>)}</tbody>
        </table></div>
      ))}
    </div>
  );
}

export default function Reports() {
  const { can, me } = useAuth();
  const allowed = REPORTS.filter((r) => can(...r.perms));
  const [id, setId] = useState(allowed[0]?.id ?? "");
  const today = businessDayNow();
  const [date, setDate] = useState(today);
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const def = allowed.find((r) => r.id === id) ?? allowed[0];
  useEffect(() => { if (def && def.id !== id) setId(def.id); }, [def, id]);
  const { data, error, loading } = useFetch<unknown>(def && from <= to ? def.url({ date, from, to }) : null);
  const table = useMemo(() => (def && data ? def.table(data) : null), [def, data]);

  const period = def?.params === "range" ? `${from} to ${to}` : def?.params === "date" ? date : "as at generation time";
  const meta = (): ReportMeta => ({ title: def?.label ?? "", period, generatedAt: new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) + " IST", generatedBy: me?.fullName ?? "" });
  function download(kind: "csv" | "xls") {
    if (!table || !def) return;
    const body = kind === "csv" ? "﻿" + toCsv(table, meta()) : toExcelXml(table, meta());
    const blob = new Blob([body], { type: kind === "csv" ? "text/csv;charset=utf-8" : "application/vnd.ms-excel" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${def.id}-${def.params === "range" ? `${from}_${to}` : def.params === "date" ? date : "now"}.${kind}`;
    a.click();
    URL.revokeObjectURL(a.href);
  }
  return (
    <>
      <PageHeader title="Reports" sub="Every figure is read from the same ledgers; nothing is typed in">
        <button type="button" onClick={() => download("csv")} disabled={!table}>Download CSV</button>
        <button type="button" onClick={() => download("xls")} disabled={!table}>Download Excel</button>
        <button type="button" onClick={() => window.print()} disabled={!table}>Print / Save as PDF</button>
      </PageHeader>
      <div className="card">
        <div className="row">
          <Field label="Report">
            <select value={def?.id ?? ""} onChange={(e) => setId(e.target.value)}>{allowed.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}</select>
          </Field>
          {def?.params === "date" && <Field label="Business day"><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>}
          {def?.params === "range" && (
            <>
              <Field label="From"><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
              <Field label="To"><input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
            </>
          )}
        </div>
        {def?.params === "range" && from > to && <p className="chip bad" role="alert"><span aria-hidden="true">⚠</span> “From” must not be after “To”</p>}
      </div>
      <div className="card" style={{ marginTop: 14 }}>
        <h2>{def?.label}</h2>
        <p className="print-only sub">Period: {period} · Generated {meta().generatedAt} by {meta().generatedBy}</p>
        <Loading error={error} loading={loading} />
        {table && (
          <>
            {table.summary && table.summary.length > 0 && <p className="sub">{table.summary.join(" · ")}</p>}
            {table.rows.length === 0 ? <p className="sub">Nothing to show for this selection.</p> : (
              <div className="scroll">
                <table>
                  <thead><tr>{table.columns.map((c, i) => <th key={c} className={typeof table.rows[0]?.[i] === "number" || typeof table.rows[0]?.[i] === "object" ? "n" : undefined}>{c}</th>)}</tr></thead>
                  <tbody>{table.rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className={typeof c === "number" || typeof c === "object" ? "n" : undefined}>{show(c)}</td>)}</tr>)}</tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>
      {def?.id === "user-activity" && from <= to && <PersonTrail from={from} to={to} />}
      <p className="sub" style={{ marginTop: 12 }}>Fifteen reports are available here. The remaining mandatory reports (PDF as a separate file and offline POS) are not built yet.</p>
    </>
  );
}
