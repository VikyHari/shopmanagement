import { describe, expect, it } from "vitest";
import { requestApproval, decideApproval } from "../src/approvals.js";
import { createProduct, createRecipeVersion, currentPrice, recipeCost, setPrice } from "../src/catalog.js";
import { AppError } from "../src/core.js";
import { ordersNow, shortages } from "../src/views.js";
import { issueStock, prorate, stockAlerts } from "../src/inventory.js";
import { approvePurchaseOrder, createPurchaseOrder, createSupplier, receiveGoods, recordSupplierInvoice } from "../src/purchasing.js";
import { type Env, actor, call, makeEnv, signIn } from "./helpers.js";

const KG = 1_000_000; // 1 kg in milli-grams
const PCS = 1000;

async function setup() {
  const env = await makeEnv();
  const owner = await actor(env, "owner1");
  const mgr = await actor(env, "mgr");
  const purch = await actor(env, "purch");
  const inv = await actor(env, "inv");
  const supplierId = createSupplier(env.ctx, purch, { name: "Wholesale Dealer" });
  const mk = (a: typeof owner, p: Parameters<typeof createProduct>[2]) => createProduct(env.ctx, a, p);
  const chicken = mk(owner, { sku: "CHK-RAW", name: "Chicken (raw)", categoryCode: "chicken", productLine: "input", baseUom: "g", purchaseUom: "kg", perishable: true });
  const bread = mk(owner, { sku: "BRD", name: "Bread", categoryCode: "bakery", productLine: "input", baseUom: "pcs", perishable: true });
  const cola = mk(owner, { sku: "COLA", name: "Cola 250ml", categoryCode: "beverages", productLine: "packaged", baseUom: "pcs", mrpPaise: 4000, perishable: true });
  const sandwich = mk(owner, { sku: "SW-CHK", name: "Chicken sandwich", categoryCode: "finished", productLine: "prepared", baseUom: "pcs" });
  return { env, owner, mgr, purch, inv, supplierId, chicken, bread, cola, sandwich };
}
type S = Awaited<ReturnType<typeof setup>>;

/** PO for one product, approved by the owner. Returns ids. */
function approvedPo(s: S, productId: string, qty: number, cost: number) {
  const po = createPurchaseOrder(s.env.ctx, s.purch, { supplierId: s.supplierId, lines: [{ productId, qtyOrderedMilli: qty, expectedCostPaise: cost }] });
  approvePurchaseOrder(s.env.ctx, s.owner, po.id);
  const poLineId = (s.env.db.prepare("SELECT id FROM po_line WHERE po_id = ?").get(po.id) as { id: string }).id;
  return { ...po, poLineId };
}

const code = async (fn: () => unknown) => {
  try { await fn(); } catch (e) { if (e instanceof AppError) return e.code; throw e; }
  return "no_error";
};
const count = (env: Env, table: string) => (env.db.prepare(`SELECT COUNT(*) c FROM ${table}`).get() as { c: number }).c;
const stock = (env: Env, productId: string) => (env.db.prepare("SELECT balance_milli b FROM v_stock_balance WHERE product_id = ?").get(productId) as { b: number }).b;

/** A real (minimal) sale and sale line, so ledger rows can cite a document that exists. */
function realSaleLine(s: { env: { db: import("better-sqlite3").Database }; bread: string; mgr: { id: string } }): string {
  if (!s.env.db.prepare("SELECT 1 x FROM sale_line WHERE id = 'SL-1'").get()) {
    s.env.db.prepare("INSERT INTO sale (id, bill_no, business_day, subtotal_paise, discount_paise, total_paise, sold_by, sold_at) VALUES ('SALE-T','BILL-T','2026-12-10',100,0,100,?,'t')").run(s.mgr.id);
    s.env.db.prepare("INSERT INTO sale_line (id, sale_id, product_id, qty_milli, unit_price_paise, line_total_paise) VALUES ('SL-1','SALE-T',?,1000,100,100)").run(s.bread);
  }
  return "SL-1";
}

