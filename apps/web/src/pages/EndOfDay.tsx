import { useState } from "react";
import { Link } from "react-router-dom";
import { ApiError, UNITS, type BaseUom, api, fmtQty, parseRupees, useFetch } from "../api";
import { useAuth } from "../auth";
import type { Safety } from "../components/SafetyPanel";
import { Field, Loading, Notice, PageHeader, errText } from "../components/ui";
import DrawerDetail from "../components/DrawerDetail";
import { useDay, useFrontline } from "../day";
import { rupees } from "../format";

interface Prod { id: string; name: string; base_uom: string; product_line: string; active: number; storage_type: string | null }
interface Shift { open?: boolean; shiftNo?: string; shiftId?: string; openingFloatPaise?: number }
interface Day { sales: { billCount: number; netPaise: number; voidedCount: number; voidedPaise: number } }
interface CountResult { systemQtyMilli: number; varianceMilli: number }
interface Done { name: string; uom: string; r: CountResult }

type Flash = { kind: "ok" | "bad" | "warn"; text: string } | null;

/** "12", "0.5", "0" -> milli-units of the base unit; blank or nonsense -> null. */
const toMilli = (text: string, uom: string): number | null => {
  const t = text.trim();
  const n = Number(t);
  return t !== "" && Number.isFinite(n) && n >= 0 ? Math.round(n * (UNITS[uom as BaseUom]?.factor ?? 1000)) : null;
};
const unitLabel = (uom: string) => UNITS[uom as BaseUom]?.label ?? uom;

/**
 * End of day in one place, in the order a closer works: 1) the closing checklist, 2) what is still on the shelf,
 * 3) count the cash and close the register. Nothing here is a new kind of record: ticks go to the safety checklist, counts go
 * to the normal stock count (so differences follow the same explain -> approve route), and the register is closed on Finance.
 */
