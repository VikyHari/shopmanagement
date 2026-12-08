import { type ReactNode } from "react";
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
