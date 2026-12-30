import { useCallback, useEffect, useState, useRef } from "react";

export class ApiError extends Error {
  constructor(public code: string, message: string, public status: number) {
    super(message);
  }
}

/** One call to the API. Cookies carry the session; the header is the CSRF guard the server requires. */
export async function api<T>(method: "GET" | "POST" | "PATCH", path: string, body?: unknown, idempotencyKey?: string): Promise<T> {
  const headers: Record<string, string> = { "X-Requested-With": "cipl" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
  const res = await fetch(`/api${path}`, { method, headers, credentials: "same-origin", body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) throw new ApiError(data?.code ?? "error", data?.message ?? `Request failed (${res.status})`, res.status);
  return data as T;
}

export const newKey = () => crypto.randomUUID();

export function useFetch<T>(path: string | null, refreshMs?: number) {
  // what was loaded is kept with the path it came from, so one screen's figures are never shown as another's
  const [got, setGot] = useState<{ path: string; data: T | null; error: ApiError | null } | null>(null);
  const latest = useRef(path);
  latest.current = path;
  const reload = useCallback(async () => {
    if (path === null) return;
    try {
      const data = await api<T>("GET", path);
      if (latest.current === path) setGot({ path, data, error: null });
    } catch (e) {
      const error = e instanceof ApiError ? e : new ApiError("error", String(e), 0);
      if (latest.current === path) setGot((g) => ({ path, data: g?.path === path ? g.data : null, error }));
    }
  }, [path]);
  useEffect(() => {
    void reload();
    if (!refreshMs) return;
    const t = setInterval(() => { if (document.visibilityState !== "hidden") void reload(); }, refreshMs);
    const back = () => { if (document.visibilityState === "visible") void reload(); }; // fresh as soon as the screen is looked at again
    document.addEventListener("visibilitychange", back);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", back); };
  }, [reload, refreshMs]);
  const mine = got !== null && got.path === path ? got : null;
  return { data: mine?.data ?? null, error: mine?.error ?? null, loading: path !== null && !mine, reload };
}

/** "125.50" -> 12550 paise. Returns null when the text is not a valid amount. */
export function parseRupees(text: string): number | null {
  const t = text.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const [r, p = ""] = t.split(".");
  return Number(r) * 100 + Number(p.padEnd(2, "0"));
}

export const UNITS = {
  g: { label: "kg", factor: 1_000_000 },
  ml: { label: "L", factor: 1_000_000 },
  pcs: { label: "pcs", factor: 1000 },
} as const;
export type BaseUom = keyof typeof UNITS;

/** Quantity in milli-units of the base unit -> "9.5 kg" / "42 pcs". */
export function fmtQty(milli: number, uom: string): string {
  const u = UNITS[uom as BaseUom] ?? { label: uom, factor: 1000 };
  return `${Number((milli / u.factor).toFixed(3))} ${u.label}`;
}
