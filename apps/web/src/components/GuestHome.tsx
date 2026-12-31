import { useCallback, useEffect, useState } from "react";
import { ApiError, api } from "../api";
import { Modal, Notice, errText } from "./ui";
import Sudoku from "./Sudoku";
import MoonIntro from "./MoonIntro";

const ICONS = {
  menu: "M7 3v8a2 2 0 0 0 4 0V3M9 3v18M17 21v-8m0 0c-2 0-3-2-3-5s1-5 3-5v10z",
  star: "M12 3l2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 16.8 6.6 19.7l1.1-6.1-4.5-4.2 6.1-.8z",
  wifi: "M3 9a14 14 0 0 1 18 0M6 13a9 9 0 0 1 12 0M9.5 16.5a4 4 0 0 1 5 0M12 20h.01",
  note: "M4 5h16v11H9l-5 4zM8 9h8M8 12h5",
  grid: "M4 4h16v16H4zM4 9.3h16M4 14.6h16M9.3 4v16M14.6 4v16",
  camera: "M4 4h16v16H4zM12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7zM17 7h.01",
};
type IconName = keyof typeof ICONS;
const Icon = ({ name }: { name: IconName }) => <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={ICONS[name]} /></svg>;

interface Home { reviewUrl: string; instagramUrl: string; rewards: { needed: number; reward: string; minBillPaise?: number } | null; wifi: { ssid: string; password: string } | null }
interface Card { phone: string; name: string | null; stamps: number; needed: number; reward: string; freeReady: number }
const KEY = "cipl.rewards.phone";
const remembered = () => { try { return localStorage.getItem(KEY) ?? ""; } catch { return ""; } };

