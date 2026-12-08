import { describe, expect, it } from "vitest";
import { MAX_FAILED_LOGINS, SESSION_HOURS } from "../src/auth.js";
import { PASSWORD, call, makeEnv, signIn } from "./helpers.js";

describe("authentication and sessions", () => {
  it("rejects requests without a session and without the CSRF header", async () => {
    const env = await makeEnv();
    expect((await call(env, null, "GET", "/me")).statusCode).toBe(401);
    const noCsrf = await env.app.inject({ method: "POST", url: "/auth/login", payload: { username: "cash", password: PASSWORD } });
    expect(noCsrf.statusCode).toBe(403);
  });

  it("logs in, returns the user's permissions, and sets an httpOnly strict cookie", async () => {
    const env = await makeEnv();
    const res = await env.app.inject({ method: "POST", url: "/auth/login", headers: { "x-requested-with": "cipl" }, payload: { username: "CASH", password: PASSWORD } });
    expect(res.statusCode).toBe(200);
    const c = res.cookies.find((x) => x.name === "sid");
    expect(c?.httpOnly).toBe(true);
    expect(c?.sameSite).toBe("Strict");
    const me = await call(env, c!.value, "GET", "/me");
    expect(me.json().roles).toEqual(["cashier"]);
    expect(me.json().permissions).toContain("pos.sell");
    expect(me.json().permissions).not.toContain("price.change.approve");
  });

  it("FR-AUTH-04: records failures and locks the account after repeated failures, even for the right password", async () => {
    const env = await makeEnv();
    for (let i = 0; i < MAX_FAILED_LOGINS; i++) {
      const r = await env.app.inject({ method: "POST", url: "/auth/login", headers: { "x-requested-with": "cipl" }, payload: { username: "cash", password: "wrong-password" } });
      expect(r.statusCode).toBe(401);
    }
    const locked = await env.app.inject({ method: "POST", url: "/auth/login", headers: { "x-requested-with": "cipl" }, payload: { username: "cash", password: PASSWORD } });
    expect(locked.statusCode).toBe(429);
    env.clock.t += 16 * 60_000; // lockout window passes
    expect(await signIn(env, "cash")).toBeTruthy();
    const attempts = env.db.prepare("SELECT COUNT(*) c FROM login_attempt WHERE username = 'cash' AND success = 0").get() as { c: number };
    expect(attempts.c).toBe(MAX_FAILED_LOGINS + 1);
  });

  it("sessions expire", async () => {
    const env = await makeEnv();
    const t = await signIn(env, "cash");
    expect((await call(env, t, "GET", "/me")).statusCode).toBe(200);
    env.clock.t += (SESSION_HOURS * 60 + 1) * 60_000;
    expect((await call(env, t, "GET", "/me")).statusCode).toBe(401);
  });

  it("logout revokes the session", async () => {
    const env = await makeEnv();
    const t = await signIn(env, "cash");
    await call(env, t, "POST", "/auth/logout");
    expect((await call(env, t, "GET", "/me")).statusCode).toBe(401);
  });

  it("FR-AUTH-05: deactivating a user revokes their sessions and blocks login; audit entry written", async () => {
    const env = await makeEnv();
    const admin = await signIn(env, "admin");
    const cashTok = await signIn(env, "cash");
    const res = await call(env, admin, "POST", `/users/${env.ids.cash}/deactivate`, { reason: "left the business" });
    expect(res.statusCode).toBe(200);
    expect((await call(env, cashTok, "GET", "/me")).statusCode).toBe(401);
    const again = await env.app.inject({ method: "POST", url: "/auth/login", headers: { "x-requested-with": "cipl" }, payload: { username: "cash", password: PASSWORD } });
    expect(again.statusCode).toBe(401);
    const a = env.db.prepare("SELECT reason FROM audit_log WHERE action = 'user.deactivate'").get() as { reason: string };
    expect(a.reason).toBe("left the business");
  });

  it("an admin cannot deactivate themselves", async () => {
    const env = await makeEnv();
    const admin = await signIn(env, "admin");
    expect((await call(env, admin, "POST", `/users/${env.ids.admin}/deactivate`, { reason: "x" })).statusCode).toBe(400);
  });
});

