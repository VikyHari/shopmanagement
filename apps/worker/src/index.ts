// CIPL Outlet on Cloudflare (free plan).
//   Worker  : serves the web app (static assets) and forwards /api/* to the one database object.
//   Outlet  : a SQLite-backed Durable Object. It is the database AND runs the unchanged API code from apps/api/src.
//   R2      : daily full copy of the database (BACKUPS bucket).
//   Usage   : counts the day's requests and sends one warning e-mail at 80% and one at 100% of the free limit.
import { DurableObject } from "cloudflare:workers";
import { buildApp } from "../../api/src/app.js";
import { createUser } from "../../api/src/auth.js";
import { clearTradingRecords, clearUnusedStock } from "../../api/src/cleartrade.js";
import { loadCatalog, type CatalogFile } from "../../api/src/catalogload.js";
import { permissionsFor } from "../../api/src/permissions.js";
import { defaultNow } from "../../api/src/core.js";
import { sendPending } from "../../api/src/delivery.js";
import type { Db } from "../../api/src/db.js";
import { MIGRATIONS } from "./migrations.generated.js";
import { DoDb } from "./sqlite-shim.js";

export interface Env {
  ASSETS: Fetcher;
  OUTLET: DurableObjectNamespace<Outlet>;
  BACKUPS?: R2Bucket;       // optional until R2 is switched on
  EMAIL?: { send(m: { to: string; from: string; subject: string; text: string }): Promise<unknown> };
  SETUP_TOKEN?: string;     // secret: lets the three owners be created once, from their own PC
  ALERT_EMAIL?: string;     // secret: where limit warnings go
  ALERT_FROM?: string;      // secret: a sender address on a domain you have set up for Cloudflare e-mail
  DAILY_LIMIT?: string;     // requests per day the free plan allows (default 100000)
  BACKUP_KEEP?: string;
}

const DEFAULT_DAILY_LIMIT = 100_000; // Workers free plan: 100,000 requests/day; every API call is one Worker + one object request
const today = () => new Date().toISOString().slice(0, 10);

export class Outlet extends DurableObject<Env> {
  private db: DoDb;
  private app: ReturnType<typeof buildApp>;

  constructor(state: DurableObjectState, env: Env) {
    super(state, env);
    this.db = new DoDb(state.storage);
    state.blockConcurrencyWhile(async () => {
      this.migrate();
      state.storage.sql.exec("CREATE TABLE IF NOT EXISTS _usage (day TEXT PRIMARY KEY, n INTEGER NOT NULL, warned80 INTEGER NOT NULL DEFAULT 0, warned100 INTEGER NOT NULL DEFAULT 0)");
      if ((await state.storage.getAlarm()) === null) await state.storage.setAlarm(Date.now() + 300_000);
    });
    this.app = buildApp(this.db as unknown as Db, { production: true });
  }

  /** Same rule as the Node version: each migration file runs once, in order, in one transaction. */
  private migrate() {
    const sql = this.ctx.storage.sql;
    sql.exec("CREATE TABLE IF NOT EXISTS schema_migration (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL) STRICT");
    const done = new Set(sql.exec("SELECT version FROM schema_migration").toArray().map((r) => String(r.version)));
    for (const m of MIGRATIONS) {
      if (done.has(m.version)) continue;
      try {
        this.ctx.storage.transactionSync(() => {
          sql.exec(m.sql);
          sql.exec("INSERT INTO schema_migration (version, applied_at) VALUES (?, ?)", m.version, new Date().toISOString());
        });
      } catch (e) {
        throw new Error(`migration ${m.version} failed: ${(e as Error).message}`);
      }
    }
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const ip = request.headers.get("cf-connecting-ip") ?? "0.0.0.0";
    const count = await this.countRequest();
    if (url.pathname === "/_setup/owners") return this.setupOwners(request);
    if (url.pathname === "/_setup/reset") return this.resetEverything(request);
    if (url.pathname === "/_setup/clear") return this.clearRecords(request);
    if (url.pathname === "/_setup/catalog") return this.loadMenu(request);
    if (url.pathname === "/_usage") return this.usage(request, count);
    if (url.pathname === "/_backup") { // a backup on demand (the same one the daily timer runs)
      if (!this.env.SETUP_TOKEN || request.headers.get("x-setup-token") !== this.env.SETUP_TOKEN) return new Response("forbidden", { status: 403 });
      try { return Response.json(await this.backup()); } catch (e) { return Response.json({ code: "backup_failed", message: String((e as Error).message) }, { status: 500 }); }
    }
    return this.app.handle(request, ip);
  }

