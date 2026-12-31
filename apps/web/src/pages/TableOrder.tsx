import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Notice } from "../components/ui";
import { useParams } from "react-router-dom";
import { ApiError, api, newKey } from "../api";
import { rupees } from "../format";
import { dishPhoto } from "../dishPhotos";
import { moonEleven, signatureName, signatureSection } from "../signature";
import DishTray from "../components/DishTray";
import GuestHome from "../components/GuestHome";
import { useTheme } from "../useTheme";

interface MenuItem { id: string; name: string; category: string; categoryName?: string; line: string; pricePaise: number; unitLabel: string | null; orderable: boolean; maxQty: number; reason: string | null }
interface Menu { table: string | null; tables: string[] | null; stopped: boolean; gstMode: "none" | "inclusive" | "exclusive"; gstRateBp: number; items: MenuItem[]; limits: { qtyPerLine: number; noteChars: number }; wifi?: { required: boolean; here: boolean; ssid: string; password: string } }
interface Order { orderNo: string; table: string; status: string; timeline?: { status: string }[]; reason: string | null; payablePaise: number; lines: { name: string; qty: number; totalPaise: number }[]; payment: string }

const STEPS = ["Order sent", "Paid", "Served"];
const saved = (token: string) => `cipl.table-order.${token}`;

