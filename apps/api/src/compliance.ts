import { audit } from "./audit.js";
import type { AuthUser } from "./auth.js";
import { AppError, type Ctx, businessDay, newId } from "./core.js";
import { heldStock, resolvePlace } from "./quarantine.js";
import { CHECKLISTS, SAFE_RANGES } from "./playbook.js";

const rows = <T>(ctx: Ctx, sql: string, ...a: (string | number)[]) => ctx.db.prepare(sql).all(...a) as T[];
const one = <T>(ctx: Ctx, sql: string, ...a: (string | number)[]) => ctx.db.prepare(sql).get(...a) as T | undefined;

export type TempKind = keyof typeof SAFE_RANGES;
export const inSafeRange = (kind: TempKind, c10: number): boolean => {
  const r = SAFE_RANGES[kind];
  return "max" in r ? c10 <= r.max * 10 : c10 >= r.min * 10;
};

// whoever works the day may record its checks; people who only monitor (reports) can read them but not record
const canRecord = (u: AuthUser) => ["pos.sell", "stock.count", "cash.close"].some((p) => u.permissions.has(p));
const need = (u: AuthUser) => { if (!canRecord(u)) throw new AppError("forbidden", 403, "You do not have permission for this"); };
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

// ---------- versioned checklist definitions ----------
export interface ChecklistDef {
  itemKey: string; version: number; section: "opening" | "during" | "closing" | "weekly" | "monthly"; label: string; responsibleRole: string;
  frequency: "daily" | "weekly" | "monthly"; evidence: "tick" | "reading"; readingKind: TempKind | null; critical: boolean; passRule: string; correctiveAction: string; retired: boolean;
}
const kindOf = (key: string): TempKind => (key.includes("chiller") ? "chiller" : key.includes("freezer") ? "freezer" : "hot_hold");