describe("TC-PUR-01/02 purchase order does not change stock; only an authorised GRN does", () => {
  it("PO creation leaves stock and ledger untouched; GRN against an unapproved PO is refused", async () => {
    const s = await setup();
    const po = createPurchaseOrder(s.env.ctx, s.purch, { supplierId: s.supplierId, lines: [{ productId: s.chicken, qtyOrderedMilli: 10 * KG, expectedCostPaise: 120000 }] });
    expect(stock(s.env, s.chicken)).toBe(0);
    expect(count(s.env, "stock_ledger")).toBe(0);
    const lineId = (s.env.db.prepare("SELECT id FROM po_line WHERE po_id = ?").get(po.id) as { id: string }).id;
    const c = await code(() => receiveGoods(s.env.ctx, s.inv, { poId: po.id, deliveryRef: "CH-1", lines: [{ poLineId: lineId, qtyReceivedMilli: KG, acceptedCostPaise: 12000, expiryDate: "2026-12-15" }] }));
    expect(c).toBe("po_not_approved");
    expect(stock(s.env, s.chicken)).toBe(0);
  });

  it("someone allowed to approve may approve their own PO (D-044); a buyer may not", async () => {
    const s = await setup();
    const po = createPurchaseOrder(s.env.ctx, s.mgr, { supplierId: s.supplierId, lines: [{ productId: s.chicken, qtyOrderedMilli: KG, expectedCostPaise: 1 }] });
    expect(await code(() => approvePurchaseOrder(s.env.ctx, s.purch, po.id))).toBe("forbidden");
    expect(await code(() => approvePurchaseOrder(s.env.ctx, s.mgr, po.id))).toBe("no_error");
  });

  it("prepared products cannot be purchased", async () => {
    const s = await setup();
    expect(await code(() => createPurchaseOrder(s.env.ctx, s.purch, { supplierId: s.supplierId, lines: [{ productId: s.sandwich, qtyOrderedMilli: PCS, expectedCostPaise: 1 }] }))).toBe("bad_po");
  });

  it("partial deliveries add only ACCEPTED quantity; rejected quantity never enters stock; over-receipt refused", async () => {
    const s = await setup();
    const po = approvedPo(s, s.chicken, 10 * KG, 120000);
    // 6 kg delivered, 0.5 kg rejected -> 5.5 kg accepted
    const r1 = receiveGoods(s.env.ctx, s.inv, { poId: po.id, deliveryRef: "CH-1", lines: [{ poLineId: po.poLineId, qtyReceivedMilli: 6 * KG, qtyRejectedMilli: KG / 2, acceptedCostPaise: 66000, batchNo: "B1", expiryDate: "2026-12-14", qcNote: "0.5 kg warm" }] });
    expect(r1.lines[0]?.acceptedMilli).toBe(5.5 * KG);
    expect(stock(s.env, s.chicken)).toBe(5.5 * KG);
    const led = s.env.db.prepare("SELECT movement_type, ref_type, ref_id, qty_delta_milli, balance_before_milli b0, balance_after_milli b1, user_id FROM stock_ledger").get() as Record<string, unknown>;
    expect(led).toMatchObject({ movement_type: "grn_in", ref_type: "grn_line", ref_id: r1.lines[0]?.grnLineId, qty_delta_milli: 5.5 * KG, b0: 0, b1: 5.5 * KG, user_id: s.inv.id });
    // remaining 4.5 kg arrives later
    receiveGoods(s.env.ctx, s.inv, { poId: po.id, deliveryRef: "CH-2", lines: [{ poLineId: po.poLineId, qtyReceivedMilli: 4.5 * KG, acceptedCostPaise: 54000, expiryDate: "2026-12-16" }] });
    expect(stock(s.env, s.chicken)).toBe(10 * KG);
    // anything more would exceed the order
    expect(await code(() => receiveGoods(s.env.ctx, s.inv, { poId: po.id, deliveryRef: "CH-3", lines: [{ poLineId: po.poLineId, qtyReceivedMilli: KG, acceptedCostPaise: 1, expiryDate: "2026-12-16" }] }))).toBe("over_receipt");
    expect(stock(s.env, s.chicken)).toBe(10 * KG);
  });

  it("a duplicate delivery reference is refused and leaves no partial records behind", async () => {
    const s = await setup();
    const po = approvedPo(s, s.chicken, 10 * KG, 120000);
    const line = { poLineId: po.poLineId, qtyReceivedMilli: KG, acceptedCostPaise: 12000, expiryDate: "2026-12-14" };
    receiveGoods(s.env.ctx, s.inv, { poId: po.id, deliveryRef: "ch-77", lines: [line] });
    const before = { g: count(s.env, "grn"), l: count(s.env, "stock_ledger"), b: count(s.env, "batch") };
    expect(await code(() => receiveGoods(s.env.ctx, s.inv, { poId: po.id, deliveryRef: " CH-77 ", lines: [line] }))).toBe("duplicate_delivery");
    expect({ g: count(s.env, "grn"), l: count(s.env, "stock_ledger"), b: count(s.env, "batch") }).toEqual(before);
  });

  it("perishables need an expiry date; goods already expired are refused; fully rejected lines add nothing", async () => {
    const s = await setup();
    const po = approvedPo(s, s.chicken, 10 * KG, 120000);
    const base = { poLineId: po.poLineId, qtyReceivedMilli: KG, acceptedCostPaise: 12000 };
    expect(await code(() => receiveGoods(s.env.ctx, s.inv, { poId: po.id, deliveryRef: "A", lines: [base] }))).toBe("expiry_required");
    expect(await code(() => receiveGoods(s.env.ctx, s.inv, { poId: po.id, deliveryRef: "B", lines: [{ ...base, expiryDate: "2026-12-09" }] }))).toBe("expired_on_arrival");
    receiveGoods(s.env.ctx, s.inv, { poId: po.id, deliveryRef: "C", lines: [{ ...base, qtyRejectedMilli: KG, acceptedCostPaise: 0 }] });
    expect(stock(s.env, s.chicken)).toBe(0);
    expect(count(s.env, "batch")).toBe(0);
    expect(count(s.env, "grn_line")).toBe(1); // the rejection itself is on record
  });

  it("only users with grn.write can receive goods", async () => {
    const s = await setup();
    const po = approvedPo(s, s.chicken, KG, 12000);
    const cash = await actor(s.env, "cash");
    expect(await code(() => receiveGoods(s.env.ctx, cash, { poId: po.id, deliveryRef: "X", lines: [{ poLineId: po.poLineId, qtyReceivedMilli: KG, acceptedCostPaise: 1, expiryDate: "2026-12-14" }] }))).toBe("forbidden");
  });
});

