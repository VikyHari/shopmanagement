import { describe, expect, it } from "vitest";
import { decideApproval } from "../src/approvals.js";
import { createOutwardDoc, getOutwardDoc, issueOutwardDoc, outwardWithoutSale } from "../src/outward.js";
import { POLICY } from "../src/policy.js";
import { applyVarianceAdjustment, progressVariance, recordCount, requestVarianceAdjustment, startCount, varianceStatus } from "../src/stockcount.js";
import { businessDay, businessDayRange } from "../src/core.js";
import { KG, PCS, type Stocked, code, count, stocked, stock } from "./fixtures.js";
import { call, signIn } from "./helpers.js";

const colaDoc = (s: Stocked, type: "complimentary" | "sample" | "staff_meal" = "complimentary", qty = 2 * PCS) => ({
  docType: type, reason: "regular customer, free drink", recipient: "Team Falcons captain", lines: [{ productId: s.cola, qtyMilli: qty }],
});

describe("TC-FRE-01/02 free issues need a different person's approval", () => {
  it("an employee's free issue is held: no stock moves, they cannot approve it, and the DB refuses to move it", async () => {
    const s = await stocked();
    const before = stock(s.env, s.cola);
    const d = createOutwardDoc(s.env.ctx, s.cash, colaDoc(s));
    expect(d.status).toBe("pending_approval");
    expect(stock(s.env, s.cola)).toBe(before);
    expect(await code(() => issueOutwardDoc(s.env.ctx, s.cash, d.id))).toBe("approval_required");
    expect(await code(() => decideApproval(s.env.ctx, s.cash, d.approvalId!, "approved"))).toBe("forbidden");
    // even a direct SQL attempt to move the stock is blocked by the trigger
    expect(() =>
      s.env.db.prepare(
        "INSERT INTO stock_ledger (id, ts, product_id, qty_delta_milli, movement_type, ref_type, ref_id, balance_before_milli, balance_after_milli, user_id) VALUES ('hack','t',?,?, 'complimentary','outward_doc',?,?,?,?)",
      ).run(s.cola, -2 * PCS, d.id, before, before - 2 * PCS, s.cash.id),
    ).toThrow(/not approved/);
    expect(stock(s.env, s.cola)).toBe(before);
  });

  it("a partner approves, the employee hands it over, stock falls once, and it appears in the daily report with who/why/value", async () => {
    const s = await stocked();
    const d = createOutwardDoc(s.env.ctx, s.cash, colaDoc(s));
    decideApproval(s.env.ctx, s.mgr, d.approvalId!, "approved", "ok for captain");
    const issued = issueOutwardDoc(s.env.ctx, s.cash, d.id);
    expect(issued.totalCostPaise).toBe(5000); // 2 of 20 pcs at ₹500 total = ₹50
    expect(stock(s.env, s.cola)).toBe(18 * PCS);
    expect(await code(() => issueOutwardDoc(s.env.ctx, s.cash, d.id))).toBe("already_issued");
    expect(getOutwardDoc(s.env.ctx, d.id).status).toBe("issued");

    const rep = outwardWithoutSale(s.env.ctx, businessDay(s.env.ctx.now()));
    const row = rep.rows.find((r) => r.docNo === d.docNo)!;
    expect(row).toMatchObject({ movementType: "complimentary", product: "Cola 250ml", qtyMilli: 2 * PCS, costPaise: 5000, recipient: "Team Falcons captain", byUser: "cash", approvedBy: "mgr" });
    expect(rep.totalCostPaise).toBeGreaterThanOrEqual(5000);
  });

  it("an owner or partner issues it alone (D-044); a cashier still needs one of them", async () => {
    const s = await stocked();
    const own = createOutwardDoc(s.env.ctx, s.mgr, colaDoc(s, "sample"));
    expect(own.status).toBe("issued");
    expect(stock(s.env, s.cola)).toBe(18 * PCS);
    const asked = createOutwardDoc(s.env.ctx, s.cash, colaDoc(s, "staff_meal"));
    expect(asked.status).toBe("pending_approval");
    expect(await code(() => decideApproval(s.env.ctx, s.cash, asked.approvalId!, "approved"))).toBe("forbidden");
    expect(stock(s.env, s.cola)).toBe(18 * PCS);
  });

  it("a rejected request can never move stock", async () => {
    const s = await stocked();
    const d = createOutwardDoc(s.env.ctx, s.cash, colaDoc(s, "staff_meal"));
    decideApproval(s.env.ctx, s.owner, d.approvalId!, "rejected", "not this week");
    expect(await code(() => issueOutwardDoc(s.env.ctx, s.cash, d.id))).toBe("approval_required");
    expect(getOutwardDoc(s.env.ctx, d.id).status).toBe("rejected");
    expect(stock(s.env, s.cola)).toBe(20 * PCS);
  });

  it("needs a reason, and a recipient for complimentary/sample; cannot exceed stock", async () => {
    const s = await stocked();
    expect(await code(() => createOutwardDoc(s.env.ctx, s.cash, { ...colaDoc(s), reason: "  " }))).toBe("reason_required");
    expect(await code(() => createOutwardDoc(s.env.ctx, s.cash, { ...colaDoc(s), recipient: undefined }))).toBe("recipient_required");
    const before = count(s.env, "outward_doc");
    expect(await code(() => createOutwardDoc(s.env.ctx, s.cash, colaDoc(s, "complimentary", 99 * PCS)))).toBe("insufficient_stock");
    expect(count(s.env, "outward_doc")).toBe(before);
  });

  it("limits how many free-issue documents one person can raise per business day", async () => {
    const s = await stocked();
    for (let n = 0; n < POLICY.freeIssueDocsPerUserPerDay; n++) createOutwardDoc(s.env.ctx, s.cash, colaDoc(s, "staff_meal", PCS));
    expect(await code(() => createOutwardDoc(s.env.ctx, s.cash, colaDoc(s, "staff_meal", PCS)))).toBe("daily_cap_reached");
    s.env.clock.t += 24 * 3_600_000;
    expect(createOutwardDoc(s.env.ctx, s.cash, colaDoc(s, "staff_meal", PCS)).status).toBe("pending_approval");
  });

  it("never gives away expired stock, but expired stock can be written off", async () => {
    const s = await stocked();
    s.env.clock.t = Date.parse("2026-12-15T06:00:00Z"); // chicken (expiry 12-14) is now expired
    const free = { docType: "staff_meal" as const, reason: "staff lunch", lines: [{ productId: s.chicken, qtyMilli: KG }] };
    expect(await code(() => createOutwardDoc(s.env.ctx, s.cash, free))).toBe("insufficient_stock");
    const w = createOutwardDoc(s.env.ctx, s.cash, { docType: "expiry", reason: "past date", reasonCode: "expired_food", lines: [{ productId: s.chicken, qtyMilli: KG }] });
    expect(w.status).toBe("issued");
    expect(stock(s.env, s.chicken)).toBe(9 * KG);
  });

  it("an API replay of the same request makes one document and one approval", async () => {
    const s = await stocked();
    const tok = await signIn(s.env, "cash");
    const body = colaDoc(s);
    const a = await call(s.env, tok, "POST", "/outward-docs", body, { "idempotency-key": "outward-0001" });
    const b = await call(s.env, tok, "POST", "/outward-docs", body, { "idempotency-key": "outward-0001" });
    expect(a.statusCode).toBe(201);
    expect(b.json().id).toBe(a.json().id);
    expect(count(s.env, "outward_doc")).toBe(1);
    expect(count(s.env, "approval_request")).toBe(1);
  });
});