  // ------------------------------------------------------------------ one-time creation of the owner logins
  private async setupOwners(request: Request): Promise<Response> {
    const token = this.env.SETUP_TOKEN;
    const json = (b: unknown, s: number) => new Response(JSON.stringify(b), { status: s, headers: { "content-type": "application/json" } });
    if (!token || request.headers.get("x-setup-token") !== token) return json({ code: "forbidden", message: "Wrong or missing setup token" }, 403);
    if (request.method !== "POST") return json({ code: "method", message: "POST only" }, 405);
    const have = (this.ctx.storage.sql.exec("SELECT COUNT(*) c FROM user").one() as { c: number }).c;
    if (have > 0) return json({ code: "already_set_up", message: "Users already exist; setup refused. Add users from the system instead." }, 409);
    const body = (await request.json()) as { owners?: { username: string; fullName: string; password: string }[]; accounts?: { username: string; fullName: string; password: string; role: string }[] };
    if (body.accounts) { // the reset flow: super admin and cashier logins, no personal owner logins
      const a = body.accounts;
      if (a.length < 2 || a.length > 10 || !a.some((x) => x.role === "super_admin") || a.some((x) => !["super_admin", "cashier"].includes(x.role)) || new Set(a.map((x) => x.username.toLowerCase())).size !== a.length)
        return json({ code: "invalid", message: "Send at least one super_admin and one cashier, roles super_admin or cashier only, with different usernames." }, 400);
      const ctx2 = { db: this.db as unknown as Db, now: defaultNow };
      try { for (const x of a) await createUser(ctx2, null, { username: x.username, fullName: x.fullName, password: x.password, roles: [x.role] }); }
      catch (e) { return json({ code: "invalid", message: String((e as Error).message) }, 400); }
      return json({ ok: true, created: a.map((x) => `${x.username} (${x.role})`) }, 201);
    }
    const owners = body.owners ?? [];
    if (owners.length !== 3 || new Set(owners.map((o) => o.username.toLowerCase())).size !== 3) return json({ code: "need_three", message: "Send exactly three owners with three different usernames." }, 400);
    const ctx = { db: this.db as unknown as Db, now: defaultNow };
    try {
      for (const o of owners) await createUser(ctx, null, { username: o.username, fullName: o.fullName, password: o.password, roles: ["owner"] });
    } catch (e) {
      return json({ code: "invalid", message: String((e as Error).message) }, 400);
    }
    return json({ ok: true, created: owners.map((o) => o.username) }, 201);
  }

  // ------------------------------------------------------------------ load the owner's menu file (suppliers, ingredients, dishes, recipes, prices, GST)
  /** Needs the setup token. Adds only what is missing, a few items per call (send again until complete is true). Everything is recorded in the audit log under the super admin. */
  private async loadMenu(request: Request): Promise<Response> {
    const json = (b: unknown, s: number) => new Response(JSON.stringify(b), { status: s, headers: { "content-type": "application/json" } });
    if (!this.env.SETUP_TOKEN || request.headers.get("x-setup-token") !== this.env.SETUP_TOKEN) return json({ code: "forbidden", message: "Wrong or missing setup token" }, 403);
    if (request.method !== "POST") return json({ code: "method", message: "POST only" }, 405);
    const cat = (await request.json().catch(() => null)) as CatalogFile | null;
    if (!cat || !Array.isArray(cat.ingredients) || !Array.isArray(cat.dishes) || !cat.gst) return json({ code: "invalid", message: "Send the menu file." }, 400);
    const u = this.ctx.storage.sql.exec("SELECT u.id, u.username, u.full_name FROM user u JOIN user_role r ON r.user_id = u.id WHERE r.role_code = 'super_admin' AND u.active = 1 ORDER BY u.created_at LIMIT 1").toArray()[0] as { id: string; username: string; full_name: string } | undefined;
    if (!u) return json({ code: "no_super_admin", message: "Create the super admin login first." }, 409);
    const actor = { id: u.id, username: u.username, fullName: u.full_name, roles: ["super_admin"], permissions: permissionsFor(["super_admin"]), sessionId: "setup" };
    try {
      const r = loadCatalog({ db: this.db as unknown as Db, now: defaultNow }, actor, cat, 12);
      return json({ ok: true, complete: r.complete, added: { suppliers: r.suppliers, ingredients: r.ingredients, dishes: r.dishes, updated: r.updated, removed: r.removed, retired: r.retired, recipes: r.recipes, gst: r.gst } }, 200);
    } catch (e) { return json({ code: "load_failed", message: String((e as Error).message) }, 400); }
  }

