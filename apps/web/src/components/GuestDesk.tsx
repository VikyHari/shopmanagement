import { useEffect, useState } from "react";
import { api, useFetch } from "../api";
import { useAuth } from "../auth";
import { Field, Notice, errText } from "./ui";

interface Card { phone: string; name: string | null; stamps: number; needed: number; reward: string; freeReady: number }
interface Settings { reviewUrl: string; instagramUrl: string; rewardsOn: boolean; stampsNeeded: number; reward: string; minBillPaise: number; feedback: { message: string; at: string }[] }

/** Counter side of the customer's home screen: stamp cards, and for owners the links and the suggestion box. */
export default function GuestDesk() {
  const { can } = useAuth();
  const [phone, setPhone] = useState(""), [card, setCard] = useState<Card | null>(null);
  const [flash, setFlash] = useState<{ kind: "ok" | "bad"; text: string } | null>(null);
  const run = async (fn: () => Promise<Card>, ok?: string) => {
    try { setCard(await fn()); if (ok) setFlash({ kind: "ok", text: ok }); } catch (e) { setCard(null); setFlash({ kind: "bad", text: errText(e) }); }
  };
  return (
    <>
      {flash && <Notice kind={flash.kind} onClose={() => setFlash(null)}>{flash.text}</Notice>}
      <div className="card">
        <h2>Stamp cards</h2>
        <p className="sub">Phone orders that reach the smallest bill get a stamp by themselves when paid. For a counter bill, find the card and add one.</p>
        <Field label="Customer's mobile number"><input inputMode="numeric" value={phone} onChange={(e) => { setPhone(e.target.value); setCard(null); }} /></Field>
        <button type="button" disabled={phone.replace(/\D/g, "").length < 10} onClick={() => void run(() => api<Card>("GET", `/rewards/${encodeURIComponent(phone.trim())}`))}>Find card</button>
        {card && <>
          <p><b>{card.name ?? card.phone}</b>: {card.stamps} stamp(s), {card.needed} needed for a free {card.reward}.</p>
          <div className="row">
            <button type="button" onClick={() => void run(() => api<Card>("POST", `/rewards/${card.phone}/stamp`, {}), "Stamp added")}>Add 1 stamp</button>
            <button type="button" className="btn-p" disabled={card.freeReady < 1} onClick={() => void run(() => api<Card>("POST", `/rewards/${card.phone}/redeem`, {}), `Give one free ${card.reward}`)}>Give free {card.reward}</button>
          </div>
        </>}
      </div>
      {(can("billing.config") || can("reports.business")) && <GuestSettings canEdit={can("billing.config")} />}
    </>
  );
}

function GuestSettings({ canEdit }: { canEdit: boolean }) {
  const { data, reload } = useFetch<Settings>("/guest-settings");
  const [f, setF] = useState<Omit<Settings, "feedback"> | null>(null);
  const [flash, setFlash] = useState<{ kind: "ok" | "bad"; text: string } | null>(null);
  useEffect(() => { if (data && !f) setF({ reviewUrl: data.reviewUrl, instagramUrl: data.instagramUrl, rewardsOn: data.rewardsOn, stampsNeeded: data.stampsNeeded, reward: data.reward, minBillPaise: data.minBillPaise ?? 0 }); }, [data, f]);
  if (!data?.feedback || !f) return null;
  const save = async () => {
    try { await api("POST", "/guest-settings", f); await reload(); setFlash({ kind: "ok", text: "Saved" }); } catch (e) { setFlash({ kind: "bad", text: errText(e) }); }
  };
  return (
    <>
      {canEdit && (
        <div className="card">
          <h2>Customer home screen</h2>
          {flash && <Notice kind={flash.kind} onClose={() => setFlash(null)}>{flash.text}</Notice>}
          <Field label="Google review link (leave empty to hide)"><input value={f.reviewUrl} placeholder="https://" onChange={(e) => setF({ ...f, reviewUrl: e.target.value })} /></Field>
          <Field label="Instagram link (leave empty to hide)"><input value={f.instagramUrl} placeholder="https://" onChange={(e) => setF({ ...f, instagramUrl: e.target.value })} /></Field>
          <label className="sub"><input type="checkbox" checked={f.rewardsOn} onChange={(e) => setF({ ...f, rewardsOn: e.target.checked })} /> Stamp card is running</label>
          <div className="row">
            <Field label="Stamps needed"><input inputMode="numeric" value={f.stampsNeeded} onChange={(e) => setF({ ...f, stampsNeeded: Number(e.target.value.replace(/\D/g, "")) || 0 })} /></Field>
            <Field label="Smallest bill for a stamp (₹, 0 = any)"><input inputMode="numeric" value={f.minBillPaise / 100} onChange={(e) => setF({ ...f, minBillPaise: (Number(e.target.value.replace(/\D/g, "")) || 0) * 100 })} /></Field>
            <Field label="Free item"><input value={f.reward} onChange={(e) => setF({ ...f, reward: e.target.value })} /></Field>
          </div>
          <button type="button" className="btn-p" disabled={f.stampsNeeded < 1 || f.stampsNeeded > 30 || !f.reward.trim()} onClick={() => void save()}>Save</button>
        </div>
      )}
      <div className="card">
        <h2>Suggestion box</h2>
        {data.feedback.length === 0 ? <p className="sub">No notes yet.</p> : <ul>{data.feedback.map((x, i) => <li key={i}>{x.message} <span className="sub">· {new Date(x.at).toLocaleDateString("en-IN")}</span></li>)}</ul>}
      </div>
    </>
  );
}
