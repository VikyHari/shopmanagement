import { type ReactNode, useEffect, useRef } from "react";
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
  return <p className={`chip ${kind} notice`} role={kind === "bad" ? "alert" : "status"}><span aria-hidden="true">{icon}</span> {children}</p>;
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
