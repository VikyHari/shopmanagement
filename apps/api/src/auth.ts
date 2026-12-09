import { hash, verify } from "@node-rs/argon2";
import { randomBytes } from "node:crypto";
import { audit } from "./audit.js";
import { AppError, type Ctx, newId, sha256 } from "./core.js";
import { isRole, permissionsFor } from "./permissions.js";

export const SESSION_HOURS = 12;
export const MAX_FAILED_LOGINS = 5;
export const LOCKOUT_MINUTES = 15;
export const MIN_PASSWORD_LENGTH = 10;

export interface AuthUser {
  id: string;
  username: string;
  fullName: string;
  roles: string[];
  permissions: Set<string>;
  sessionId: string;
}

const addMs = (iso: string, ms: number): string => new Date(Date.parse(iso) + ms).toISOString();

export interface NewUser {
  username: string;
  fullName: string;
  password: string;
  roles: string[];
}

function validateNewUser(u: NewUser): void {
  if (!/^[a-z0-9._-]{3,32}$/i.test(u.username)) throw new AppError("bad_username", 400, "Username must be 3-32 letters, digits, . _ -");
  if (!u.fullName.trim()) throw new AppError("bad_name", 400, "Full name is required");
  if (u.password.length < MIN_PASSWORD_LENGTH) throw new AppError("weak_password", 400, `Password must be at least ${MIN_PASSWORD_LENGTH} characters`);
  if (u.roles.length === 0 || !u.roles.every(isRole)) throw new AppError("bad_roles", 400, "One or more valid roles are required");
}

/** actor = null only for the one-time bootstrap of the first owner/admin account. */
export async function createUser(ctx: Ctx, actor: AuthUser | null, input: NewUser): Promise<string> {
  if (actor && !actor.permissions.has("user.manage")) throw new AppError("forbidden", 403, "Not allowed to manage users");
  validateNewUser(input);
  const passwordHash = await hash(input.password);
  const id = newId();
  try {
    ctx.db.transaction(() => {
      ctx.db
        .prepare("INSERT INTO user (id, username, full_name, password_hash, created_at, created_by) VALUES (?,?,?,?,?,?)")
        .run(id, input.username, input.fullName.trim(), passwordHash, ctx.now(), actor?.id ?? null);
      for (const r of input.roles) ctx.db.prepare("INSERT INTO user_role (user_id, role_code) VALUES (?,?)").run(id, r);
      audit(ctx, {
        userId: actor?.id ?? null,
        action: "user.create",
        entityType: "user",
        entityId: id,
        newValue: { username: input.username, fullName: input.fullName.trim(), roles: input.roles },
      });
    })();
  } catch (e) {
    if (e instanceof Error && /UNIQUE constraint failed: user.username/.test(e.message)) {
      throw new AppError("username_taken", 409, "Username already exists");
    }
    throw e;
  }
  return id;
}

const DUMMY_HASH_PROMISE = hash("not-a-real-password-for-timing");

export interface LoginResult {
  token: string;
  expiresAt: string;
}

export async function login(
  ctx: Ctx,
  username: string,
  password: string,
  meta: { ip?: string; userAgent?: string } = {},
): Promise<LoginResult> {
  const now = ctx.now();
  const windowStart = addMs(now, -LOCKOUT_MINUTES * 60_000);
  const recentFails = (
    ctx.db
      .prepare("SELECT COUNT(*) c FROM login_attempt WHERE username = ? COLLATE NOCASE AND success = 0 AND ts > ?")
      .get(username, windowStart) as { c: number }
  ).c;

  const user = ctx.db
    .prepare("SELECT id, password_hash, active FROM user WHERE username = ? COLLATE NOCASE")
    .get(username) as { id: string; password_hash: string; active: number } | undefined;

  const record = (success: boolean) =>
    ctx.db
      .prepare("INSERT INTO login_attempt (ts, username, user_id, success, ip) VALUES (?,?,?,?,?)")
      .run(now, username, user?.id ?? null, success ? 1 : 0, meta.ip ?? null);

  if (recentFails >= MAX_FAILED_LOGINS) {
    record(false);
    throw new AppError("locked", 429, `Too many failed attempts. Try again after ${LOCKOUT_MINUTES} minutes.`);
  }

  const ok = user ? await verify(user.password_hash, password) : (await verify(await DUMMY_HASH_PROMISE, password), false);
  if (!user || !ok || user.active !== 1) {
    record(false);
    throw new AppError("invalid_credentials", 401, "Invalid username or password");
  }

  const token = randomBytes(32).toString("base64url");
  const expiresAt = addMs(now, SESSION_HOURS * 3_600_000);
  ctx.db.transaction(() => {
    record(true);
    ctx.db
      .prepare("INSERT INTO session (id, user_id, created_at, expires_at, ip, user_agent) VALUES (?,?,?,?,?,?)")
      .run(sha256(token), user.id, now, expiresAt, meta.ip ?? null, meta.userAgent ?? null);
  })();
  return { token, expiresAt };
}

export function authenticate(ctx: Ctx, token: string | undefined): AuthUser | null {
  if (!token) return null;
  const sid = sha256(token);
  const row = ctx.db
    .prepare(
      `SELECT s.id sid, s.expires_at, s.revoked_at, u.id uid, u.username, u.full_name, u.active
       FROM session s JOIN user u ON u.id = s.user_id WHERE s.id = ?`,
    )
    .get(sid) as
    | { sid: string; expires_at: string; revoked_at: string | null; uid: string; username: string; full_name: string; active: number }
    | undefined;
  if (!row || row.revoked_at || row.active !== 1 || row.expires_at <= ctx.now()) return null;
  const roles = (ctx.db.prepare("SELECT role_code FROM user_role WHERE user_id = ?").all(row.uid) as { role_code: string }[]).map(
    (r) => r.role_code,
  );
  return { id: row.uid, username: row.username, fullName: row.full_name, roles, permissions: permissionsFor(roles), sessionId: row.sid };
}

export function logout(ctx: Ctx, user: AuthUser): void {
  const now = ctx.now();
  // logging out of the app also signs the person out of the POS
  const open = ctx.db.prepare("SELECT id FROM pos_session WHERE user_id = ? AND ended_at IS NULL").all(user.id) as { id: string }[];
  for (const o of open) {
    ctx.db.prepare("UPDATE pos_session SET ended_at = ?, ended_by = ?, end_reason = 'app_logout' WHERE id = ?").run(now, user.id, o.id);
    audit(ctx, { userId: user.id, action: "pos.session.end", entityType: "pos_session", entityId: o.id, newValue: { reason: "app_logout" } });
  }
  ctx.db.prepare("UPDATE session SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL").run(now, user.sessionId);
}

export function deactivateUser(ctx: Ctx, actor: AuthUser, userId: string, reason: string): void {
  if (!actor.permissions.has("user.manage")) throw new AppError("forbidden", 403, "Not allowed to manage users");
  if (!reason.trim()) throw new AppError("reason_required", 400, "A reason is required");
  if (actor.id === userId) throw new AppError("self_deactivate", 400, "You cannot deactivate your own account");
  ctx.db.transaction(() => {
    const res = ctx.db.prepare("UPDATE user SET active = 0 WHERE id = ? AND active = 1").run(userId);
    if (res.changes === 0) throw new AppError("not_found", 404, "Active user not found");
    ctx.db.prepare("UPDATE session SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL").run(ctx.now(), userId);
    audit(ctx, { userId: actor.id, action: "user.deactivate", entityType: "user", entityId: userId, oldValue: { active: 1 }, newValue: { active: 0 }, reason });
  })();
}
