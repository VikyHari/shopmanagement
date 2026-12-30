import { useState } from "react";
import { api, useFetch } from "../api";
import { rupees } from "../format";
import { Field, Loading, Notice, errText } from "./ui";

interface Bill { id: string; billNo: string; payablePaise: number }
interface Detail { payments: { method: string; amount_paise: number }[] }

/**
 * Cancel a paid bill in one step (D-043): a reason, then cancel. The bill is kept, marked cancelled against the person who did it,
 * and the money to give back is shown.
 */
export function CancelBill({ bill, dayOpen, onCancelled, onClose }: { bill: Bill; dayOpen: boolean; onCancelled: (message: string) => void; onClose: () => void }) {
  const detail = useFetch<Detail>(`/sales/${bill.id}`);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const cash = (detail.data?.payments ?? []).filter((p) => p.method === "cash").reduce((a, p) => a + p.amount_paise, 0);
  const other = (detail.data?.payments ?? []).filter((p) => p.method !== "cash");
  const giveBack = [
    ...(cash > 0 ? [`${rupees(cash)} in cash from the drawer`] : []),
    ...other.map((p) => `${rupees(p.amount_paise)} by ${p.method.toUpperCase()} (send it yourself; this app does not move money)`),
  ].join(" and ");
  // the closed figures of a day are frozen, so cash handed back afterwards is in no record: say so
  const afterClose = cash > 0 && !dayOpen;

  async function cancel() {
    setBusy(true); setError(null);
    try {
      await api("POST", `/sales/${bill.id}/void`, { reason: reason.trim() });
      onCancelled(`Bill ${bill.billNo} is cancelled. ${giveBack ? `Give back ${giveBack}. ` : ""}Then record what happened to the food on the Inventory screen.`);
    } catch (e) { setError(errText(e)); } finally { setBusy(false); }
  }

  return (
    <div className="cancelbill" role="group" aria-label={`Cancel bill ${bill.billNo}`}>
      <h3>Cancel bill {bill.billNo} · {rupees(bill.payablePaise)}</h3>
      <Loading error={detail.error} loading={detail.loading} />
      {error && <Notice onClose={() => setError(null)} kind="bad">{error}</Notice>}
      {afterClose && <Notice kind="warn">The day is not open, so this cash will not show in any day's cash figures. Write it down and tell the other owners.</Notice>}
      {giveBack && <p>To give back: {giveBack}.</p>}
      <Field label="Why is it being cancelled?"><input value={reason} maxLength={120} onChange={(e) => setReason(e.target.value)} placeholder="e.g. wrong item rung up" /></Field>
      <button type="button" className="btn-p" disabled={busy || !detail.data || reason.trim().length < 3} onClick={() => void cancel()}>Cancel this bill</button>
      <button type="button" onClick={onClose}>Close</button>
    </div>
  );
}
