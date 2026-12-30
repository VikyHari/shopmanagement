import { type ReactNode, useEffect, useRef, useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ApiError } from "../api";

export function PageHeader({ title, sub, children }: { title: string; sub?: string; children?: ReactNode }) {
  return (
    <header className="top">
      <div><h1>{title}</h1>{sub && <div className="sub">{sub}</div>}</div>
      {children && <div className="tools">{children}</div>}
    </header>
  );
}

/** Errors and confirmations always carry an icon and words, never colour alone. */
export function Notice({ kind, children }: { kind: "ok" | "bad" | "warn"; children: ReactNode }) {
  const icon = kind === "ok" ? "✓" : kind === "bad" ? "⚠" : "⏳";
  const place = useRef<HTMLElement | null>(null);
  const [near, setNear] = useState<HTMLElement | null>(null);
  const [floating, setFloating] = useState(false); // the pressed button is gone: show it at the bottom of the screen instead
  const said = typeof children === "string" ? children : Array.isArray(children) ? children.join("") : "";
  // the answer to a button press is shown under that button, not at the top of a long page
  useLayoutEffect(() => {
    if (!pressed || Date.now() - pressed.at > 30_000) return;
    if (!pressed.button.isConnected) { setFloating(true); return () => setFloating(false); }
    const host = document.createElement("div");
    host.className = "notice-here";
    pressed.button.insertAdjacentElement("afterend", host);
    place.current = host;
    setNear(host);
    host.scrollIntoView?.({ block: "nearest" });
    return () => { host.remove(); place.current = null; setNear(null); };
  }, [kind, said]);
  // the button can go away with its card (an approved row, say): the message must still be in view
  useEffect(() => { if (near && !near.isConnected) { setNear(null); setFloating(true); } });
  const message = <p className={`chip ${kind} notice${floating && !near ? " notice-float" : ""}`} role={kind === "bad" ? "alert" : "status"}><span aria-hidden="true">{icon}</span> {children}</p>;
  return near ? createPortal(message, near) : message;
}

let pressed: { button: Element; at: number } | null = null;
if (typeof document !== "undefined") {
  document.addEventListener("click", (e) => {
    const button = e.target instanceof Element ? e.target.closest("button") : null;
    if (button) pressed = { button, at: Date.now() };
  }, true);
}

export const errText = (e: unknown) => (e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e));

export function Loading({ error, loading }: { error: ApiError | null; loading: boolean }) {
  if (error) return <Notice kind="bad">{error.message}</Notice>;
  if (loading) return <p className="sub" role="status">Loading…</p>;
  return null;
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="field">{label}{children}</label>;
}

/** A form that opens fixed at the top of the screen, always in view, with its title and buttons pinned. Esc or the close button leaves it. */
export function Modal({ title, onClose, footer, children }: { title: string; onClose: () => void; footer: ReactNode; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    box.current?.querySelector<HTMLElement>("input,select")?.focus();
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") closeRef.current(); };
    window.addEventListener("keydown", key);
    return () => { document.body.style.overflow = prev; window.removeEventListener("keydown", key); };
  }, []);
  return createPortal(
    <div className="sheet-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title} ref={box}>
        <div className="sheet-head"><h2>{title}</h2><button type="button" className="sheet-x" onClick={onClose} aria-label="Close">✕</button></div>
        <div className="sheet-body">{children}</div>
        <div className="sheet-foot">{footer}</div>
      </div>
    </div>,
    document.body,
  );
}