describe("write-offs and returns", () => {
  it("a small wastage is issued at once but always has a reason code, quantity, value and user", async () => {
    const s = await stocked();
    expect(await code(() => createOutwardDoc(s.env.ctx, s.cash, { docType: "wastage", reason: "burnt", lines: [{ productId: s.chicken, qtyMilli: KG }] }))).toBe("reason_code_required");
    const w = createOutwardDoc(s.env.ctx, s.cash, { docType: "wastage", reason: "burnt in fryer", reasonCode: "overcooking", lines: [{ productId: s.chicken, qtyMilli: KG / 2 }] });
    expect(w).toMatchObject({ status: "issued", approvalId: null, estimatedCostPaise: 6000 });
    expect(stock(s.env, s.chicken)).toBe(9.5 * KG);
    const row = outwardWithoutSale(s.env.ctx, businessDay(s.env.ctx.now())).rows.find((r) => r.docNo === w.docNo)!;
    expect(row).toMatchObject({ movementType: "wastage", costPaise: 6000, byUser: "cash", reason: "burnt in fryer" });
  });

  it("a large wastage (over the threshold) waits for a partner", async () => {
    const s = await stocked();
    const w = createOutwardDoc(s.env.ctx, s.cash, { docType: "wastage", reason: "freezer failed overnight", reasonCode: "equipment_failure", lines: [{ productId: s.chicken, qtyMilli: 5 * KG }] });
    expect(w.estimatedCostPaise).toBe(60000);
    expect(w.status).toBe("pending_approval");
    expect(stock(s.env, s.chicken)).toBe(10 * KG);
    decideApproval(s.env.ctx, s.mgr, w.approvalId!, "approved");
    issueOutwardDoc(s.env.ctx, s.cash, w.id);
    expect(stock(s.env, s.chicken)).toBe(5 * KG);
  });

  it("a supplier return from someone who cannot approve waits for approval", async () => {
    const s = await stocked();
    const r = createOutwardDoc(s.env.ctx, s.cash, { docType: "supplier_return", reason: "wrong cut, returned to dealer", lines: [{ productId: s.chicken, qtyMilli: KG }] });
    expect(r.status).toBe("pending_approval");
  });

  it("the daily report follows the business day (post-midnight belongs to the day it started)", async () => {
    const s = await stocked();
    expect(businessDayRange("2026-12-10").start).toBe("2026-12-09T22:30:00.000Z");
    s.env.clock.t = Date.parse("2026-12-10T21:00:00Z"); // 02:30 IST on 11 Dec
    expect(businessDay(s.env.ctx.now())).toBe("2026-12-10");
    createOutwardDoc(s.env.ctx, s.cash, { docType: "wastage", reason: "spill", reasonCode: "accidental_damage", lines: [{ productId: s.chicken, qtyMilli: KG / 10 }] });
    expect(outwardWithoutSale(s.env.ctx, "2026-12-10").rows).toHaveLength(1);
    expect(outwardWithoutSale(s.env.ctx, "2026-12-11").rows).toHaveLength(0);
  });
});

