import { describe, expect, it } from "vitest";
import { decideApproval, requestApproval } from "../src/approvals.js";
import { alerts } from "../src/alerts.js";
import { setPrice } from "../src/catalog.js";
import { logTemperature } from "../src/compliance.js";
import { createOutwardDoc } from "../src/outward.js";
import { createSale, voidSale } from "../src/sales.js";
import { call, signIn } from "./helpers.js";
import { stocked } from "./fixtures.js";

const upi = (n: number) => [{ method: "upi" as const, amountPaise: 4000, reference: `A${n}` }];

describe("alert feed", () => {
  it("lists critical safety issues first, each with its source record and a next action, and links to where to act", async () => {
    const s = await stocked();
    logTemperature(s.env.ctx, s.cash, { kind: "freezer", place: "Freezer 1", readingC: -5, actionTaken: "Door open" });
    const r = alerts(s.env.ctx, s.owner);
    const first = r.alerts[0]!;
    expect(first).toMatchObject({ severity: "critical", category: "safety", sourceType: "temp_log", link: "/safety-check" });
    expect(first.sourceId).toBeTruthy();
    expect(first.nextAction).toMatch(/new freezer reading/);
    expect(r.counts.critical).toBeGreaterThanOrEqual(1);
    expect(r.notCovered[0]).toMatch(/Duplicate/);
  });

  it("flags stock that is about to expire with the batch as the source", async () => {
    const s = await stocked();
    const soon = new Date(Date.parse(s.env.ctx.now()) + 86_400_000).toISOString().slice(0, 10);
    s.receive(s.cola, 5 * 1000, 10000, soon, "C-SOON", "SOON");
    const a = alerts(s.env.ctx, s.owner).alerts.find((x) => x.id.startsWith("stock:expiring"));
    expect(a).toMatchObject({ severity: "warning", category: "stock", sourceType: "batch", link: "/inventory" });
    expect(a!.sourceId).toBeTruthy();
  });

  it("flags many cancelled bills only once there are enough bills, and free issues and open count differences", async () => {
    const s = await stocked();
    const { ctx } = s.env;
    setPrice(ctx, s.owner, s.cola, 4000);
    const bills = [1, 2, 3, 4, 5].map((n) => createSale(ctx, s.cash, { lines: [{ productId: s.cola, qtyMilli: 1000 }], payments: upi(n) }));
    expect(alerts(ctx, s.owner).alerts.some((x) => x.id.startsWith("sales:voids"))).toBe(false);
    for (const b of bills.slice(0, 2)) {
      const ap = requestApproval(ctx, s.cash, { actionType: "sale_cancel", subjectRef: b.id, amountPaise: 4000, reason: "mistake" });
      decideApproval(ctx, s.mgr, ap, "approved");
      voidSale(ctx, s.cash, b.id, ap, "mistake");
    }
    const v = alerts(ctx, s.owner).alerts.find((x) => x.id.startsWith("sales:voids"))!;
    expect(v).toMatchObject({ severity: "warning", category: "sales", sourceType: "sale" });
    expect(v.title).toMatch(/2 of 5/);
    expect(alerts(ctx, s.owner).alerts.some((x) => x.id === "control:void-goods")).toBe(true); // cancelled lines with no outcome
    createOutwardDoc(ctx, s.inv, { docType: "staff_meal", reason: "lunch", lines: [{ productId: s.cola, qtyMilli: 1000 }] });
    expect(alerts(ctx, s.owner).alerts.find((x) => x.id.startsWith("stock:free"))).toMatchObject({ severity: "info", sourceType: "outward_doc" });
  });

  it("safety alerts are for everyone signed in; money and control alerts need reporting access; it is read-only over the API", async () => {
    const s = await stocked();
    logTemperature(s.env.ctx, s.cash, { kind: "chiller", place: "Chiller 1", readingC: 9, actionTaken: "Door open" });
    const cashAlerts = alerts(s.env.ctx, s.cash).alerts;
    expect(cashAlerts.every((a) => a.category === "safety")).toBe(true);
    const token = await signIn(s.env, "cash");
    const res = await call(s.env, token, "GET", "/alerts");
    expect(res.statusCode).toBe(200);
    expect(res.json().alerts[0].category).toBe("safety");
    expect((await call(s.env, token, "POST", "/alerts", {})).statusCode).toBe(404);
  });
});
