import { describe, expect, it } from "vitest";
import { decideApproval, requestApproval } from "../src/approvals.js";
import { setPrice } from "../src/catalog.js";
import { businessDay } from "../src/core.js";
import { cashCloseReport, closeShift, openShift, recordCashMovement, recordExpense, shiftSummary, verifyShift } from "../src/cash.js";
import { POLICY } from "../src/policy.js";
import { createSale, voidSale } from "../src/sales.js";
import { importUpiSettlement, upiReconciliation } from "../src/upi.js";
import { code, count, stocked } from "./fixtures.js";
import { actor, call, signIn } from "./helpers.js";

async function till() {
  const s = await stocked();
  setPrice(s.env.ctx, s.owner, s.cola, 4000);
  const acct = await actor(s.env, "acct");
  return { ...s, acct: acct! };
}
type Till = Awaited<ReturnType<typeof till>>;
const sale = (t: Till, qty: number, method: "cash" | "upi" = "cash", ref?: string) =>
  createSale(t.env.ctx, t.cash, { lines: [{ productId: t.cola, qtyMilli: qty * 1000 }], payments: [{ method, amountPaise: qty * 4000, reference: ref }] });
const today = (t: Till) => businessDay(t.env.ctx.now());

describe("TC-CSH: shifts and the cash drawer", () => {
  it("cash needs an open shift; non-cash sales do not; only one shift can be open", async () => {
    const t = await till();
    expect(await code(() => sale(t, 1))).toBe("shift_required");
    expect(sale(t, 1, "upi", "U-1").billNo).toBe("BILL-000001");
    const sh = openShift(t.env.ctx, t.cash, 100000);
    expect(sh.shiftNo).toBe("DAY-2026-12-10");
    expect(await code(() => openShift(t.env.ctx, t.mgr, 0))).toBe("shift_already_open");
    expect(() => t.env.db.prepare("INSERT INTO shift (id, shift_no, opened_by, opened_at, opening_float_paise) VALUES ('s2','S2',?,'t',0)").run(t.cash.id)).toThrow(/still open/);
    expect(await code(() => openShift(t.env.ctx, t.purch, 0))).toBe("forbidden");
  });

  it("one register per business day: a closed day cannot be reopened, and an unclosed earlier day blocks new cash until it is closed", async () => {
    const t = await till();
    const sh = openShift(t.env.ctx, t.cash, 100000);
    sale(t, 1);
    t.env.clock.t = Date.parse("2026-12-10T10:00:00.000Z"); // later the same business day
    sale(t, 1);
    expect(await code(() => openShift(t.env.ctx, t.mgr, 0))).toBe("shift_already_open");
    closeShift(t.env.ctx, t.cash, sh.id, 100000 + 8000);
    expect(await code(() => openShift(t.env.ctx, t.cash, 0))).toBe("day_already_opened");
    expect(await code(() => sale(t, 1))).toBe("shift_required");
    t.env.db.prepare("UPDATE session SET expires_at = '2099-01-01T00:00:00.000Z'").run(); // this test jumps days; keep the logins (and so the POS sign-in) alive
    // next business day: yesterday was closed, so a new day can open
    t.env.clock.t = Date.parse("2026-12-11T06:00:00.000Z");
    const next = openShift(t.env.ctx, t.cash, 108000);
    expect(next.shiftNo).toBe("DAY-2026-12-11");
    // two days later without closing the 11th: nothing new is booked until the 11th is closed
    t.env.clock.t = Date.parse("2026-12-12T06:00:00.000Z");
    expect(await code(() => sale(t, 1))).toBe("previous_day_open");
    expect(await code(() => recordExpense(t.env.ctx, t.mgr, { category: "Gas", description: "x", amountPaise: 100, paidVia: "cash" }))).toBe("previous_day_open");
    closeShift(t.env.ctx, t.cash, next.id, 108000);
    expect(openShift(t.env.ctx, t.cash, 108000).shiftNo).toBe("DAY-2026-12-12");
  });

  it("expected cash = float + cash sales + top-ups - cash expenses - deposits; UPI/card and cancelled sales are not in the drawer", async () => {
    const t = await till();
    const sh = openShift(t.env.ctx, t.cash, 100000);
    sale(t, 2); // +8000 cash
    sale(t, 1, "upi", "U-2"); // not cash
    const cancelled = sale(t, 3); // +12000 then cancelled
    const a = requestApproval(t.env.ctx, t.cash, { actionType: "sale_cancel", subjectRef: cancelled.id, amountPaise: 12000, reason: "x" });
    decideApproval(t.env.ctx, t.mgr, a, "approved");
    voidSale(t.env.ctx, t.cash, cancelled.id, a, "customer left");
    recordExpense(t.env.ctx, t.mgr, { category: "Gas", description: "cylinder", amountPaise: 6000, paidVia: "cash", receiptRef: "R-1" });
    recordCashMovement(t.env.ctx, t.cash, { kind: "bank_deposit", amountPaise: 50000, reference: "SLIP-1", reason: "daily deposit" });
    recordCashMovement(t.env.ctx, t.cash, { kind: "float_topup", amountPaise: 2000, reason: "change for the till" });
    const sum = shiftSummary(t.env.ctx, sh.id);
    expect(sum).toMatchObject({ cashSalesPaise: 8000, cashRefundsPaise: 12000, upiSalesPaise: 4000, cashExpensesPaise: 6000, cashOutPaise: 50000, cashInPaise: 2000 });
    expect(sum.expectedCashPaise).toBe(100000 + 8000 + 2000 - 50000 - 6000);
  });

  it("closing: a matching count closes clean; a short drawer needs a reason; only another person can verify; closed shifts take no more business", async () => {
    const t = await till();
    const sh = openShift(t.env.ctx, t.cash, 100000);
    sale(t, 2);
    expect(await code(() => closeShift(t.env.ctx, t.cash, sh.id, 107000))).toBe("reason_required"); // expected 108000
    const r = closeShift(t.env.ctx, t.cash, sh.id, 107000, "gave change wrongly to a customer");
    expect(r).toEqual({ expectedCashPaise: 108000, countedCashPaise: 107000, variancePaise: -1000 });
    expect(await code(() => closeShift(t.env.ctx, t.cash, sh.id, 108000))).toBe("shift_closed");
    expect(await code(() => verifyShift(t.env.ctx, t.cash, sh.id))).toBe("forbidden");
    expect(await code(() => verifyShift(t.env.ctx, t.purch, sh.id))).toBe("forbidden");
    verifyShift(t.env.ctx, t.acct, sh.id, "checked against deposit slip");
    expect(await code(() => verifyShift(t.env.ctx, t.acct, sh.id))).toBe("already_verified");
    expect(shiftSummary(t.env.ctx, sh.id)).toMatchObject({ status: "verified", variancePaise: -1000, varianceReason: "gave change wrongly to a customer", closedBy: "cash", verifiedBy: "acct" });
    expect(await code(() => sale(t, 1))).toBe("shift_required");
    expect(() => t.env.db.prepare("INSERT INTO cash_movement (id,shift_id,kind,amount_paise,reason,by_user,at) VALUES ('m',?,'float_topup',1,'x',?,'t')").run(sh.id, t.cash.id)).toThrow(/closed/);
    expect(() => t.env.db.prepare("INSERT INTO sale (id,bill_no,business_day,subtotal_paise,discount_paise,total_paise,sold_by,sold_at,shift_id) VALUES ('z','Z','d',1,0,1,?,'t',?)").run(t.cash.id, sh.id)).toThrow(/closed/);
  });

  it("the closed figures are frozen: a later cancellation does not rewrite them; the day report shows variance", async () => {
    const t = await till();
    const sh = openShift(t.env.ctx, t.cash, 0);
    const s = sale(t, 1);
    closeShift(t.env.ctx, t.cash, sh.id, 4000);
    const a = requestApproval(t.env.ctx, t.cash, { actionType: "sale_cancel", subjectRef: s.id, amountPaise: 4000, reason: "late" });
    decideApproval(t.env.ctx, t.mgr, a, "approved");
    voidSale(t.env.ctx, t.cash, s.id, a, "late cancellation");
    expect(shiftSummary(t.env.ctx, sh.id)).toMatchObject({ expectedCashPaise: 4000, variancePaise: 0 });
    const rep = cashCloseReport(t.env.ctx, today(t));
    expect(rep.shifts).toHaveLength(1);
    expect(rep.totalVariancePaise).toBe(0);
  });

  it("the close and its history cannot be edited", async () => {
    const t = await till();
    const sh = openShift(t.env.ctx, t.cash, 0);
    recordCashMovement(t.env.ctx, t.cash, { kind: "float_topup", amountPaise: 100, reason: "change" });
    recordExpense(t.env.ctx, t.mgr, { category: "c", description: "d", amountPaise: 50, paidVia: "cash" });
    closeShift(t.env.ctx, t.cash, sh.id, 50, "test");
    for (const sql of ["UPDATE shift SET opening_float_paise = 5", "DELETE FROM shift", "UPDATE shift_close SET counted_cash_paise = 5", "DELETE FROM shift_close", "DELETE FROM cash_movement", "UPDATE expense SET amount_paise = 1", "DELETE FROM expense"]) {
      expect(() => t.env.db.prepare(sql).run(), sql).toThrow(/append-only/);
    }
  });
});