describe("TC-PUR-03 supplier invoices", () => {
  it("rejects a duplicate invoice (case and spaces ignored) and reports price differences", async () => {
    const s = await setup();
    const po = approvedPo(s, s.chicken, 10 * KG, 120000);
    const g = receiveGoods(s.env.ctx, s.inv, { poId: po.id, deliveryRef: "CH-1", lines: [{ poLineId: po.poLineId, qtyReceivedMilli: 5 * KG, acceptedCostPaise: 60000, expiryDate: "2026-12-14" }] });
    const a = recordSupplierInvoice(s.env.ctx, s.purch, { supplierId: s.supplierId, invoiceNo: "inv-100", invoiceDate: "2026-12-10", totalPaise: 63000, grnId: g.grnId });
    expect(a.priceDifferencePaise).toBe(3000);
    expect(await code(() => recordSupplierInvoice(s.env.ctx, s.purch, { supplierId: s.supplierId, invoiceNo: "  INV-100 ", invoiceDate: "2026-12-10", totalPaise: 1 }))).toBe("duplicate_invoice");
    expect(count(s.env, "supplier_invoice")).toBe(1);
  });
});

describe("FEFO issuing and the stock ledger", () => {
  async function twoBatches() {
    const s = await setup();
    const late = approvedPo(s, s.bread, 10 * PCS, 3000);
    receiveGoods(s.env.ctx, s.inv, { poId: late.id, deliveryRef: "BR-1", lines: [{ poLineId: late.poLineId, qtyReceivedMilli: 10 * PCS, acceptedCostPaise: 3000, batchNo: "LATE", expiryDate: "2026-12-12" }] });
    const early = approvedPo(s, s.bread, 5 * PCS, 2000);
    receiveGoods(s.env.ctx, s.inv, { poId: early.id, deliveryRef: "BR-2", lines: [{ poLineId: early.poLineId, qtyReceivedMilli: 5 * PCS, acceptedCostPaise: 2000, batchNo: "EARLY", expiryDate: "2026-12-11" }] });
    return s;
  }
  const issue = (s: S, qty: number) => issueStock(s.env.ctx, { productId: s.bread, qtyMilli: qty, movementType: "sale_out", refType: "sale_line", refId: realSaleLine(s), userId: s.mgr.id });

  it("takes the earliest-expiring batch first, across batches, with exact costs", async () => {
    const s = await twoBatches(); // received later but expires sooner => issued first
    const slices = issue(s, 7 * PCS);
    expect(slices.map((x) => x.qtyMilli)).toEqual([5 * PCS, 2 * PCS]);
    expect(slices.map((x) => x.costPaise)).toEqual([2000, 600]); // 5/5 of 2000; 2/10 of 3000
    expect(stock(s.env, s.bread)).toBe(8 * PCS);
    const rows = s.env.db.prepare("SELECT balance_before_milli a, balance_after_milli b FROM stock_ledger ORDER BY seq").all() as { a: number; b: number }[];
    for (let i = 1; i < rows.length; i++) expect(rows[i]?.a).toBe(rows[i - 1]?.b); // unbroken chain
  });

  it("refuses to issue more than is available and changes nothing", async () => {
    const s = await twoBatches();
    const before = count(s.env, "stock_ledger");
    expect(await code(() => issue(s, 16 * PCS))).toBe("insufficient_stock");
    expect(count(s.env, "stock_ledger")).toBe(before);
  });

  it("never issues an expired batch", async () => {
    const s = await twoBatches();
    s.env.clock.t = Date.parse("2026-12-12T06:00:00Z"); // EARLY batch (5 pcs, expiry 12-11) is now expired; LATE (10 pcs, 12-12) is valid today
    expect(await code(() => issue(s, 11 * PCS))).toBe("insufficient_stock"); // total on hand is 15 but only 10 are sellable
    const slices = issue(s, 6 * PCS);
    const batchNos = slices.map((x) => (s.env.db.prepare("SELECT batch_no b FROM batch WHERE id = ?").get(x.batchId) as { b: string }).b);
    expect(batchNos).toEqual(["LATE"]);
    expect(stock(s.env, s.bread)).toBe(9 * PCS); // the expired 5 pcs stay on the books until written off
  });
});

