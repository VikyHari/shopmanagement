import { fmtQty, useFetch } from "../api";
import { rupees } from "../format";
import PrintSheet from "./PrintSheet";
import { Loading, Modal } from "./ui";

interface Doc {
  poNo: string; createdAt: string; createdBy: string; supplier: string; note: string | null;
  events: { status: string; at: string; by: string }[];
  lines: { name: string; baseUom: string; orderedMilli: number; expectedCostPaise: number; receivedMilli: number; rejectedMilli: number; acceptedCostPaise: number }[];
  deliveries: { grnNo: string; deliveryRef: string; receivedAt: string; receivedBy: string }[];
  invoices: { invoiceNo: string; invoiceDate: string; totalPaise: number; grnNo: string }[];
  payments: { payNo: string; paidAt: string; amountPaise: number; method: string; reference: string | null; invoiceNo: string | null; paidBy: string }[];
}
const date = (iso: string) => new Date(iso).toLocaleDateString("en-IN");
const sum = <T,>(rows: T[], of: (r: T) => number) => rows.reduce((a, r) => a + of(r), 0);

/** What was ordered, what arrived, what the supplier invoiced and how they were paid. */
export default function PoDocument({ id, onClose }: { id: string; onClose: () => void }) {
  const { data: d, error, loading } = useFetch<Doc>(`/purchase-orders/${id}/document`);
  if (!d) return <Modal title="Opening…" onClose={onClose} footer={<button type="button" onClick={onClose}>Close</button>}><Loading error={error} loading={loading} /></Modal>;
  const approved = d.events.find((e) => e.status === "approved");
  return (
    <PrintSheet title={`Purchase order ${d.poNo}`} onClose={onClose}>
      <p><b>Supplier:</b> {d.supplier}<br /><b>Raised:</b> {date(d.createdAt)} by {d.createdBy}<br /><b>Approved:</b> {approved ? `${date(approved.at)} by ${approved.by}` : "not yet"}{d.note ? <><br /><b>Note:</b> {d.note}</> : null}</p>
      <h2>Items</h2>
      <div className="scroll"><table>
        <thead><tr><th>Item</th><th className="n">Ordered</th><th className="n">Expected cost</th><th className="n">Received</th><th className="n">Rejected</th><th className="n">Accepted cost</th></tr></thead>
        <tbody>{d.lines.map((l, i) => <tr key={i}><td>{l.name}</td><td className="n">{fmtQty(l.orderedMilli, l.baseUom)}</td><td className="n">{rupees(l.expectedCostPaise)}</td><td className="n">{fmtQty(l.receivedMilli, l.baseUom)}</td><td className="n">{fmtQty(l.rejectedMilli, l.baseUom)}</td><td className="n">{rupees(l.acceptedCostPaise)}</td></tr>)}</tbody>
        <tfoot><tr><td>Total</td><td /><td className="n">{rupees(sum(d.lines, (l) => l.expectedCostPaise))}</td><td /><td /><td className="n">{rupees(sum(d.lines, (l) => l.acceptedCostPaise))}</td></tr></tfoot>
      </table></div>
      <h2>Deliveries</h2>
      {d.deliveries.length === 0 ? <p className="sub">Nothing received yet.</p> : <ul>{d.deliveries.map((g) => <li key={g.grnNo}>{g.grnNo} · supplier's ref {g.deliveryRef} · {date(g.receivedAt)} · received by {g.receivedBy}</li>)}</ul>}
      <h2>Supplier invoices</h2>
      {d.invoices.length === 0 ? <p className="sub">No invoice recorded for this order.</p> : <ul>{d.invoices.map((i) => <li key={i.invoiceNo}>Invoice {i.invoiceNo} dated {date(i.invoiceDate)} · {rupees(i.totalPaise)} · for {i.grnNo}</li>)}</ul>}
      <h2>Payments to {d.supplier}</h2>
      <p className="sub">Payments are recorded against the supplier, so this list can include money paid for other orders.</p>
      {d.payments.length === 0 ? <p className="sub">Nothing paid yet.</p> : (
        <div className="scroll"><table>
          <thead><tr><th>Payment</th><th>Date</th><th>How</th><th>Reference</th><th>Paid by</th><th className="n">Amount</th></tr></thead>
          <tbody>{d.payments.map((p) => <tr key={p.payNo}><td>{p.payNo}{p.invoiceNo ? ` (invoice ${p.invoiceNo})` : ""}</td><td>{date(p.paidAt)}</td><td>{p.method === "gpay" ? "GPay" : "Cash"}</td><td>{p.reference ?? "—"}</td><td>{p.paidBy}</td><td className="n">{rupees(p.amountPaise)}</td></tr>)}</tbody>
        </table></div>
      )}
    </PrintSheet>
  );
}