  // ------------------------------------------------------------------ erase everything (start from an empty shop)
  /** Wipes ALL data (sales, stock, cash, audit, logins) and rebuilds empty tables. Needs the setup token and the words ERASE EVERYTHING. There is no undo. */
  private async resetEverything(request: Request): Promise<Response> {
    const json = (b: unknown, s: number) => new Response(JSON.stringify(b), { status: s, headers: { "content-type": "application/json" } });
    if (!this.env.SETUP_TOKEN || request.headers.get("x-setup-token") !== this.env.SETUP_TOKEN) return json({ code: "forbidden", message: "Wrong or missing setup token" }, 403);
    if (request.method !== "POST") return json({ code: "method", message: "POST only" }, 405);
    const body = (await request.json().catch(() => ({}))) as { confirm?: string };
    if (body.confirm !== "ERASE EVERYTHING") return json({ code: "not_confirmed", message: "Send confirm: ERASE EVERYTHING" }, 400);
    await this.ctx.storage.deleteAll();
    this.migrate();
    this.ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS _usage (day TEXT PRIMARY KEY, n INTEGER NOT NULL, warned80 INTEGER NOT NULL DEFAULT 0, warned100 INTEGER NOT NULL DEFAULT 0)");
    await this.ctx.storage.setAlarm(Date.now() + 300_000);
    this.db = new DoDb(this.ctx.storage);
    this.app = buildApp(this.db as unknown as Db, { production: true });
    return json({ ok: true, message: "Everything was erased. No logins exist now; run the setup script." }, 200);
  }

  // ------------------------------------------------------------------ clear trial records, keep logins and menu
  /** Removes purchases, stock, bills, orders and cash records. Needs the setup token and the words CLEAR RECORDS. There is no undo. */
  private async clearRecords(request: Request): Promise<Response> {
    const json = (b: unknown, s: number) => new Response(JSON.stringify(b), { status: s, headers: { "content-type": "application/json" } });
    if (!this.env.SETUP_TOKEN || request.headers.get("x-setup-token") !== this.env.SETUP_TOKEN) return json({ code: "forbidden", message: "Wrong or missing setup token" }, 403);
    if (request.method !== "POST") return json({ code: "method", message: "POST only" }, 405);
    const body = (await request.json().catch(() => ({}))) as { confirm?: string };
    const unused = body.confirm === "LIST UNUSED" || body.confirm === "CLEAR UNUSED"; // only ingredients the menu does not use
    if (!unused && body.confirm !== "CLEAR RECORDS") return json({ code: "not_confirmed", message: "Send confirm: CLEAR RECORDS" }, 400);
    const u = this.ctx.storage.sql.exec("SELECT u.id FROM user u JOIN user_role r ON r.user_id = u.id WHERE r.role_code = 'super_admin' AND u.active = 1 ORDER BY u.created_at LIMIT 1").toArray()[0] as { id: string } | undefined;
    if (!u) return json({ code: "no_super_admin", message: "Create the super admin login first." }, 409);
    if (unused) {
      try { return json({ ok: true, ...clearUnusedStock({ db: this.db as unknown as Db, now: defaultNow }, u.id, body.confirm === "CLEAR UNUSED") }, 200); }
      catch (e) { return json({ code: "clear_failed", message: String((e as Error).message) }, 400); }
    }
    try { return json({ ok: true, ...clearTradingRecords({ db: this.db as unknown as Db, now: defaultNow }, u.id) }, 200); }
    catch (e) { return json({ code: "clear_failed", message: String((e as Error).message) }, 500); }
  }

  // ------------------------------------------------------------------ usage counter and limit warning
  private async countRequest(): Promise<number> {
    const sql = this.ctx.storage.sql, d = today();
    sql.exec("INSERT INTO _usage (day, n) VALUES (?, 1) ON CONFLICT(day) DO UPDATE SET n = n + 1", d);
    const row = sql.exec("SELECT n, warned80, warned100 FROM _usage WHERE day = ?", d).one() as { n: number; warned80: number; warned100: number };
    const limit = Number(this.env.DAILY_LIMIT ?? DEFAULT_DAILY_LIMIT);
    if (row.n >= limit && !row.warned100) { sql.exec("UPDATE _usage SET warned100 = 1 WHERE day = ?", d); this.ctx.waitUntil(this.warn(`Limit reached (${row.n} of ${limit})`, `Today's free request limit (${limit}) has been reached. Cloudflare will refuse further requests until 00:00 UTC (05:30 IST). Nothing is charged on the free plan.`)); }
    else if (row.n >= limit * 0.8 && !row.warned80) { sql.exec("UPDATE _usage SET warned80 = 1 WHERE day = ?", d); this.ctx.waitUntil(this.warn(`80% of today's limit used (${row.n} of ${limit})`, `The outlet system has used 80% of today's free request limit (${row.n} of ${limit}). At 100% Cloudflare stops answering until 00:00 UTC (05:30 IST).`)); }
    return row.n;
  }