describe("ledger constraints at database level", () => {
  /** 10 bread in stock via a real GRN, so references are real. */
  async function fixture() {
    const s = await setup();
    const po = approvedPo(s, s.bread, 10 * PCS, 3000);
    const g = receiveGoods(s.env.ctx, s.inv, { poId: po.id, deliveryRef: "BR-1", lines: [{ poLineId: po.poLineId, qtyReceivedMilli: 10 * PCS, acceptedCostPaise: 3000, expiryDate: "2026-12-14" }] });
    const grnLine = g.lines[0]!.grnLineId;
    const bal = () => stock(s.env, s.bread);
    const outwardDoc = "OD-REAL";
    s.env.db.prepare("INSERT INTO outward_doc (id, doc_no, doc_type, reason, reason_code, requested_by, requested_at) VALUES (?,?,?,?,?,?,?)")
      .run(outwardDoc, "OUT-T", "wastage", "dropped", "accidental_damage", s.mgr.id, "t");
    const ins = (over: Record<string, unknown>) => {
      const b0 = (over.b0 as number | undefined) ?? bal();
      const row = { qty: 1000, mt: "grn_in", rt: "grn_line", rid: grnLine, b1: undefined as number | undefined, ...over };
      return s.env.db.prepare(
        "INSERT INTO stock_ledger (id, ts, product_id, batch_id, qty_delta_milli, movement_type, ref_type, ref_id, balance_before_milli, balance_after_milli, user_id) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
      ).run("x" + Math.random(), "t", s.bread, null, row.qty, row.mt, row.rt, row.rid, b0, row.b1 ?? b0 + (row.qty as number), s.mgr.id);
    };
    return { s, ins, bal, outwardDoc };
  }

  it("rejects UPDATE and DELETE", async () => {
    const { s } = await fixture();
    expect(() => s.env.db.prepare("UPDATE stock_ledger SET qty_delta_milli = 5").run()).toThrow(/append-only/);
    expect(() => s.env.db.prepare("DELETE FROM stock_ledger").run()).toThrow(/append-only/);
  });

  it("rejects movements with no reference, a reference that does not exist, the wrong reference type, or the wrong direction", async () => {
    const { s, ins, outwardDoc } = await fixture();
    const sl = realSaleLine(s);
    expect(() => ins({ rid: "" })).toThrow(/CHECK|does not exist/); // blocked by whichever guard fires first
    expect(() => ins({ rid: "NO-SUCH-GRN-LINE" })).toThrow(/reference does not exist/);
    expect(() => ins({ rt: "sale_line", rid: sl })).toThrow(/CHECK/); // inward from a GRN must cite a grn_line
    expect(() => ins({ mt: "sale_out", rt: "sale_line", rid: sl, qty: 1000 })).toThrow(/CHECK/); // outward must be negative
    expect(() => ins({ mt: "complimentary", rt: "sale_line", rid: sl, qty: -1000 })).toThrow(/CHECK/); // free issue needs an outward_doc
    expect(() => ins({ mt: "complimentary", rt: "outward_doc", rid: "NO-SUCH-DOC", qty: -1000 })).toThrow(/reference does not exist/);
    expect(() => ins({ mt: "complimentary", rt: "outward_doc", rid: outwardDoc, qty: -1000 })).not.toThrow();
  });

  it("rejects a broken balance chain and negative stock", async () => {
    const { ins, bal, outwardDoc } = await fixture();
    expect(() => ins({ b0: bal() + 500 })).toThrow(/balance_before/);
    expect(() => ins({ b1: bal() + 999 })).toThrow(/balance_after/);
    expect(() => ins({ mt: "wastage", rt: "outward_doc", rid: outwardDoc, qty: -(bal() + 1000) })).toThrow(/CHECK/);
  });
});
describe("TC-SEC-01 selling prices are controlled (FR-PRD-03, FR-PRD-08)", () => {
  it("a cashier cannot create products or set prices, over the API too", async () => {
    const s = await setup();
    const cash = await signIn(s.env, "cash");
    expect((await call(s.env, cash, "POST", `/products/${s.sandwich}/price`, { pricePaise: 100 })).statusCode).toBe(403);
    expect((await call(s.env, cash, "POST", "/products", { sku: "Z", name: "Z", categoryCode: "finished", productLine: "prepared", baseUom: "pcs" })).statusCode).toBe(403);
    expect(currentPrice(s.env.ctx, s.sandwich)).toBeNull();
  });

  it("first price is direct; every later change needs an approved, matching, single-use approval; history is kept", async () => {
    const s = await setup();
    setPrice(s.env.ctx, s.owner, s.sandwich, 13900);
    const t0 = s.env.ctx.now();
    s.env.clock.t += 3_600_000;
    expect(await code(() => setPrice(s.env.ctx, s.owner, s.sandwich, 14900))).toBe("approval_required");

    const ap = requestApproval(s.env.ctx, s.mgr, { actionType: "price_change", subjectRef: s.sandwich, amountPaise: 14900, reason: "ingredient costs rose" });
    expect(await code(() => setPrice(s.env.ctx, s.owner, s.sandwich, 14900, ap))).toBe("approval_required"); // still pending
    decideApproval(s.env.ctx, s.owner, ap, "approved", "ok");
    expect(await code(() => setPrice(s.env.ctx, s.owner, s.sandwich, 15900, ap))).toBe("approval_mismatch"); // different amount
    setPrice(s.env.ctx, s.owner, s.sandwich, 14900, ap);
    expect(currentPrice(s.env.ctx, s.sandwich)).toBe(14900);
    expect(currentPrice(s.env.ctx, s.sandwich, t0)).toBe(13900); // earlier bills keep the earlier price
    expect(await code(() => setPrice(s.env.ctx, s.owner, s.sandwich, 14900, ap))).toBe("approval_used");
    expect(() => s.env.db.prepare("UPDATE product_price SET price_paise = 1").run()).toThrow(/append-only/);
    const a = s.env.db.prepare("SELECT old_value, new_value, approval_id FROM audit_log WHERE action = 'price.set' ORDER BY seq DESC").get() as { old_value: string; new_value: string; approval_id: string };
    expect(JSON.parse(a.old_value)).toEqual({ pricePaise: 13900 });
    expect(a.approval_id).toBe(ap);
  });

  it("a packaged item cannot be priced above MRP without approval", async () => {
    const s = await setup();
    expect(await code(() => setPrice(s.env.ctx, s.owner, s.cola, 4500))).toBe("approval_required");
    setPrice(s.env.ctx, s.owner, s.cola, 4000);
    expect(currentPrice(s.env.ctx, s.cola)).toBe(4000);
  });

  it("inputs have no selling price", async () => {
    const s = await setup();
    expect(await code(() => setPrice(s.env.ctx, s.owner, s.chicken, 100))).toBe("bad_price");
  });
});

