import { describe, expect, it } from "vitest";
import { setPrice } from "../src/catalog.js";
import { syncOfflineSale } from "../src/offline.js";
import { alerts } from "../src/alerts.js";
import { csvCell, exportCsv, toCsv } from "../src/exports.js";
import { recordReview, reviewPack, reviewPlan } from "../src/reviews.js";
import { call, signIn } from "./helpers.js";
import { code, stocked } from "./fixtures.js";

describe("CSV exports", () => {
  it("neutralises spreadsheet formulas, quotes commas and quotes, keeps numbers as numbers", () => {
    expect(csvCell("=HYPERLINK(\"http://x\")")).toBe("\"'=HYPERLINK(\"\"http://x\"\")\"");
    expect(csvCell("+1")).toBe("'+1");
    expect(csvCell("-2")).toBe("'-2");
    expect(csvCell("@cmd")).toBe("'@cmd");
    expect(csvCell("\tx")).toBe("'\tx");
    expect(csvCell(-250)).toBe("-250"); // a real number is not a formula
    expect(csvCell("a,b")).toBe("\"a,b\"");
    expect(csvCell(null)).toBe("");
    expect(toCsv(["a", "b"], [{ a: 1, b: "x\"y" }])).toBe("a,b\r\n1,\"x\"\"y\"\r\n");
  });
  it("exports over the API with a filename, is recorded in the audit log, and respects permissions", async () => {
    const s = await stocked();
    const owner = await signIn(s.env, "owner1");
    const day = s.env.ctx.now().slice(0, 10);
    const r = await call(s.env, owner, "GET", `/exports/item-sales?from=${day}&to=${day}`);
    expect(r.statusCode).toBe(200);
    expect(r.headers["content-type"]).toContain("text/csv");
    expect(r.headers["content-disposition"]).toContain(`item-sales_${day}_to_${day}.csv`);
    expect(r.body.startsWith("productId,name,line,qtyMilli")).toBe(true);
    expect(s.env.db.prepare("SELECT COUNT(*) c FROM audit_log WHERE action = 'report.export'").get()).toEqual({ c: 1 });
    expect((await call(s.env, owner, "GET", `/exports/nope?from=${day}&to=${day}`)).statusCode).toBe(404);
    expect((await call(s.env, owner, "GET", `/exports/expenses?from=bad&to=${day}`)).statusCode).toBe(400);
    expect(await code(() => exportCsv(s.env.ctx, s.cash, "item-sales", day, day))).toBe("forbidden");
  });
});

describe("business reviews", () => {
  it("none is due before the first sale; after it the 30/45/60/75/100-day checkpoints count from the first trading day", async () => {
    const s = await stocked();
    const plan = reviewPlan(s.env.ctx);
    expect(plan.checkpoints.map((c) => c.day)).toEqual([30, 45, 60, 75, 100]);
    expect(plan.firstTradingDay).toBeNull();
    expect(plan.checkpoints.every((c) => c.status === "waiting_for_first_sale")).toBe(true);
    expect(await code(() => reviewPack(s.env.ctx, 30))).toBe("no_sales_yet");
  });
  it("a review needs findings and decisions, cannot be recorded early, is kept append-only with the scorecard as it was, and clears the alert", async () => {
    const s = await stocked();
    setPrice(s.env.ctx, s.owner, s.cola, 4000);
    expect(syncOfflineSale(s.env.ctx, s.cash, { clientSaleId: "REV-0001-AAAA", clientAt: s.env.ctx.now(), expectedPayablePaise: 4000, lines: [{ productId: s.cola, qtyMilli: 1000 }], payments: [{ method: "upi", amountPaise: 4000, reference: "U1" }] }).status).toBe("synced");
    s.env.clock.t += 30 * 86_400_000; // 31st trading day
    const plan = reviewPlan(s.env.ctx);
    expect(plan.dayNumber).toBeGreaterThanOrEqual(31);
    expect(plan.checkpoints.find((c) => c.day === 30)!.status).toBe("due");
    expect(plan.checkpoints.find((c) => c.day === 45)).toMatchObject({ status: "upcoming" });
    expect(alerts(s.env.ctx, s.owner).alerts.some((a) => a.id === "control:review:30")).toBe(true);
    expect(await code(() => recordReview(s.env.ctx, s.owner, 45, "x", "y"))).toBe("not_due");
    expect(await code(() => recordReview(s.env.ctx, s.owner, 30, " ", "y"))).toBe("reason_required");
    expect(await code(() => recordReview(s.env.ctx, s.owner, 31, "x", "y"))).toBe("bad_checkpoint");
    expect(await code(() => recordReview(s.env.ctx, s.cash, 30, "x", "y"))).toBe("forbidden");
    recordReview(s.env.ctx, s.owner, 30, "Food cost looks high on nuggets", "Review nugget price next week");
    expect(reviewPlan(s.env.ctx).checkpoints.find((c) => c.day === 30)).toMatchObject({ status: "done" });
    expect(alerts(s.env.ctx, s.owner).alerts.some((a) => a.id === "control:review:30")).toBe(false);
    expect(() => s.env.db.prepare("UPDATE business_review SET findings = 'x'").run()).toThrow(/append-only/);
    expect(() => s.env.db.prepare("DELETE FROM business_review").run()).toThrow(/append-only/);
    expect(JSON.parse((s.env.db.prepare("SELECT snapshot_json j FROM business_review").get() as { j: string }).j).kpis.length).toBeGreaterThan(0);
  });
});