export default function EndOfDay() {
  const { can } = useAuth();
  const [flash, setFlash] = useState<Flash>(null);
  const { day: stage, reload: reloadDay } = useDay();
  const safety = useFetch<Safety>("/safety/today", 20000);
  const shift = useFetch<Shift>(can("cash.close", "cash.verify", "reports.business", "pos.sell") ? "/shifts/current" : null, 20000);
  const day = useFetch<Day>(can("reports.business") ? "/dashboard" : null, 30000);

  const closing = (safety.data?.items ?? []).filter((i) => i.section === "closing");
  const closingDone = closing.filter((i) => i.state === "done").length;
  const tick = async (key: string) => {
    try { await api("POST", "/safety/checklist", { itemKey: key, result: "pass" }); setFlash({ kind: "ok", text: "Ticked." }); await safety.reload(); }
    catch (e) { setFlash({ kind: "bad", text: errText(e) }); }
  };
  const registerOpen = !!shift.data && shift.data.open !== false;

  return (
    <>
      <PageHeader title="End of day" sub="Work down the three steps, then you are done for the night" />
      {flash && <Notice onClose={() => setFlash(null)} kind={flash.kind}>{flash.text}</Notice>}

      {day.data && (
        <div className="card">
          <h2>Today so far</h2>
          <p className="sub">{day.data.sales.billCount} bills · net sales {rupees(day.data.sales.netPaise)} · {day.data.sales.voidedCount} cancelled ({rupees(day.data.sales.voidedPaise)})</p>
        </div>
      )}

      <div className="card">
        <h2>Step 1. Closing checklist {closing.length > 0 && <span className={`chip ${closingDone === closing.length ? "ok" : "warn"}`}><span aria-hidden="true">{closingDone === closing.length ? "✓" : "⏳"}</span> {closingDone} of {closing.length} done</span>}</h2>
        <Loading error={safety.error} loading={safety.loading} />
        {closing.length === 0 && !safety.loading && !safety.error && <p className="sub">No closing checks are set up.</p>}
        <table>
          <tbody>
            {closing.map((i) => (
              <tr key={i.key}>
                <td>{i.label}{i.critical && <div className="sub">Important: a failure here stops food sales</div>}</td>
                <td>
                  {i.state === "done" && <span className="chip ok"><span aria-hidden="true">✓</span> Done{i.doneBy ? ` by ${i.doneBy}` : ""}</span>}
                  {i.state === "failed" && <span className="chip bad"><span aria-hidden="true">⚠</span> Failed <Link to="/safety-check">fix it</Link></span>}
                  {i.state === "todo" && !can("pos.sell", "stock.count", "cash.close") && <span className="chip warn"><span aria-hidden="true">⏳</span> Waiting for the cashier</span>}
                  {i.state === "todo" && can("pos.sell", "stock.count", "cash.close") && <button type="button" aria-label={`Done: ${i.label}`} onClick={() => void tick(i.key)}>Done</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="sub">If something is not right, record it as a failure on the <Link to="/safety-check">Safety check</Link> screen with what you did about it.</p>
      </div>

      {can("stock.count") && <ShelfCheck setFlash={setFlash} />}

      <div className="card">
        <h2>Step 3. Count the cash and close the register</h2>
        <Loading error={shift.error} loading={shift.loading} />
        {shift.data && !registerOpen && <p className="sub"><span className="chip ok"><span aria-hidden="true">✓</span> No register is open</span> Nothing left to close.</p>}
        {registerOpen && shift.data && stage?.previousDayOpen && <Notice kind="warn">This register is from {stage.previousDayOpen}, an earlier day that was never closed. Count and close it first.</Notice>}
        {registerOpen && shift.data && can("cash.close") && (
          <CloseRegister shift={shift.data} onDone={async (m) => { setFlash(m); await Promise.all([shift.reload(), reloadDay()]); }} />
        )}
        {registerOpen && !can("cash.close") && <p className="sub">The cashier counts the drawer and closes the register. You can see the result here, and verify the day on Finance afterwards.</p>}
        <p className="sub">Before you lock up: waste and staff meals noted, gas and power off, doors locked. A second owner verifies the day afterwards.</p>
      </div>
    </>
  );
}

/** "Is it there or not?" The count is blind: the system quantity is shown only after the count is saved. */
function ShelfCheck({ setFlash }: { setFlash: (f: Flash) => void }) {
  const frontline = useFrontline();
  const prods = useFetch<Prod[]>("/products");
  const [q, setQ] = useState("");
  const [showPrepared, setShowPrepared] = useState(false);
  const [vals, setVals] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ session: string; rows: Done[]; failed: string[] } | null>(null);

  const list = (prods.data ?? []).filter((p) => p.active === 1 && (showPrepared || p.product_line !== "prepared") && p.name.toLowerCase().includes(q.trim().toLowerCase()));
  const entered = (prods.data ?? []).filter((p) => toMilli(vals[p.id] ?? "", p.base_uom) !== null);
  const bad = Object.entries(vals).filter(([, v]) => v.trim() !== "" && toMilli(v, "pcs") === null).length;

  const submit = async () => {
    setBusy(true);
    const rows: Done[] = [], failed: string[] = [];
    try {
      const s = await api<{ id: string; sessionNo: string }>("POST", "/counts", { note: "End of day shelf check" });
      for (const p of entered) {
        try {
          const r = await api<CountResult>("POST", `/counts/${s.id}/lines`, { productId: p.id, countedQtyMilli: toMilli(vals[p.id]!, p.base_uom) });
          rows.push({ name: p.name, uom: p.base_uom, r });
        } catch (e) { failed.push(`${p.name}: ${errText(e)}`); }
      }
      setDone({ session: s.sessionNo, rows, failed });
      setVals({});
      setFlash({ kind: failed.length ? "warn" : "ok", text: `Shelf check ${s.sessionNo} saved: ${rows.length} item(s) counted.` });
    } catch (e) { setFlash({ kind: "bad", text: errText(e) }); }
    finally { setBusy(false); }
  };

  const diffs = done?.rows.filter((x) => x.r.varianceMilli !== 0) ?? [];
  return (
    <div className="card">
      <h2>Step 2. What is on the shelf? {entered.length > 0 && <span className="chip lav">{entered.length} to save</span>}</h2>
      <p className="sub">Type how much is there for each item you check tonight. Press <b>None left</b> if it has run out. Leave it blank if you did not check it. You will not see what the system expects until you save.</p>
      <div className="row">
        <Field label="Find an item"><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name" /></Field>
        <label><input type="checkbox" checked={showPrepared} onChange={(e) => setShowPrepared(e.target.checked)} /> Also show ready-made dishes</label>
      </div>
      <Loading error={prods.error} loading={prods.loading} />
      {prods.data && list.length === 0 && <p className="sub">No items match. Add items on the Menu & billing screen.</p>}
      {list.length > 0 && (
        <table>
          <thead><tr><th>Item</th><th>Counted</th><th /></tr></thead>
          <tbody>
            {list.map((p) => {
              const v = vals[p.id] ?? "";
              const invalid = v.trim() !== "" && toMilli(v, p.base_uom) === null;
              return (
                <tr key={p.id}>
                  <td>{p.name}<div className="sub">{p.storage_type ?? "storage not set"}</div></td>
                  <td>
                    <input aria-label={`Counted ${p.name} (${unitLabel(p.base_uom)})`} inputMode="decimal" value={v} aria-invalid={invalid} placeholder={unitLabel(p.base_uom)}
                      onChange={(e) => setVals({ ...vals, [p.id]: e.target.value })} />
                    {invalid && <div className="sub bad">Enter a number, 0 or more</div>}
                  </td>
                  <td><button type="button" aria-label={`None left of ${p.name}`} onClick={() => setVals({ ...vals, [p.id]: "0" })}>None left</button></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <div className="row">
        <button className="btn-p" type="button" disabled={busy || entered.length === 0 || bad > 0} onClick={() => void submit()}>{busy ? "Saving…" : `Save shelf check (${entered.length})`}</button>
      </div>
      {done && (
        <div role="status">
          <h2>Result of {done.session}</h2>
          <p className="sub">{done.rows.length - diffs.length} matched the system{diffs.length > 0 ? `, ${diffs.length} did not` : ""}.</p>
          {diffs.length > 0 && (
            <table>
              <thead><tr><th>Item</th><th className="n">System</th><th className="n">You counted</th><th className="n">Difference</th></tr></thead>
              <tbody>
                {diffs.map((x) => (
                  <tr key={x.name}>
                    <td>{x.name}</td><td className="n">{fmtQty(x.r.systemQtyMilli, x.uom)}</td><td className="n">{fmtQty(x.r.systemQtyMilli + x.r.varianceMilli, x.uom)}</td>
                    <td className="n"><span className={x.r.varianceMilli < 0 ? "bad" : "warn"}>{x.r.varianceMilli < 0 ? "▼ short " : "▲ extra "}{fmtQty(Math.abs(x.r.varianceMilli), x.uom)}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {diffs.length > 0 && <p className="sub">Differences are kept as count differences. {frontline ? "The owners explain them." : <>Explain them on <Link to="/inventory">Inventory</Link>.</>} A correction to the stock needs an owner's or partner's approval.</p>}
          {done.failed.length > 0 && <Notice kind="bad" onClose={() => setDone({ ...done, failed: [] })}>{done.failed.join(" · ")}</Notice>}
        </div>
      )}
    </div>
  );
}

/** Count the drawer and close the day's register. The expected amount is shown only after closing, so the count is honest. */
function CloseRegister({ shift, onDone }: { shift: Shift; onDone: (f: NonNullable<Flash>) => Promise<void> }) {
  const [counted, setCounted] = useState("");
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [short, setShort] = useState(false), [detail, setDetail] = useState(false);
  const c = parseRupees(counted);
  const go = async () => {
    if (c === null) return;
    setBusy(true);
    try {
      const r = await api<{ expectedCashPaise: number; variancePaise: number }>("POST", `/shifts/${shift.shiftId}/close`, { countedCashPaise: c, reason: reason.trim() || undefined, handoverNote: note.trim() || undefined });
      await onDone({ kind: r.variancePaise === 0 ? "ok" : "warn", text: `Register closed. Expected ${rupees(r.expectedCashPaise)}, counted ${rupees(c)}, difference ${rupees(r.variancePaise)}.` });
    } catch (e) {
      if (e instanceof ApiError && e.code === "reason_required") setShort(true);
      await onDone({ kind: "bad", text: errText(e) });
    }
    finally { setBusy(false); }
  };
  return (
    <>
      <p><span className="chip warn"><span aria-hidden="true">⏳</span> Register {shift.shiftNo} is open</span></p>
      <div className="row">
        <Field label="Cash counted in the drawer (₹)"><input inputMode="decimal" value={counted} onChange={(e) => setCounted(e.target.value)} /></Field>
        <Field label="Reason (needed if it does not match)"><input value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        <Field label="Note for the next person (optional)"><input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <button type="button" className="btn-p" disabled={busy || c === null} onClick={() => void go()}>{busy ? "Closing…" : "Close the register"}</button>
      </div>
      {short && !detail && <button type="button" onClick={() => setDetail(true)}>See every cash entry</button>}
      {detail && <DrawerDetail shiftId={shift.shiftId!} onClose={() => setDetail(false)} />}
      <p className="sub">Count the drawer first. If it does not match, you are told the difference. The register cannot be reopened.</p>
    </>
  );
}
