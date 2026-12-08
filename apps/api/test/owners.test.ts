import { describe, expect, it } from "vitest";
import { decideApproval, requestApproval } from "../src/approvals.js";
import { setPrice } from "../src/catalog.js";
import { closeShift, openShift, verifyShift } from "../src/cash.js";
import { businessDay } from "../src/core.js";
import { createOutwardDoc } from "../src/outward.js";
import { createSale } from "../src/sales.js";
import { userActivity, userAuditTrail } from "../src/reports.js";
import { code, stocked } from "./fixtures.js";
import { actor, call, signIn } from "./helpers.js";

/** Three owners, each with a personal login, and nobody else. They run everything between them. */
describe("three owners, one login each", () => {
  it("an owner can run the whole outlet alone: sell, count, receive, spend, report", async () => {
    const s = await stocked();
    setPrice(s.env.ctx, s.owner, s.cola, 4000);
    const o = s.owner;
    for (const p of ["pos.sell", "cash.close", "cash.verify", "expense.write", "grn.write", "purchase.request", "outward.request", "stock.count", "approval.request", "reports.business", "audit.view"]) {
      expect(o.permissions.has(p), p).toBe(true);
    }
    openShift(s.env.ctx, o, 0);
    expect(createSale(s.env.ctx, o, { lines: [{ productId: s.cola, qtyMilli: 1000 }], payments: [{ method: "cash", amountPaise: 4000 }] }).totalPaise).toBe(4000);
  });

  it("controls still hold between owners: nobody approves or verifies their own work, a different owner must", async () => {
    const s = await stocked();
    const o1 = s.owner, o2 = (await actor(s.env, "owner2"))!, o3 = (await actor(s.env, "owner3"))!;
    // free issue raised by owner1 cannot be approved by owner1
    const doc = createOutwardDoc(s.env.ctx, o1, { docType: "complimentary", reason: "guest", recipient: "Guest", lines: [{ productId: s.cola, qtyMilli: 1000 }] });
    expect(await code(() => decideApproval(s.env.ctx, o1, doc.approvalId!, "approved"))).toBe("self_approval");
    decideApproval(s.env.ctx, o2, doc.approvalId!, "approved");
    // a shift closed by owner1 cannot be verified by owner1
    const sh = openShift(s.env.ctx, o1, 1000);
    closeShift(s.env.ctx, o1, sh.id, 1000);
    expect(await code(() => verifyShift(s.env.ctx, o1, sh.id))).toBe("self_approval");
    verifyShift(s.env.ctx, o3, sh.id);
    // a discount requested by owner2 needs owner1 or owner3
    const a = requestApproval(s.env.ctx, o2, { actionType: "discount", subjectRef: "c", amountPaise: 100, reason: "x" });
    expect(await code(() => decideApproval(s.env.ctx, o2, a, "approved"))).toBe("self_approval");
  });

  it("the activity report attributes every action to the person who did it", async () => {
    const s = await stocked();
    setPrice(s.env.ctx, s.owner, s.cola, 4000);
    const o1 = s.owner, o2 = (await actor(s.env, "owner2"))!;
    openShift(s.env.ctx, o1, 0);
    createSale(s.env.ctx, o1, { lines: [{ productId: s.cola, qtyMilli: 2000 }], payments: [{ method: "cash", amountPaise: 8000 }] });
    createSale(s.env.ctx, o2, { lines: [{ productId: s.cola, qtyMilli: 1000 }], payments: [{ method: "upi", amountPaise: 4000, reference: "U-1" }] });
    const doc = createOutwardDoc(s.env.ctx, o2, { docType: "wastage", reason: "spill", reasonCode: "accidental_damage", lines: [{ productId: s.cola, qtyMilli: 1000 }] });
    const day = businessDay(s.env.ctx.now());
    const rep = userActivity(s.env.ctx, day, day);
    const row = (u: string) => rep.users.find((x) => x.username === u)!;
    expect(row("owner1")).toMatchObject({ bills: 1, netSalesPaise: 8000, shiftsOpened: 1, roles: ["owner"] });
    expect(row("owner2")).toMatchObject({ bills: 1, netSalesPaise: 4000, writeOffDocs: 1, stockOutCostPaise: 2500 });
    expect(row("owner3")).toMatchObject({ bills: 0, netSalesPaise: 0, writeOffDocs: 0 });
    expect(row("owner1").logins).toBeGreaterThan(0); // signing in is recorded too
    const trail = userAuditTrail(s.env.ctx, o2.id, day, day).map((t) => (t as { action: string }).action);
    expect(trail).toEqual(expect.arrayContaining(["sale.create", "outward.request"]));
    expect(doc.status).toBe("issued");
    const otherTrail = userAuditTrail(s.env.ctx, o1.id, day, day).map((t) => (t as { action: string }).action);
    expect(otherTrail).not.toContain("outward.request");
  });

  it("over the API only owners (and auditor) read the activity report; a cashier cannot", async () => {
    const s = await stocked();
    const day = businessDay(s.env.ctx.now());
    const ok = await call(s.env, await signIn(s.env, "owner1"), "GET", `/reports/user-activity?from=${day}&to=${day}`);
    expect(ok.statusCode).toBe(200);
    expect((ok.json() as { users: unknown[] }).users.length).toBeGreaterThanOrEqual(3);
    expect((await call(s.env, await signIn(s.env, "cash"), "GET", `/reports/user-activity?from=${day}&to=${day}`)).statusCode).toBe(403);
    const uid = (ok.json() as { users: { userId: string; username: string }[] }).users.find((u) => u.username === "owner2")!.userId;
    expect((await call(s.env, await signIn(s.env, "audit"), "GET", `/reports/user-activity/${uid}?from=${day}&to=${day}`)).statusCode).toBe(200);
  });
});
