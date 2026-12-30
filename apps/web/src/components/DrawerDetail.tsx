import { useFetch } from "../api";
import { rupees } from "../format";
import PrintSheet from "./PrintSheet";
import { Loading, Modal } from "./ui";

interface Detail {
  shiftNo: string; status: string; openedBy: string; closedBy: string | null; verifiedBy: string | null; openingFloatPaise: number; cashSalesPaise: number; cashInPaise: number; cashOutPaise: number;
  cashExpensesPaise: number; cashSupplierPaymentsPaise: number; cashPartnerInPaise: number; cashPartnerOutPaise: number; upiSalesPaise: number; cardSalesPaise: number;
  expectedCashPaise: number; countedCashPaise: number | null; variancePaise: number | null; varianceReason: string | null;
  entries: { at: string; what: string; detail: string; amountPaise: number }[];
}
const time = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });

/** How the expected cash was worked out, what was counted, and every entry behind it. */
export default function DrawerDetail({ shiftId, onClose }: { shiftId: string; onClose: () => void }) {
  const { data: d, error, loading } = useFetch<Detail>(`/shifts/${shiftId}/detail`);
  if (!d) return <Modal title="Opening…" onClose={onClose} footer={<button type="button" onClick={onClose}>Close</button>}><Loading error={error} loading={loading} /></Modal>;
  const sums: [string, number][] = [
    ["Cash put in the drawer at opening", d.openingFloatPaise], ["+ Cash sales", d.cashSalesPaise], ["+ Cash added later", d.cashInPaise], ["+ Owner money put in", d.cashPartnerInPaise],
    ["− Taken to bank", d.cashOutPaise], ["− Cash expenses", d.cashExpensesPaise], ["− Suppliers paid in cash", d.cashSupplierPaymentsPaise], ["− Owner money taken out", d.cashPartnerOutPaise],
  ];
  const v = d.variancePaise;
  return (
    <PrintSheet title={`Cash drawer ${d.shiftNo}`} onClose={onClose}>
      <p className="sub">Opened by {d.openedBy}{d.closedBy ? ` · closed by ${d.closedBy}` : " · still open"}{d.verifiedBy ? ` · verified by ${d.verifiedBy}` : ""}</p>
      <table><tbody>
        {sums.filter(([, n], i) => i < 2 || n !== 0).map(([label, n]) => <tr key={label}><td>{label}</td><td className="n">{rupees(n)}</td></tr>)}
        <tr><td><b>Should be in the drawer</b></td><td className="n"><b>{rupees(d.expectedCashPaise)}</b></td></tr>
        <tr><td><b>Counted</b></td><td className="n"><b>{d.countedCashPaise === null ? "Not counted yet" : rupees(d.countedCashPaise)}</b></td></tr>
        {v !== null && <tr><td><b>Difference</b></td><td className="n"><b className={v === 0 ? "ok" : "bad"}>{v === 0 ? "Matches" : `${v < 0 ? "Short by" : "Extra"} ${rupees(Math.abs(v))}`}</b></td></tr>}
      </tbody></table>
      {d.varianceReason && <p><b>Reason given:</b> {d.varianceReason}</p>}
      {v !== null && v !== 0 && <p className="sub">{v < 0 ? "Less" : "More"} cash was counted than the records below explain. Check for a sale or expense that was not entered, wrong change given, or a miscount.</p>}
      <p className="sub">Not in the drawer: UPI {rupees(d.upiSalesPaise)} · card {rupees(d.cardSalesPaise)}</p>
      <h2>Every cash entry</h2>
      {d.entries.length === 0 ? <p className="sub">No cash went in or out after opening.</p> : (
        <div className="scroll"><table>
          <thead><tr><th>Time</th><th>What</th><th>Detail</th><th className="n">Amount</th></tr></thead>
          <tbody>{d.entries.map((e, i) => <tr key={i}><td>{time(e.at)}</td><td>{e.what}</td><td>{e.detail}</td><td className="n">{rupees(e.amountPaise)}</td></tr>)}</tbody>
        </table></div>
      )}
    </PrintSheet>
  );
}