describe("recipes: versions and cost roll-up (FR-PRD-04/05)", () => {
  async function costed() {
    const s = await setup();
    const c = approvedPo(s, s.chicken, 10 * KG, 120000);
    receiveGoods(s.env.ctx, s.inv, { poId: c.id, deliveryRef: "C1", lines: [{ poLineId: c.poLineId, qtyReceivedMilli: 10 * KG, acceptedCostPaise: 120000, expiryDate: "2026-12-14" }] });
    const b = approvedPo(s, s.bread, 10 * PCS, 3000);
    receiveGoods(s.env.ctx, s.inv, { poId: b.id, deliveryRef: "B1", lines: [{ poLineId: b.poLineId, qtyReceivedMilli: 10 * PCS, acceptedCostPaise: 3000, expiryDate: "2026-12-14" }] });
    setPrice(s.env.ctx, s.owner, s.sandwich, 13900);
    return s;
  }

  it("rolls up ingredient cost, wastage allowance, margin and food-cost % from received batches", async () => {
    const s = await costed();
    createRecipeVersion(s.env.ctx, s.owner, s.sandwich, {
      yieldQtyMilli: PCS, expectedWastageBp: 500,
      lines: [{ inputProductId: s.chicken, qtyMilli: 100 * 1000 }, { inputProductId: s.bread, qtyMilli: PCS }], // 100 g chicken + 1 bread
    });
    const c = recipeCost(s.env.ctx, s.sandwich);
    expect(c).toMatchObject({ version: 1, costKnown: true, ingredientCostPaise: 1500, wastageAllowancePaise: 75, totalCostPaise: 1575, pricePaise: 13900, marginPaise: 12325 });
    expect(c.foodCostBp).toBe(Math.round((1575 * 10000) / 13900));
  });

  it("a new version never changes the old one", async () => {
    const s = await costed();
    createRecipeVersion(s.env.ctx, s.owner, s.sandwich, { yieldQtyMilli: PCS, lines: [{ inputProductId: s.chicken, qtyMilli: 100_000 }] });
    const v2 = createRecipeVersion(s.env.ctx, s.owner, s.sandwich, { yieldQtyMilli: PCS, lines: [{ inputProductId: s.chicken, qtyMilli: 150_000 }] });
    expect(v2.version).toBe(2);
    expect(recipeCost(s.env.ctx, s.sandwich, 1).ingredientCostPaise).toBe(1200);
    expect(recipeCost(s.env.ctx, s.sandwich, 2).ingredientCostPaise).toBe(1800);
    expect(() => s.env.db.prepare("UPDATE recipe_line SET qty_milli = 1").run()).toThrow(/append-only/);
  });

  it("does not invent a cost it does not have", async () => {
    const s = await costed();
    const cheese = createProduct(s.env.ctx, s.owner, { sku: "CHZ", name: "Cheese", categoryCode: "dairy", productLine: "input", baseUom: "g", perishable: true });
    createRecipeVersion(s.env.ctx, s.owner, s.sandwich, { yieldQtyMilli: PCS, lines: [{ inputProductId: s.chicken, qtyMilli: 100_000 }, { inputProductId: cheese, qtyMilli: 20_000 }] });
    const c = recipeCost(s.env.ctx, s.sandwich);
    expect(c.costKnown).toBe(false);
    expect(c.missingCostFor).toEqual(["Cheese"]);
    expect(c.marginPaise).toBeNull();
  });

  it("only prepared products have recipes, built from stocked inputs", async () => {
    const s = await costed();
    expect(await code(() => createRecipeVersion(s.env.ctx, s.owner, s.cola, { yieldQtyMilli: PCS, lines: [{ inputProductId: s.chicken, qtyMilli: 1 }] }))).toBe("bad_recipe");
    expect(await code(() => createRecipeVersion(s.env.ctx, s.owner, s.sandwich, { yieldQtyMilli: PCS, lines: [{ inputProductId: s.cola, qtyMilli: 1 }] }))).toBe("bad_recipe");
    expect(await code(() => createRecipeVersion(s.env.ctx, s.owner, s.sandwich, { yieldQtyMilli: PCS, lines: [] }))).toBe("bad_recipe");
  });
});

