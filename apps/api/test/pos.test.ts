import { describe, expect, it } from "vitest";
import { decideApproval, requestApproval } from "../src/approvals.js";
import { createProduct, createRecipeVersion, setPrice } from "../src/catalog.js";
import { businessDay } from "../src/core.js";
import { openShift } from "../src/cash.js";
import { createSale, dailySales, getSale, voidSale } from "../src/sales.js";
import { KG, type Stocked, code, count, stock, stocked } from "./fixtures.js";
import { call, signIn } from "./helpers.js";

/** Stocked shop + a priced cola (₹40) and a "Chicken Roll" (₹150) made from 200 g chicken. */
async function shop() {
  const s = await stocked();
  setPrice(s.env.ctx, s.owner, s.cola, 4000);
  const roll = createProduct(s.env.ctx, s.owner, { sku: "ROLL", name: "Chicken Roll", categoryCode: "chicken", productLine: "prepared", baseUom: "pcs" });
  createRecipeVersion(s.env.ctx, s.owner, roll, { yieldQtyMilli: 1000, lines: [{ inputProductId: s.chicken, qtyMilli: 200_000 }] });
  setPrice(s.env.ctx, s.owner, roll, 15000);
  openShift(s.env.ctx, s.cash, 100000);
  return { ...s, roll };
}
type Shop = Awaited<ReturnType<typeof shop>>;
const cash = (paise: number) => [{ method: "cash" as const, amountPaise: paise }];
const sell = (s: Shop, lines: { productId: string; qtyMilli: number }[], paise: number, extra: object = {}) =>
  createSale(s.env.ctx, s.cash, { lines, payments: cash(paise), ...extra });
const ledgerRows = (s: Stocked) => count(s.env, "stock_ledger");

describe("TC-SAL: atomic sale with stock deduction", () => {
  it("a packaged item: price from the list, stock down, ledger row points at the sale line, bill and payment balance", async () => {
    const s = await shop();
    const r = sell(s, [{ productId: s.cola, qtyMilli: 2000 }], 8000);
    expect(r).toMatchObject({ billNo: "BILL-000001", subtotalPaise: 8000, totalPaise: 8000, cogsPaise: 5000 });
    expect(stock(s.env, s.cola)).toBe(18_000);
    const led = s.env.db.prepare("SELECT movement_type, ref_type, qty_delta_milli, user_id FROM stock_ledger WHERE ref_type = 'sale_line'").get();
    expect(led).toMatchObject({ movement_type: "sale_out", qty_delta_milli: -2000, user_id: s.cash.id });
    expect(count(s.env, "v_sale_unbalanced")).toBe(0);
    expect(getSale(s.env.ctx, r.id)).toMatchObject({ status: "completed", cogsPaise: 5000, payments: [{ method: "cash", amount_paise: 8000 }] });
  });

  it("a prepared item deducts its recipe ingredients, scaled to the quantity sold", async () => {
    const s = await shop();
    const r = sell(s, [{ productId: s.roll, qtyMilli: 3000 }], 45000);
    expect(stock(s.env, s.chicken)).toBe(10 * KG - 600_000);
    const row = s.env.db.prepare("SELECT movement_type, qty_delta_milli q FROM stock_ledger WHERE product_id = ? AND ref_type = 'sale_line'").get(s.chicken);
    expect(row).toEqual({ movement_type: "recipe_consumption", q: -600_000 });
    expect(r.cogsPaise).toBe(7200); // 0.6 kg at ₹120/kg
    expect(dailySales(s.env.ctx, businessDay(s.env.ctx.now()))).toMatchObject({ billCount: 1, netPaise: 45000, cogsPaise: 7200, marginPaise: 37800 });
  });

  it("is all-or-nothing: if one line lacks stock, nothing is saved", async () => {
    const s = await shop();
    const before = ledgerRows(s);
    expect(await code(() => sell(s, [{ productId: s.cola, qtyMilli: 1000 }, { productId: s.roll, qtyMilli: 60_000 }], 904000))).toBe("insufficient_stock");
    expect(count(s.env, "sale")).toBe(0);
    expect(count(s.env, "sale_line")).toBe(0);
    expect(ledgerRows(s)).toBe(before);
    expect(stock(s.env, s.cola)).toBe(20_000);
  });

  it("refuses what it cannot price or deduct: no price, no recipe, ingredients, part pieces, wrong payment totals", async () => {
    const s = await shop();
    const unpriced = createProduct(s.env.ctx, s.owner, { sku: "NP", name: "Unpriced", categoryCode: "beverages", productLine: "packaged", baseUom: "pcs" });
    const norecipe = createProduct(s.env.ctx, s.owner, { sku: "NR", name: "No recipe", categoryCode: "chicken", productLine: "prepared", baseUom: "pcs" });
    setPrice(s.env.ctx, s.owner, norecipe, 10000);
    expect(await code(() => sell(s, [{ productId: unpriced, qtyMilli: 1000 }], 1))).toBe("no_price");
    expect(await code(() => sell(s, [{ productId: norecipe, qtyMilli: 1000 }], 10000))).toBe("no_recipe");
    expect(await code(() => sell(s, [{ productId: s.chicken, qtyMilli: 1000 }], 1))).toBe("not_sellable");
    expect(await code(() => sell(s, [{ productId: s.cola, qtyMilli: 1500 }], 6000))).toBe("bad_qty");
    expect(await code(() => sell(s, [{ productId: s.cola, qtyMilli: 1000 }], 3999))).toBe("payment_mismatch");
    expect(await code(() => createSale(s.env.ctx, s.cash, { lines: [{ productId: s.cola, qtyMilli: 1000 }], payments: [{ method: "upi", amountPaise: 4000 }] }))).toBe("reference_required");
    expect(count(s.env, "sale")).toBe(0);
  });

  it("split payment works and UPI keeps its reference", async () => {
    const s = await shop();
    const r = createSale(s.env.ctx, s.cash, {
      lines: [{ productId: s.cola, qtyMilli: 2000 }],
      payments: [{ method: "cash", amountPaise: 3000 }, { method: "upi", amountPaise: 5000, reference: "UPI-9981" }],
    });
    expect(dailySales(s.env.ctx, businessDay(s.env.ctx.now())).byMethod).toEqual({ cash: 3000, upi: 5000 });
    expect(getSale(s.env.ctx, r.id).payments).toContainEqual({ method: "upi", amount_paise: 5000, reference: "UPI-9981" });
  });

  it("only people with pos.sell can sell", async () => {
    const s = await shop();
    expect(await code(() => createSale(s.env.ctx, s.inv, { lines: [{ productId: s.cola, qtyMilli: 1000 }], payments: cash(4000) }))).toBe("forbidden");
  });
});

