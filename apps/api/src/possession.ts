import { verify } from "@node-rs/argon2";
import { audit } from "./audit.js";
import { LOCKOUT_MINUTES, MAX_FAILED_LOGINS, type AuthUser } from "./auth.js";
import { AppError, type Ctx, newId } from "./core.js";

export interface PosSessionInfo { id: string; userId: string; userName: string; startedAt: string }

const addMs = (iso: string, ms: number) => new Date(Date.parse(iso) + ms).toISOString();

/** Close sign-ins whose app login has ended or expired (browser closed, 12 h limit) so a stale one never blocks the counter. */
function closeStale(ctx: Ctx): void {
  const now = ctx.now();
  const stale = ctx.db.prepare(
    `SELECT p.id, p.user_id, s.revoked_at FROM pos_session p JOIN session s ON s.id = p.app_session_id
     WHERE p.ended_at IS NULL AND (s.revoked_at IS NOT NULL OR s.expires_at <= ?)`).all(now) as { id: string; user_id: string; revoked_at: string | null }[];
  for (const r of stale) {
    const reason = r.revoked_at ? "app_logout" : "expired";
    ctx.db.prepare("UPDATE pos_session SET ended_at = ?, end_reason = ? WHERE id = ?").run(now, reason, r.id);
    audit(ctx, { userId: r.user_id, action: "pos.session.end", entityType: "pos_session", entityId: r.id, newValue: { reason } });
  }
}

export function currentPosSession(ctx: Ctx): PosSessionInfo | null {
  closeStale(ctx);
  const r = ctx.db.prepare(
    "SELECT p.id, p.user_id userId, u.full_name userName, p.started_at startedAt FROM pos_session p JOIN user u ON u.id = p.user_id WHERE p.ended_at IS NULL LIMIT 1").get() as PosSessionInfo | undefined;
  return r ?? null;
}

/** The sign-in a sale will be tied to, or null if this person is not signed in to the POS. */
export function openSessionFor(ctx: Ctx, userId: string): string | null {
  closeStale(ctx);
  return (ctx.db.prepare("SELECT id FROM pos_session WHERE user_id = ? AND ended_at IS NULL").get(userId) as { id: string } | undefined)?.id ?? null;
}

/** Personal POS sign-in: the person re-enters their own password. One person at the counter at a time. */
export async function startPosSession(ctx: Ctx, actor: AuthUser, password: string): Promise<PosSessionInfo> {
  if (!actor.permissions.has("pos.sell")) throw new AppError("forbidden", 403, "You do not have permission for this");
  const now = ctx.now();
  const fails = (ctx.db.prepare("SELECT COUNT(*) c FROM login_attempt WHERE user_id = ? AND success = 0 AND ts > ?").get(actor.id, addMs(now, -LOCKOUT_MINUTES * 60_000)) as { c: number }).c;
  if (fails >= MAX_FAILED_LOGINS) throw new AppError("locked", 429, `Too many wrong passwords. Try again after ${LOCKOUT_MINUTES} minutes.`);
  const u = ctx.db.prepare("SELECT password_hash FROM user WHERE id = ?").get(actor.id) as { password_hash: string };
  if (!(await verify(u.password_hash, password))) {
    ctx.db.prepare("INSERT INTO login_attempt (ts, username, user_id, success, ip) VALUES (?,?,?,?,?)").run(now, actor.username, actor.id, 0, null);
    throw new AppError("invalid_credentials", 401, "Wrong password");
  }
  let out!: PosSessionInfo;
  ctx.db.transaction(() => {
    closeStale(ctx);
    const open = ctx.db.prepare("SELECT p.id, p.user_id, p.started_at, u.full_name FROM pos_session p JOIN user u ON u.id = p.user_id WHERE p.ended_at IS NULL").get() as
      | { id: string; user_id: string; started_at: string; full_name: string } | undefined;
    if (open && open.user_id !== actor.id) throw new AppError("counter_busy", 409, `${open.full_name} is signed in to the POS. They must sign out first, or another owner can sign them out with a reason.`);
    if (open) { out = { id: open.id, userId: actor.id, userName: actor.fullName, startedAt: open.started_at }; return; }
    const id = newId();
    ctx.db.prepare("INSERT INTO pos_session (id, user_id, app_session_id, started_at) VALUES (?,?,?,?)").run(id, actor.id, actor.sessionId, now);
    audit(ctx, { userId: actor.id, action: "pos.session.start", entityType: "pos_session", entityId: id, newValue: { startedAt: now } });
    out = { id, userId: actor.id, userName: actor.fullName, startedAt: now };
  })();
  return out;
}

export interface PosSessionSummary { id: string; bills: number; netPaise: number; startedAt: string; endedAt: string }

/** Sign out of the POS. Signing out someone else needs a written reason and is audited under the person who did it. */
export function endPosSession(ctx: Ctx, actor: AuthUser, target?: { sessionId?: string; note?: string }): PosSessionSummary | null {
  closeStale(ctx);
  const now = ctx.now();
  const row = (target?.sessionId
    ? ctx.db.prepare("SELECT id, user_id, started_at FROM pos_session WHERE id = ? AND ended_at IS NULL").get(target.sessionId)
    : ctx.db.prepare("SELECT id, user_id, started_at FROM pos_session WHERE user_id = ? AND ended_at IS NULL").get(actor.id)) as { id: string; user_id: string; started_at: string } | undefined;
  if (!row) return null;
  const forced = row.user_id !== actor.id;
  if (forced) {
    if (!actor.permissions.has("pos.sell")) throw new AppError("forbidden", 403, "You do not have permission for this");
    if (!target?.note || target.note.trim().length < 5) throw new AppError("reason_required", 400, "Give a reason (at least 5 characters) for signing someone else out");
  }
  const note = forced ? target!.note!.trim() : null;
  ctx.db.prepare("UPDATE pos_session SET ended_at = ?, ended_by = ?, end_reason = ?, force_note = ? WHERE id = ?").run(now, actor.id, forced ? "forced" : "signed_out", note, row.id);
  audit(ctx, { userId: actor.id, action: "pos.session.end", entityType: "pos_session", entityId: row.id, newValue: { reason: forced ? "forced" : "signed_out", signedOutUser: row.user_id }, reason: note });
  const t = ctx.db.prepare("SELECT COUNT(*) bills, COALESCE(SUM(total_paise),0) net FROM sale WHERE pos_session_id = ?").get(row.id) as { bills: number; net: number };
  return { id: row.id, bills: t.bills, netPaise: t.net, startedAt: row.started_at, endedAt: now };
}

/** Who was at the POS, when, and what they rang, for a time range. Open sign-ins show endedAt null. */
export function posSessionReport(ctx: Ctx, startIso: string, endIso: string) {
  closeStale(ctx);
  return ctx.db.prepare(
    `SELECT p.id, u.full_name person, p.started_at startedAt, p.ended_at endedAt, p.end_reason endReason, p.force_note forceNote,
            (SELECT full_name FROM user WHERE id = p.ended_by) endedBy,
            (SELECT COUNT(*) FROM sale s WHERE s.pos_session_id = p.id) bills,
            (SELECT COALESCE(SUM(s.total_paise),0) FROM sale s WHERE s.pos_session_id = p.id) netPaise
     FROM pos_session p JOIN user u ON u.id = p.user_id
     WHERE p.started_at >= ? AND p.started_at < ? ORDER BY p.started_at DESC`).all(startIso, endIso) as {
    id: string; person: string; startedAt: string; endedAt: string | null; endReason: string | null; forceNote: string | null; endedBy: string | null; bills: number; netPaise: number }[];
}