  private async warn(subject: string, text: string) {
    console.warn(`[usage] ${subject}`);
    const to = this.env.ALERT_EMAIL, from = this.env.ALERT_FROM;
    if (!this.env.EMAIL || !to || !from) return; // e-mail is optional: it needs a domain (see docs/GO_LIVE_CLOUDFLARE.md)
    try { await this.env.EMAIL.send({ to, from, subject: `Moon :11 Cafe: ${subject}`, text }); } catch (e) { console.error("usage e-mail failed", e); }
  }

  private usage(request: Request, count: number): Response {
    if (!this.env.SETUP_TOKEN || request.headers.get("x-setup-token") !== this.env.SETUP_TOKEN) return new Response("forbidden", { status: 403 });
    const limit = Number(this.env.DAILY_LIMIT ?? DEFAULT_DAILY_LIMIT);
    return Response.json({ day: today(), requestsToday: count, limit, emailConfigured: !!(this.env.EMAIL && this.env.ALERT_EMAIL && this.env.ALERT_FROM) });
  }

  // ------------------------------------------------------------------ background work (every 5 minutes while the object is awake)
  async alarm() {
    try { await sendPending({ db: this.db as unknown as Db, now: defaultNow }); } catch (e) { console.error("delivery outbox", e); }
    await this.ctx.storage.setAlarm(Date.now() + 300_000);
  }

  // ------------------------------------------------------------------ backup: every table, one JSON line per row, gzipped, into R2
  async backup(): Promise<{ key: string; rows: number; bytes: number }> {
    const bucket = this.env.BACKUPS;
    if (!bucket) throw new Error("R2 is not set up yet, so there is nowhere to put the backup");
    const sql = this.ctx.storage.sql;
    const tables = sql.exec("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name").toArray().map((r) => String(r.name));
    const lines: string[] = [];
    for (const t of tables) for (const row of sql.exec(`SELECT * FROM "${t}"`)) lines.push(JSON.stringify({ t, r: row }));
    const gz = new Blob([lines.join("\n")]).stream().pipeThrough(new CompressionStream("gzip"));
    const data = await new Response(gz).arrayBuffer();
    const key = `backups/cipl-${new Date().toISOString().replace(/[:.]/g, "-")}.ndjson.gz`;
    await bucket.put(key, data, { customMetadata: { tables: String(tables.length), rows: String(lines.length) } });
    // keep only the newest N
    const keep = Number(this.env.BACKUP_KEEP ?? 30);
    const all = (await bucket.list({ prefix: "backups/" })).objects.map((o) => o.key).sort();
    const old = all.slice(0, Math.max(0, all.length - keep));
    if (old.length) await bucket.delete(old);
    return { key, rows: lines.length, bytes: data.byteLength };
  }
}

/** Browser safety rules on every response: no framing (clickjacking), no content-type guessing, HTTPS only, and the page may load only its own files. */
function secure(res: Response): Response {
  const h = new Headers(res.headers);
  h.set("X-Content-Type-Options", "nosniff");
  h.set("X-Frame-Options", "DENY");
  h.set("Referrer-Policy", "same-origin");
  h.set("Strict-Transport-Security", "max-age=31536000");
  h.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
  h.set("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'");
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return secure(await env.ASSETS.fetch(request));
    // the API sees the path without the /api prefix, exactly as it did behind Caddy / the Vite proxy
    const inner = new URL(request.url);
    inner.pathname = url.pathname.slice(4);
    const id = env.OUTLET.idFromName("main");
    const stub = env.OUTLET.get(id, { locationHint: "apac" });
    return secure(await stub.fetch(new Request(inner, request)));
  },

  async scheduled(_event: ScheduledController, env: Env, _ctx: ExecutionContext) {
    const stub = env.OUTLET.get(env.OUTLET.idFromName("main"), { locationHint: "apac" });
    try { console.log("backup", await stub.backup()); } catch (e) { console.error("backup skipped or failed:", (e as Error).message); }
  },
} satisfies ExportedHandler<Env>;