describe("TC-SAL: discounts need another person's approval", () => {
  const ask = (s: Shop, amount: number) =>
    requestApproval(s.env.ctx, s.cash, { actionType: "discount", subjectRef: "counter", amountPaise: amount, reason: "regular customer" });

  it("no approval, no discount; approved discount is used once and exactly for its amount", async () => {
    const s = await shop();
    const line = [{ productId: s.cola, qtyMilli: 2000 }];
    expect(await code(() => sell(s, line, 7000, { discountPaise: 1000 }))).toBe("approval_required");
    const a = ask(s, 1000);
    expect(await code(() => decideApproval(s.env.ctx, s.cash, a, "approved"))).toBe("forbidden");
    expect(await code(() => sell(s, line, 7000, { discountPaise: 1000, discountApprovalId: a }))).toBe("approval_required"); // still pending
    decideApproval(s.env.ctx, s.mgr, a, "approved");
    expect(await code(() => sell(s, line, 6500, { discountPaise: 1500, discountApprovalId: a }))).toBe("approval_mismatch");
    const r = sell(s, line, 7000, { discountPaise: 1000, discountApprovalId: a });
    expect(r).toMatchObject({ subtotalPaise: 8000, discountPaise: 1000, totalPaise: 7000 });
    expect(await code(() => sell(s, line, 7000, { discountPaise: 1000, discountApprovalId: a }))).toBe("approval_used");
    expect(stock(s.env, s.cola)).toBe(18_000); // the failed attempts moved nothing
    expect(dailySales(s.env.ctx, businessDay(s.env.ctx.now()))).toMatchObject({ grossPaise: 8000, discountPaise: 1000, netPaise: 7000 });
  });

  it("someone else's approval cannot be borrowed, and the DB refuses a discount with no approval", async () => {
    const s = await shop();
    const a = requestApproval(s.env.ctx, s.mgr, { actionType: "discount", subjectRef: "counter", amountPaise: 1000, reason: "friend" });
    decideApproval(s.env.ctx, s.owner, a, "approved");
    expect(await code(() => sell(s, [{ productId: s.cola, qtyMilli: 2000 }], 7000, { discountPaise: 1000, discountApprovalId: a }))).toBe("approval_mismatch");
    expect(() =>
      s.env.db.prepare("INSERT INTO sale (id,bill_no,business_day,subtotal_paise,discount_paise,total_paise,sold_by,sold_at) VALUES ('x','B','2026-12-10',100,10,90,?,'t')").run(s.cash.id),
    ).toThrow(/CHECK/);
  });
});