describe("TC-EXP: expenses", () => {
  it("a small cash expense is recorded against the shift; cash needs a shift and enough cash in the drawer", async () => {
    const t = await till();
    const e = { category: "Cleaning", description: "mop and phenyl", amountPaise: 2500, paidVia: "cash" as const };
    expect(await code(() => recordExpense(t.env.ctx, t.mgr, e))).toBe("shift_required");
    openShift(t.env.ctx, t.cash, 10000);
    expect(recordExpense(t.env.ctx, t.mgr, e).expNo).toBe("EXP-000001");
    expect(await code(() => recordExpense(t.env.ctx, t.mgr, { ...e, amountPaise: 9000 }))).toBe("insufficient_cash");
    expect(await code(() => recordExpense(t.env.ctx, t.cash, e))).toBe("forbidden");
    expect(await code(() => recordExpense(t.env.ctx, t.mgr, { ...e, description: " " }))).toBe("bad_expense");
    expect(count(t.env, "expense")).toBe(1);
  });

  it("over the threshold needs another person's approval for exactly that amount, used once", async () => {
    const t = await till();
    const amt = POLICY.expenseApprovalThresholdPaise + 1;
    const e = { category: "Repairs", description: "fridge compressor", amountPaise: amt, paidVia: "bank" as const, receiptRef: "INV-77" };
    expect(await code(() => recordExpense(t.env.ctx, t.mgr, e))).toBe("approval_required");
    const a = requestApproval(t.env.ctx, t.mgr, { actionType: "expense", subjectRef: "repairs", amountPaise: amt, reason: "compressor failed" });
    expect(await code(() => decideApproval(t.env.ctx, t.mgr, a, "approved"))).toBe("forbidden"); // not an expense approver
    expect(await code(() => recordExpense(t.env.ctx, t.mgr, { ...e, approvalId: a }))).toBe("approval_required"); // still pending
    decideApproval(t.env.ctx, t.owner, a, "approved");
    expect(await code(() => recordExpense(t.env.ctx, t.mgr, { ...e, amountPaise: amt + 100, approvalId: a }))).toBe("approval_mismatch");
    recordExpense(t.env.ctx, t.mgr, { ...e, approvalId: a });
    expect(await code(() => recordExpense(t.env.ctx, t.mgr, { ...e, approvalId: a }))).toBe("approval_used");
    expect(() =>
      t.env.db.prepare("INSERT INTO expense (id,exp_no,category,description,amount_paise,paid_via,created_by,created_at) VALUES ('x','E','c','d',5,'bank',?,'t')").run(t.mgr.id),
    ).not.toThrow(); // under the threshold needs none; the DB only polices approvals that are cited
    const pending = requestApproval(t.env.ctx, t.mgr, { actionType: "expense", subjectRef: "x", amountPaise: 5, reason: "x" });
    expect(() =>
      t.env.db.prepare("INSERT INTO expense (id,exp_no,category,description,amount_paise,paid_via,approval_id,created_by,created_at) VALUES ('y','E2','c','d',5,'bank',?,?,'t')").run(pending, t.mgr.id),
    ).toThrow(/not approved/);
  });
});

