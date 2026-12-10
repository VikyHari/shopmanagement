import { audit } from "./audit.js";
import type { AuthUser } from "./auth.js";
import { AppError, type Ctx, businessDay, newId } from "./core.js";
import { CHECKLISTS, SAFE_RANGES } from "./playbook.js";

const rows = <T>(ctx: Ctx, sql: string, ...a: (string | number)[]) => ctx.db.prepare(sql).all(...a) as T[];

export type TempKind = keyof typeof SAFE_RANGES;

export const inSafeRange = (kind: TempKind, c10: number): boolean => {
  const r = SAFE_RANGES[kind];
  return "max" in r ? c10 <= r.max * 10 : c10 >= r.min * 10;
};

const canRecord = (u: AuthUser) => ["pos.sell", "stock.count", "cash.close", "reports.business"].some((p) => u.permissions.has(p));
const need = (u: AuthUser) => { if (!canRecord(u)) throw new AppError("forbidden", 403, "You do not have permission for this"); };

/** Record a temperature. A reading outside the safe range must say what was done about it. */
export function logTemperature(ctx: Ctx, actor: AuthUser, i: { kind: string; place: string; readingC: number; actionTaken?: string }) {
  need(actor);
  if (!(i.kind in SAFE_RANGES)) throw new AppError("bad_kind", 400, "Kind must be chiller, freezer or hot_hold");
  if (!i.place?.trim()) throw new AppError("place_required", 400, "Say which chiller, freezer or dish this reading is for");
  if (!Number.isFinite(i.readingC) || i.readingC < -60 || i.readingC > 150) throw new AppError("bad_reading", 400, "Enter the temperature in degrees C, between -60 and 150");
  const c10 = Math.round(i.readingC * 10);
  const ok = inSafeRange(i.kind as TempKind, c10);
  if (!ok && !i.actionTaken?.trim()) throw new AppError("action_required", 400, `${SAFE_RANGES[i.kind as TempKind].label}. Write what you did about it (moved stock, called repair, discarded food...).`);
  const id = newId();
  ctx.db.prepare("INSERT INTO temp_log (id, kind, place, reading_c10, in_range, action_taken, business_day, logged_by, logged_at) VALUES (?,?,?,?,?,?,?,?,?)")
    .run(id, i.kind, i.place.trim(), c10, ok ? 1 : 0, i.actionTaken?.trim() || null, businessDay(ctx.now()), actor.id, ctx.now());
  audit(ctx, { userId: actor.id, action: ok ? "safety.temp" : "safety.temp.out_of_range", entityType: "temp_log", entityId: id, newValue: { kind: i.kind, place: i.place.trim(), readingC: c10 / 10, action: i.actionTaken ?? null } });
  return { id, inRange: ok, message: ok ? "Recorded." : `Recorded as OUT OF RANGE. ${SAFE_RANGES[i.kind as TempKind].label}.` };
}

export function tickChecklist(ctx: Ctx, actor: AuthUser, i: { itemKey: string; readingC?: number; place?: string; actionTaken?: string; note?: string }) {
  need(actor);
  const item = CHECKLISTS.find((c) => c.key === i.itemKey);
  if (!item) throw new AppError("bad_item", 400, "Unknown checklist item");
  const day = businessDay(ctx.now());
  if (ctx.db.prepare("SELECT 1 FROM checklist_done WHERE item_key = ? AND business_day = ?").get(i.itemKey, day)) return { id: null, already: true, inRange: true };
  let c10: number | null = null;
  let inRange = true;
  if (item.needsReading) {
    if (i.readingC === undefined || !Number.isFinite(i.readingC)) throw new AppError("reading_required", 400, "This item needs the temperature reading");
    // a reading is checked against the safe range and kept in the temperature log too
    const kind: TempKind = i.itemKey.includes("chiller") ? "chiller" : i.itemKey.includes("freezer") ? "freezer" : "hot_hold";
    const place = i.place?.trim() || (kind === "chiller" ? "Chiller" : kind === "freezer" ? "Freezer" : "Hot food");
    inRange = logTemperature(ctx, actor, { kind, place, readingC: i.readingC, actionTaken: i.actionTaken }).inRange;
    c10 = Math.round(i.readingC * 10);
  }
  const id = newId();
  ctx.db.prepare("INSERT INTO checklist_done (id, item_key, business_day, reading_c10, note, done_by, done_at) VALUES (?,?,?,?,?,?,?)").run(id, i.itemKey, day, c10, i.note?.trim() || null, actor.id, ctx.now());
  audit(ctx, { userId: actor.id, action: "safety.checklist", entityType: "checklist_done", entityId: id, newValue: { itemKey: i.itemKey } });
  return { id, already: false, inRange };
}

