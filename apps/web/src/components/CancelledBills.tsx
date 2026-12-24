import { useFetch } from "../api";
import { rupees } from "../format";
import { businessDayNow } from "../pages/Finance";
import { Card, Tbl } from "./Tbl";
import { Loading } from "./ui";

interface Row { billNo: string; payablePaise: number; reason: string; soldAt: string; voidedAt: string; cancelledBy: string }
const when = (iso: string) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));

/** For the owners: every bill cancelled in the last 30 days, with why, when and who. Cancelling needs no approval (D-043), so this is the check. */
export function CancelledBills() {
  const to = businessDayNow();
  const from = new Date(Date.parse(`${to}T00:00:00Z`) - 29 * 86_400_000).toISOString().slice(0, 10);
  const { data, error, loading } = useFetch<{ cancellations: Row[] }>(`/reports/discounts-cancellations?from=${from}&to=${to}`, 30000);
  return (
    <Card title="Cancelled bills (last 30 days)">
      <Loading error={error} loading={loading} />
      {data && <Tbl head={["Bill", "Amount", "Why it was cancelled", "Cancelled on", "Cancelled by"]} num={[1]} empty="No bill has been cancelled."
        rows={[...(data.cancellations ?? [])].reverse().map((c) => [c.billNo, rupees(c.payablePaise), c.reason, when(c.voidedAt), c.cancelledBy])} />}
    </Card>
  );
}
