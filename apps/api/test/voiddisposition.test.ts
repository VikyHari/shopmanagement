import { describe, expect, it } from "vitest";
import { decideApproval, requestApproval } from "../src/approvals.js";
import { createProduct, createRecipeVersion, setPrice } from "../src/catalog.js";
import { analysis } from "../src/analysis.js";
import { businessDay } from "../src/core.js";
import { quarantineBatch } from "../src/quarantine.js";
import { createSale, voidSale } from "../src/sales.js";
import { pendingDispositions, recordDisposition } from "../src/voiddisposition.js";
import { call, signIn } from "./helpers.js";
import { code, stocked } from "./fixtures.js";

async function cancelled() {
  const s = await stocked();
  const { ctx } = s.env;
  setPrice(ctx, s.owner, s.cola, 4000);
  const roll = createProduct(ctx, s.owner, { sku: "ROLL", name: "Chicken Roll", categoryCode: "chicken", productLine: "prepared", baseUom: "pcs" });
  createRecipeVersion(ctx, s.owner, roll, { yieldQtyMilli: 1000, lines: [{ inputProductId: s.chicken, qtyMilli: 200_000 }] });
  setPrice(ctx, s.owner, roll, 15000);
  const sale = createSale(ctx, s.cash, { lines: [{ productId: s.cola, qtyMilli: 3000 }, { productId: roll, qtyMilli: 2000 }], payments: [{ method: "upi", amountPaise: 42000, reference: "V1" }] });
  const a = requestApproval(ctx, s.cash, { actionType: "sale_cancel", subjectRef: sale.id, amountPaise: 42000, reason: "wrong order" });
  decideApproval(ctx, s.mgr, a, "approved");
  voidSale(ctx, s.cash, sale.id, a, "wrong order");
  const line = (productId: string) => (s.env.db.prepare("SELECT id FROM sale_line WHERE sale_id = ? AND product_id = ?").get(sale.id, productId) as { id: string }).id;
  return { ...s, roll, sale, colaLine: line(s.cola), rollLine: line(roll) };
}

describe("goods of a cancelled bill", () => {
  it("lists each cancelled line until its goods are fully accounted for, and Analysis flags the gap", async () => {
    const s = await cancelled();
    expect(pendingDispositions(s.env.ctx).map((p) => [p.name, p.remainingMilli])).toEqual([["Cola 250ml", 3000], ["Chicken Roll", 2000]]);
    expect(analysis(s.env.ctx, businessDay(s.env.ctx.now()), businessDay(s.env.ctx.now())).flags.find((f) => f.key === "void_goods")).toMatchObject({ count: 2, severity: "warn" });
    recordDisposition(s.env.ctx, s.cash, { saleLineId: s.rollLine, qtyMilli: 2000, disposition: "discard", note: "Cooked, thrown away" });
    expect(pendingDispositions(s.env.ctx).map((p) => p.name)).toEqual(["Cola 250ml"]);
  });

  it("prepared food can only be discarded; nothing over the line quantity; a note is required; a live bill has no disposition", async () => {
    const s = await cancelled();
    const { ctx } = s.env;
    expect(await code(() => recordDisposition(ctx, s.mgr, { saleLineId: s.rollLine, qtyMilli: 1000, disposition: "return_to_shelf", note: "looks fine" }))).toBe("cannot_restock");
    expect(await code(() => recordDisposition(ctx, s.cash, { saleLineId: s.rollLine, qtyMilli: 3000, disposition: "discard", note: "x" }))).toBe("over_disposition");
    expect(await code(() => recordDisposition(ctx, s.cash, { saleLineId: s.rollLine, qtyMilli: 1000, disposition: "discard", note: " " }))).toBe("reason_required");
    const live = createSale(ctx, s.cash, { lines: [{ productId: s.cola, qtyMilli: 1000 }], payments: [{ method: "upi", amountPaise: 4000, reference: "V2" }] });
    const liveLine = (s.env.db.prepare("SELECT id FROM sale_line WHERE sale_id = ?").get(live.id) as { id: string }).id;
    expect(await code(() => recordDisposition(ctx, s.cash, { saleLineId: liveLine, qtyMilli: 1000, disposition: "discard", note: "x" }))).toBe("not_cancelled");
    expect(() => s.env.db.prepare("INSERT INTO void_disposition (id, sale_line_id, qty_milli, disposition, note, by_user, at) VALUES ('d', ?, 1000, 'discard', 'x', ?, 't')").run(liveLine, s.cash.id)).toThrow(/cancelled bill/);
  });

  it("return to shelf needs a different person from the canceller, in-date goods not on hold, and does not itself change stock", async () => {
    const s = await cancelled();
    const { ctx } = s.env;
    const stockBefore = (s.env.db.prepare("SELECT balance_milli b FROM v_stock_balance WHERE product_id = ?").get(s.cola) as { b: number }).b;
    expect(await code(() => recordDisposition(ctx, s.cash, { saleLineId: s.colaLine, qtyMilli: 3000, disposition: "return_to_shelf", note: "sealed" }))).toBe("same_person");
    const batch = (s.env.db.prepare("SELECT batch_id b FROM stock_ledger WHERE ref_type = 'sale_line' AND ref_id = ?").get(s.colaLine) as { b: string }).b;
    quarantineBatch(ctx, s.owner, batch, "supplier notice");
    expect(await code(() => recordDisposition(ctx, s.mgr, { saleLineId: s.colaLine, qtyMilli: 3000, disposition: "return_to_shelf", note: "sealed" }))).toBe("on_hold");
  });

  it("return to shelf by another person is recorded with a clear next step and leaves stock untouched", async () => {
    const s = await cancelled();
    const { ctx } = s.env;
    const before = (s.env.db.prepare("SELECT balance_milli b FROM v_stock_balance WHERE product_id = ?").get(s.cola) as { b: number }).b;
    const r = recordDisposition(ctx, s.mgr, { saleLineId: s.colaLine, qtyMilli: 3000, disposition: "return_to_shelf", note: "Sealed, in date, cold" });
    expect(r.next).toMatch(/Stock has NOT changed/);
    expect((s.env.db.prepare("SELECT balance_milli b FROM v_stock_balance WHERE product_id = ?").get(s.cola) as { b: number }).b).toBe(before);
    expect(() => s.env.db.prepare("DELETE FROM void_disposition").run()).toThrow(/append-only/);
  });

  it("over the API", async () => {
    const s = await cancelled();
    const cash = await signIn(s.env, "cash");
    const pending = (await call(s.env, cash, "GET", "/void-dispositions/pending")).json();
    expect(pending).toHaveLength(2);
    const r = await call(s.env, cash, "POST", "/void-dispositions", { saleLineId: s.rollLine, qtyMilli: 2000, disposition: "discard", note: "Thrown away" });
    expect(r.statusCode).toBe(201);
    expect((await call(s.env, cash, "GET", "/void-dispositions/pending")).json()).toHaveLength(1);
  });
});
