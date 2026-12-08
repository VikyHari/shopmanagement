import { describe, expect, it } from "vitest";
import { decideApproval, requestApproval } from "../src/approvals.js";
import { closeShift, openShift, shiftSummary } from "../src/cash.js";
import { paySupplier, supplierBalances } from "../src/supplierpay.js";
import { code, stocked } from "./fixtures.js";
import { actor, call, signIn } from "./helpers.js";

// stocked(): chicken received for 120,000 paise and cola for 50,000 paise from one supplier = 170,000 owed before any payment.
describe("supplier payments by cash or GPay", () => {
  it("owed amount starts at the received cost and falls with each payment; over-paying and unsupported methods are refused", async () => {
    const s = await stocked();
    const sid = s.supplierId;
    expect(supplierBalances(s.env.ctx, sid)[0]).toMatchObject({ receivedPaise: 170_000, duePaise: 170_000, paidPaise: 0, outstandingPaise: 170_000 });
    expect(await code(() => paySupplier(s.env.ctx, s.owner, { supplierId: sid, amountPaise: 50_000, method: "gpay" }))).toBe("reference_required");
    expect(await code(() => paySupplier(s.env.ctx, s.owner, { supplierId: sid, amountPaise: 50_000, method: "cheque" as "cash" }))).toBe("bad_method");
    const p = paySupplier(s.env.ctx, s.owner, { supplierId: sid, amountPaise: 50_000, method: "gpay", reference: "GPAY-123" });
    expect(p.payNo).toBe("SPAY-000001");
    expect(supplierBalances(s.env.ctx, sid)[0]).toMatchObject({ paidPaise: 50_000, outstandingPaise: 120_000 });
    expect(await code(() => paySupplier(s.env.ctx, s.owner, { supplierId: sid, amountPaise: 120_001, method: "gpay", reference: "G2" }))).toBe("exceeds_outstanding");
    expect(await code(() => paySupplier(s.env.ctx, s.cash, { supplierId: sid, amountPaise: 100, method: "gpay", reference: "G3" }))).toBe("forbidden");
  });

  it("a cash payment needs today's register, comes out of the drawer, and cannot exceed the cash held", async () => {
    const s = await stocked();
    const sid = s.supplierId;
    expect(await code(() => paySupplier(s.env.ctx, s.owner, { supplierId: sid, amountPaise: 10_000, method: "cash" }))).toBe("shift_required");
    const sh = openShift(s.env.ctx, s.owner, 30_000);
    expect(await code(() => paySupplier(s.env.ctx, s.owner, { supplierId: sid, amountPaise: 40_000, method: "cash" }))).toBe("insufficient_cash");
    paySupplier(s.env.ctx, s.owner, { supplierId: sid, amountPaise: 12_000, method: "cash", note: "Chicken dealer, by hand" });
    expect(shiftSummary(s.env.ctx, sh.id)).toMatchObject({ cashSupplierPaymentsPaise: 12_000, expectedCashPaise: 18_000 });
    const closed = closeShift(s.env.ctx, s.owner, sh.id, 18_000);
    expect(closed.variancePaise).toBe(0);
    expect(await code(() => paySupplier(s.env.ctx, s.owner, { supplierId: sid, amountPaise: 1_000, method: "cash" }))).toBe("shift_required");
  });

  it("a large payment needs another owner's approval for exactly that amount, used once", async () => {
    const s = await stocked();
    const sid = s.supplierId;
    const o2 = await actor(s.env, "owner2");
    expect(await code(() => paySupplier(s.env.ctx, s.owner, { supplierId: sid, amountPaise: 150_000, method: "gpay", reference: "BIG" }))).toBe("approval_required");
    const a = requestApproval(s.env.ctx, s.owner, { actionType: "supplier_payment", subjectRef: sid, amountPaise: 150_000, reason: "settle account" });
    expect(await code(() => paySupplier(s.env.ctx, s.owner, { supplierId: sid, amountPaise: 150_000, method: "gpay", reference: "BIG", approvalId: a }))).toBe("approval_required"); // still pending
    expect(await code(() => decideApproval(s.env.ctx, s.owner, a, "approved"))).toBe("self_approval");
    decideApproval(s.env.ctx, o2, a, "approved");
    expect(await code(() => paySupplier(s.env.ctx, s.owner, { supplierId: sid, amountPaise: 149_000, method: "gpay", reference: "BIG", approvalId: a }))).toBe("approval_mismatch");
    paySupplier(s.env.ctx, s.owner, { supplierId: sid, amountPaise: 150_000, method: "gpay", reference: "BIG", approvalId: a });
    expect(await code(() => paySupplier(s.env.ctx, s.owner, { supplierId: sid, amountPaise: 150_000, method: "gpay", reference: "BIG2", approvalId: a }))).toBe("exceeds_outstanding");
  });

  it("payments cannot be edited or deleted, and the API lists them and the outstanding report with permissions", async () => {
    const s = await stocked();
    paySupplier(s.env.ctx, s.owner, { supplierId: s.supplierId, amountPaise: 20_000, method: "gpay", reference: "GP-9" });
    expect(() => s.env.db.prepare("UPDATE supplier_payment SET amount_paise = 1").run()).toThrow(/append-only/);
    expect(() => s.env.db.prepare("DELETE FROM supplier_payment").run()).toThrow(/append-only/);
    const tok = await signIn(s.env, "owner1");
    const out = (await call(s.env, tok, "GET", "/reports/supplier-outstanding")).json();
    expect(out).toMatchObject({ totalOutstandingPaise: 150_000 });
    expect(out.rows[0]).toMatchObject({ paidPaise: 20_000, outstandingPaise: 150_000 });
    const list = (await call(s.env, tok, "GET", "/supplier-payments")).json();
    expect(list[0]).toMatchObject({ payNo: "SPAY-000001", method: "gpay", reference: "GP-9", paidBy: expect.any(String) });
    const posted = await call(s.env, tok, "POST", "/supplier-payments", { supplierId: s.supplierId, amountPaise: 5_000, method: "gpay", reference: "GP-10" }, { "idempotency-key": "supplier-pay-0001" });
    expect(posted.statusCode).toBe(201);
    expect((await call(s.env, await signIn(s.env, "cash"), "GET", "/reports/supplier-outstanding")).statusCode).toBe(403);
  });
});
