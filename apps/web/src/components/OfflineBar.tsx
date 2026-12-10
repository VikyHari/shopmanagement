import { useCallback, useEffect, useState } from "react";
import { type QueuedSale, dismissConflict, loadQueue, syncQueue } from "../offlineQueue";
import { rupees } from "../format";

/** Always visible when sales are waiting: what is pending, what the server refused, and a Sync now button. Syncs by itself when the connection returns. */
export function OfflineBar({ userId }: { userId: string }) {
  const [queue, setQueue] = useState<QueuedSale[]>(() => loadQueue().filter((x) => x.userId === userId));
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(() => setQueue(loadQueue().filter((x) => x.userId === userId)), [userId]);
  const sync = useCallback(async () => {
    setBusy(true);
    try {
      const r = await syncQueue(userId);
      setNote(r.offline ? "Still offline. Your sales are safe on this device." : r.synced + r.conflicts + r.retry > 0 ? `${r.synced} sent, ${r.conflicts} need an owner, ${r.retry} waiting for you to fix something.` : null);
    } catch (e) { setNote(e instanceof Error ? e.message : String(e)); }
    refresh(); setBusy(false);
  }, [userId, refresh]);
  useEffect(() => {
    const t = setInterval(() => { refresh(); if (loadQueue().some((x) => x.userId === userId && (x.status === "pending" || x.status === "retry"))) void sync(); }, 20000);
    const on = () => void sync();
    window.addEventListener("online", on); window.addEventListener("cipl-queue-changed", refresh);
    return () => { clearInterval(t); window.removeEventListener("online", on); window.removeEventListener("cipl-queue-changed", refresh); };
  }, [sync, refresh, userId]);
  if (queue.length === 0) return null;
  const waiting = queue.filter((x) => x.status !== "conflict");
  const conflicts = queue.filter((x) => x.status === "conflict");
  return (
    <div className="card sec" role="status" aria-label="Offline sales">
      {waiting.length > 0 && <>
        <h2><span className="chip warn"><span aria-hidden="true">⏳</span> {waiting.length} sale(s) not yet sent</span></h2>
        <p className="sub">These bills are saved on this device but are NOT final bills yet. Keep the device and the paper copies until they are sent.</p>
        {waiting.map((x) => <p key={x.clientSaleId}><b>{x.localNo}</b> · {rupees(x.expectedPayablePaise)} · {x.lines.map((l) => l.name).join(", ")}{x.message ? <span className="sub"> · {x.message}</span> : null}</p>)}
        <button type="button" disabled={busy} onClick={() => void sync()}>{busy ? "Sending…" : "Sync now"}</button>
      </>}
      {conflicts.length > 0 && <div role="alert">
        <h2><span className="chip bad"><span aria-hidden="true">✕</span> {conflicts.length} sale(s) the server could not take</span></h2>
        <p className="sub">The goods were already sold. An owner must check the paper bill and settle each one. Do not ring it again.</p>
        {conflicts.map((x) => <p key={x.clientSaleId}><b>{x.localNo}</b> · {rupees(x.expectedPayablePaise)} · {x.message} <button type="button" onClick={() => { dismissConflict(x.clientSaleId); refresh(); }}>Hide from this list</button></p>)}
      </div>}
      {note && <p className="sub">{note}</p>}
    </div>
  );
}
