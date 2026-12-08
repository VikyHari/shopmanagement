import { describe, expect, it } from "vitest";
import { audit, verifyChain } from "../src/audit.js";
import { makeEnv } from "./helpers.js";

describe("TC-SEC-02 ledger immutability (database level)", () => {
  it.each([
    ["audit_log", "UPDATE audit_log SET action = 'x'", "DELETE FROM audit_log"],
    ["login_attempt", "UPDATE login_attempt SET success = 1", "DELETE FROM login_attempt"],
    ["approval_request", "UPDATE approval_request SET reason = 'x'", "DELETE FROM approval_request"],
    ["approval_decision", "UPDATE approval_decision SET decision = 'approved'", "DELETE FROM approval_decision"],
    ["idempotency_key", "UPDATE idempotency_key SET status_code = 1", "DELETE FROM idempotency_key"],
  ])("%s rejects UPDATE and DELETE", async (table, upd, del) => {
    const { db, ctx, ids } = await makeEnv();
    // make sure each table has at least one row
    audit(ctx, { userId: ids.owner1 ?? null, action: "t", entityType: "t", entityId: "1" });
    db.prepare("INSERT INTO login_attempt (ts, username, success) VALUES ('2026-01-01T00:00:00Z','u',0)").run();
    db.prepare("INSERT INTO approval_request (id, action_type, subject_ref, reason, requested_by, requested_at) VALUES ('r1','discount','s','why',?, '2026-01-01T00:00:00Z')").run(ids.cash);
    db.prepare("INSERT INTO approval_decision (id, request_id, decided_by, decision, decided_at) VALUES ('d1','r1',?, 'approved','2026-01-01T00:00:00Z')").run(ids.owner1);
    db.prepare("INSERT INTO idempotency_key (scope,key,request_hash,status_code,response_json,created_at) VALUES ('s','k','h',200,'{}','2026-01-01T00:00:00Z')").run();
    expect(() => db.prepare(upd).run(), `${table} update`).toThrow(/append-only/);
    expect(() => db.prepare(del).run(), `${table} delete`).toThrow(/append-only/);
  });

  it("users cannot be deleted", async () => {
    const { db } = await makeEnv();
    expect(() => db.prepare("DELETE FROM user").run()).toThrow(/cannot be deleted/);
  });
});

describe("TC-SEC-03 self-approval blocked by the database", () => {
  it("rejects a decision by the requester even if the service layer is bypassed", async () => {
    const { db, ids } = await makeEnv();
    db.prepare("INSERT INTO approval_request (id, action_type, subject_ref, reason, requested_by, requested_at) VALUES ('r1','discount','s','why',?, '2026-01-01T00:00:00Z')").run(ids.mgr);
    expect(() =>
      db.prepare("INSERT INTO approval_decision (id, request_id, decided_by, decision, decided_at) VALUES ('d1','r1',?, 'approved','2026-01-01T00:00:00Z')").run(ids.mgr),
    ).toThrow(/self-approval/);
  });
});

describe("TC-AUD-01 audit hash chain", () => {
  it("verifies a clean chain", async () => {
    const { ctx } = await makeEnv();
    audit(ctx, { userId: null, action: "a", entityType: "t", entityId: "1" });
    audit(ctx, { userId: null, action: "b", entityType: "t", entityId: "2", oldValue: { x: 1 }, newValue: { x: 2 } });
    const r = verifyChain(ctx);
    expect(r.ok).toBe(true);
    expect(r.checked).toBeGreaterThanOrEqual(9); // 7 seeded user.create + 2
  });

  it("detects an altered row", async () => {
    const { db, ctx } = await makeEnv();
    audit(ctx, { userId: null, action: "a", entityType: "t", entityId: "1" });
    db.exec("DROP TRIGGER audit_log_no_update"); // simulates an attacker with raw DB access
    db.prepare("UPDATE audit_log SET new_value = '{\"x\":999}' WHERE seq = 3").run();
    const r = verifyChain(ctx);
    expect(r.ok).toBe(false);
    expect(r.brokenAtSeq).toBe(3);
  });

  it("detects a removed row", async () => {
    const { db, ctx } = await makeEnv();
    db.exec("DROP TRIGGER audit_log_no_delete");
    db.prepare("DELETE FROM audit_log WHERE seq = 2").run();
    const r = verifyChain(ctx);
    expect(r.ok).toBe(false);
    expect(r.brokenAtSeq).toBe(3);
  });
});
