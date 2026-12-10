import { describe, expect, it } from "vitest";
import { setTarget } from "../src/advisor.js";
import { createProduct, setPrice } from "../src/catalog.js";
import { complianceToday, logTemperature, safetyStatus } from "../src/compliance.js";
import { createSale } from "../src/sales.js";
import { createOutwardDoc, issueOutwardDoc } from "../src/outward.js";
import { heldStock, isHeld, places, quarantineBatch, recall, releaseBatch, setPlace } from "../src/quarantine.js";
import { call, signIn } from "./helpers.js";
import { code, KG, PCS, stocked } from "./fixtures.js";

/** A chilled, perishable packaged item (milk) that sells at Rs 60. */
async function dairy() {
  const s = await stocked();
  const milk = createProduct(s.env.ctx, s.owner, { sku: "MLK", name: "Milk", categoryCode: "beverages", productLine: "packaged", baseUom: "pcs", mrpPaise: 6000, perishable: true, storageType: "chiller" });
  setPrice(s.env.ctx, s.owner, milk, 6000);
  return { ...s, milk };
}
const batchOf = (s: Awaited<ReturnType<typeof dairy>>, productId: string) =>
  (s.env.db.prepare("SELECT id FROM batch WHERE product_id = ? ORDER BY rowid DESC LIMIT 1").get(productId) as { id: string }).id;
const sellOne = (s: Awaited<ReturnType<typeof dairy>>, id: string, n: number, price: number) =>
  createSale(s.env.ctx, s.cash, { lines: [{ productId: id, qtyMilli: 1000 }], payments: [{ method: "upi", amountPaise: price, reference: `Q${n}` }] });

describe("receiving checks", () => {
  it("a warm delivery or a failed condition check puts the accepted stock on hold; a normal one does not", async () => {
    const s = await dairy();
    s.receive(s.milk, 10 * PCS, 30000, "2027-01-05", "M-OK", "B1", { receiptTempC: 3 });
    expect(isHeld(s.env.ctx, batchOf(s, s.milk))).toBe(false);
    expect(sellOne(s, s.milk, 1, 6000).billNo).toBeTruthy();
    s.receive(s.milk, 10 * PCS, 30000, "2027-01-06", "M-WARM", "B2", { receiptTempC: 11 });
    const warm = batchOf(s, s.milk);
    expect(isHeld(s.env.ctx, warm)).toBe(true);
    expect(heldStock(s.env.ctx)[0]).toMatchObject({ batchNo: "B2", source: "receiving" });
    expect(heldStock(s.env.ctx)[0]!.reason).toMatch(/Arrived at 11 °C/);
    expect(await code(() => s.receive(s.milk, 5 * PCS, 15000, "2027-01-07", "M-BAD", "B3", { conditionOk: false }))).toBe("qc_note_required");
    s.receive(s.milk, 5 * PCS, 15000, "2027-01-07", "M-BAD2", "B3", { conditionOk: false, qcNote: "Packs swollen" });
    expect(heldStock(s.env.ctx).map((h) => h.batchNo).sort()).toEqual(["B2", "B3"]);
  });

  it("the arrival temperature is required for chilled goods only once the owners switch the rule on", async () => {
    const s = await dairy();
    s.receive(s.milk, 5 * PCS, 15000, "2027-01-05", "M-1", "B1"); // rule off: allowed with no reading
    setTarget(s.env.ctx, s.owner, "grn_temp_required", 1, "owners decided");
    expect(await code(() => s.receive(s.milk, 5 * PCS, 15000, "2027-01-06", "M-2", "B2"))).toBe("receipt_temp_required");
    s.receive(s.milk, 5 * PCS, 15000, "2027-01-06", "M-3", "B2", { receiptTempC: 4 });
    s.receive(s.cola, 5 * PCS, 15000, "2027-02-06", "C-9", "C9"); // cola has no storage type set, so no reading is demanded
  });
});

