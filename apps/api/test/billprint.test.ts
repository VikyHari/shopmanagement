import { describe, expect, it } from "vitest";
import { setPrice } from "../src/catalog.js";
import { openShift } from "../src/cash.js";
import { createSale, listBills, recordBillPrint } from "../src/sales.js";
import { businessDay } from "../src/core.js";
import { call, signIn } from "./helpers.js";
import { code, count, stocked } from "./fixtures.js";

describe("printing and reprinting bills", () => {
  it("the first print is the original, later prints are numbered duplicates, and each is recorded and audited", async () => {
    const s = await stocked();
    setPrice(s.env.ctx, s.owner, s.cola, 4000);
    openShift(s.env.ctx, s.cash, 100000);
    const sale = createSale(s.env.ctx, s.cash, { lines: [{ productId: s.cola, qtyMilli: 2000 }], payments: [{ method: "cash", amountPaise: 8000 }] });
    const day = businessDay(s.env.ctx.now());
    expect(listBills(s.env.ctx, day)).toMatchObject([{ billNo: sale.billNo, prints: 0, payablePaise: 8000, status: "completed", seller: "cash" }]);

    const a = recordBillPrint(s.env.ctx, s.cash, sale.id);
    expect(a.copyNo).toBe(0);
    expect(a.lines).toEqual([{ name: "Cola 250ml", qty: 2, unitPaise: 4000, totalPaise: 8000 }]);
    expect(a.payments).toEqual([{ method: "cash", amountPaise: 8000, reference: undefined }]);
    // another owner can reprint; it is a numbered duplicate
    const b = recordBillPrint(s.env.ctx, s.owner, sale.id);
    expect(b.copyNo).toBe(1);
    expect(recordBillPrint(s.env.ctx, s.cash, sale.id).copyNo).toBe(2);
    expect(count(s.env, "bill_print")).toBe(3);
    expect(listBills(s.env.ctx, day)[0]!.prints).toBe(3);
    const aud = s.env.db.prepare("SELECT action, user_id u FROM audit_log WHERE action LIKE 'sale.%print' ORDER BY seq").all() as { action: string; u: string }[];
    expect(aud.map((x) => x.action)).toEqual(["sale.print", "sale.reprint", "sale.reprint"]);
    expect(aud[1]!.u).toBe(s.owner.id);
    expect(() => s.env.db.prepare("DELETE FROM bill_print").run()).toThrow(/append-only/);
    expect(await code(() => recordBillPrint(s.env.ctx, s.cash, "nope"))).toBe("not_found");
  });

  it("over the API: only people who can sell see the list and print", async () => {
    const s = await stocked();
    const day = businessDay(s.env.ctx.now());
    const acct = await signIn(s.env, "acct");
    expect((await call(s.env, acct, "GET", `/sales?day=${day}`)).statusCode).toBe(403);
    const cash = await signIn(s.env, "cash");
    expect((await call(s.env, cash, "GET", `/sales?day=${day}`)).statusCode).toBe(200);
    expect((await call(s.env, cash, "GET", "/sales?day=bad")).statusCode).toBe(400);
  });
});
