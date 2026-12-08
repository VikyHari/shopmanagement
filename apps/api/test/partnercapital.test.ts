import { describe, expect, it } from "vitest";
import { decideApproval, requestApproval } from "../src/approvals.js";
import { closeShift, openShift, shiftSummary } from "../src/cash.js";
import { moveReserve, partnerBalance, partnerStatement, recordCapitalEntry, reserveBalance } from "../src/partnercapital.js";
import { code, stocked } from "./fixtures.js";
import { actor, call, signIn } from "./helpers.js";

async function owners() {
  const s = await stocked();
  const o1 = s.owner, o2 = await actor(s.env, "owner2"), o3 = await actor(s.env, "owner3");
  const ask = (by: typeof o1, partnerId: string, amountPaise: number, required = 1) =>
    requestApproval(s.env.ctx, by, { actionType: "capital", subjectRef: partnerId, amountPaise, reason: "owner money", requiredApprovals: required });
  return { ...s, o1, o2, o3, ask };
}

describe("owners' capital, loans, drawings and the reserve", () => {
  it("capital and loans need another owner's approval for exactly that owner and amount, once", async () => {
    const t = await owners();
    const a = t.ask(t.o1, t.o2.id, 500_000);
    expect(await code(() => recordCapitalEntry(t.env.ctx, t.o1, { partnerId: t.o2.id, kind: "capital_in", amountPaise: 500_000, method: "gpay", reference: "G1", approvalId: a }))).toBe("approval_required"); // still pending
    expect(await code(() => decideApproval(t.env.ctx, t.o1, a, "approved"))).toBe("self_approval");
    decideApproval(t.env.ctx, t.o3, a, "approved");
    expect(await code(() => recordCapitalEntry(t.env.ctx, t.o1, { partnerId: t.o2.id, kind: "capital_in", amountPaise: 400_000, method: "gpay", reference: "G1", approvalId: a }))).toBe("approval_mismatch");
    expect(await code(() => recordCapitalEntry(t.env.ctx, t.o1, { partnerId: t.o3.id, kind: "capital_in", amountPaise: 500_000, method: "gpay", reference: "G1", approvalId: a }))).toBe("approval_mismatch");
    expect(await code(() => recordCapitalEntry(t.env.ctx, t.o1, { partnerId: t.o2.id, kind: "capital_in", amountPaise: 500_000, method: "gpay", approvalId: a }))).toBe("reference_required");
    expect(recordCapitalEntry(t.env.ctx, t.o1, { partnerId: t.o2.id, kind: "capital_in", amountPaise: 500_000, method: "gpay", reference: "G1", approvalId: a }).entryNo).toBe("CAP-000001");
    expect(await code(() => recordCapitalEntry(t.env.ctx, t.o1, { partnerId: t.o2.id, kind: "capital_in", amountPaise: 500_000, method: "gpay", reference: "G2", approvalId: a }))).toBe("approval_used");
    expect(partnerBalance(t.env.ctx, t.o2.id)).toMatchObject({ capitalInPaise: 500_000, loanOutstandingPaise: 0 });
    expect(await code(() => recordCapitalEntry(t.env.ctx, t.cash, { partnerId: t.o2.id, kind: "capital_in", amountPaise: 1, method: "cash", approvalId: a }))).toBe("forbidden");
  });

  it("loans: repayments cannot exceed what is owed to the owner; drawings are recorded against the owner", async () => {
    const t = await owners();
    const approve = (by: typeof t.o1, who: string, amt: number) => { const a = t.ask(by, who, amt); decideApproval(t.env.ctx, by.id === t.o1.id ? t.o2 : t.o1, a, "approved"); return a; };
    recordCapitalEntry(t.env.ctx, t.o1, { partnerId: t.o1.id, kind: "loan_in", amountPaise: 200_000, method: "bank", reference: "NEFT1", approvalId: approve(t.o1, t.o1.id, 200_000) });
    expect(await code(() => recordCapitalEntry(t.env.ctx, t.o1, { partnerId: t.o1.id, kind: "loan_repayment", amountPaise: 250_000, method: "bank", reference: "NEFT2", approvalId: approve(t.o1, t.o1.id, 250_000) }))).toBe("exceeds_loan");
    recordCapitalEntry(t.env.ctx, t.o1, { partnerId: t.o1.id, kind: "loan_repayment", amountPaise: 50_000, method: "gpay", reference: "G3", approvalId: approve(t.o1, t.o1.id, 50_000) });
    recordCapitalEntry(t.env.ctx, t.o1, { partnerId: t.o1.id, kind: "drawing", amountPaise: 10_000, method: "gpay", reference: "G4", approvalId: approve(t.o1, t.o1.id, 10_000) });
    expect(partnerBalance(t.env.ctx, t.o1.id)).toMatchObject({ loanInPaise: 200_000, loanRepaidPaise: 50_000, loanOutstandingPaise: 150_000, drawingsPaise: 10_000 });
    expect(await code(() => recordCapitalEntry(t.env.ctx, t.o1, { partnerId: t.cash.id, kind: "capital_in", amountPaise: 100, method: "gpay", reference: "x", approvalId: approve(t.o1, t.cash.id, 100) }))).toBe("not_an_owner");
  });

  it("cash in or out of the business moves the day's drawer and is frozen into the close", async () => {
    const t = await owners();
    const sh = openShift(t.env.ctx, t.o1, 10_000);
    const inA = t.ask(t.o1, t.o2.id, 90_000); decideApproval(t.env.ctx, t.o3, inA, "approved");
    recordCapitalEntry(t.env.ctx, t.o1, { partnerId: t.o2.id, kind: "capital_in", amountPaise: 90_000, method: "cash", approvalId: inA });
    expect(shiftSummary(t.env.ctx, sh.id)).toMatchObject({ cashPartnerInPaise: 90_000, expectedCashPaise: 100_000 });
    const outA = t.ask(t.o1, t.o2.id, 150_000); decideApproval(t.env.ctx, t.o3, outA, "approved");
    expect(await code(() => recordCapitalEntry(t.env.ctx, t.o1, { partnerId: t.o2.id, kind: "drawing", amountPaise: 150_000, method: "cash", approvalId: outA }))).toBe("insufficient_cash");
    const outB = t.ask(t.o1, t.o2.id, 30_000); decideApproval(t.env.ctx, t.o3, outB, "approved");
    recordCapitalEntry(t.env.ctx, t.o1, { partnerId: t.o2.id, kind: "drawing", amountPaise: 30_000, method: "cash", approvalId: outB });
    expect(shiftSummary(t.env.ctx, sh.id)).toMatchObject({ cashPartnerOutPaise: 30_000, expectedCashPaise: 70_000 });
    expect(closeShift(t.env.ctx, t.o1, sh.id, 70_000).variancePaise).toBe(0);
  });

  it("profit distribution and reserve moves need all three owners, and the database enforces it too", async () => {
    const t = await owners();
    const one = t.ask(t.o1, t.o2.id, 100_000, 1); decideApproval(t.env.ctx, t.o3, one, "approved");
    expect(await code(() => recordCapitalEntry(t.env.ctx, t.o1, { partnerId: t.o2.id, kind: "profit_distribution", amountPaise: 100_000, method: "gpay", reference: "P1", approvalId: one }))).toBe("all_owners_required");
    const all = t.ask(t.o1, t.o2.id, 100_000, 2);
    decideApproval(t.env.ctx, t.o2, all, "approved");
    expect(await code(() => recordCapitalEntry(t.env.ctx, t.o1, { partnerId: t.o2.id, kind: "profit_distribution", amountPaise: 100_000, method: "gpay", reference: "P1", approvalId: all }))).toBe("approval_required"); // only 2 of 3 so far
    decideApproval(t.env.ctx, t.o3, all, "approved");
    recordCapitalEntry(t.env.ctx, t.o1, { partnerId: t.o2.id, kind: "profit_distribution", amountPaise: 100_000, method: "gpay", reference: "P1", approvalId: all });

    const r1 = t.ask(t.o1, "reserve", 300_000, 1); decideApproval(t.env.ctx, t.o2, r1, "approved");
    expect(await code(() => moveReserve(t.env.ctx, t.o1, { direction: "to_reserve", amountPaise: 300_000, reason: "buffer", approvalId: r1 }))).toBe("all_owners_required");
    const r2 = t.ask(t.o1, "reserve", 300_000, 2); decideApproval(t.env.ctx, t.o2, r2, "approved"); decideApproval(t.env.ctx, t.o3, r2, "approved");
    moveReserve(t.env.ctx, t.o1, { direction: "to_reserve", amountPaise: 300_000, reason: "buffer", approvalId: r2 });
    expect(reserveBalance(t.env.ctx)).toBe(300_000);
    const r3 = t.ask(t.o1, "reserve", 400_000, 2); decideApproval(t.env.ctx, t.o2, r3, "approved"); decideApproval(t.env.ctx, t.o3, r3, "approved");
    expect(await code(() => moveReserve(t.env.ctx, t.o1, { direction: "from_reserve", amountPaise: 400_000, reason: "x", approvalId: r3 }))).toBe("exceeds_reserve");
    // the database refuses an under-approved distribution even if the service were bypassed
    expect(() => t.env.db.prepare("INSERT INTO capital_entry (id, entry_no, partner_id, kind, amount_paise, method, reference, approval_id, recorded_by, recorded_at) VALUES ('x','X',?,'profit_distribution',1,'gpay','r',?,?, 't')").run(t.o2.id, one, t.o1.id)).toThrow(/all three owners/);
    expect(() => t.env.db.prepare("UPDATE capital_entry SET amount_paise = 1").run()).toThrow(/append-only/);
  });

  it("the statement and API list owners' balances and the reserve with permissions", async () => {
    const t = await owners();
    const a = t.ask(t.o1, t.o1.id, 700_000); decideApproval(t.env.ctx, t.o2, a, "approved");
    recordCapitalEntry(t.env.ctx, t.o1, { partnerId: t.o1.id, kind: "capital_in", amountPaise: 700_000, method: "bank", reference: "B1", approvalId: a });
    const st = partnerStatement(t.env.ctx);
    expect(st.partners.map((p) => p.partnerId)).toEqual(expect.arrayContaining([t.o1.id, t.o2.id, t.o3.id]));
    expect(st.partners.find((p) => p.partnerId === t.o1.id)).toMatchObject({ capitalInPaise: 700_000 });
    const tok = await signIn(t.env, "owner2");
    const r = (await call(t.env, tok, "GET", "/reports/partner-accounts")).json();
    expect(r.entries[0]).toMatchObject({ entryNo: "CAP-000001", kind: "capital_in", method: "bank", reference: "B1" });
    expect((await call(t.env, await signIn(t.env, "cash"), "GET", "/reports/partner-accounts")).statusCode).toBe(403);
  });
});
