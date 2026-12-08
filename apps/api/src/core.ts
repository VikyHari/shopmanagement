import { randomBytes, createHash } from "node:crypto";
import type { Db } from "./db.js";

export interface Ctx {
  db: Db;
  now: () => string; // UTC ISO-8601; injectable for tests
}

export class AppError extends Error {
  constructor(
    public code: string,
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Time-sortable unique id: 9 base36 time chars + 16 hex random chars. */
export function newId(): string {
  return Date.now().toString(36).padStart(9, "0") + randomBytes(8).toString("hex");
}

export const sha256 = (s: string): string => createHash("sha256").update(s).digest("hex");

export const defaultNow = (): string => new Date().toISOString();

// ---- business day (A-06, Q-10): IST, day rolls over at the cut-off hour so late-night sales belong to the day they started ----
export const BUSINESS_DAY_CUTOFF_HOUR_IST = 4;
const IST_MS = 5.5 * 3_600_000;

export function businessDay(iso: string): string {
  return new Date(Date.parse(iso) + IST_MS - BUSINESS_DAY_CUTOFF_HOUR_IST * 3_600_000).toISOString().slice(0, 10);
}

/** [start, end) UTC ISO bounds of a business day given as YYYY-MM-DD. */
export function businessDayRange(date: string): { start: string; end: string } {
  const start = Date.parse(`${date}T00:00:00Z`) + BUSINESS_DAY_CUTOFF_HOUR_IST * 3_600_000 - IST_MS;
  return { start: new Date(start).toISOString(), end: new Date(start + 86_400_000).toISOString() };
}
