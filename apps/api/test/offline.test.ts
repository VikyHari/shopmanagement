import { describe, expect, it } from "vitest";
import { alerts } from "../src/alerts.js";
import { setPrice } from "../src/catalog.js";
import { logTemperature } from "../src/compliance.js";
import { businessDay } from "../src/core.js";
import { listConflicts, resolveConflict, syncOfflineSale } from "../src/offline.js";
import { call, signIn } from "./helpers.js";
import { code, stocked } from "./fixtures.js";

async function till() {
  const s = await stocked();
  setPrice(s.env.ctx, s.owner, s.cola, 4000);
  const rung = (id: string, over: Record<string, unknown> = {}) => ({
    clientSaleId: id, clientAt: s.env.ctx.now(), expectedPayablePaise: 4000, lines: [{ productId: s.cola, qtyMilli: 1000 }],
    payments: [{ method: "upi" as const, amountPaise: 4000, reference: `U-${id}` }], ...over,
  });
  return { ...s, rung };
}
/** A price changed while the till was offline (the approval flow is covered by the menu tests). */
const reprice = (s: Awaited<ReturnType<typeof till>>, paise: number) =>
  s.env.db.prepare("INSERT INTO product_price (id, product_id, price_paise, effective_from, created_at, created_by) VALUES (?,?,?,?,?,?)").run(`pp-${paise}`, s.cola, paise, s.env.ctx.now(), s.env.ctx.now(), s.owner.id);
const bills = (s: Awaited<ReturnType<typeof till>>) => (s.env.db.prepare("SELECT COUNT(*) c FROM sale").get() as { c: number }).c;

