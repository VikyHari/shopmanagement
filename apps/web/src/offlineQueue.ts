import { ApiError, api } from "./api";

/**
 * Durable local queue for sales rung while the till cannot reach the server.
 * Kept in localStorage (survives reloads and restarts). If it cannot be written, the sale is NOT taken offline: better to refuse than to lose it.
 * The server is the only source of a real bill number; until then each entry is a pending sale with a local number.
 */
export interface QueuedSale {
  clientSaleId: string; userId: string; userName: string; localNo: string; clientAt: string; expectedPayablePaise: number; service?: "dine_in" | "takeaway"; tableLabel?: string;
  lines: { productId: string; qtyMilli: number; name: string; unitPaise: number; note?: string }[];
  payments: { method: "cash" | "upi" | "card"; amountPaise: number; reference?: string }[];
  status: "pending" | "retry" | "conflict"; message?: string; conflictId?: string;
}
const QUEUE = "cipl.offline.queue.v1", COUNTER = "cipl.offline.counter.v1", CATALOG = "cipl.offline.catalog.v1";

const read = <T,>(key: string, fallback: T): T => { try { const t = localStorage.getItem(key); return t ? (JSON.parse(t) as T) : fallback; } catch { return fallback; } };
export const loadQueue = (): QueuedSale[] => read<QueuedSale[]>(QUEUE, []);
const saveQueue = (q: QueuedSale[]): boolean => { try { localStorage.setItem(QUEUE, JSON.stringify(q)); return true; } catch { return false; } };

/** True when the failure is "could not reach the server" rather than "the server said no". */
export const isNetworkError = (e: unknown): boolean =>
  e instanceof TypeError || (e instanceof ApiError && (e.status === 0 || e.status === 502 || e.status === 503 || e.status === 504));

/** Save a sale on this device. Returns the stored entry, or null if it could not be stored durably. */
export function enqueue(s: Omit<QueuedSale, "localNo" | "status">): QueuedSale | null {
  const q = loadQueue();
  if (q.some((x) => x.clientSaleId === s.clientSaleId)) return q.find((x) => x.clientSaleId === s.clientSaleId)!; // a double tap cannot queue it twice
  const n = read<number>(COUNTER, 0) + 1;
  const entry: QueuedSale = { ...s, localNo: `OFF-${String(n).padStart(4, "0")}`, status: "pending" };
  try { localStorage.setItem(COUNTER, String(n)); } catch { return null; }
  return saveQueue([...q, entry]) ? entry : null;
}

export interface SyncSummary { synced: number; conflicts: number; retry: number; offline: boolean }
type Result = { clientSaleId: string; status: "synced" | "duplicate" | "conflict" | "retry"; billNo?: string; conflictId?: string; message?: string };

/** Send this person's waiting sales. Sales leave the queue only when the server confirms a bill or keeps a conflict record for an owner. */
export async function syncQueue(userId: string): Promise<SyncSummary> {
  const mine = loadQueue().filter((x) => x.userId === userId && (x.status === "pending" || x.status === "retry"));
  if (mine.length === 0) return { synced: 0, conflicts: 0, retry: 0, offline: false };
  let results: Result[];
  try {
    const body = { sales: mine.slice(0, 50).map((x) => ({ clientSaleId: x.clientSaleId, clientAt: x.clientAt, expectedPayablePaise: x.expectedPayablePaise, service: x.service, tableLabel: x.tableLabel, lines: x.lines.map((l) => ({ productId: l.productId, qtyMilli: l.qtyMilli, note: l.note })), payments: x.payments })) };
    results = (await api<{ results: Result[] }>("POST", "/sales/offline-sync", body)).results;
  } catch (e) {
    if (isNetworkError(e)) return { synced: 0, conflicts: 0, retry: 0, offline: true };
    throw e;
  }
  const by = new Map(results.map((r) => [r.clientSaleId, r]));
  let synced = 0, conflicts = 0, retry = 0;
  const next: QueuedSale[] = [];
  for (const x of loadQueue()) {
    const r = by.get(x.clientSaleId);
    if (!r) { next.push(x); continue; }
    if (r.status === "synced" || r.status === "duplicate") { synced++; continue; }
    if (r.status === "conflict") { conflicts++; next.push({ ...x, status: "conflict", message: r.message, conflictId: r.conflictId }); continue; }
    retry++; next.push({ ...x, status: "retry", message: r.message });
  }
  saveQueue(next);
  return { synced, conflicts, retry, offline: false };
}

/** A conflict stays visible here until the person dismisses it; the server keeps its own permanent record. */
export function dismissConflict(clientSaleId: string) { saveQueue(loadQueue().filter((x) => !(x.clientSaleId === clientSaleId && x.status === "conflict"))); }

export const saveCatalog = (items: unknown[]) => { try { localStorage.setItem(CATALOG, JSON.stringify({ at: new Date().toISOString(), items })); } catch { /* the cache is a convenience only */ } };
export const loadCatalog = <T,>(): { at: string; items: T[] } | null => read<{ at: string; items: T[] } | null>(CATALOG, null);
