import { useCallback, useEffect, useState } from "react";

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
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(path !== null);
  const reload = useCallback(async () => {
    if (path === null) return;
    try {
      setData(await api<T>("GET", path));
      setError(null);
    } catch (e) {
      setError(e instanceof ApiError ? e : new ApiError("error", String(e), 0));
    } finally {
      setLoading(false);
    }
  }, [path]);
  useEffect(() => {
    void reload();
    if (!refreshMs) return;
    const t = setInterval(() => void reload(), refreshMs);
    return () => clearInterval(t);
  }, [reload, refreshMs]);
  return { data, error, loading, reload };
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
