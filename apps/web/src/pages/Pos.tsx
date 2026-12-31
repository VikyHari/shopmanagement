import { catName, catRank } from "../categories";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { api, newKey, parseRupees, useFetch } from "../api";
import { OfflineConflicts } from "../components/OfflineConflicts";
import { OfflineBar } from "../components/OfflineBar";
import { CancelBill } from "../components/CancelBill";
import { enqueue, isNetworkError, loadCatalog, saveCatalog } from "../offlineQueue";
import { useAuth } from "../auth";
import { Field, Loading, Notice, PageHeader, errText } from "../components/ui";
import { rupees } from "../format";
import { bothNames, signatureName } from "../signature";
import { businessDayNow } from "./Finance";

interface Item { id: string; sku: string; name: string; category: string; line: string; pricePaise: number; availableMilli: number; unitMilli?: number; unitLabel?: string | null }
type Step = "serve" | "items" | "extras" | "confirm" | "pay";
const STEPS: [Step, string][] = [["serve", "Type"], ["items", "Order"], ["extras", "Extras"], ["confirm", "Check"], ["pay", "Pay"]];
interface Gst { gstMode: "none" | "inclusive" | "exclusive"; gstRateBp: number }
interface ShiftNow { open?: false; shiftId?: string; shiftNo?: string }
interface Pay { method: "cash" | "upi" | "card"; amount: string; reference: string }
interface MyApproval { id: string; actionType: string; amountPaise: number | null; status: string; reason: string }
interface Done { billNo: string; totalPaise: number }
interface BillRow { id: string; billNo: string; soldAt: string; seller: string; payablePaise: number; status: string; prints: number }
interface PosNow { current: { id: string; userId: string; userName: string; startedAt: string } | null; mine: boolean }
const hhmm = (iso: string) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", timeStyle: "short" }).format(new Date(iso));
interface Receipt {
  saleId: string; copyNo: number | null; status?: string; provisional?: boolean; billNo: string; at: Date; seller: string;
  lines: { name: string; label: string | null; qty: number; unitPaise: number; totalPaise: number }[];
  subtotalPaise: number; discountPaise: number; taxPaise: number; gstMode: Gst["gstMode"]; gstRateBp: number; payablePaise: number;
  payments: { method: string; amountPaise: number; reference?: string }[];
}
const istStamp = (d: Date) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(d);

/** 80 mm till-roll bill. Only this block prints (see .receipt in app.css). Reprints are marked so a copy is never mistaken for the original. */
function ReceiptView({ r }: { r: Receipt }) {
  const copy = r.copyNo ?? 0;
  return (
    <div className="receipt" aria-label={`Bill ${r.billNo}`}>
      <div className="r-c"><b>Moon :11 Cafe</b></div>
      {r.provisional && <div className="r-c"><b>*** PROVISIONAL: NOT A FINAL BILL ***</b><br />Saved offline, not yet sent</div>}
      {copy > 0 && <div className="r-c"><b>*** DUPLICATE COPY {copy} ***</b></div>}
      {r.status === "voided" && <div className="r-c"><b>*** CANCELLED BILL ***</b></div>}
      <div className="r-c">Bill {r.billNo}</div>
      <div className="r-c">{istStamp(r.at)}</div>
      <div className="r-c">Served by {r.seller}</div>
      <hr />
      {r.lines.map((l, i) => (
        <div key={i} className="r-line">
          <span>{l.name}{l.label ? ` (${l.label})` : ""}<br />{l.qty} × {rupees(l.unitPaise)}</span>
          <span>{rupees(l.totalPaise)}</span>
        </div>
      ))}
      <hr />
      <div className="r-line"><span>Subtotal</span><span>{rupees(r.subtotalPaise)}</span></div>
      {r.discountPaise > 0 && <div className="r-line"><span>Discount</span><span>−{rupees(r.discountPaise)}</span></div>}
      {r.gstMode === "exclusive" && r.taxPaise > 0 && <div className="r-line"><span>GST {r.gstRateBp / 100}%</span><span>{rupees(r.taxPaise)}</span></div>}
      <div className="r-line r-grand"><span>TOTAL</span><span>{rupees(r.payablePaise)}</span></div>
      {r.gstMode === "inclusive" && r.taxPaise > 0 && <div className="r-line"><span>Includes GST {r.gstRateBp / 100}%</span><span>{rupees(r.taxPaise)}</span></div>}
      <hr />
      {r.payments.map((p, i) => <div key={i} className="r-line"><span>{p.method.toUpperCase()}{p.reference ? ` ${p.reference}` : ""}</span><span>{rupees(p.amountPaise)}</span></div>)}
      <hr />
      <div className="r-c">Thank you. Please visit again.</div>
    </div>
  );
}