/** Default definitions ship as version 1. They are starting points for the owners to review, not legal requirements. */
export function ensureDefs(ctx: Ctx) {
  const have = new Set(rows<{ item_key: string }>(ctx, "SELECT DISTINCT item_key FROM checklist_def").map((r) => r.item_key));
  for (const c of CHECKLISTS) {
    if (have.has(c.key)) continue;
    const kind = c.needsReading ? kindOf(c.key) : null;
    ctx.db.prepare(`INSERT INTO checklist_def (id, item_key, version, section, label, responsible_role, frequency, evidence, reading_kind, critical, pass_rule, corrective_action, created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(newId(), c.key, 1, c.section, c.label, "any staff",
      c.section === "weekly" ? "weekly" : c.section === "monthly" ? "monthly" : "daily", c.needsReading ? "reading" : "tick", kind, c.needsReading ? 1 : 0,
      kind ? SAFE_RANGES[kind].label : "Done as described, with no problem found", kind ? "Act on it now (move or discard food, close the door, call repair), then take a new reading." : "Fix the problem, then record the check again as passed.", ctx.now());
  }
}
/** Wording fixes for definitions already stored: the old text becomes version 2 with the new text (the old version stays as history). */
const REWORDED: { key: string; from: string; to: string }[] = [
  { key: "open_cash_float", from: "Cash register started with the opening cash counted", to: "Opening cash counted and ready to put in the register" },
];
function applyRewording(ctx: Ctx) {
  for (const r of REWORDED) {
    const cur = rows<{ version: number; label: string }>(ctx, "SELECT version, label FROM checklist_def WHERE item_key = ? ORDER BY version DESC LIMIT 1", r.key)[0];
    if (!cur || cur.label !== r.from) continue;
    ctx.db.prepare(`INSERT INTO checklist_def (id, item_key, version, section, label, responsible_role, frequency, evidence, reading_kind, critical, pass_rule, corrective_action, created_at)
      SELECT ?, item_key, version + 1, section, ?, responsible_role, frequency, evidence, reading_kind, critical, pass_rule, corrective_action, ? FROM checklist_def WHERE item_key = ? AND version = ?`)
      .run(newId(), r.to, ctx.now(), r.key, cur.version);
  }
}
export function checklistDefs(ctx: Ctx, includeRetired = false): ChecklistDef[] {
  ensureDefs(ctx);
  applyRewording(ctx);
  const all = rows<Record<string, string | number | null>>(ctx, "SELECT * FROM checklist_def ORDER BY item_key, version");
  const latest = new Map<string, Record<string, string | number | null>>();
  for (const d of all) latest.set(d.item_key as string, d);
  return [...latest.values()].filter((d) => includeRetired || d.retired === 0).map((d) => ({
    itemKey: d.item_key as string, version: d.version as number, section: d.section as ChecklistDef["section"], label: d.label as string, responsibleRole: d.responsible_role as string,
    frequency: d.frequency as ChecklistDef["frequency"], evidence: d.evidence as ChecklistDef["evidence"], readingKind: (d.reading_kind as TempKind | null), critical: d.critical === 1,
    passRule: d.pass_rule as string, correctiveAction: d.corrective_action as string, retired: d.retired === 1,
  }));
}
/** Owners change a rule by publishing a new version; earlier results keep the version they were recorded under. */
export function setChecklistDef(ctx: Ctx, actor: AuthUser, itemKey: string, patch: Partial<Pick<ChecklistDef, "label" | "responsibleRole" | "critical" | "passRule" | "correctiveAction" | "retired">>, reason: string) {
  if (!actor.permissions.has("billing.config")) throw new AppError("forbidden", 403, "You do not have permission for this");
  if (!reason?.trim()) throw new AppError("reason_required", 400, "A reason is required");
  const cur = checklistDefs(ctx, true).find((d) => d.itemKey === itemKey);
  if (!cur) throw new AppError("bad_item", 400, "Unknown checklist item");
  const n = { ...cur, ...patch };
  if (!n.label.trim() || !n.passRule.trim() || !n.correctiveAction.trim()) throw new AppError("bad_def", 400, "Label, pass rule and corrective action cannot be empty");
  ctx.db.prepare(`INSERT INTO checklist_def (id, item_key, version, section, label, responsible_role, frequency, evidence, reading_kind, critical, pass_rule, corrective_action, retired, created_by, created_at, reason)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(newId(), itemKey, cur.version + 1, n.section, n.label.trim(), n.responsibleRole.trim() || "any staff", n.frequency, n.evidence, n.readingKind, n.critical ? 1 : 0, n.passRule.trim(), n.correctiveAction.trim(), n.retired ? 1 : 0, actor.id, ctx.now(), reason.trim());
  audit(ctx, { userId: actor.id, action: "safety.checklist.def", entityType: "checklist_def", entityId: itemKey, newValue: { version: cur.version + 1, ...patch }, reason: reason.trim() });
  return { itemKey, version: cur.version + 1 };
}

// ---------- records ----------
/** Record a temperature. The result comes from the safe range, never from the person: an unsafe reading is recorded as out of range and must say what was done. */
export function logTemperature(ctx: Ctx, actor: AuthUser, i: { kind: string; place: string; readingC: number; actionTaken?: string }) {
  need(actor);
  if (!(i.kind in SAFE_RANGES)) throw new AppError("bad_kind", 400, "Kind must be chiller, freezer or hot_hold");
  if (!i.place?.trim()) throw new AppError("place_required", 400, "Say which chiller, freezer or dish this reading is for");
  if (!Number.isFinite(i.readingC) || i.readingC < -60 || i.readingC > 150) throw new AppError("bad_reading", 400, "Enter the temperature in degrees C, between -60 and 150");
  const place = resolvePlace(ctx, i.kind, i.place);
  const c10 = Math.round(i.readingC * 10);
  const ok = inSafeRange(i.kind as TempKind, c10);
  if (!ok && !i.actionTaken?.trim()) throw new AppError("action_required", 400, `${SAFE_RANGES[i.kind as TempKind].label}. Write what you did about it (moved stock, called repair, discarded food...). The issue stays open until a new reading is in range.`);
  const id = newId();
  ctx.db.prepare("INSERT INTO temp_log (id, kind, place, reading_c10, in_range, action_taken, business_day, logged_by, logged_at) VALUES (?,?,?,?,?,?,?,?,?)")
    .run(id, i.kind, place, c10, ok ? 1 : 0, i.actionTaken?.trim() || null, businessDay(ctx.now()), actor.id, ctx.now());
  audit(ctx, { userId: actor.id, action: ok ? "safety.temp" : "safety.temp.out_of_range", entityType: "temp_log", entityId: id, newValue: { kind: i.kind, place, readingC: c10 / 10, action: i.actionTaken ?? null } });
  return { id, inRange: ok, message: ok ? "Recorded." : `Recorded as OUT OF RANGE. ${SAFE_RANGES[i.kind as TempKind].label}. Food sales may be stopped until a new reading is in range.` };
}

export function tickChecklist(ctx: Ctx, actor: AuthUser, i: { itemKey: string; result?: "pass" | "fail"; readingC?: number; place?: string; actionTaken?: string; note?: string; correctsId?: string }) {
  need(actor);
  const def = checklistDefs(ctx).find((c) => c.itemKey === i.itemKey);
  if (!def) throw new AppError("bad_item", 400, "Unknown checklist item");
  const day = businessDay(ctx.now());
  const latest = one<{ id: string; result: string }>(ctx, "SELECT id, result FROM checklist_done WHERE item_key = ? AND business_day = ? ORDER BY rowid DESC LIMIT 1", i.itemKey, day);
  if (i.correctsId) {
    if (!i.note?.trim()) throw new AppError("reason_required", 400, "Say why the earlier record is being corrected");
    if (!one(ctx, "SELECT 1 x FROM checklist_done WHERE id = ? AND item_key = ?", i.correctsId, i.itemKey)) throw new AppError("bad_correction", 400, "That record does not exist for this item");
  } else if (latest?.result === "pass") return { id: null, already: true, inRange: true, result: "pass" as const };
  let c10: number | null = null;
  let result: "pass" | "fail" = i.result === "fail" ? "fail" : "pass";
  if (def.evidence === "reading") {
    if (i.readingC === undefined || !Number.isFinite(i.readingC)) throw new AppError("reading_required", 400, "This item needs the temperature reading, not just a tick");
    const kind = def.readingKind!;
    const place = i.place?.trim() || (kind === "chiller" ? "Chiller" : kind === "freezer" ? "Freezer" : "Hot food");
    result = logTemperature(ctx, actor, { kind, place, readingC: i.readingC, actionTaken: i.actionTaken }).inRange ? "pass" : "fail";
    c10 = Math.round(i.readingC * 10);
  } else if (result === "fail" && !i.actionTaken?.trim()) throw new AppError("action_required", 400, "A failed check needs the corrective action you took or will take");
  const id = newId();
  ctx.db.prepare("INSERT INTO checklist_done (id, item_key, business_day, reading_c10, note, done_by, done_at, result, corrective_action, def_version, corrects_id) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
    .run(id, i.itemKey, day, c10, i.note?.trim() || null, actor.id, ctx.now(), result, i.actionTaken?.trim() || null, def.version, i.correctsId ?? null);
  audit(ctx, { userId: actor.id, action: result === "fail" ? "safety.checklist.fail" : "safety.checklist", entityType: "checklist_done", entityId: id, newValue: { itemKey: i.itemKey, result, version: def.version, corrects: i.correctsId ?? null } });
  return { id, already: false, inRange: result === "pass", result };
}

export function addLicence(ctx: Ctx, actor: AuthUser, i: { name: string; number: string; authority?: string; validFrom?: string; expiresOn: string; required?: boolean }) {
  if (!actor.permissions.has("billing.config") && !actor.permissions.has("product.write")) throw new AppError("forbidden", 403, "You do not have permission for this");
  if (!i.name?.trim() || !i.number?.trim()) throw new AppError("bad_licence", 400, "Licence name and number are required");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(i.expiresOn)) throw new AppError("bad_date", 400, "Enter the expiry date as YYYY-MM-DD");
  const id = newId();
  ctx.db.prepare("INSERT INTO licence (id, name, number, authority, valid_from, expires_on, recorded_by, recorded_at, required) VALUES (?,?,?,?,?,?,?,?,?)")
    .run(id, i.name.trim(), i.number.trim(), i.authority?.trim() || null, i.validFrom || null, i.expiresOn, actor.id, ctx.now(), i.required ? 1 : 0);
  audit(ctx, { userId: actor.id, action: "safety.licence", entityType: "licence", entityId: id, newValue: { name: i.name.trim(), number: i.number.trim(), expiresOn: i.expiresOn, required: !!i.required } });
  return { id };
}

/** Newest record per licence name, with days to expiry. A renewal is just a new record. */
export function licences(ctx: Ctx) {
  const today = businessDay(ctx.now());
  const all = rows<{ id: string; name: string; number: string; authority: string | null; valid_from: string | null; expires_on: string; required: number }>(ctx,
    "SELECT id, name, number, authority, valid_from, expires_on, required FROM licence ORDER BY rowid");
  const latest = new Map<string, (typeof all)[number]>();
  for (const l of all) latest.set(l.name.toLowerCase(), l);
  return [...latest.values()].map((l) => {
    const days = Math.floor((Date.parse(`${l.expires_on}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
    return { id: l.id, name: l.name, number: l.number, authority: l.authority, validFrom: l.valid_from, expiresOn: l.expires_on, daysLeft: days, required: l.required === 1,
      status: days < 0 ? "expired" : days <= 60 ? "expiring" : "valid" };
  }).sort((a, b) => a.daysLeft - b.daysLeft);
}

// ---------- the safety gate ----------
export interface SafetyIssue { type: "temperature" | "check" | "licence" | "opening"; severity: "critical" | "warning"; sourceId: string | null; text: string; nextAction: string }

/**
 * What stops food sales. Computed only from append-only records, so a note cannot clear it:
 *  - the newest reading for any chiller/freezer/hot-holding place is out of range (cleared only by a new in-range reading);
 *  - a critical check's newest result today is FAIL (cleared only by a new pass);
 *  - a licence marked required has expired;
 *  - opening checks are incomplete, but only when the owners switched on the "opening checks required" rule (gate_opening, default off pending owner decision).
 */
export function safetyStatus(ctx: Ctx, openingGate = false) {
  const day = businessDay(ctx.now());
  const defs = checklistDefs(ctx);
  const issues: SafetyIssue[] = [];
  const places = rows<{ id: string; kind: TempKind; place: string; reading_c10: number; in_range: number; logged_at: string }>(ctx,
    `SELECT t.id, t.kind, t.place, t.reading_c10, t.in_range, t.logged_at FROM temp_log t
     WHERE t.rowid = (SELECT MAX(rowid) FROM temp_log x WHERE x.kind = t.kind AND x.place = t.place)`);
  for (const p of places) if (!p.in_range) issues.push({ type: "temperature", severity: "critical", sourceId: p.id, text: `${p.place} last read ${p.reading_c10 / 10} °C. ${SAFE_RANGES[p.kind].label}.`, nextAction: `Fix the cause, then record a new ${p.kind.replace("_", " ")} reading for ${p.place} that is in range.` });
  for (const d of defs.filter((x) => x.critical && x.evidence === "tick")) {
    const r = one<{ id: string; result: string }>(ctx, "SELECT id, result FROM checklist_done WHERE item_key = ? AND business_day = ? ORDER BY rowid DESC LIMIT 1", d.itemKey, day);
    if (r?.result === "fail") issues.push({ type: "check", severity: "critical", sourceId: r.id, text: `Failed check: ${d.label}`, nextAction: d.correctiveAction });
  }
  for (const l of licences(ctx)) {
    if (l.status === "expired" && l.required) issues.push({ type: "licence", severity: "critical", sourceId: l.id, text: `${l.name} expired on ${l.expiresOn}`, nextAction: "Renew it, then record the renewed licence with its new expiry date." });
    else if (l.status === "expired") issues.push({ type: "licence", severity: "warning", sourceId: l.id, text: `${l.name} expired on ${l.expiresOn}`, nextAction: "Renew it, then record the renewed licence." });
    else if (l.status === "expiring") issues.push({ type: "licence", severity: "warning", sourceId: l.id, text: `${l.name} expires in ${l.daysLeft} day(s)`, nextAction: "Start the renewal now." });
  }
  const opening = defs.filter((d) => d.section === "opening");
  const passedToday = new Set(rows<{ item_key: string; result: string }>(ctx, "SELECT item_key, result FROM checklist_done c WHERE business_day = ? AND rowid = (SELECT MAX(rowid) FROM checklist_done x WHERE x.item_key = c.item_key AND x.business_day = c.business_day)", day).filter((r) => r.result === "pass").map((r) => r.item_key));
  const openingMissing = opening.filter((d) => !passedToday.has(d.itemKey));
  const salesToday = (one<{ n: number }>(ctx, "SELECT COUNT(*) n FROM sale WHERE business_day = ?", day)?.n) ?? 0;
  if (openingMissing.length > 0) {
    issues.push({ type: "opening", severity: openingGate ? "critical" : "warning", sourceId: null,
      text: `${openingMissing.length} opening check(s) not passed today${salesToday > 0 ? ` (and ${salesToday} bill(s) were already taken)` : ""}`,
      nextAction: "Complete the opening checklist on the Today's safety check screen." });
  }
  const held = heldStock(ctx);
  if (held.length > 0) issues.push({ type: "check", severity: "warning", sourceId: held[0]!.batchId, text: `${held.length} batch(es) of stock are on hold (quarantine)`, nextAction: "Inspect each batch: release it, or dispose of it with a write-off or supplier return." });
  const noTemps = (one<{ n: number }>(ctx, "SELECT COUNT(*) n FROM temp_log WHERE business_day = ?", day)?.n) === 0;
  if (noTemps) issues.push({ type: "temperature", severity: "warning", sourceId: null, text: "No temperature reading recorded today", nextAction: "Record the chiller and freezer temperatures." });
  const critical = issues.filter((i) => i.severity === "critical");
  return { day, stopSale: critical.length > 0, criticalCount: critical.length, issues, openingMissing: openingMissing.map((d) => d.itemKey), openingGate };
}

/** The server-side gate. Throws 423 when food sales must stop. Reading and resolving (recording readings, checks, licences) are never blocked by it. */
export function assertFoodSaleAllowed(ctx: Ctx, openingGate: boolean) {
  const s = safetyStatus(ctx, openingGate);
  if (!s.stopSale) return;
  const why = s.issues.filter((i) => i.severity === "critical").map((i) => i.text).join("; ");
  throw new AppError("stop_sale", 423, `Food sales are stopped for safety: ${why}. Resolve it on the Today's safety check screen.`);
}

/** What is done and what is missing, plus anything unsafe. */
export function complianceToday(ctx: Ctx, day = businessDay(ctx.now()), openingGate = false) {
  const defs = checklistDefs(ctx);
  const names = new Map(rows<{ id: string; full_name: string }>(ctx, "SELECT id, full_name FROM user").map((u) => [u.id, u.full_name]));
  const lookback = (f: ChecklistDef["frequency"]) => (f === "daily" ? day : f === "weekly" ? addDays(day, -6) : addDays(day, -30));
  const items = defs.map((d) => {
    const r = one<{ id: string; result: string; reading_c10: number | null; done_by: string; done_at: string; corrective_action: string | null; corrects_id: string | null }>(ctx,
      "SELECT id, result, reading_c10, done_by, done_at, corrective_action, corrects_id FROM checklist_done WHERE item_key = ? AND business_day BETWEEN ? AND ? ORDER BY rowid DESC LIMIT 1", d.itemKey, lookback(d.frequency), day);
    return { key: d.itemKey, label: d.label, section: d.section, needsReading: d.evidence === "reading", readingKind: d.readingKind, critical: d.critical, responsibleRole: d.responsibleRole, passRule: d.passRule, correctiveAction: d.correctiveAction, version: d.version,
      state: !r ? "todo" : r.result === "pass" ? "done" : "failed", done: r?.result === "pass", failed: r?.result === "fail", recordId: r?.id ?? null,
      doneBy: r ? names.get(r.done_by) ?? null : null, doneAt: r?.done_at ?? null, readingC: r?.reading_c10 != null ? r.reading_c10 / 10 : null, actionTaken: r?.corrective_action ?? null, isCorrection: !!r?.corrects_id };
  });
  const temps = rows<{ id: string; kind: TempKind; place: string; reading_c10: number; in_range: number; action_taken: string | null; logged_at: string; n: string }>(ctx,
    "SELECT t.id, t.kind, t.place, t.reading_c10, t.in_range, t.action_taken, t.logged_at, u.full_name n FROM temp_log t JOIN user u ON u.id = t.logged_by WHERE t.business_day = ? ORDER BY t.logged_at DESC", day);
  const daily = items.filter((c) => c.section === "opening" || c.section === "during" || c.section === "closing");
  const status = safetyStatus(ctx, openingGate);
  return {
    day, items, dailyDone: daily.filter((c) => c.done).length, dailyTotal: daily.length,
    temps: temps.map((t) => ({ id: t.id, kind: t.kind, place: t.place, readingC: t.reading_c10 / 10, inRange: t.in_range === 1, actionTaken: t.action_taken, at: t.logged_at, by: t.n })),
    tempsToday: temps.length, outOfRangeToday: temps.filter((t) => !t.in_range).length, licences: licences(ctx),
    stopSale: status.stopSale, issues: status.issues, openingGate,
    problems: status.issues.filter((i) => i.severity === "critical" || i.type === "licence").map((i) => `${i.text}. ${i.nextAction}`),
    notes: licences(ctx).length === 0 ? ["No licence is recorded yet. Record your FSSAI registration or licence and any other permits so renewals are not missed."] : [],
  };
}

/** Days in a range with no temperature reading at all, for the Analysis checks. */
export function daysWithoutTemps(ctx: Ctx, from: string, to: string): number {
  const days = Math.max(0, Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1);
  const withReadings = (ctx.db.prepare("SELECT COUNT(DISTINCT business_day) n FROM temp_log WHERE business_day BETWEEN ? AND ?").get(from, to) as { n: number }).n;
  return Math.max(0, days - withReadings);
}
