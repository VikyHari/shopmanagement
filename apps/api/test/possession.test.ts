import { describe, expect, it } from "vitest";
import { call, makeEnv, signIn, PASSWORD } from "./helpers.js";
import { code, stocked } from "./fixtures.js";
import { setPrice } from "../src/catalog.js";
import { openShift } from "../src/cash.js";
import { createSale } from "../src/sales.js";
import { authenticate } from "../src/auth.js";
import { endPosSession, startPosSession } from "../src/possession.js";

const row = (env: { db: import("better-sqlite3").Database }, sql: string, ...a: unknown[]) => env.db.prepare(sql).get(...a) as Record<string, unknown> | undefined;

describe("POS sign-in and sign-out", () => {
  it("a sale needs a POS sign-in, the bill is tied to it, and sign-out closes it with a summary", async () => {
    const env = await makeEnv();
    const tok = await signIn(env, "owner1");
    const u = authenticate(env.ctx, tok)!;
    const line = { lines: [{ productId: "x", qtyMilli: 1000 }], payments: [{ method: "cash" as const, amountPaise: 100 }] };
    expect(await code(() => createSale(env.ctx, u, line))).toBe("pos_not_signed_in");

    expect((await call(env, tok, "POST", "/pos/session/start", { password: "wrong-password-1" })).statusCode).toBe(401);
    const start = await call(env, tok, "POST", "/pos/session/start", { password: PASSWORD });
    expect(start.statusCode).toBe(200);
    const again = await call(env, tok, "POST", "/pos/session/start", { password: PASSWORD });
    expect(again.json().id).toBe(start.json().id); // signing in twice does not make two
    const cur = (await call(env, tok, "GET", "/pos/session")).json();
    expect(cur.mine).toBe(true);
    expect(cur.current.userName).toBe("owner1");

    const out = await call(env, tok, "POST", "/pos/session/end", {});
    expect(out.statusCode).toBe(200);
    expect(out.json().summary.bills).toBe(0);
    expect((await call(env, tok, "GET", "/pos/session")).json().current).toBeNull();
    expect(row(env, "SELECT end_reason r FROM pos_session WHERE id = ?", start.json().id)!.r).toBe("signed_out");
  });

  it("bills carry the sign-in and the report shows who rang what", async () => {
    const s = await stocked();
    setPrice(s.env.ctx, s.owner, s.cola, 4000);
    openShift(s.env.ctx, s.cash, 100000);
    const sale = createSale(s.env.ctx, s.cash, { lines: [{ productId: s.cola, qtyMilli: 1000 }], payments: [{ method: "cash", amountPaise: 4000 }] });
    expect(row(s.env, "SELECT pos_session_id p FROM sale WHERE id = ?", sale.id)!.p).toBe(`ps-${s.cash.id}`);
    const tok = await signIn(s.env, "owner1");
    const rep = (await call(s.env, tok, "GET", "/pos/sessions?from=2026-12-10&to=2026-12-10")).json() as { person: string; bills: number; netPaise: number }[];
    const mine = rep.find((r) => r.person === "cash");
    expect(mine?.bills).toBe(1);
    expect(mine?.netPaise).toBe(4000);
    expect(endPosSession(s.env.ctx, s.cash)!.bills).toBe(1);
  });

  it("only one person is at the POS; another owner can sign them out, but only with a reason, and it is audited", async () => {
    const env = await makeEnv();
    const t1 = await signIn(env, "owner1");
    const t2 = await signIn(env, "owner2");
    const s1 = await call(env, t1, "POST", "/pos/session/start", { password: PASSWORD });
    const busy = await call(env, t2, "POST", "/pos/session/start", { password: PASSWORD });
    expect(busy.statusCode).toBe(409);
    expect(busy.json().error ?? busy.json().code).toMatch(/counter_busy/);
    expect((await call(env, t2, "POST", "/pos/session/end", { sessionId: s1.json().id })).statusCode).toBe(400);
    const forced = await call(env, t2, "POST", "/pos/session/end", { sessionId: s1.json().id, note: "Left the counter, phone call" });
    expect(forced.statusCode).toBe(200);
    expect(row(env, "SELECT end_reason r, force_note n FROM pos_session WHERE id = ?", s1.json().id)).toEqual({ r: "forced", n: "Left the counter, phone call" });
    expect((await call(env, t2, "POST", "/pos/session/start", { password: PASSWORD })).statusCode).toBe(200);
    const aud = row(env, "SELECT user_id u FROM audit_log WHERE action = 'pos.session.end' ORDER BY seq DESC LIMIT 1")!;
    expect(aud.u).toBe(env.ids.owner2); // the audit names the person who signed them out
  });

  it("logging out of the app signs the person out of the POS, and a closed sign-in cannot be changed", async () => {
    const env = await makeEnv();
    const tok = await signIn(env, "owner1");
    const s = await call(env, tok, "POST", "/pos/session/start", { password: PASSWORD });
    expect((await call(env, tok, "POST", "/auth/logout")).statusCode).toBe(200);
    expect(row(env, "SELECT end_reason r FROM pos_session WHERE id = ?", s.json().id)!.r).toBe("app_logout");
    expect(() => env.db.prepare("UPDATE pos_session SET ended_at = 'x' WHERE id = ?").run(s.json().id)).toThrow(/closed, once/);
    expect(() => env.db.prepare("DELETE FROM pos_session WHERE id = ?").run(s.json().id)).toThrow(/permanent/);
  });

  it("a sign-in whose app login expired is closed so it never blocks the counter", async () => {
    const env = await makeEnv();
    const t1 = await signIn(env, "owner1");
    const t2 = await signIn(env, "owner2");
    const s1 = await call(env, t1, "POST", "/pos/session/start", { password: PASSWORD });
    env.clock.t += 13 * 3_600_000; // past the 12 h app login
    const u2 = { ...authenticate(env.ctx, await signIn(env, "owner2"))! };
    expect((await startPosSession(env.ctx, u2, PASSWORD)).userId).toBe(env.ids.owner2);
    expect(row(env, "SELECT end_reason r FROM pos_session WHERE id = ?", s1.json().id)!.r).toBe("expired");
    void t2;
  });

  it("people who cannot sell cannot sign in", async () => {
    const env = await makeEnv();
    const tok = await signIn(env, "acct");
    expect((await call(env, tok, "POST", "/pos/session/start", { password: PASSWORD })).statusCode).toBe(403);
  });
});