describe("TC-SAL: cancelling a sale", () => {
  async function sold() {
    const s = await shop();
    const r = sell(s, [{ productId: s.roll, qtyMilli: 2000 }], 30000);
    return { s, r };
  }

  it("needs an approved cancel request from someone else; the sale, its history and its stock use all remain", async () => {
    const { s, r } = await sold();
    const a = requestApproval(s.env.ctx, s.cash, { actionType: "sale_cancel", subjectRef: r.id, amountPaise: 30000, reason: "customer left" });
    expect(await code(() => voidSale(s.env.ctx, s.cash, r.id, a, "customer left"))).toBe("approval_required");
    expect(await code(() => decideApproval(s.env.ctx, s.cash, a, "approved"))).toBe("forbidden");
    expect(() =>
      s.env.db.prepare("INSERT INTO sale_void (id,sale_id,approval_id,reason,voided_by,voided_at) VALUES ('v',?,?, 'x',?, 't')").run(r.id, a, s.cash.id),
    ).toThrow(/not approved/);
    decideApproval(s.env.ctx, s.mgr, a, "approved");
    voidSale(s.env.ctx, s.cash, r.id, a, "customer left");
    expect((getSale(s.env.ctx, r.id) as unknown as { status: string }).status).toBe("voided");
    expect(await code(() => voidSale(s.env.ctx, s.cash, r.id, a, "again"))).toBe("already_voided");
    expect(stock(s.env, s.chicken)).toBe(10 * KG - 400_000); // food was made; stock is not magically restored
    const day = dailySales(s.env.ctx, businessDay(s.env.ctx.now()));
    expect(day).toMatchObject({ billCount: 0, netPaise: 0, voidedCount: 1, voidedPaise: 30000, cogsPaise: 4800 });
    expect(day.marginPaise).toBe(-4800); // the cost of a cancelled sale shows as a loss, not as nothing
  });

  it("an approval for another sale cannot cancel this one", async () => {
    const { s, r } = await sold();
    const other = sell(s, [{ productId: s.cola, qtyMilli: 1000 }], 4000);
    const a = requestApproval(s.env.ctx, s.cash, { actionType: "sale_cancel", subjectRef: other.id, amountPaise: 4000, reason: "x" });
    decideApproval(s.env.ctx, s.owner, a, "approved");
    expect(await code(() => voidSale(s.env.ctx, s.cash, r.id, a, "wrong"))).toBe("approval_mismatch");
  });
});

describe("TC-SAL: integrity and API", () => {
  it("bills, lines, payments and the ledger cannot be edited or deleted, and fake sale references are refused", async () => {
    const s = await shop();
    const r = sell(s, [{ productId: s.cola, qtyMilli: 1000 }], 4000);
    for (const sql of [
      "UPDATE sale SET total_paise = 1", "DELETE FROM sale", "UPDATE sale_line SET qty_milli = 9", "DELETE FROM sale_line",
      "UPDATE sale_payment SET amount_paise = 1", "DELETE FROM sale_payment",
    ]) expect(() => s.env.db.prepare(sql).run(), sql).toThrow(/append-only/);
    const before = stock(s.env, s.cola);
    expect(() =>
      s.env.db.prepare("INSERT INTO stock_ledger (id,ts,product_id,qty_delta_milli,movement_type,ref_type,ref_id,balance_before_milli,balance_after_milli,user_id) VALUES ('f','t',?,-1000,'sale_out','sale_line','nope',?,?,?)")
        .run(s.cola, before, before - 1000, s.cash.id),
    ).toThrow(/does not exist/);
    expect(r.id).toBeTruthy();
  });

  it("over the API: replaying a sale with the same key rings it up once; a key is mandatory; the report is for partners only", async () => {
    const s = await shop();
    const tok = await signIn(s.env, "cash");
    const body = { lines: [{ productId: s.cola, qtyMilli: 1000 }], payments: [{ method: "cash", amountPaise: 4000 }] };
    expect((await call(s.env, tok, "POST", "/sales", body)).statusCode).toBe(400);
    const a = await call(s.env, tok, "POST", "/sales", body, { "idempotency-key": "sale-key-0001" });
    const b = await call(s.env, tok, "POST", "/sales", body, { "idempotency-key": "sale-key-0001" });
    expect(a.statusCode).toBe(201);
    expect(b.json().id).toBe(a.json().id);
    expect(count(s.env, "sale")).toBe(1);
    expect(stock(s.env, s.cola)).toBe(19_000);
    const day = businessDay(s.env.ctx.now());
    expect((await call(s.env, tok, "GET", `/reports/daily-sales?date=${day}`)).statusCode).toBe(403);
    const rep = await call(s.env, await signIn(s.env, "mgr"), "GET", `/reports/daily-sales?date=${day}`);
    expect(rep.json()).toMatchObject({ billCount: 1, netPaise: 4000, bySeller: [{ seller: "cash", bills: 1 }] });
  });
});