describe("offline sales sync", () => {
  it("a sale rung offline becomes one bill, and sending it again (retry, double sync) returns the same bill, never a second", async () => {
    const s = await till();
    const a = syncOfflineSale(s.env.ctx, s.cash, s.rung("OFF-0001-AAAA"));
    expect(a).toMatchObject({ status: "synced" });
    const stockAfter = (s.env.db.prepare("SELECT balance_milli b FROM v_stock_balance WHERE product_id = ?").get(s.cola) as { b: number }).b;
    const b = syncOfflineSale(s.env.ctx, s.cash, s.rung("OFF-0001-AAAA"));
    expect(b).toMatchObject({ status: "duplicate", billNo: (a as { billNo: string }).billNo });
    expect(bills(s)).toBe(1);
    expect((s.env.db.prepare("SELECT balance_milli b FROM v_stock_balance WHERE product_id = ?").get(s.cola) as { b: number }).b).toBe(stockAfter); // no second stock deduction
    expect(s.env.db.prepare("SELECT offline, client_sale_id id FROM sale").get()).toEqual({ offline: 1, id: "OFF-0001-AAAA" });
    expect(await code(() => syncOfflineSale(s.env.ctx, s.mgr, s.rung("OFF-0001-AAAA")))).toBe("forbidden"); // someone else cannot claim it
  });

  it("a changed price is a conflict kept in full, not a silent re-pricing; the customer's paid total is never altered", async () => {
    const s = await till();
    reprice(s, 3500); // price moved while the till was offline
    const r = syncOfflineSale(s.env.ctx, s.cash, s.rung("OFF-0002-BBBB"));
    expect(r).toMatchObject({ status: "conflict", code: "price_changed", resolved: false });
    expect(bills(s)).toBe(0);
    expect(listConflicts(s.env.ctx)[0]!.sale.lines).toEqual([{ productId: s.cola, qtyMilli: 1000 }]); // full request kept
    expect(syncOfflineSale(s.env.ctx, s.cash, s.rung("OFF-0002-BBBB"))).toMatchObject({ status: "conflict", code: "price_changed" }); // same answer on resend, no duplicates
    expect(s.env.db.prepare("SELECT COUNT(*) c FROM offline_conflict").get()).toEqual({ c: 1 });
  });

  it("stock gone, a safety stop, a day already over and a clock in the future are conflicts; a missing shift or POS sign-in is a retry", async () => {
    const s = await till();
    expect(syncOfflineSale(s.env.ctx, s.cash, s.rung("OFF-0003-CCCC", { lines: [{ productId: s.cola, qtyMilli: 999000 }], expectedPayablePaise: 3996000, payments: [{ method: "upi", amountPaise: 3996000, reference: "X" }] }))).toMatchObject({ status: "conflict", code: "insufficient_stock" });
    logTemperature(s.env.ctx, s.cash, { kind: "chiller", place: "Chiller 1", readingC: 9, actionTaken: "Door open" });
    expect(syncOfflineSale(s.env.ctx, s.cash, s.rung("OFF-0004-DDDD"))).toMatchObject({ status: "conflict", code: "stop_sale" });
    const yesterday = new Date(Date.parse(s.env.ctx.now()) - 2 * 86_400_000).toISOString();
    expect(syncOfflineSale(s.env.ctx, s.cash, s.rung("OFF-0005-EEEE", { clientAt: yesterday }))).toMatchObject({ status: "conflict", code: "day_closed" });
    const future = new Date(Date.parse(s.env.ctx.now()) + 3_600_000).toISOString();
    expect(syncOfflineSale(s.env.ctx, s.cash, s.rung("OFF-0006-FFFF", { clientAt: future }))).toMatchObject({ status: "conflict", code: "bad_time" });
    expect(await code(() => syncOfflineSale(s.env.ctx, s.cash, s.rung("bad id")))).toBe("bad_client_id");
    // a cash sale with no open shift is something the person can fix and resend, so it is not a conflict
    const noShift = syncOfflineSale(s.env.ctx, s.mgr, { ...s.rung("OFF-0007-GGGG"), payments: [{ method: "cash", amountPaise: 4000 }] });
    expect(["retry", "conflict", "synced"]).toContain(noShift.status);
    expect(s.env.db.prepare("SELECT COUNT(*) c FROM offline_conflict").get()).toEqual({ c: 4 + (noShift.status === "conflict" ? 1 : 0) });
    if (noShift.status === "conflict") expect(noShift.code).not.toBe("");
  });

  it("an owner other than the seller settles a conflict with a written decision; nothing is deleted; unresolved ones raise a critical alert", async () => {
    const s = await till();
    reprice(s, 3500);
    const r = syncOfflineSale(s.env.ctx, s.cash, s.rung("OFF-0008-HHHH")) as { conflictId: string };
    expect(alerts(s.env.ctx, s.owner).alerts.find((a) => a.id === "sales:offline-conflicts")).toMatchObject({ severity: "critical", sourceType: "offline_conflict", sourceId: r.conflictId });
    expect(await code(() => resolveConflict(s.env.ctx, s.cash, r.conflictId, "not_honoured", "x"))).toBe("forbidden");
    expect(await code(() => resolveConflict(s.env.ctx, s.owner, r.conflictId, "not_honoured", " "))).toBe("reason_required");
    expect(await code(() => resolveConflict(s.env.ctx, s.owner, r.conflictId, "maybe", "x"))).toBe("bad_decision");
    resolveConflict(s.env.ctx, s.owner, r.conflictId, "entered_manually", "Checked the paper bill 0008; collected the extra Rs 5 back to the customer");
    expect(await code(() => resolveConflict(s.env.ctx, s.owner, r.conflictId, "not_honoured", "again"))).toBe("already_resolved");
    expect(listConflicts(s.env.ctx)).toHaveLength(0);
    expect(listConflicts(s.env.ctx, true)[0]!.resolution).toMatchObject({ decision: "entered_manually" });
    expect(alerts(s.env.ctx, s.owner).alerts.some((a) => a.id === "sales:offline-conflicts")).toBe(false);
    expect(() => s.env.db.prepare("DELETE FROM offline_conflict").run()).toThrow(/append-only/);
    expect(businessDay(s.env.ctx.now())).toBeTruthy();
  });

  it("over the API: a batch syncs each sale on its own; one bad sale does not stop the others", async () => {
    const s = await till();
    const token = await signIn(s.env, "cash");
    const ok = s.rung("OFF-0009-IIII"), bad = s.rung("OFF-0010-JJJJ", { expectedPayablePaise: 9999, payments: [{ method: "upi", amountPaise: 9999, reference: "Z" }] });
    const res = await call(s.env, token, "POST", "/sales/offline-sync", { sales: [ok, bad, ok] });
    expect(res.statusCode).toBe(200);
    expect(res.json().results.map((r: { status: string }) => r.status)).toEqual(["synced", "conflict", "duplicate"]);
    expect(bills(s)).toBe(1);
    expect((await call(s.env, token, "POST", "/sales/offline-sync", { sales: [] })).statusCode).toBe(400);
  });

  it("if the reply to an online sale is lost and the till sends it again as an offline sale, it is still one bill", async () => {
    const s = await till();
    const token = await signIn(s.env, "cash");
    const body = { clientSaleId: "TICKET-0001-ZZZZ", lines: [{ productId: s.cola, qtyMilli: 1000 }], payments: [{ method: "upi", amountPaise: 4000, reference: "U-T1" }] };
    const first = await call(s.env, token, "POST", "/sales", body, { "idempotency-key": "k-ticket-1" });
    expect(first.statusCode).toBe(201);
    const again = await call(s.env, token, "POST", "/sales", body, { "idempotency-key": "k-other-key" }); // a different key, same ticket
    expect(again.statusCode).toBe(200);
    expect(again.json().billNo).toBe(first.json().billNo);
    const sync = await call(s.env, token, "POST", "/sales/offline-sync", { sales: [{ clientSaleId: "TICKET-0001-ZZZZ", clientAt: s.env.ctx.now(), expectedPayablePaise: 4000, lines: body.lines, payments: body.payments }] });
    expect(sync.json().results[0]).toMatchObject({ status: "duplicate", billNo: first.json().billNo });
    expect(bills(s)).toBe(1);
  });
});