describe("TC-STK-01 physical count, variance and approved adjustment", () => {
  async function shortage() {
    const s = await stocked();
    const session = startCount(s.env.ctx, s.cash, "closing count");
    const r = recordCount(s.env.ctx, s.cash, session.id, s.chicken, 9.5 * KG);
    return { s, session, r };
  }

  it("10 kg in the system, 9.5 kg counted: a 0.5 kg variance is recorded and stock is NOT silently changed", async () => {
    const { s, r } = await shortage();
    expect(r).toMatchObject({ systemQtyMilli: 10 * KG, countedQtyMilli: 9.5 * KG, varianceMilli: -0.5 * KG, status: "open" });
    expect(stock(s.env, s.chicken)).toBe(10 * KG);
    expect(varianceStatus(s.env.ctx, r.varianceId!).status).toBe("open");
    expect(await code(() => requestVarianceAdjustment(s.env.ctx, s.inv, r.varianceId!))).toBe("bad_state"); // must be explained first
    expect(await code(() => progressVariance(s.env.ctx, s.inv, r.varianceId!, "explained", " "))).toBe("reason_required");
  });

  it("explained -> approved by someone else -> applied; the original balance and variance stay visible", async () => {
    const { s, r } = await shortage();
    const v = r.varianceId!;
    progressVariance(s.env.ctx, s.inv, v, "investigating");
    progressVariance(s.env.ctx, s.inv, v, "explained", "0.5 kg trimmed and not logged as wastage");
    const approvalId = requestVarianceAdjustment(s.env.ctx, s.inv, v);
    expect(await code(() => applyVarianceAdjustment(s.env.ctx, s.inv, v))).toBe("approval_required");
    expect(() =>
      s.env.db.prepare("INSERT INTO stock_ledger (id, ts, product_id, qty_delta_milli, movement_type, ref_type, ref_id, balance_before_milli, balance_after_milli, user_id) VALUES ('hack','t',?,?, 'adjustment_out','variance',?,?,?,?)")
        .run(s.chicken, -0.5 * KG, v, 10 * KG, 9.5 * KG, s.inv.id),
    ).toThrow(/not approved/);
    decideApproval(s.env.ctx, s.owner, approvalId, "approved", "agreed");
    const res = applyVarianceAdjustment(s.env.ctx, s.inv, v);
    expect(res).toMatchObject({ balanceBeforeMilli: 10 * KG, balanceAfterMilli: 9.5 * KG });
    expect(stock(s.env, s.chicken)).toBe(9.5 * KG);

    const led = s.env.db.prepare("SELECT movement_type, ref_type, ref_id, qty_delta_milli, cost_delta_paise, user_id, approval_id FROM stock_ledger WHERE ref_type = 'variance'").get() as Record<string, unknown>;
    expect(led).toMatchObject({ movement_type: "adjustment_out", ref_id: v, qty_delta_milli: -0.5 * KG, cost_delta_paise: -6000, user_id: s.inv.id, approval_id: approvalId });
    // history is intact: the variance, its numbers and every status event are still there
    const rep = s.env.db.prepare("SELECT system_qty_milli s, counted_qty_milli c, variance_milli v, status FROM v_variance_report WHERE variance_id = ?").get(v);
    expect(rep).toEqual({ s: 10 * KG, c: 9.5 * KG, v: -0.5 * KG, status: "adjusted" });
    expect((s.env.db.prepare("SELECT COUNT(*) c FROM variance_event WHERE variance_id = ?").get(v) as { c: number }).c).toBe(5);
    const actions = (s.env.db.prepare("SELECT action FROM audit_log WHERE entity_id = ? ORDER BY seq").all(v) as { action: string }[]).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(["variance.investigating", "variance.explained", "variance.adjustment_requested", "variance.adjusted"]));
    expect(await code(() => applyVarianceAdjustment(s.env.ctx, s.inv, v))).toBe("bad_state"); // only once
  });

  it("a requester without the permission cannot approve; a rejection can be re-requested", async () => {
    const { s, r } = await shortage();
    const v = r.varianceId!;
    progressVariance(s.env.ctx, s.inv, v, "explained", "spoiled, unrecorded");
    const a1 = requestVarianceAdjustment(s.env.ctx, s.inv, v);
    expect(await code(() => decideApproval(s.env.ctx, s.inv, a1, "approved"))).toBe("forbidden");
    decideApproval(s.env.ctx, s.owner, a1, "rejected", "check the walk-in fridge first");
    expect(await code(() => applyVarianceAdjustment(s.env.ctx, s.inv, v))).toBe("approval_required");
    const a2 = requestVarianceAdjustment(s.env.ctx, s.inv, v);
    decideApproval(s.env.ctx, s.owner, a2, "approved");
    applyVarianceAdjustment(s.env.ctx, s.inv, v);
    expect(stock(s.env, s.chicken)).toBe(9.5 * KG);
  });

  it("an owner or partner adjusts stock alone (D-044), with their own name on the approval", async () => {
    const { s, r } = await shortage();
    const v = r.varianceId!;
    progressVariance(s.env.ctx, s.owner, v, "explained", "spoiled, unrecorded");
    const a = requestVarianceAdjustment(s.env.ctx, s.owner, v);
    applyVarianceAdjustment(s.env.ctx, s.owner, v);
    expect(stock(s.env, s.chicken)).toBe(9.5 * KG);
    expect(s.env.db.prepare("SELECT decided_by FROM approval_decision WHERE request_id = ?").get(a)).toEqual({ decided_by: s.owner.id });
  });

  it("refuses to adjust if stock moved after the count (recount instead)", async () => {
    const { s, r } = await shortage();
    const v = r.varianceId!;
    progressVariance(s.env.ctx, s.inv, v, "explained", "trim loss");
    const a = requestVarianceAdjustment(s.env.ctx, s.inv, v);
    decideApproval(s.env.ctx, s.owner, a, "approved");
    createOutwardDoc(s.env.ctx, s.cash, { docType: "wastage", reason: "spill", reasonCode: "accidental_damage", lines: [{ productId: s.chicken, qtyMilli: KG / 10 }] });
    expect(await code(() => applyVarianceAdjustment(s.env.ctx, s.inv, v))).toBe("stale_count");
  });

  it("a matching count reconciles with no variance; recounting in the same session is refused", async () => {
    const s = await stocked();
    const session = startCount(s.env.ctx, s.cash);
    const ok = recordCount(s.env.ctx, s.cash, session.id, s.cola, 20 * PCS);
    expect(ok).toMatchObject({ varianceMilli: 0, varianceId: null, status: "reconciled" });
    expect(await code(() => recordCount(s.env.ctx, s.cash, session.id, s.cola, 19 * PCS))).toBe("already_counted");
    expect(count(s.env, "variance")).toBe(0);
  });

  it("a surplus becomes a batch through the same approved path and can then be sold from", async () => {
    const s = await stocked();
    const session = startCount(s.env.ctx, s.cash);
    const r = recordCount(s.env.ctx, s.cash, session.id, s.cola, 21 * PCS);
    expect(r.varianceMilli).toBe(PCS);
    progressVariance(s.env.ctx, s.inv, r.varianceId!, "explained", "supplier shipped one extra, not on challan");
    const a = requestVarianceAdjustment(s.env.ctx, s.inv, r.varianceId!);
    decideApproval(s.env.ctx, s.owner, a, "approved");
    applyVarianceAdjustment(s.env.ctx, s.inv, r.varianceId!);
    expect(stock(s.env, s.cola)).toBe(21 * PCS);
    const surplus = s.env.db.prepare("SELECT batch_no, received_cost_paise c FROM batch WHERE variance_id = ?").get(r.varianceId) as { batch_no: string; c: number };
    expect(surplus.c).toBe(2500); // valued at the latest known unit cost
    const d = createOutwardDoc(s.env.ctx, s.cash, { docType: "damage", reason: "dropped crate", reasonCode: "accidental_damage", lines: [{ productId: s.cola, qtyMilli: 21 * PCS }] });
    expect(d.status).toBe("pending_approval"); // 21 pcs at cost is over the write-off threshold
    decideApproval(s.env.ctx, s.owner, d.approvalId!, "approved");
    issueOutwardDoc(s.env.ctx, s.cash, d.id);
    expect(stock(s.env, s.cola)).toBe(0); // all 21 pcs including the surplus batch were issuable
  });

  it("over the API: the counter sees the system quantity only in the result; cashiers cannot list variances, auditors can", async () => {
    const s = await stocked();
    const cash = await signIn(s.env, "cash");
    const sess = (await call(s.env, cash, "POST", "/counts", { note: "api" })).json();
    const res = await call(s.env, cash, "POST", `/counts/${sess.id}/lines`, { productId: s.chicken, countedQtyMilli: 9 * KG });
    expect(res.statusCode).toBe(201);
    expect(res.json().varianceMilli).toBe(-KG);
    expect((await call(s.env, cash, "GET", "/variances")).statusCode).toBe(403);
    const list = await call(s.env, await signIn(s.env, "audit"), "GET", "/variances?status=open");
    expect(list.statusCode).toBe(200);
    expect(list.json()).toHaveLength(1);
    const rep = await call(s.env, await signIn(s.env, "audit"), "GET", "/reports/outward-without-sale?date=2026-12-10");
    expect(rep.statusCode).toBe(200);
  });
});
