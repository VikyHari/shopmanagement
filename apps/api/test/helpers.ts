import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { type AuthUser, authenticate, createUser } from "../src/auth.js";
import type { Ctx } from "../src/core.js";
import { openDb } from "../src/db.js";

export const PASSWORD = "correct-horse-battery";

export async function makeEnv() {
  const db = openDb(":memory:");
  const clock = { t: Date.parse("2026-12-10T06:00:00.000Z") };
  const now = () => new Date(clock.t).toISOString();
  const ctx: Ctx = { db, now };
  const app: FastifyInstance = buildApp(db, { now });
  const ids: Record<string, string> = {};
  const seed: [string, string[]][] = [
    ["owner1", ["owner"]],
    ["owner2", ["owner"]],
    ["owner3", ["owner"]],
    ["mgr", ["managing_partner"]],
    ["cash", ["cashier"]],
    ["audit", ["auditor"]],
    ["admin", ["sysadmin"]],
    ["purch", ["purchase_manager"]],
    ["inv", ["inventory_manager"]],
    ["acct", ["accountant"]],
  ];
  for (const [username, roles] of seed) {
    ids[username] = await createUser(ctx, null, { username, fullName: username, password: PASSWORD, roles });
  }
  return { db, ctx, app, clock, ids };
}

export type Env = Awaited<ReturnType<typeof makeEnv>>;

const H = { "x-requested-with": "cipl" };

/** Authenticated user object for calling services directly (bypasses HTTP, not the service rules). */
export async function actor(env: Env, username: string): Promise<AuthUser> {
  const u = authenticate(env.ctx, await signIn(env, username));
  if (!u) throw new Error("auth failed");
  // people who can take orders are signed in to the POS too, as they would be at the counter (pos-session tests do this by hand)
  if (u.permissions.has("pos.sell") && !env.db.prepare("SELECT 1 FROM pos_session WHERE user_id = ? AND ended_at IS NULL").get(u.id)) {
    env.db.prepare("INSERT INTO pos_session (id, user_id, app_session_id, started_at) VALUES (?,?,?,?)").run(`ps-${u.id}`, u.id, u.sessionId, env.ctx.now());
  }
  return u;
}

export async function signIn(env: Env, username: string, password = PASSWORD): Promise<string> {
  const res = await env.app.inject({ method: "POST", url: "/auth/login", headers: H, payload: { username, password } });
  if (res.statusCode !== 200) throw new Error(`login failed for ${username}: ${res.statusCode} ${res.body}`);
  const c = res.cookies.find((x) => x.name === "sid");
  if (!c) throw new Error("no session cookie");
  return c.value;
}

export function call(env: Env, token: string | null, method: "GET" | "POST", url: string, payload?: unknown, extra: Record<string, string> = {}) {
  return env.app.inject({
    method, url, payload: payload as object | undefined,
    headers: { ...H, ...extra },
    cookies: token ? { sid: token } : {},
  });
}