export function addLicence(ctx: Ctx, actor: AuthUser, i: { name: string; number: string; authority?: string; validFrom?: string; expiresOn: string }) {
  if (!actor.permissions.has("billing.config") && !actor.permissions.has("product.write")) throw new AppError("forbidden", 403, "You do not have permission for this");
  if (!i.name?.trim() || !i.number?.trim()) throw new AppError("bad_licence", 400, "Licence name and number are required");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(i.expiresOn)) throw new AppError("bad_date", 400, "Enter the expiry date as YYYY-MM-DD");
  const id = newId();
  ctx.db.prepare("INSERT INTO licence (id, name, number, authority, valid_from, expires_on, recorded_by, recorded_at) VALUES (?,?,?,?,?,?,?,?)")
    .run(id, i.name.trim(), i.number.trim(), i.authority?.trim() || null, i.validFrom || null, i.expiresOn, actor.id, ctx.now());
  audit(ctx, { userId: actor.id, action: "safety.licence", entityType: "licence", entityId: id, newValue: { name: i.name.trim(), number: i.number.trim(), expiresOn: i.expiresOn } });
  return { id };
}

/** Newest record per licence name, with days to expiry. A renewal is just a new record. */
export function licences(ctx: Ctx) {
  const today = businessDay(ctx.now());
  const all = rows<{ id: string; name: string; number: string; authority: string | null; valid_from: string | null; expires_on: string; recorded_at: string }>(ctx,
    "SELECT id, name, number, authority, valid_from, expires_on, recorded_at FROM licence ORDER BY rowid");
  const latest = new Map<string, (typeof all)[number]>();
  for (const l of all) latest.set(l.name.toLowerCase(), l);
  return [...latest.values()].map((l) => {
    const days = Math.floor((Date.parse(`${l.expires_on}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
    return { id: l.id, name: l.name, number: l.number, authority: l.authority, validFrom: l.valid_from, expiresOn: l.expires_on, daysLeft: days,
      status: days < 0 ? "expired" : days <= 60 ? "expiring" : "valid" };
  }).sort((a, b) => a.daysLeft - b.daysLeft);
}

/** What is done and what is missing for a business day, plus anything unsafe. */
export function complianceToday(ctx: Ctx, day = businessDay(ctx.now())) {
  const done = new Map(rows<{ item_key: string; reading_c10: number | null; done_by: string; done_at: string; n: string }>(ctx,
    "SELECT c.item_key, c.reading_c10, c.done_by, c.done_at, u.full_name n FROM checklist_done c JOIN user u ON u.id = c.done_by WHERE c.business_day = ?", day).map((r) => [r.item_key, r]));
  const temps = rows<{ id: string; kind: TempKind; place: string; reading_c10: number; in_range: number; action_taken: string | null; logged_at: string; n: string }>(ctx,
    "SELECT t.id, t.kind, t.place, t.reading_c10, t.in_range, t.action_taken, t.logged_at, u.full_name n FROM temp_log t JOIN user u ON u.id = t.logged_by WHERE t.business_day = ? ORDER BY t.logged_at DESC", day);
  const daily = CHECKLISTS.filter((c) => c.section === "opening" || c.section === "during" || c.section === "closing");
  const items = CHECKLISTS.map((c) => {
    const d = done.get(c.key);
    return { key: c.key, label: c.label, section: c.section, needsReading: !!c.needsReading, done: !!d, doneBy: d?.n ?? null, doneAt: d?.done_at ?? null, readingC: d?.reading_c10 != null ? d.reading_c10 / 10 : null };
  });
  const lic = licences(ctx);
  const outOfRange = temps.filter((t) => !t.in_range);
  const dailyDone = daily.filter((c) => done.has(c.key)).length;
  return {
    day, items, dailyDone, dailyTotal: daily.length,
    temps: temps.map((t) => ({ id: t.id, kind: t.kind, place: t.place, readingC: t.reading_c10 / 10, inRange: t.in_range === 1, actionTaken: t.action_taken, at: t.logged_at, by: t.n })),
    tempsToday: temps.length, outOfRangeToday: outOfRange.length, licences: lic,
    problems: [
      ...outOfRange.map((t) => `${t.place} was ${t.reading_c10 / 10} degrees C (${SAFE_RANGES[t.kind].label}). Action: ${t.action_taken}`),
      ...lic.filter((l) => l.status === "expired").map((l) => `${l.name} expired on ${l.expiresOn}. Renew immediately: operating without a valid licence is an offence.`),
      ...lic.filter((l) => l.status === "expiring").map((l) => `${l.name} expires in ${l.daysLeft} day(s) (${l.expiresOn}). Start the renewal now.`),
    ],
    notes: lic.length === 0 ? ["No licence is recorded yet. Record your FSSAI registration or licence and any other permits so renewals are not missed."] : [],
  };
}

/** Days in a range with no temperature reading at all, for the Analysis checks. */
export function daysWithoutTemps(ctx: Ctx, from: string, to: string): number {
  const days = Math.max(0, Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1);
  const withReadings = (ctx.db.prepare("SELECT COUNT(DISTINCT business_day) n FROM temp_log WHERE business_day BETWEEN ? AND ?").get(from, to) as { n: number }).n;
  return Math.max(0, days - withReadings);
}