describe("quarantine, release and recall", () => {
  it("held stock cannot be sold, used for staff meals or free issues, but can be disposed of by a write-off", async () => {
    const s = await dairy();
    s.receive(s.milk, 10 * PCS, 30000, "2027-01-05", "M-1", "B1", { receiptTempC: 12 });
    expect(await code(() => sellOne(s, s.milk, 1, 6000))).toBe("insufficient_stock");
    expect(await code(() => createOutwardDoc(s.env.ctx, s.inv, { docType: "staff_meal", reason: "lunch", lines: [{ productId: s.milk, qtyMilli: 1000 }] }))).toBe("insufficient_stock");
    const d = createOutwardDoc(s.env.ctx, s.inv, { docType: "wastage", reason: "warm delivery", reasonCode: "spoilage", lines: [{ productId: s.milk, qtyMilli: 10 * PCS }] });
    if (d.status !== "issued") issueOutwardDoc(s.env.ctx, s.inv, d.id);
    expect((s.env.db.prepare("SELECT balance_milli b FROM v_stock_balance WHERE product_id = ?").get(s.milk) as { b: number }).b).toBe(0);
  });

  it("only a different person with approval rights can release it, with an inspection note, and it then sells; the history stays", async () => {
    const s = await dairy();
    s.receive(s.milk, 10 * PCS, 30000, "2027-01-05", "M-1", "B1", { receiptTempC: 12 }); // held by the receiver (inv)
    const b = batchOf(s, s.milk);
    expect(await code(() => releaseBatch(s.env.ctx, s.cash, b, "looks fine"))).toBe("forbidden");
    expect(await code(() => releaseBatch(s.env.ctx, s.owner, b, " "))).toBe("reason_required");
    quarantineBatch(s.env.ctx, s.owner, b, "owner also flags it", "manual"); // already held: no change
    releaseBatch(s.env.ctx, s.owner, b, "Probe 3 C, packs sealed, supplier credit note received");
    expect(isHeld(s.env.ctx, b)).toBe(false);
    expect(sellOne(s, s.milk, 2, 6000).billNo).toBeTruthy();
    expect(s.env.db.prepare("SELECT action, source FROM batch_hold ORDER BY rowid").all()).toEqual([{ action: "quarantine", source: "receiving" }, { action: "release", source: "release" }]);
    expect(() => s.env.db.prepare("DELETE FROM batch_hold").run()).toThrow(/append-only/);
    // the person who placed a hold cannot clear it
    quarantineBatch(s.env.ctx, s.owner, b, "second look", "manual");
    expect(await code(() => releaseBatch(s.env.ctx, s.owner, b, "fine now"))).toBe("same_person");
  });

  it("a recall holds every matching batch with stock on hand, by product and optionally batch number", async () => {
    const s = await dairy();
    s.receive(s.milk, 5 * PCS, 15000, "2027-01-05", "M-1", "B1", { receiptTempC: 3 });
    s.receive(s.milk, 5 * PCS, 15000, "2027-01-06", "M-2", "B2", { receiptTempC: 3 });
    expect(await code(() => recall(s.env.ctx, s.owner, { productId: s.milk, batchNo: "NOPE", reason: "notice" }))).toBe("nothing_to_hold");
    expect(await code(() => recall(s.env.ctx, s.owner, { productId: s.milk, reason: " " }))).toBe("reason_required");
    expect(recall(s.env.ctx, s.owner, { productId: s.milk, batchNo: "b2", reason: "supplier notice 12/2" })).toEqual({ batches: 1, newlyHeld: 1 });
    expect(heldStock(s.env.ctx).map((h) => h.batchNo)).toEqual(["B2"]);
    expect(sellOne(s, s.milk, 3, 6000).billNo).toBeTruthy(); // B1 still sells
    expect(recall(s.env.ctx, s.owner, { productId: s.milk, reason: "all milk" })).toEqual({ batches: 2, newlyHeld: 1 });
    expect(safetyStatus(s.env.ctx).issues.some((i) => /on hold/.test(i.text))).toBe(true);
  });

  it("over the API: held stock is visible to anyone signed in, released only by an authorised person", async () => {
    const s = await dairy();
    s.receive(s.milk, 5 * PCS, 15000, "2027-01-05", "M-1", "B1", { receiptTempC: 12 });
    const cash = await signIn(s.env, "cash");
    const held = (await call(s.env, cash, "GET", "/quarantine")).json();
    expect(held).toHaveLength(1);
    expect((await call(s.env, cash, "POST", "/quarantine/release", { batchId: held[0].batchId, inspection: "ok" })).statusCode).toBe(403);
    const owner = await signIn(s.env, "owner1");
    expect((await call(s.env, owner, "POST", "/quarantine/release", { batchId: held[0].batchId, inspection: "Probe 3 C, sealed" })).statusCode).toBe(200);
    expect((await call(s.env, owner, "GET", "/quarantine")).json()).toHaveLength(0);
  });
});

describe("named storage places", () => {
  it("free text is accepted until the owners name their places; then a reading must name one of them, of the right kind", async () => {
    const s = await stocked();
    const { ctx } = s.env;
    expect(logTemperature(ctx, s.cash, { kind: "chiller", place: "Chiler1", readingC: 3 }).inRange).toBe(true); // no list yet
    expect(await code(() => setPlace(ctx, s.cash, "Chiller 1", "chiller"))).toBe("forbidden");
    setPlace(ctx, s.owner, "Chiller 1", "chiller");
    setPlace(ctx, s.owner, "Freezer 1", "freezer");
    expect(await code(() => logTemperature(ctx, s.cash, { kind: "chiller", place: "Chiler1", readingC: 3 }))).toBe("unknown_place");
    expect(await code(() => logTemperature(ctx, s.cash, { kind: "chiller", place: "Freezer 1", readingC: 3 }))).toBe("wrong_place_kind");
    logTemperature(ctx, s.cash, { kind: "chiller", place: "chiller 1", readingC: 3 }); // stored under the canonical name
    expect(complianceToday(ctx).temps.map((t) => t.place)).toContain("Chiller 1");
    expect(complianceToday(ctx).temps.map((t) => t.place)).not.toContain("chiller 1");
    setPlace(ctx, s.owner, "Freezer 1", "freezer", true);
    expect(places(ctx).map((p) => p.name)).toEqual(["Chiller 1"]);
    expect(await code(() => logTemperature(ctx, s.cash, { kind: "freezer", place: "Freezer 1", readingC: -20 }))).toBe("unknown_place");
  });
});