describe("TC-SEC-04 role permissions", () => {
  it("cashier cannot open partner reports, the audit log, or manage users; owner and auditor can read", async () => {
    const env = await makeEnv();
    const cash = await signIn(env, "cash");
    expect((await call(env, cash, "GET", "/reports/business")).statusCode).toBe(403);
    expect((await call(env, cash, "GET", "/audit")).statusCode).toBe(403);
    expect((await call(env, cash, "POST", "/users", { username: "x1x", fullName: "x", password: PASSWORD, roles: ["owner"] })).statusCode).toBe(403);
    expect((await call(env, await signIn(env, "owner1"), "GET", "/reports/business")).statusCode).toBe(200);
    expect((await call(env, await signIn(env, "audit"), "GET", "/audit")).statusCode).toBe(200);
  });

  it("the auditor is read-only: cannot raise or decide approvals", async () => {
    const env = await makeEnv();
    const a = await signIn(env, "audit");
    const r = await call(env, a, "POST", "/approvals", { actionType: "discount", subjectRef: "x", reason: "r" }, { "idempotency-key": "audit-key-0001" });
    expect(r.statusCode).toBe(403);
  });

  it("weak passwords and invalid roles are refused when creating users", async () => {
    const env = await makeEnv();
    const admin = await signIn(env, "admin");
    expect((await call(env, admin, "POST", "/users", { username: "newbie", fullName: "N", password: "short", roles: ["cashier"] })).statusCode).toBe(400);
    expect((await call(env, admin, "POST", "/users", { username: "newbie", fullName: "N", password: PASSWORD, roles: ["god"] })).statusCode).toBe(400);
    expect((await call(env, admin, "POST", "/users", { username: "newbie", fullName: "N", password: PASSWORD, roles: ["cashier"] })).statusCode).toBe(201);
    expect((await call(env, admin, "POST", "/users", { username: "NEWBIE", fullName: "N", password: PASSWORD, roles: ["cashier"] })).statusCode).toBe(409);
  });
});

