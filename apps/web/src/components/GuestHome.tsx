import { useCallback, useEffect, useState } from "react";
import { ApiError, api } from "../api";
import { Modal, Notice, errText } from "./ui";
import Sudoku from "./Sudoku";

interface Home { reviewUrl: string; instagramUrl: string; rewards: { needed: number; reward: string } | null; wifi: { ssid: string; password: string } | null }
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
  const row = (icon: string, label: string, onClick: () => void) => <button type="button" className="guest-row" onClick={onClick}><span aria-hidden="true">{icon}</span>{label}</button>;
  const link = (icon: string, label: string, url: string) => <a className="guest-row" href={url} target="_blank" rel="noopener noreferrer"><span aria-hidden="true">{icon}</span>{label}</a>;
  const rewards = home?.rewards;
  return (
    <main className="cust guest">
      <header className="guest-cover"><img src="/moon11-logo.png" alt="" /><h1>Moon :11 Cafe</h1><p>Where taste meets moonlight</p></header>
      {flash && <Notice kind={flash.kind} onClose={() => setFlash(null)}>{flash.text}</Notice>}
      {rewards && (card
        ? <section className="guest-card" aria-label="Your stamp card">
            <p><b>{Math.min(card.stamps, card.needed)} / {card.needed}</b> stamps towards a free {card.reward}</p>
            <ol className="stamps" aria-hidden="true">{Array.from({ length: card.needed }, (_, i) => <li key={i} className={i < card.stamps ? "on" : undefined}>{i < card.stamps ? "✓" : ""}</li>)}</ol>
            {card.freeReady > 0 ? <p className="chip ok"><span aria-hidden="true">✓</span> Your free {card.reward} is ready: tell the counter your mobile number.</p>
              : <p className="sub">One stamp for each paid order. Card for {card.phone}.</p>}
            <button type="button" onClick={() => void loadCard()}>Refresh</button>
          </section>
        : row("♥", "Start earning rewards", () => setPanel("join")))}
      {row("☰", menuLabel, onMenu)}
      {home?.reviewUrl && link("★", "Leave a Google review", home.reviewUrl)}
      {home?.wifi && row("≋", "Connect to Wi-Fi", () => setPanel("wifi"))}
      {row("✉", "Suggestion box", () => setPanel("box"))}
      {row("▦", "Play Sudoku", () => setPanel("sudoku"))}
      {home?.instagramUrl && link("◎", "Follow us on Instagram", home.instagramUrl)}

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