describe("stock alerts (FR-INV-04)", () => {
  it("flags low stock and expiring/expired batches with their source batch", async () => {
    const s = await setup();
    s.env.db.prepare("UPDATE product SET min_stock_milli = ? WHERE id = ?").run(5 * KG, s.chicken);
    const po = approvedPo(s, s.chicken, 10 * KG, 120000);
    receiveGoods(s.env.ctx, s.inv, { poId: po.id, deliveryRef: "C1", lines: [{ poLineId: po.poLineId, qtyReceivedMilli: 2 * KG, acceptedCostPaise: 24000, batchNo: "SOON", expiryDate: "2026-12-12" }] });
    const types = stockAlerts(s.env.ctx).map((a) => a.type).sort();
    expect(types).toEqual(["expiring", "low_stock"]);
    expect(stockAlerts(s.env.ctx).find((a) => a.type === "expiring")?.sourceBatchId).toBeTruthy();
    s.env.clock.t = Date.parse("2026-12-13T06:00:00Z");
    expect(stockAlerts(s.env.ctx).map((a) => a.type)).toContain("expired");
  });
});

describe("access and idempotency over the API", () => {
  it("cashier cannot see stock; auditor can see but not receive goods", async () => {
    const s = await setup();
    expect((await call(s.env, await signIn(s.env, "cash"), "GET", "/stock")).statusCode).toBe(403);
    const aud = await signIn(s.env, "audit");
    expect((await call(s.env, aud, "GET", "/stock")).statusCode).toBe(200);
    expect((await call(s.env, aud, "POST", "/grns", { poId: "x", deliveryRef: "x", lines: [] }, { "idempotency-key": "audit-grn-0001" })).statusCode).toBe(403);
  });

  it("a replayed GRN request creates one receipt and adds stock once", async () => {
    const s = await setup();
    const po = approvedPo(s, s.chicken, 10 * KG, 120000);
    const tok = await signIn(s.env, "inv");
    const body = { poId: po.id, deliveryRef: "CH-9", lines: [{ poLineId: po.poLineId, qtyReceivedMilli: 2 * KG, acceptedCostPaise: 24000, expiryDate: "2026-12-14" }] };
    const a = await call(s.env, tok, "POST", "/grns", body, { "idempotency-key": "grn-replay-0001" });
    const b = await call(s.env, tok, "POST", "/grns", body, { "idempotency-key": "grn-replay-0001" });
    expect(a.statusCode).toBe(201);
    expect(b.json().grnId).toBe(a.json().grnId);
    expect(count(s.env, "grn")).toBe(1);
    expect(stock(s.env, s.chicken)).toBe(2 * KG);
    const led = await call(s.env, await signIn(s.env, "owner1"), "GET", `/stock/ledger/${s.chicken}`);
    expect(led.json()).toHaveLength(1);
  });
});