describe("TC-UPI: settlement reconciliation", () => {
  it("matches settled payments, and flags mismatches, unsettled payments and unexplained settlements", async () => {
    const t = await till();
    sale(t, 1, "upi", "U-A"); // 4000
    sale(t, 2, "upi", "U-B"); // 8000
    sale(t, 1, "upi", "U-C"); // 4000, never settled
    const imp = importUpiSettlement(t.env.ctx, t.acct, {
      settlementRef: "STL-1", settlementDate: today(t),
      lines: [{ reference: "U-A", amountPaise: 4000 }, { reference: "U-B", amountPaise: 7900 }, { reference: "U-Z", amountPaise: 1500 }],
    });
    expect(imp).toMatchObject({ lines: 3, totalPaise: 13400 });
    const r = upiReconciliation(t.env.ctx, today(t));
    expect(r.rows.map((x) => [x.reference, x.status])).toEqual([["U-A", "matched"], ["U-B", "amount_mismatch"], ["U-C", "unsettled"]]);
    expect(r).toMatchObject({ matchedPaise: 4000, unsettledPaise: 4000, mismatches: 1 });
    expect(r.unknownSettlements).toEqual([{ reference: "U-Z", amountPaise: 1500, settlementRef: "STL-1" }]);
  });

  it("a statement or a payment can be settled only once; only finance can import; a cancelled but settled payment is flagged", async () => {
    const t = await till();
    const s = sale(t, 1, "upi", "U-V");
    const lines = [{ reference: "U-V", amountPaise: 4000 }];
    expect(await code(() => importUpiSettlement(t.env.ctx, t.cash, { settlementRef: "S1", settlementDate: today(t), lines }))).toBe("forbidden");
    importUpiSettlement(t.env.ctx, t.acct, { settlementRef: "S1", settlementDate: today(t), lines });
    expect(await code(() => importUpiSettlement(t.env.ctx, t.acct, { settlementRef: "S1", settlementDate: today(t), lines }))).toBe("duplicate_settlement");
    expect(await code(() => importUpiSettlement(t.env.ctx, t.acct, { settlementRef: "S2", settlementDate: today(t), lines }))).toBe("duplicate_settlement_line");
    expect(await code(() => importUpiSettlement(t.env.ctx, t.acct, { settlementRef: "S3", settlementDate: today(t), lines: [lines[0]!, lines[0]!] }))).toBe("duplicate_settlement_line");
    const a = requestApproval(t.env.ctx, t.cash, { actionType: "sale_cancel", subjectRef: s.id, amountPaise: 4000, reason: "x" });
    decideApproval(t.env.ctx, t.mgr, a, "approved");
    voidSale(t.env.ctx, t.cash, s.id, a, "customer left but money arrived");
    expect(upiReconciliation(t.env.ctx, today(t))).toMatchObject({ mismatches: 1, rows: [{ status: "voided_but_settled" }] });
  });

  it("over the API: cash drawer flow and reconciliation permissions", async () => {
    const t = await till();
    const cash = await signIn(t.env, "cash");
    const open = await call(t.env, cash, "POST", "/shifts", { openingFloatPaise: 5000 });
    expect(open.statusCode).toBe(201);
    expect((await call(t.env, cash, "GET", "/shifts/current")).json()).toMatchObject({ status: "open", expectedCashPaise: 5000 });
    expect((await call(t.env, cash, "GET", `/reports/upi-reconciliation?date=${today(t)}`)).statusCode).toBe(403);
    const acct = await signIn(t.env, "acct");
    expect((await call(t.env, acct, "GET", `/reports/upi-reconciliation?date=${today(t)}`)).statusCode).toBe(200);
    const close = await call(t.env, cash, "POST", `/shifts/${open.json().id}/close`, { countedCashPaise: 5000 });
    expect(close.json()).toMatchObject({ variancePaise: 0 });
    expect((await call(t.env, acct, "POST", `/shifts/${open.json().id}/verify`, {})).statusCode).toBe(200);
    expect((await call(t.env, cash, "GET", "/shifts/current")).json()).toEqual({ open: false });
  });
});