/** The page a customer sees after scanning the QR on a table. No account, no sign-in: a phone number identifies the order. Payment is made at the counter or the table. */
export default function TableOrder() {
  useTheme();
  const { token = "" } = useParams();
  const [menu, setMenu] = useState<Menu | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [picks, setPicks] = useState<string[]>([]); // one entry per portion, in the order tapped: that is also Undo
  const cart = useMemo(() => picks.reduce<Record<string, number>>((c, id) => ({ ...c, [id]: (c[id] ?? 0) + 1 }), {}), [picks]);
  const [step, setStep] = useState<"tray" | "order">("tray");
  const [home, setHome] = useState(true); // the scan opens the home screen; "View menu" opens the menu
  const [peek, setPeek] = useState(false); // the home screen opened from the order status page
  const [section, setSection] = useState<string | null>(null);
  const [phone, setPhone] = useState(""), [name, setName] = useState(""), [note, setNote] = useState("");
  const [order, setOrder] = useState<Order | null>(null);
  const [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string>(() => { try { return localStorage.getItem(`cipl.table.${token}`) ?? ""; } catch { return ""; } });
  const key = useRef(newKey()); // one key per attempt: a double tap or a retry cannot make a second order

  const loadMenu = useCallback(async () => {
    try { setMenu(await api<Menu>("GET", `/public/table/${token}`)); setProblem(null); }
    catch (e) { setProblem(e instanceof ApiError && e.status === 404 ? e.message : "We could not load the menu. Check your internet and try again."); }
  }, [token]);
  useEffect(() => { void loadMenu(); }, [loadMenu]);

  // while the phone is not on the cafe Wi-Fi, look again by itself: when the customer comes back from the phone's settings the page is ready
  const offWifi = !!menu?.wifi && !menu.wifi.here;
  useEffect(() => {
    if (!offWifi) return;
    const again = () => { if (document.visibilityState === "visible") void loadMenu(); };
    const t = setInterval(again, 6000);
    document.addEventListener("visibilitychange", again); window.addEventListener("online", again);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", again); window.removeEventListener("online", again); };
  }, [offWifi, loadMenu]);

  // come back to an order already placed from this phone
  useEffect(() => {
    try {
      const s = JSON.parse(localStorage.getItem(saved(token)) ?? "null") as { orderNo: string; phone: string } | null;
      if (s) { setPhone(s.phone); void api<Order>("POST", "/public/orders/view", s).then((o) => setOrder(o)).catch(() => localStorage.removeItem(saved(token))); }
    } catch { /* nothing saved */ }
  }, [token]);

  // follow the order while it is open
  const paid = !!order && order.payment === "paid";
  const served = !!order && (order.status === "served" || !!order.timeline?.some((e) => e.status === "served"));
  const open = order && !(paid && served) && !["rejected", "cancelled"].includes(order.status);
  useEffect(() => {
    if (!open) return;
    const t = setInterval(() => { if (document.visibilityState === "hidden") return; void api<Order>("POST", "/public/orders/view", { orderNo: order.orderNo, phone }).then(setOrder).catch(() => undefined); }, 8000);
    return () => clearInterval(t);
  }, [open, order, phone]);

  const items = menu?.items ?? [];
  const count = picks.length;
  const total = useMemo(() => items.reduce((a, i) => a + (cart[i.id] ?? 0) * i.pricePaise, 0), [items, cart]);
  const change = (i: MenuItem, d: 1 | -1) => setPicks((p) => {
    if (d > 0) return p.filter((id) => id === i.id).length < i.maxQty ? [...p, i.id] : p;
    const at = p.lastIndexOf(i.id);
    return at < 0 ? p : p.filter((_, n) => n !== at);
  });
  const tableOk = menu?.tables ? menu.tables.includes(chosen) : true;
  const pick = (t: string) => { setChosen(t); try { localStorage.setItem(`cipl.table.${token}`, t); } catch { /* optional */ } };
  const phoneOk = /^[6-9]\d{9}$/.test(phone.replace(/\D/g, "").replace(/^(91|0)(?=\d{10}$)/, ""));

  async function send() {
    setBusy(true); setErr(null);
    try {
      const o = await api<Order>("POST", `/public/table/${token}/orders`, { table: menu?.tables ? chosen : undefined, phone, name: name || undefined, note: note || undefined, clientKey: key.current, lines: Object.entries(cart).map(([productId, qty]) => ({ productId, qty })) });
      try { localStorage.setItem(saved(token), JSON.stringify({ orderNo: o.orderNo, phone })); } catch { /* optional */ }
      setOrder(o); setPicks([]); setStep("tray"); key.current = newKey();
    } catch (e) {
      setErr(e instanceof ApiError && e.status !== 0 ? e.message : "Could not reach the restaurant. Check your internet and press Place order again; it will not be sent twice.");
      if (e instanceof ApiError && (e.status === 409 || e.status === 403)) void loadMenu();
    } finally { setBusy(false); }
  }
  async function cancel() {
    if (!order) return;
    try { setOrder(await api<Order>("POST", "/public/orders/cancel", { orderNo: order.orderNo, phone })); } catch (e) { setErr(e instanceof ApiError ? e.message : "Could not cancel. Please ask the staff."); }
  }
  const another = () => { setOrder(null); try { localStorage.removeItem(saved(token)); } catch { /* optional */ } };

  if (problem && !offWifi) return <main className="cust"><div className="card" role="alert"><h1>Table ordering</h1><p>{problem}</p><button type="button" onClick={() => void loadMenu()}>Try again</button></div></main>;
  if (!menu) return <main className="cust"><div className="center" role="status">Loading the menu…</div></main>;
  if (peek || (home && !order)) return <GuestHome token={token} onMenu={() => { setHome(false); setPeek(false); window.scrollTo?.(0, 0); }} menuLabel={order ? "Back to my order" : "View menu"} />;

  if (order) {
    const done = [true, paid, served];
    const at = done.lastIndexOf(true);
    const dead = order.status === "rejected" || order.status === "cancelled";
    return (
      <main className="cust">
        <header><h1>Table {order.table}</h1><p>Your order number</p><p className="order-no">{order.orderNo}</p></header>
        <div className="card" aria-label="Order status" aria-live="polite">
          {dead
            ? <p><span className="chip bad"><span aria-hidden="true">✕</span> {order.status === "rejected" ? "Sorry, we could not take this order" : "Order cancelled"}</span></p>
            : <ol className="steps">{STEPS.map((l, i) => <li key={l} aria-current={i === at ? "step" : undefined}><span className={`chip ${done[i] ? "ok" : ""}`}><span aria-hidden="true">{done[i] ? "✓" : "○"}</span> {l}</span></li>)}</ol>}
          {order.reason && <p>{order.reason}</p>}
          <ul>{order.lines.map((l, i) => <li key={i}>{l.qty} × {signatureName(l.name) ?? l.name}{signatureName(l.name) && <span className="sub"> ({l.name})</span>} <span className="sub">{rupees(l.totalPaise)}</span></li>)}</ul>
          <p><b>Total {rupees(order.payablePaise)}</b></p>
          <p className="sub">{paid ? "Paid. Thank you." : dead ? "" : "Please pay at the counter, or tell the staff at your table. We do not take payment on this page."}</p>
          {order.status === "placed" && <button type="button" onClick={() => void cancel()}>Cancel this order</button>}
          {err && <Notice kind="bad" onClose={() => setErr(null)}>{err}</Notice>}
          {(dead || paid) && <button type="button" className="btn-p" onClick={another}>Order something else</button>}
          <button type="button" onClick={() => setPeek(true)}>Rewards, feedback and more</button>
        </div>
      </main>
    );
  }

  const eleven = moonEleven(items);
  const inSection = (c: string) => (c === "moon11" ? eleven : items.filter((i) => i.category === c));
  const cats = [...(eleven.length ? ["moon11"] : []), ...new Set(items.map((i) => i.category))]; // the signature dishes come first
  const heading = menu.table ? `Table ${menu.table}` : chosen && tableOk ? `Table ${chosen}` : "Order from your table";
  const gstNote = menu.gstMode === "inclusive" ? "Inclusive of GST" : menu.gstMode === "exclusive" ? `Prices exclude GST. ${menu.gstRateBp / 100}% GST is added to your bill` : null;
  const names = picks.map((id) => items.find((i) => i.id === id)?.name ?? "");
  const lines = items.filter((i) => cart[i.id]);
  const open1 = section && cats.includes(section) ? section : cats[0];
  const title = (c: string) => c === "moon11" ? "The Moon Eleven" : signatureSection(c, items.find((i) => i.category === c)?.categoryName ?? c);
  const money = <span><b>{count}</b> item(s) · <b>{rupees(total)}</b>{menu.gstMode === "exclusive" ? <span className="sub"> + {menu.gstRateBp / 100}% GST = <b>{rupees(total + Math.round((total * menu.gstRateBp) / 10000))}</b></span> : null}</span>;
  const top = (
    <header className="tray-top">
      {step === "tray" ? <div className="tray-left"><button type="button" onClick={() => { setHome(true); setPeek(!!order); }}>‹ Back</button><img src="/moon11-logo.png" alt="Moon :11 Cafe" /></div> : <button type="button" onClick={() => setStep("tray")}>‹ Add more</button>}
      {step === "tray" && <div className="row">
        <button type="button" disabled={!count} onClick={() => setPicks((p) => p.slice(0, -1))}>↶ Undo</button>
        <button type="button" disabled={!count} onClick={() => setPicks([])}>Clear</button>
      </div>}
    </header>
  );
  return (
    <main className="cust paper build">
      {top}
      <div className="tray-title">
        <h1>{step === "tray" ? "Build your tray" : "Your order"}</h1>
        <h2 className="paper-table">{heading}</h2>
      </div>
      {offWifi && menu.wifi && (
        <section className="paper-box" aria-label="Connect to our Wi-Fi" role="alert">
          <h2>Connect to our Wi-Fi to order</h2>
          <p>Orders can only be placed from inside the cafe. Open your phone's Wi-Fi settings, join our network, then come back to this page.</p>
          {menu.wifi.ssid && <p>Network: <b>{menu.wifi.ssid}</b></p>}
          {menu.wifi.password && <p>Password: <b>{menu.wifi.password}</b></p>}
          <div className="row">
            {menu.wifi.password && <button type="button" onClick={() => void navigator.clipboard?.writeText(menu.wifi!.password).catch(() => undefined)}>Copy password</button>}
            <button type="button" className="btn-p" onClick={() => void loadMenu()}>I have connected</button>
          </div>
          <p className="sub">You can also order at the counter.</p>
        </section>
      )}
      {menu.stopped && <div className="paper-box" role="alert"><span className="chip warn"><span aria-hidden="true">⚠</span> Some food is not available right now</span></div>}
      {step === "tray" ? <>
        <DishTray names={names} />
        <nav className="tray-chips" aria-label="Menu sections">
          {cats.map((c) => {
            const n = inSection(c).reduce((a, i) => a + (cart[i.id] ?? 0), 0);
            return <button key={c} type="button" aria-pressed={c === open1} onClick={(e) => { setSection(c); e.currentTarget.scrollIntoView?.({ behavior: "smooth", block: "nearest", inline: "center" }); }}>{title(c)}{n > 0 && <b>{n}</b>}</button>;
          })}
        </nav>
        <div className="tray-grid">
          {inSection(open1 ?? "").map((i) => {
            const src = dishPhoto(i.name), q = cart[i.id] ?? 0;
            return (
              <div key={i.id} className={q ? "tray-pick on" : "tray-pick"}>
                <button type="button" className="add" aria-label={`Add one ${i.name}`} disabled={!i.orderable || q >= i.maxQty} onClick={() => change(i, 1)}>
                  <span className="thumb">{src ? <img src={src} alt="" loading="lazy" /> : <i aria-hidden="true">{i.name[0]}</i>}</span>
                  <span className="nm">{signatureName(i.name) ?? i.name}</span>
                  <span className="unit plain">{[signatureName(i.name) && i.name, i.unitLabel].filter(Boolean).join(" · ") || "\u00a0"}</span>
                  <span className="buy"><span className="pr">{rupees(i.pricePaise)}</span><span className="plus" aria-hidden="true">+</span></span>
                </button>
                {q > 0 && <><span className="tray-count" aria-live="polite">{q}</span><button type="button" className="less" aria-label={`Remove one ${i.name}`} onClick={() => change(i, -1)}>−</button></>}
                {!i.orderable && <span className="chip warn"><span aria-hidden="true">⊘</span> {i.reason}</span>}
              </div>
            );
          })}
        </div>
        <p className="paper-foot">All prices in INR{gstNote ? ` • ${gstNote}` : ""}<br />Pictures are for illustration, not our own dishes. <a href="/dishes/credits.html">Picture credits</a><br /><b>Moon :11 Cafe</b></p>
        <div className="cust-bar">
          {money}
          <button type="button" className="btn-p" disabled={count === 0} onClick={() => { setStep("order"); window.scrollTo?.(0, 0); }}>Review order</button>
        </div>
      </> : <>
        <section className="paper-box" aria-label="In your order">
          {lines.map((i) => (
            <div key={i.id} className="order-line">
              <span>{signatureName(i.name) ?? i.name}{signatureName(i.name) && <><br /><span className="sub">{i.name}</span></>}<br /><b>{rupees(i.pricePaise * cart[i.id]!)}</b></span>
              <div className="stepper"><button type="button" aria-label={`Remove one ${i.name}`} onClick={() => change(i, -1)}>−</button><span aria-live="polite">{cart[i.id]}</span><button type="button" aria-label={`Add one ${i.name}`} disabled={cart[i.id]! >= i.maxQty} onClick={() => change(i, 1)}>+</button></div>
            </div>
          ))}
          {lines.length === 0 && <p>Your tray is empty.</p>}
        </section>
        {menu.tables && (
          <section className="paper-box" aria-label="Your table">
            <h2>Which table are you at?</h2>
            {menu.tables.length === 0 ? <p>No tables are open for ordering. Please ask the staff.</p>
              : <div className="row" role="group" aria-label="Choose your table">{menu.tables.map((t) => <button key={t} type="button" className={chosen === t ? "btn-p" : undefined} aria-pressed={chosen === t} onClick={() => pick(t)}>{t}</button>)}</div>}
          </section>
        )}
        <section className="paper-box" aria-label="Your details">
          <h2>Your details</h2>
          <label className="field"><span>Mobile number (required)</span><input inputMode="numeric" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} aria-label="Mobile number" placeholder="10-digit number" /></label>
          <label className="field"><span>Name (optional)</span><input value={name} onChange={(e) => setName(e.target.value)} aria-label="Name" maxLength={40} /></label>
          <label className="field"><span>Note for the kitchen (optional)</span><input value={note} onChange={(e) => setNote(e.target.value)} aria-label="Note for the kitchen" maxLength={menu.limits.noteChars} /></label>
          <p className="sub">We use your number only to identify this order and to reach you about it.</p>
        </section>
        {err && <Notice kind="bad" onClose={() => setErr(null)}>{err}</Notice>}
        <div className="cust-bar">
          {money}
          <button type="button" className="btn-p" disabled={busy || count === 0 || !phoneOk || !tableOk || offWifi} onClick={() => void send()}>{busy ? "Sending…" : "Place order"}</button>
        </div>
        {count > 0 && !tableOk && <p className="sub" style={{ textAlign: "center" }}>Choose your table above to place the order.</p>}
        {count > 0 && tableOk && !phoneOk && <p className="sub" style={{ textAlign: "center" }}>Enter a valid 10-digit mobile number to place the order.</p>}
      </>}
    </main>
  );
}