/** The first screen after scanning the table QR: the stamp card, the menu, and the little extras. */
export default function GuestHome({ token, onMenu, menuLabel = "View menu" }: { token: string; onMenu: () => void; menuLabel?: string }) {
  const [home, setHome] = useState<Home | null>(null);
  const [card, setCard] = useState<Card | null>(null);
  const [panel, setPanel] = useState<"join" | "wifi" | "box" | "sudoku" | null>(null);
  const [phone, setPhone] = useState(""), [name, setName] = useState(""), [message, setMessage] = useState("");
  const [flash, setFlash] = useState<{ kind: "ok" | "bad"; text: string } | null>(null);
  useEffect(() => { void api<Home>("GET", `/public/home/${token}`).then(setHome).catch(() => undefined); }, [token]);
  const loadCard = useCallback(async () => {
    const p = remembered();
    if (p) await api<Card>("POST", "/public/rewards/card", { phone: p }).then(setCard).catch((e) => { if (e instanceof ApiError && e.status === 404) setCard(null); });
  }, []);
  useEffect(() => { void loadCard(); }, [loadCard]);
  const phoneOk = /^[6-9]\d{9}$/.test(phone.replace(/\D/g, "").replace(/^(91|0)(?=\d{10}$)/, ""));
  const close = () => setPanel(null);

  async function join() {
    try {
      const c = await api<Card>("POST", "/public/rewards/join", { token, phone, name: name || undefined });
      try { localStorage.setItem(KEY, c.phone); } catch { /* optional */ }
      setCard(c); close();
    } catch (e) { setFlash({ kind: "bad", text: errText(e) }); }
  }
  async function sendBox() {
    try { await api("POST", "/public/feedback", { token, message }); setMessage(""); close(); setFlash({ kind: "ok", text: "Thank you. Your note has reached us." }); }
    catch (e) { setFlash({ kind: "bad", text: errText(e) }); }
  }
  const tile = (icon: IconName, label: string, onClick: () => void) => <button type="button" className="guest-tile" onClick={onClick}><Icon name={icon} /><b>{label}</b></button>;
  const link = (icon: IconName, label: string, url: string) => <a className="guest-tile" href={url} target="_blank" rel="noopener noreferrer"><Icon name={icon} /><b>{label}</b></a>;
  const rewards = home?.rewards;
  const order = rewards?.minBillPaise ? `paid order of ₹${rewards.minBillPaise / 100} or more` : "paid order";
  const needed = card?.needed ?? rewards?.needed ?? 0, stamps = card?.stamps ?? 0;
  return (
    <main className="cust guest">
      <MoonIntro />
      <header className="guest-cover"><img src="/moon11-logo.png" alt="" /><h1>Moon :11 Cafe</h1><p>Where taste meets moonlight</p></header>
      {flash && <Notice kind={flash.kind} onClose={() => setFlash(null)}>{flash.text}</Notice>}
      {rewards && (
        <section className="loyal" aria-label={card ? "Your stamp card" : "Loyalty card"}>
          <p className="loyal-kicker">Moon loyalty card</p>
          <h2>{card?.freeReady ? `Your free ${card.reward} is ready!` : `Your free ${card?.reward ?? rewards.reward} is waiting`}</h2>
          <ol className="stamps" aria-hidden="true">{Array.from({ length: needed }, (_, i) => <li key={i} className={i < stamps ? "on" : undefined}>{i < stamps ? "☾" : i + 1}</li>)}</ol>
          {card ? <>
            <p><b>{Math.min(stamps, needed)} / {needed}</b> stamps towards a free {card.reward}</p>
            <p className="loyal-sub">{card.freeReady > 0 ? "Tell the counter your mobile number." : `One stamp for each ${order}. Card for ${card.phone}.`}</p>
            <button type="button" onClick={() => void loadCard()}>Refresh</button>
          </> : <>
            <p className="loyal-sub">Collect {needed} stamps, one for each {order}.</p>
            <button type="button" onClick={() => setPanel("join")}>Start earning rewards</button>
          </>}
        </section>
      )}
      <button type="button" className="guest-menu" onClick={onMenu}><Icon name="menu" /><span><b>{menuLabel}</b><small>Pick your food and build your tray</small></span><i aria-hidden="true">›</i></button>
      <div className="guest-tiles">
        {home?.reviewUrl && link("star", "Leave a Google review", home.reviewUrl)}
        {home?.wifi && tile("wifi", "Connect to Wi-Fi", () => setPanel("wifi"))}
        {tile("note", "Suggestion box", () => setPanel("box"))}
        {tile("grid", "Play Sudoku", () => setPanel("sudoku"))}
        {home?.instagramUrl && link("camera", "Follow us on Instagram", home.instagramUrl)}
      </div>

      {panel === "join" && rewards && (
        <Modal title="Earn rewards" size="small" onClose={close} footer={<button type="button" className="btn-p" disabled={!phoneOk} onClick={() => void join()}>Get my stamp card</button>}>
          <p>Collect {rewards.needed} stamps to get a free {rewards.reward}.</p>
          <label className="field">Mobile number<input inputMode="numeric" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="10-digit number" /></label>
          <label className="field">Name (optional)<input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} /></label>
          <p className="sub">We keep your number only to count your stamps.</p>
        </Modal>
      )}
      {panel === "wifi" && home?.wifi && (
        <Modal title="Our Wi-Fi" size="small" onClose={close} footer={<button type="button" className="btn-p" onClick={close}>Done</button>}>
          <p>Network: <b>{home.wifi.ssid}</b></p>
          {home.wifi.password && <><p>Password: <b>{home.wifi.password}</b></p><button type="button" onClick={() => void navigator.clipboard?.writeText(home.wifi!.password).catch(() => undefined)}>Copy password</button></>}
          <p className="sub">Open your phone's Wi-Fi settings and join this network.</p>
        </Modal>
      )}
      {panel === "box" && (
        <Modal title="Suggestion box" size="small" onClose={close} footer={<button type="button" className="btn-p" disabled={!message.trim()} onClick={() => void sendBox()}>Send</button>}>
          <p className="sub">Speak freely. Your note is anonymous: we do not record who sent it.</p>
          <label className="field">What did you like, and what can we do better?<textarea rows={5} maxLength={1000} value={message} onChange={(e) => setMessage(e.target.value)} /></label>
        </Modal>
      )}
      {panel === "sudoku" && <Modal title="Sudoku" size="small" onClose={close} footer={<button type="button" onClick={close}>Done</button>}><Sudoku /></Modal>}
    </main>
  );
}