describe("prorate()", () => {
  it("is exact integer maths, rounded half-up, safe for large values", () => {
    expect(prorate(3000, 2000, 10000)).toBe(600);
    expect(prorate(1000, 1, 3)).toBe(333);
    expect(prorate(1000, 2, 3)).toBe(667);
    expect(prorate(100_000_000, 9_000_000_000, 10_000_000_000)).toBe(90_000_000);
    expect(prorate(5, 1, 0)).toBe(0);
  });
});

describe("what the menu can sell right now", () => {
  it("is 0 for a bought item and a dish with no stock, and null for a dish that has no recipe", async () => {
    const s = await setup();
    let m = ordersNow(s.env.ctx);
    expect(m.get(s.cola)).toBe(0);
    expect(m.get(s.sandwich)).toBeNull(); // no recipe yet
    expect(m.has(s.chicken)).toBe(false); // ingredients are not sold
    createRecipeVersion(s.env.ctx, s.owner, s.sandwich, { yieldQtyMilli: 1000, lines: [{ inputProductId: s.chicken, qtyMilli: 150_000 }] });
    m = ordersNow(s.env.ctx);
    expect(m.get(s.sandwich)).toBe(0); // recipe exists but the chicken has not been bought
    expect(shortages(s.env.ctx).get(s.sandwich)).toEqual([expect.objectContaining({ haveMilli: 0, needMilli: 150_000 })]);
  });
});
