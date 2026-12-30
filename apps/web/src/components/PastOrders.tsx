import { useState } from "react";
import { useFetch } from "../api";
import { rupees } from "../format";
import PrintSheet from "./PrintSheet";
import { Field, Loading } from "./ui";

interface Past { id: string; at: string; billNo: string | null; orderNo: string | null; where: string; by: string | null; totalPaise: number; status: string; reason: string | null; payments: { method: string; amountPaise: number; reference: string | null }[]; lines: { name: string; qty: number; totalPaise: number }[] }
const day = (back: number) => new Date(Date.now() + 90 * 60_000 - back * 86_400_000).toISOString().slice(0, 10); // business day: IST, turning over at 04:00
const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
const how = (p: Past) => p.payments.map((x) => `${x.method === "upi" ? "UPI" : x.method} ${rupees(x.amountPaise)}${x.reference ? ` (${x.reference})` : ""}`).join(", ") || "—";

/** Orders that are finished: paid bills, cancelled bills, and orders rejected or cancelled before payment. */
export default function PastOrders() {
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState(day(6)), [to, setTo] = useState(day(0));
  const { data, error, loading } = useFetch<Past[]>(open ? `/orders/history?from=${from}&to=${to}` : null);
  if (!open) return <div className="card"><h2>Past orders</h2><p className="sub">Every paid and cancelled order, with its items and how it was paid.</p><button type="button" onClick={() => setOpen(true)}>Show past orders</button></div>;
  const paid = data?.filter((p) => p.status === "paid") ?? [];
  return (
    <PrintSheet title="Past orders" onClose={() => setOpen(false)}>
      <div className="row">
        <Field label="From"><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="To"><input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
      </div>
      <Loading error={error} loading={loading && !data} />
      {data && <p><b>{paid.length}</b> paid · <b>{rupees(paid.reduce((a, p) => a + p.totalPaise, 0))}</b></p>}
      {data && data.length === 0 && <p className="sub">No orders in these days.</p>}
      {data && data.length > 0 && (
        <div className="scroll"><table>
          <thead><tr><th>When</th><th>Bill / order</th><th>Where</th><th>Items</th><th>Paid by</th><th className="n">Total</th><th>Status</th></tr></thead>
          <tbody>{data.map((p) => (
            <tr key={p.id}>
              <td>{when(p.at)}</td>
              <td>{p.billNo ?? "No bill"}{p.orderNo && <div className="sub">{p.orderNo}</div>}</td>
              <td>{p.where}{p.by && <div className="sub">{p.by}</div>}</td>
              <td>{p.lines.map((l) => `${l.qty} × ${l.name}`).join(", ")}</td>
              <td>{how(p)}</td>
              <td className="n">{rupees(p.totalPaise)}</td>
              <td><span className={`chip ${p.status === "paid" ? "ok" : "bad"}`}>{p.status}</span>{p.reason && <div className="sub">{p.reason}</div>}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
    </PrintSheet>
  );
}