export default function Pos() {
  const { can, me } = useAuth();
  const catalog = useFetch<Item[]>("/pos/catalog", 60000);
  const shift = useFetch<ShiftNow>("/shifts/current", 20000);
  const mine = useFetch<MyApproval[]>("/approvals?scope=mine");
  const posNow = useFetch<PosNow>("/pos/session", 15000);
  const safety = useFetch<{ stopSale: boolean; issues: { severity: string; text: string }[] }>("/safety/status", 20000);
  const billing = useFetch<{ current: Gst }>("/billing-config");
  const [cart, setCart] = useState<Record<string, number>>({});
  const [search, setSearch] = useState("");
  const [cat, setCat] = useState("all");
  const [service, setService] = useState<"" | "dine_in" | "takeaway">("");
  const [tableNo, setTableNo] = useState("");
  const [step, setStep] = useState<Step>("serve");
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [pays, setPays] = useState<Pay[]>([{ method: "cash", amount: "", reference: "" }]);
  const [discText, setDiscText] = useState("");
  const [discApproval, setDiscApproval] = useState<string | null>(null);
  const [discReason, setDiscReason] = useState("");
  const [msg, setMsg] = useState<{ kind: "ok" | "bad" | "warn"; text: string } | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const bills = useFetch<BillRow[]>("/sales?day=" + businessDayNow(), 30000);
  const [autoPrint, setAutoPrint] = useState(() => localStorage.getItem("cipl.autoprint") === "1");
  const printNow = useRef(false);
  const [pw, setPw] = useState("");
  const [forceNote, setForceNote] = useState("");
  const [cancelId, setCancelId] = useState<string | null>(null);
  const [cancelledNote, setCancelledNote] = useState<string | null>(null);
  const [signedOut, setSignedOut] = useState<string | null>(null);
  const [float, setFloat] = useState("");
  const saleKey = useRef(newKey()); // one key per ticket: a double tap or retry cannot ring it twice

  useEffect(() => { if (catalog.data) saveCatalog(catalog.data); }, [catalog.data]);
  // cannot reach the server: keep selling from the last catalogue this till saw, and say so
  const offline = catalog.error?.status === 0;
  const cached = useMemo(() => (offline ? loadCatalog<Item>() : null), [offline]);
  const items = catalog.data ?? cached?.items ?? [];
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const lines = Object.entries(cart).map(([id, qty]) => ({ item: byId.get(id)!, qty })).filter((l) => l.item);
  const subtotal = lines.reduce((a, l) => a + l.item.pricePaise * l.qty, 0);
  const discount = parseRupees(discText || "0") ?? 0;
  const total = subtotal - discount;
  const gst: Gst = billing.data?.current ?? { gstMode: "none", gstRateBp: 0 };
  // same rounding as the server: the bill is the server's figure, this only previews it
  const tax = gst.gstMode === "none" ? 0 : gst.gstMode === "inclusive" ? Math.round((total * gst.gstRateBp) / (10000 + gst.gstRateBp)) : Math.round((total * gst.gstRateBp) / 10000);
  const payable = gst.gstMode === "exclusive" ? total + tax : total;
  const paid = pays.reduce((a, p) => a + (parseRupees(p.amount) ?? 0), 0);
  const approval = mine.data?.find((a) => a.id === discApproval);
  const serviceOk = service === "takeaway" || (service === "dine_in" && tableNo.trim().length > 0);
  const serviceBody = service ? { service, ...(service === "dine_in" ? { tableLabel: tableNo.trim() } : {}) } : {};
  const ready = lines.length > 0 && serviceOk && paid === payable && total >= 0 && (discount === 0 || approval?.status === "approved");
  const matching = items.filter((i) => `${i.name} ${signatureName(i.name) ?? ""}`.toLowerCase().includes(search.toLowerCase()));
  const cats = [...new Set(items.map((i) => i.category))].sort((a, b) => catRank(a) - catRank(b));
  // things that can be sold now come first; sold-out ones follow, dimmed
  const shown = matching.filter((i) => cat === "all" || i.category === cat).sort((a, b) => Number(b.availableMilli >= 1000) - Number(a.availableMilli >= 1000) || catRank(a.category) - catRank(b.category) || a.name.localeCompare(b.name));

  const add = (i: Item, d: number) =>
    setCart((c) => {
      const next = Math.max(0, Math.min((c[i.id] ?? 0) + d, Math.floor(i.availableMilli / 1000)));
      const { [i.id]: _, ...rest } = c;
      return next === 0 ? rest : { ...rest, [i.id]: next };
    });
  useEffect(() => { if (printNow.current && receipt) { printNow.current = false;
      document.body.classList.add("printing-bill");
      window.addEventListener("afterprint", () => document.body.classList.remove("printing-bill"), { once: true });
      window.print();
    } }, [receipt]);
  /** Print (or reprint) a bill. The server records the print and numbers it: the first is the original, later ones are DUPLICATE copies. */
  async function printBill(saleId: string) {
    try {
      const x = await api<{ copyNo: number; billNo: string; soldAt: string; seller: string; status: string; lines: { name: string; qty: number; unitPaise: number; totalPaise: number }[];
        subtotalPaise: number; discountPaise: number; taxPaise: number; gstMode: Gst["gstMode"]; gstRateBp: number; payablePaise: number; payments: Receipt["payments"] }>("POST", `/sales/${saleId}/print`, {});
      printNow.current = true;
      setReceipt({ saleId, copyNo: x.copyNo, status: x.status, billNo: x.billNo, at: new Date(x.soldAt), seller: x.seller, lines: x.lines.map((l) => ({ ...l, label: null })),
        subtotalPaise: x.subtotalPaise, discountPaise: x.discountPaise, taxPaise: x.taxPaise, gstMode: x.gstMode, gstRateBp: x.gstRateBp, payablePaise: x.payablePaise, payments: x.payments });
      void bills.reload();
    } catch (e) { setMsg({ kind: "bad", text: errText(e) }); }
  }
  const reset = () => { setCart({}); setPays([{ method: "cash", amount: "", reference: "" }]); setDiscText(""); setDiscApproval(null); setDiscReason(""); setService(""); setTableNo(""); setNotes({}); setStep("serve"); saleKey.current = newKey(); };

  async function posSignIn() {
    try {
      await api("POST", "/pos/session/start", { password: pw });
      setPw(""); setMsg(null); setSignedOut(null); await posNow.reload();
    } catch (e) { setMsg({ kind: "bad", text: errText(e) }); }
  }
  async function posSignOut(sessionId?: string) {
    try {
      const r = await api<{ summary: { bills: number; netPaise: number } | null }>("POST", "/pos/session/end", sessionId ? { sessionId, note: forceNote } : {});
      setForceNote(""); setReceipt(null); reset();
      setSignedOut(sessionId ? "They have been signed out of the POS." : `Signed out of the POS. ${r.summary?.bills ?? 0} bill${r.summary?.bills === 1 ? "" : "s"}, ${rupees(r.summary?.netPaise ?? 0)} while you were signed in.`);
      setMsg(null); await posNow.reload();
    } catch (e) { setMsg({ kind: "bad", text: errText(e) }); }
  }
  async function openShift() {
    const p = parseRupees(float || "0");
    if (p === null) return setMsg({ kind: "bad", text: "Enter the opening cash as rupees, e.g. 1000" });
    try { await api("POST", "/shifts", { openingFloatPaise: p }); setMsg(null); await shift.reload(); } catch (e) { setMsg({ kind: "bad", text: errText(e) }); }
  }
  async function requestDiscount() {
    try {
      const r = await api<{ id: string }>("POST", "/approvals", { actionType: "discount", subjectRef: "counter", amountPaise: discount, reason: discReason || "discount" }, newKey());
      setDiscApproval(r.id); await mine.reload();
      setMsg({ kind: "warn", text: "Discount sent to a partner. Tap “Check status” once they decide." });
    } catch (e) { setMsg({ kind: "bad", text: errText(e) }); }
  }
  async function charge() {
    setBusy(true);
    try {
      const body = {
        lines: lines.map((l) => ({ productId: l.item.id, qtyMilli: l.qty * 1000, ...(notes[l.item.id]?.trim() ? { note: notes[l.item.id]!.trim() } : {}) })),
        payments: pays.filter((p) => (parseRupees(p.amount) ?? 0) > 0).map((p) => ({ method: p.method, amountPaise: parseRupees(p.amount)!, reference: p.reference || undefined })),
        ...(discount > 0 ? { discountPaise: discount, discountApprovalId: discApproval! } : {}),
        ...serviceBody,
        clientSaleId: saleKey.current, // the same id is used if the reply is lost and the sale is sent again from the offline queue
      };
      const r = await api<Done & { id: string; totalPaise: number; subtotalPaise?: number; discountPaise?: number; taxPaise?: number; payablePaise?: number }>("POST", "/sales", body, saleKey.current);
      setDone({ billNo: r.billNo, totalPaise: r.payablePaise ?? r.totalPaise });
      setReceipt({
        saleId: r.id, copyNo: null, billNo: r.billNo, at: new Date(), seller: me?.fullName ?? "",
        lines: lines.map((l) => ({ name: l.item.name, label: l.item.unitLabel ?? null, qty: l.qty, unitPaise: l.item.pricePaise, totalPaise: l.item.pricePaise * l.qty })),
        subtotalPaise: r.subtotalPaise ?? subtotal, discountPaise: r.discountPaise ?? discount, taxPaise: r.taxPaise ?? tax, gstMode: gst.gstMode, gstRateBp: gst.gstRateBp, payablePaise: r.payablePaise ?? r.totalPaise,
        payments: body.payments,
      });
      void bills.reload();
      if (autoPrint) void printBill(r.id);
      setMsg(null); reset(); await catalog.reload(); await shift.reload();
    } catch (e) {
      if (isNetworkError(e)) saveOffline(); else setMsg({ kind: "bad", text: errText(e) });
    } finally { setBusy(false); }
  }
  /** The server cannot be reached: keep the sale on this device with a unique id, and say clearly that it is not a final bill yet. */
  function saveOffline() {
    if (discount > 0) { setMsg({ kind: "bad", text: "Discounts need another owner's approval, which needs the server. Take this order without a discount, or use the paper bill book." }); return; }
    if (safety.data?.stopSale) { setMsg({ kind: "bad", text: "Food sales were stopped for safety when this till last connected. Do not sell. Use the paper bill book only for items the owners allow." }); return; }
    const entry = enqueue({
      ...serviceBody, clientSaleId: saleKey.current, userId: me!.id, userName: me!.fullName, clientAt: new Date().toISOString(), expectedPayablePaise: payable,
      lines: lines.map((l) => ({ productId: l.item.id, qtyMilli: l.qty * 1000, name: l.item.name, unitPaise: l.item.pricePaise, ...(notes[l.item.id]?.trim() ? { note: notes[l.item.id]!.trim() } : {}) })),
      payments: pays.filter((p) => (parseRupees(p.amount) ?? 0) > 0).map((p) => ({ method: p.method, amountPaise: parseRupees(p.amount)!, reference: p.reference || undefined })),
    });
    if (!entry) { setMsg({ kind: "bad", text: "This device could not save the sale. Do NOT take it on the till: write it in the paper bill book." }); return; }
    setReceipt({
      saleId: entry.clientSaleId, copyNo: null, provisional: true, billNo: entry.localNo, at: new Date(), seller: me?.fullName ?? "",
      lines: lines.map((l) => ({ name: l.item.name, label: l.item.unitLabel ?? null, qty: l.qty, unitPaise: l.item.pricePaise, totalPaise: l.item.pricePaise * l.qty })),
      subtotalPaise: subtotal, discountPaise: 0, taxPaise: tax, gstMode: gst.gstMode, gstRateBp: gst.gstRateBp, payablePaise: payable, payments: entry.payments,
    });
    setDone(null); reset();
    window.dispatchEvent(new Event("cipl-queue-changed"));
    setMsg({ kind: "warn", text: `Saved on this device as ${entry.localNo}. It is NOT a final bill yet; it will be sent when the connection returns.` });
  }
  const payRest = (idx: number) => setPays((ps) => ps.map((p, i) => (i === idx ? { ...p, amount: String((payable - ps.reduce((a, q, j) => a + (j === idx ? 0 : parseRupees(q.amount) ?? 0), 0)) / 100) } : p)));

  if (!can("pos.sell")) return null;
  const cancelBill = (bills.data ?? []).find((b) => b.id === cancelId && b.status !== "voided");
  const shiftOpen = shift.data && shift.data.open !== false;
  /** One bar at the bottom of every step: what the order is so far, and the Back and Next buttons. */
  const bar = (back: Step | null, next: { label: string; go: () => void; disabled?: boolean } | null) => (
    <div className="posbar" role="group" aria-label="Back and next">
      <span className="posbar-sum">{lines.length > 0 ? <><b>{rupees(Math.max(payable, 0))}</b> <span className="sub">· {lines.reduce((a, l) => a + l.qty, 0)} item(s){serviceText ? ` · ${serviceText}` : ""}</span>{step === "items" && <button type="button" className="linkbtn viewcart" onClick={() => document.getElementById("order-cart")?.scrollIntoView({ behavior: "smooth", block: "start" })}>View order</button>}</> : <span className="sub">{serviceText || "New order"}</span>}</span>
      {back && <button type="button" onClick={() => setStep(back)}>Back</button>}
      {next && <button type="button" className="btn-p" disabled={next.disabled} onClick={next.go}>{next.label}</button>}
    </div>
  );
  const serviceText = service === "dine_in" ? `Dine-in · table ${tableNo.trim()}` : service === "takeaway" ? "Takeaway" : "";
  const Tiles = () => (
    <div className="tiles">
      {shown.map((i) => {
        const out = i.availableMilli < 1000;
        const left = Math.floor(i.availableMilli / 1000);
        return (
          <button key={i.id} type="button" className={`tile${out ? " out" : ""}`} disabled={out} onClick={() => add(i, 1)} aria-label={`Add ${i.name}`}>
            {(() => { const n = lines.find((l) => l.item.id === i.id)?.qty ?? 0; return n > 0 ? <span className="t-qty" aria-hidden="true">{n}</span> : null; })()}
            <span className="t-name">{i.name}</span>
            {signatureName(i.name) && <span className="t-sub">{signatureName(i.name)}</span>}
            {i.unitLabel && <span className="t-sub">{i.unitLabel} per order</span>}
            <span className="t-foot">
              <span className="price">{rupees(i.pricePaise)}</span>
              {out ? <span className="t-tag bad">Out of stock</span> : left <= 5 ? <span className="t-tag warn">{left} left</span> : null}
            </span>
          </button>
        );
      })}
      {catalog.data && shown.length === 0 && <p className="sub">{items.length === 0 ? "No items. Items appear here once they have a price (and a recipe, for prepared items)." : "No item matches. Clear the search or choose another section."}</p>}
    </div>
  );
  const CartLine = ({ l }: { l: { item: Item; qty: number } }) => (
    <div className="cart-line">
      <span>{bothNames(l.item.name)}{l.item.unitLabel ? ` (${l.item.unitLabel})` : ""}<br /><span className="sub">{rupees(l.item.pricePaise)} {l.item.unitLabel ? "per order" : "each"}</span></span>
      <span className="qty">
        <button type="button" aria-label={`Remove one ${l.item.name}`} onClick={() => add(l.item, -1)}>−</button>
        <b>{l.qty}</b>
        <button type="button" aria-label={`Add one ${l.item.name}`} onClick={() => add(l.item, 1)}>+</button>
      </span>
      <span className="n">{rupees(l.item.pricePaise * l.qty)}</span>
    </div>
  );
  return (
    <>
      <PageHeader title="POS" sub={shiftOpen ? `Day ${shift.data?.shiftNo?.replace("DAY-", "")} open` : "Day not started"}>
        {posNow.data?.mine && <button type="button" onClick={() => void posSignOut()}>Sign out of POS</button>}
      </PageHeader>
      {offline && <div className="card sec stopsale" role="alert"><b>⚠ OFFLINE: this till cannot reach the server.</b> {cached ? `Using the catalogue saved at ${hhmm(cached.at)}. ` : "No saved catalogue on this device. "}Sales you ring are saved here and sent later; they are not final bills until sent. Discounts are not available offline. If a bill cannot be saved, use the paper bill book.</div>}
      {me && <OfflineBar userId={me.id} />}
      {can("sale.cancel.approve") && <OfflineConflicts />}
      {safety.data?.stopSale && (
        <div className="card stopsale" role="alert"><b>⛔ Food sales are stopped for safety.</b> Prepared and perishable items will be refused until this is fixed: {safety.data.issues.filter((i) => i.severity === "critical").map((i) => i.text).join("; ")}. <a href="/safety-check">Open the safety check</a></div>
      )}
      {posNow.data?.mine && <p className="sub" role="status">Order taker: <b>{posNow.data.current!.userName}</b> since {hhmm(posNow.data.current!.startedAt)}</p>}
      {signedOut && <Notice onClose={() => setSignedOut(null)} kind="ok">{signedOut}</Notice>}
      <Loading error={catalog.error ?? shift.error} loading={catalog.loading} />
      {done && <Notice onClose={() => setDone(null)} kind="ok">Bill {done.billNo} · {rupees(done.totalPaise)} recorded.</Notice>}
      {receipt && (
        <div className="card sec no-print-receipt" aria-label="Last bill">
          <h2>Last bill</h2>
          <div className="receipt-wrap"><ReceiptView r={receipt} /></div>
          <div className="row">
            <button type="button" className="btn-p" onClick={() => (receipt.provisional ? (document.body.classList.add("printing-bill"), window.addEventListener("afterprint", () => document.body.classList.remove("printing-bill"), { once: true }), window.print()) : void printBill(receipt.saleId))}>{receipt.provisional ? "Print provisional slip" : receipt.copyNo === null ? "Print bill" : "Print another copy"}</button>
            <button type="button" onClick={() => setReceipt(null)}>Done</button>
            <label className="inline"><input type="checkbox" checked={autoPrint} onChange={(e) => { setAutoPrint(e.target.checked); localStorage.setItem("cipl.autoprint", e.target.checked ? "1" : "0"); }} /> Print automatically after each bill</label>
          </div>
          {receipt.copyNo !== null && <p className="sub">{receipt.copyNo === 0 ? "Original printed and recorded." : `Duplicate copy ${receipt.copyNo} printed and recorded.`} Every print is recorded against you.</p>}
        </div>
      )}
      {msg && <Notice onClose={() => setMsg(null)} kind={msg.kind}>{msg.text}</Notice>}
      {posNow.data && !posNow.data.mine && (
        <div className="card sec" aria-label="POS sign-in">
          <h2>POS sign-in</h2>
          {posNow.data.current ? (
            <>
              <p><span className="chip warn"><span aria-hidden="true">⚠</span> {posNow.data.current.userName} is signed in</span> since {hhmm(posNow.data.current.startedAt)}. They must sign out before you can take orders.</p>
              <div className="row">
                <Field label="Or sign them out (reason)"><input value={forceNote} onChange={(e) => setForceNote(e.target.value)} placeholder="e.g. left the counter" /></Field>
                <button type="button" disabled={forceNote.trim().length < 5} onClick={() => void posSignOut(posNow.data!.current!.id)}>Sign {posNow.data.current.userName} out</button>
              </div>
            </>
          ) : <p className="sub">Nobody is signed in to the POS. Sign in with your own password to take orders; the bills are recorded against you.</p>}
          <form className="row" onSubmit={(e) => { e.preventDefault(); void posSignIn(); }}>
            <Field label="Your password"><input type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
            <button type="submit" className="btn-p" disabled={pw === "" || !!posNow.data.current}>Sign in to POS</button>
          </form>
        </div>
      )}
      {!shiftOpen && shift.data && posNow.data?.mine && (
        <div className="card" style={{ marginBottom: 14 }}>
          <h2>Open the till</h2>
          <p className="sub">Cash sales need the day to be started (opening cash entered once). UPI and card sales can be taken without it. There is one cash register per day.</p>
          <div className="row">
            <Field label="Opening cash (₹)"><input inputMode="decimal" value={float} onChange={(e) => setFloat(e.target.value)} /></Field>
            <button className="btn-p" type="button" onClick={() => void openShift()}>Start the day</button>
          </div>
        </div>
      )}
      {posNow.data?.mine && <div className="pos-flow">
        <ol className="stepper" aria-label="Steps to take an order">
          {STEPS.map(([k, label], i) => (
            <li key={k} aria-current={step === k ? "step" : undefined} className={step === k ? "on" : STEPS.findIndex(([x]) => x === step) > i ? "done" : ""}>
              <span aria-hidden="true">{STEPS.findIndex(([x]) => x === step) > i ? "✓" : i + 1}</span> {label}
            </li>
          ))}
        </ol>

        {step === "serve" && (
          <section className="card" aria-label="Dine-in or takeaway">
            <h2 className="stephead">How is this order served?</h2>
            <div className="row" role="group" aria-label="How is this order served?">
              <button type="button" className={`choice ${service === "dine_in" ? "btn-p" : ""}`} aria-label="Dine-in" aria-pressed={service === "dine_in"} onClick={() => setService("dine_in")}><b>Dine-in</b><span className="sub">Eat at a table</span></button>
              <button type="button" className={`choice ${service === "takeaway" ? "btn-p" : ""}`} aria-label="Takeaway" aria-pressed={service === "takeaway"} onClick={() => setService("takeaway")}><b>Takeaway</b><span className="sub">Packed to go</span></button>
            </div>
            {service === "dine_in" && <Field label="Table"><input aria-label="Table" value={tableNo} maxLength={20} placeholder="e.g. T5" onChange={(e) => setTableNo(e.target.value)} /></Field>}
          </section>
        )}
        {step === "serve" && bar(null, { label: "Next", go: () => setStep("items"), disabled: !serviceOk })}

        {step === "items" && (
          <div className="pos">
            <section aria-label="Items">
              <h2 className="stephead">What would they like?</h2>
              <input type="search" placeholder="Search items" aria-label="Search items" value={search} onChange={(e) => setSearch(e.target.value)} className="search" />
              {cats.length > 1 && (
                <div className="catbar" role="group" aria-label="Menu section">
                  {[["all", "All"] as const, ...cats.map((c) => [c, catName(c)] as const)].map(([c, label]) => (
                    <button key={c} type="button" className={`pill${cat === c ? " on" : ""}`} aria-pressed={cat === c} onClick={() => setCat(c)}>{label}</button>
                  ))}
                </div>
              )}
              {Tiles()}
            </section>
            <aside className="card cart" id="order-cart" aria-label="Order so far">
              <h2>Order</h2>
              {lines.length === 0 && <p className="sub">Tap an item to add it.</p>}
              {lines.map((l) => <Fragment key={l.item.id}>{CartLine({ l })}</Fragment>)}
            </aside>
          </div>
        )}
        {step === "items" && bar("serve", { label: "Next", go: () => setStep("extras"), disabled: lines.length === 0 })}

        {step === "extras" && (
          <div className="pos">
            <section className="card" aria-label="Extras and changes">
              <h2 className="stephead">Anything extra or to change?</h2>
              <p className="sub">Type a change for an item (for example “no onion”), or add an extra below.</p>
              {lines.map((l) => (
                <div className="cart-line noteline" key={l.item.id}>
                  <span>{bothNames(l.item.name)}<br /><span className="sub">{l.qty} × {rupees(l.item.pricePaise)}</span></span>
                  <input aria-label={`Note for ${l.item.name}`} placeholder="Change or note" maxLength={80} value={notes[l.item.id] ?? ""} onChange={(e) => setNotes({ ...notes, [l.item.id]: e.target.value })} />
                  <span className="n">{rupees(l.item.pricePaise * l.qty)}</span>
                </div>
              ))}
              <h2 className="stephead addons">Add-ons</h2>
              <input type="search" placeholder="Search add-ons" aria-label="Search add-ons" value={search} onChange={(e) => setSearch(e.target.value)} className="search" />
              {Tiles()}
            </section>
            <aside className="card cart" aria-label="Order so far">
              <h2>Order</h2>
              {lines.map((l) => <Fragment key={l.item.id}>{CartLine({ l })}</Fragment>)}
            </aside>
          </div>
        )}
        {step === "extras" && bar("items", { label: "Next", go: () => setStep("confirm") })}

        {step === "confirm" && (
          <section className="card" aria-label="Confirm the order">
            <h2 className="stephead">Please check the order</h2>
            <p><b>{serviceText}</b></p>
            {lines.map((l) => (
              <div className="cart-line confirm" key={l.item.id}>
                <span>{l.qty} × {bothNames(l.item.name)}{notes[l.item.id]?.trim() ? <><br /><span className="sub">Note: {notes[l.item.id]!.trim()}</span></> : null}</span>
                <span className="n">{rupees(l.item.pricePaise * l.qty)}</span>
              </div>
            ))}
            <div className="totals">
              <div><span>Subtotal</span><span>{rupees(subtotal)}</span></div>
              {discount > 0 && <div><span>Discount</span><span>−{rupees(discount)}</span></div>}
              {gst.gstMode === "exclusive" && <div><span>GST {gst.gstRateBp / 100}%</span><span>{rupees(tax)}</span></div>}
              <div className="grand"><span>Total to pay</span><span>{rupees(payable)}</span></div>
              {gst.gstMode === "inclusive" && <div className="sub"><span>Includes GST {gst.gstRateBp / 100}%</span><span>{rupees(tax)}</span></div>}
            </div>
            <details>
              <summary>Discount (needs a partner's approval)</summary>
              <Field label="Discount (₹)"><input inputMode="decimal" value={discText} onChange={(e) => { setDiscText(e.target.value); setDiscApproval(null); }} /></Field>
              <Field label="Reason"><input value={discReason} onChange={(e) => setDiscReason(e.target.value)} /></Field>
              <div className="row">
                <button type="button" disabled={discount <= 0 || !!discApproval} onClick={() => void requestDiscount()}>Request approval</button>
                {discApproval && <button type="button" onClick={() => void mine.reload()}>Check status</button>}
                {discApproval && approval && <span className={`chip ${approval.status === "approved" ? "ok" : approval.status === "rejected" ? "bad" : "warn"}`}>
                  <span aria-hidden="true">{approval.status === "approved" ? "✓" : approval.status === "rejected" ? "✕" : "⏳"}</span> {approval.status}</span>}
              </div>
            </details>
          </section>
        )}
        {step === "confirm" && bar("extras", { label: "Yes, go to payment", go: () => setStep("pay"), disabled: discount > 0 && approval?.status !== "approved" })}

        {step === "pay" && (
          <section className="card" aria-label="Payment">
            <h2 className="stephead">Payment</h2>
            <div className="totals"><div className="grand"><span>Total to pay</span><span>{rupees(payable)}</span></div></div>
            {pays.map((p, idx) => (
              <div className="payrow" key={idx}>
                <select aria-label={`Payment ${idx + 1} method`} value={p.method} onChange={(e) => setPays(pays.map((q, i) => (i === idx ? { ...q, method: e.target.value as Pay["method"] } : q)))}>
                  <option value="cash">Cash</option><option value="upi">UPI</option><option value="card">Card</option>
                </select>
                <input aria-label={`Payment ${idx + 1} amount`} inputMode="decimal" placeholder="₹" value={p.amount} onChange={(e) => setPays(pays.map((q, i) => (i === idx ? { ...q, amount: e.target.value } : q)))} />
                {p.method !== "cash" && <input aria-label={`Payment ${idx + 1} reference`} placeholder="Txn ref" value={p.reference} onChange={(e) => setPays(pays.map((q, i) => (i === idx ? { ...q, reference: e.target.value } : q)))} />}
                <button type="button" onClick={() => payRest(idx)} aria-label={`Fill payment ${idx + 1} with the remaining amount`}>Full</button>
              </div>
            ))}
            <div className="row">
              <button type="button" onClick={() => setPays([...pays, { method: "upi", amount: "", reference: "" }])}>Split payment</button>
              {pays.length > 1 && <button type="button" onClick={() => setPays(pays.slice(0, -1))}>Remove last</button>}
            </div>
            <p className="sub">{paid === payable ? "Amount matches. Ready to charge." : `Paid ${rupees(paid)} of ${rupees(Math.max(payable, 0))}. The amounts must match.`}</p>
            <div className="row cancelrow"><button type="button" className="linkbtn" onClick={reset}>Cancel this order</button></div>
          </section>
        )}
        {step === "pay" && bar("confirm", { label: busy ? "Saving…" : `Charge ${rupees(Math.max(payable, 0))}`, go: () => void charge(), disabled: !ready || busy })}
      </div>}
      {posNow.data?.mine && (
        <details className="card sec" aria-label="Today's bills">
          <summary>Today's bills ({bills.data?.length ?? 0}): find a bill to print again or cancel</summary>
          {cancelledNote && <Notice onClose={() => setCancelledNote(null)} kind="warn">{cancelledNote}</Notice>}
          {cancelBill && <CancelBill key={cancelBill.id} bill={cancelBill} dayOpen={!!shiftOpen} onClose={() => setCancelId(null)}
            onCancelled={(text) => { setCancelledNote(text); setCancelId(null); setReceipt(null); setDone(null); void Promise.all([bills.reload(), shift.reload()]); }} />}
          <div className="scroll"><table>
            <thead><tr><th>Bill</th><th>Time</th><th>Taken by</th><th className="n">Total</th><th>Status</th><th className="n">Prints</th><th /></tr></thead>
            <tbody>{(bills.data ?? []).map((b) => (
              <tr key={b.id}>
                <td>{b.billNo}</td><td>{hhmm(b.soldAt)}</td><td>{b.seller}</td><td className="n">{rupees(b.payablePaise)}</td>
                <td>{b.status === "voided" ? <span className="chip bad"><span aria-hidden="true">✕</span> Cancelled</span> : <span className="chip ok"><span aria-hidden="true">✓</span> Paid</span>}</td>
                <td className="n">{b.prints}</td>
                <td><button type="button" onClick={() => void printBill(b.id)} aria-label={`Reprint ${b.billNo}`}>{b.prints === 0 ? "Print" : "Reprint"}</button>{b.status !== "voided" && <button type="button" onClick={() => { setCancelId(b.id); setCancelledNote(null); }} aria-label={`Cancel ${b.billNo}`}>Cancel bill</button>}</td>
              </tr>
            ))}</tbody>
          </table></div>
          {bills.data && bills.data.length === 0 && <p className="sub">No bills yet today.</p>}
        </details>
      )}
    </>
  );
}
