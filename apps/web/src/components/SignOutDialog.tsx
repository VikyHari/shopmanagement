import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { api } from "../api";
import { useAuth } from "../auth";
import { useDay } from "../day";
import { rupees } from "../format";
import { errText } from "./ui";

interface PosSess { current: { id: string; userName: string } | null; mine: boolean }
interface Summary { bills: number; netPaise: number }

/**
 * "Before you sign out": what is still open for the person leaving, in the order to do it. Signing out is never blocked,
 * because a person must always be able to leave; but nobody leaves the till or the day half-done without being shown it.
 */
export function SignOutDialog({ onClose }: { onClose: () => void }) {
  const { signOut, can } = useAuth();
  const { day, reload } = useDay();
  const [pos, setPos] = useState<PosSess | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (can("pos.sell")) api<PosSess>("GET", "/pos/session").then(setPos, () => setPos(null)); }, [can]);

  const endPos = async () => {
    try { const r = await api<{ summary: Summary | null }>("POST", "/pos/session/end", {}); setSummary(r.summary); setPos({ current: null, mine: false }); await reload(); }
    catch (e) { setErr(errText(e)); }
  };
  const onTill = !!pos?.mine;
  const tasks: { key: string; text: string; done: boolean }[] = [];
  if (can("pos.sell")) tasks.push({ key: "pos", text: "Sign out of the POS so the next person can sign in", done: !onTill });
  if (day && (day.phase === "trading") && day.youAreOperator) tasks.push({ key: "reg", text: "The register is still open. It stays open for the next person. To end the day instead, use End of day.", done: false });
  if (day && day.phase === "closing") tasks.push({ key: "eod", text: `The day is not finished: ${day.next.why}`, done: false });
  const open = tasks.filter((t) => !t.done);

  return createPortal(
    <div className="modal" role="dialog" aria-modal="true" aria-labelledby="so-title">
      <div className="card modal-card">
        <h2 id="so-title">Before you sign out</h2>
        {tasks.length === 0 && <p className="sub">Nothing is waiting for you.</p>}
        <ul className="plain">
          {tasks.map((t) => <li key={t.key}><span className={`chip ${t.done ? "ok" : "warn"}`}><span aria-hidden="true">{t.done ? "✓" : "⏳"}</span> {t.done ? "Done" : "To do"}</span> {t.text}</li>)}
        </ul>
        {onTill && <p><button type="button" className="btn-p" onClick={() => void endPos()}>Sign out of the POS</button></p>}
        {summary && <p className="sub">Your POS session: {summary.bills} bill(s), net {rupees(summary.netPaise)}.</p>}
        {day && day.phase === "trading" && day.youAreOperator && <p><Link to="/end-of-day" onClick={onClose}>Go to End of day</Link></p>}
        {err && <p role="alert" className="chip bad"><span aria-hidden="true">⚠</span> {err}</p>}
        <div className="row">
          <button type="button" onClick={onClose}>Stay signed in</button>
          <button type="button" className={open.length === 0 ? "btn-p" : undefined} onClick={() => void signOut()}>{open.length === 0 ? "Sign out" : "Sign out anyway"}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