describe("FR-AUTH-06 approvals: approver is never the requester", () => {
  const body = { actionType: "discount", subjectRef: "ORDER-1", amountPaise: 5000, reason: "regular customer" };

  async function raise(env: Awaited<ReturnType<typeof makeEnv>>, tok: string, key = "key-aaaaaaaa", payload: unknown = body) {
    return call(env, tok, "POST", "/approvals", payload, { "idempotency-key": key });
  }

  it("cashier requests, owner approves, history and audit trail are kept", async () => {
    const env = await makeEnv();
    const cash = await signIn(env, "cash");
    const id = (await raise(env, cash)).json().id as string;
    // the cashier cannot decide (no permission)
    expect((await call(env, cash, "POST", `/approvals/${id}/decision`, { decision: "approved" })).statusCode).toBe(403);
    const owner = await signIn(env, "owner1");
    const dec = await call(env, owner, "POST", `/approvals/${id}/decision`, { decision: "approved", reason: "ok" });
    expect(dec.statusCode).toBe(200);
    expect(dec.json().status).toBe("approved");
    expect((await call(env, owner, "POST", `/approvals/${id}/decision`, { decision: "approved" })).statusCode).toBe(409);
    const actions = (env.db.prepare("SELECT action FROM audit_log WHERE approval_id = ? ORDER BY seq").all(id) as { action: string }[]).map((r) => r.action);
    expect(actions).toEqual(["approval.request", "approval.approved"]);
    expect((await call(env, owner, "GET", "/audit/verify")).json().ok).toBe(true);
  });

  it("a user with approval rights cannot approve their own request", async () => {
    const env = await makeEnv();
    const mgr = await signIn(env, "mgr"); // managing partner: may request AND hold discount.approve
    const id = (await raise(env, mgr)).json().id as string;
    const res = await call(env, mgr, "POST", `/approvals/${id}/decision`, { decision: "approved" });
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe("self_approval");
    expect(env.db.prepare("SELECT COUNT(*) c FROM approval_decision").get()).toEqual({ c: 0 });
  });

  it("an action needs the matching permission: auditor/cashier/admin cannot approve a free issue", async () => {
    const env = await makeEnv();
    const mgr = await signIn(env, "mgr");
    const id = (await raise(env, mgr, "key-free-0001", { actionType: "free_issue", subjectRef: "2 shakes", reason: "sampling" })).json().id as string;
    for (const u of ["cash", "audit", "admin"]) {
      expect((await call(env, await signIn(env, u), "POST", `/approvals/${id}/decision`, { decision: "approved" })).statusCode, u).toBe(403);
    }
    expect((await call(env, await signIn(env, "owner1"), "POST", `/approvals/${id}/decision`, { decision: "approved" })).statusCode).toBe(200);
  });

  it("'all 3 partners' rule: needs three distinct approvers; one rejection is final", async () => {
    const env = await makeEnv();
    const mgr = await signIn(env, "mgr");
    const id = (await raise(env, mgr, "key-cap-00001", { actionType: "capital", subjectRef: "reserve use", reason: "emergency repair", requiredApprovals: 3 })).json().id as string;
    const t1 = await signIn(env, "owner1");
    const t2 = await signIn(env, "owner2");
    const t3 = await signIn(env, "owner3");
    expect((await call(env, t1, "POST", `/approvals/${id}/decision`, { decision: "approved" })).json().status).toBe("pending");
    expect((await call(env, t1, "POST", `/approvals/${id}/decision`, { decision: "approved" })).statusCode).toBe(409); // same person twice
    expect((await call(env, t2, "POST", `/approvals/${id}/decision`, { decision: "approved" })).json().status).toBe("pending");
    expect((await call(env, t3, "POST", `/approvals/${id}/decision`, { decision: "approved" })).json().status).toBe("approved");

    const id2 = (await raise(env, mgr, "key-cap-00002", { actionType: "capital", subjectRef: "x", reason: "y", requiredApprovals: 3 })).json().id as string;
    expect((await call(env, t1, "POST", `/approvals/${id2}/decision`, { decision: "rejected" })).statusCode).toBe(400); // reason needed
    expect((await call(env, t1, "POST", `/approvals/${id2}/decision`, { decision: "rejected", reason: "not now" })).json().status).toBe("rejected");
    expect((await call(env, t2, "POST", `/approvals/${id2}/decision`, { decision: "approved" })).statusCode).toBe(409);
  });
});

describe("FR-AUD-04 idempotency", () => {
  const body = { actionType: "expense", subjectRef: "EXP-1", amountPaise: 12000, reason: "gas cylinder" };

  it("a replayed request creates exactly one record and returns the same response", async () => {
    const env = await makeEnv();
    const mgr = await signIn(env, "mgr");
    const a = await call(env, mgr, "POST", "/approvals", body, { "idempotency-key": "same-key-0001" });
    const b = await call(env, mgr, "POST", "/approvals", body, { "idempotency-key": "same-key-0001" });
    expect(a.statusCode).toBe(201);
    expect(b.statusCode).toBe(201);
    expect(b.json().id).toBe(a.json().id);
    expect(b.headers["idempotent-replayed"]).toBe("true");
    expect(env.db.prepare("SELECT COUNT(*) c FROM approval_request").get()).toEqual({ c: 1 });
  });

  it("the same key with a different request is rejected; a missing key is rejected", async () => {
    const env = await makeEnv();
    const mgr = await signIn(env, "mgr");
    await call(env, mgr, "POST", "/approvals", body, { "idempotency-key": "same-key-0002" });
    expect((await call(env, mgr, "POST", "/approvals", { ...body, amountPaise: 99999 }, { "idempotency-key": "same-key-0002" })).statusCode).toBe(422);
    expect((await call(env, mgr, "POST", "/approvals", body)).statusCode).toBe(400);
  });

  it("a failed request does not burn the key", async () => {
    const env = await makeEnv();
    const mgr = await signIn(env, "mgr");
    const bad = { ...body, actionType: "nonsense" };
    expect((await call(env, mgr, "POST", "/approvals", bad, { "idempotency-key": "retry-key-0001" })).statusCode).toBe(400);
    expect(env.db.prepare("SELECT COUNT(*) c FROM idempotency_key").get()).toEqual({ c: 0 });
  });
});
