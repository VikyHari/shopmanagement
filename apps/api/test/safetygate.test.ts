import { describe, expect, it } from "vitest";
import { setTarget } from "../src/advisor.js";
import { createProduct, createRecipeVersion, setPrice } from "../src/catalog.js";
import { addLicence, checklistDefs, complianceToday, logTemperature, safetyStatus, setChecklistDef, tickChecklist } from "../src/compliance.js";
import { createSale } from "../src/sales.js";
import { call, signIn } from "./helpers.js";
import { code, PCS, stocked } from "./fixtures.js";

/** Cola (perishable packaged), Chicken Roll (prepared) and Water (dry packaged, not perishable). */
async function shop() {
  const s = await stocked();
  const { ctx } = s.env;
  setPrice(ctx, s.owner, s.cola, 4000);
  const roll = createProduct(ctx, s.owner, { sku: "ROLL", name: "Chicken Roll", categoryCode: "chicken", productLine: "prepared", baseUom: "pcs" });
  createRecipeVersion(ctx, s.owner, roll, { yieldQtyMilli: 1000, lines: [{ inputProductId: s.chicken, qtyMilli: 200_000 }] });
  setPrice(ctx, s.owner, roll, 15000);
  const water = createProduct(ctx, s.owner, { sku: "WTR", name: "Water", categoryCode: "beverages", productLine: "packaged", baseUom: "pcs", mrpPaise: 2000, perishable: false });
  setPrice(ctx, s.owner, water, 2000);
  s.receive(water, 20 * PCS, 20000, "2027-06-01", "W-1");
  return { ...s, roll, water };
}
type Shop = Awaited<ReturnType<typeof shop>>;
const PRICE = (s: Shop, id: string) => (id === s.water ? 2000 : id === s.cola ? 4000 : 15000);
const sell = (s: Shop, id: string, n = 1) => createSale(s.env.ctx, s.cash, { lines: [{ productId: id, qtyMilli: 1000 }], payments: [{ method: "upi", amountPaise: PRICE(s, id), reference: `R${n}` }] });

describe("server-side safety gate", () => {
  it("an unsafe reading stops prepared and perishable sales but not dry goods; notes cannot clear it, a new in-range reading does", async () => {
    const s = await shop();
    const { ctx } = s.env;
    expect(sell(s, s.roll).billNo).toBeTruthy();
    logTemperature(ctx, s.cash, { kind: "chiller", place: "Chiller 1", readingC: 9, actionTaken: "Door was open, closed it" });
    expect(await code(() => sell(s, s.roll, 2))).toBe("stop_sale");
    expect(await code(() => sell(s, s.cola, 3))).toBe("stop_sale");
    expect(sell(s, s.water, 4).billNo).toBeTruthy();
    logTemperature(ctx, s.cash, { kind: "chiller", place: "Chiller 1", readingC: 8, actionTaken: "Checked again, it is fine" }); // still unsafe, so still open
    expect(await code(() => sell(s, s.roll, 5))).toBe("stop_sale");
    logTemperature(ctx, s.cash, { kind: "chiller", place: "Chiller 2", readingC: 3 }); // another place being fine does not clear Chiller 1
    expect(await code(() => sell(s, s.roll, 6))).toBe("stop_sale");
    expect(safetyStatus(ctx).issues.find((i) => i.severity === "critical")?.nextAction).toMatch(/new chiller reading for Chiller 1/);
    logTemperature(ctx, s.cash, { kind: "chiller", place: "Chiller 1", readingC: 3.5 }); // resolving is never blocked
    expect(sell(s, s.roll, 7).billNo).toBeTruthy();
  });

  it("a failed check needs a corrective action, stops sales only once the owners make it critical, and clears only on a new pass", async () => {
    const s = await shop();
    const { ctx } = s.env;
    expect(await code(() => tickChecklist(ctx, s.cash, { itemKey: "open_handwash", result: "fail" }))).toBe("action_required");
    tickChecklist(ctx, s.cash, { itemKey: "open_handwash", result: "fail", actionTaken: "No soap; refilled" });
    expect(sell(s, s.roll).billNo).toBeTruthy(); // default: not critical
    setChecklistDef(ctx, s.owner, "open_handwash", { critical: true }, "hygiene is critical for us");
    expect(await code(() => sell(s, s.roll, 2))).toBe("stop_sale");
    expect(tickChecklist(ctx, s.cash, { itemKey: "open_handwash", result: "pass" }).result).toBe("pass");
    expect(sell(s, s.roll, 3).billNo).toBeTruthy();
    expect(checklistDefs(ctx).find((x) => x.itemKey === "open_handwash")!.version).toBe(2);
    expect(await code(() => setChecklistDef(ctx, s.cash, "open_handwash", { critical: false }, "x"))).toBe("forbidden");
    expect(await code(() => setChecklistDef(ctx, s.owner, "open_handwash", { critical: false }, " "))).toBe("reason_required");
  });

  it("a temperature check cannot be recorded as passed with an unsafe reading, whatever the person says", async () => {
    const s = await shop();
    const r = tickChecklist(s.env.ctx, s.cash, { itemKey: "open_freezer_temp", result: "pass", readingC: -5, actionTaken: "Door open, closed" });
    expect(r.result).toBe("fail");
    expect(complianceToday(s.env.ctx).items.find((i) => i.key === "open_freezer_temp")).toMatchObject({ state: "failed", done: false });
  });

  it("corrections are new linked records; the original stays, a reason is required, and nothing can be edited or deleted", async () => {
    const s = await shop();
    const { ctx } = s.env;
    const first = tickChecklist(ctx, s.cash, { itemKey: "open_surfaces" });
    expect(await code(() => tickChecklist(ctx, s.cash, { itemKey: "open_surfaces", correctsId: first.id!, result: "fail", actionTaken: "Rewiped" }))).toBe("reason_required");
    tickChecklist(ctx, s.cash, { itemKey: "open_surfaces", correctsId: first.id!, result: "fail", actionTaken: "Rewiped", note: "Ticked by mistake" });
    expect(ctx.db.prepare("SELECT result, corrects_id, def_version v FROM checklist_done ORDER BY rowid").all()).toEqual([
      { result: "pass", corrects_id: null, v: 1 }, { result: "fail", corrects_id: first.id, v: 1 }]);
    expect(() => ctx.db.prepare("DELETE FROM checklist_done").run()).toThrow(/append-only/);
    expect(() => ctx.db.prepare("UPDATE checklist_def SET label = 'x'").run()).toThrow(/append-only/);
  });

  it("an expired required licence stops food sales, an unmarked one only warns, and the opening rule is off until the owners switch it on", async () => {
    const s = await shop();
    const { ctx } = s.env;
    addLicence(ctx, s.owner, { name: "Trade licence", number: "T-1", expiresOn: "2026-12-01" });
    expect(sell(s, s.roll).billNo).toBeTruthy();
    addLicence(ctx, s.owner, { name: "FSSAI licence", number: "F-1", expiresOn: "2026-12-01", required: true });
    expect(await code(() => sell(s, s.roll, 2))).toBe("stop_sale");
    addLicence(ctx, s.owner, { name: "FSSAI licence", number: "F-1", expiresOn: "2027-12-01", required: true });
    expect(sell(s, s.roll, 3).billNo).toBeTruthy();
    setTarget(ctx, s.owner, "gate_opening", 1, "owners decided");
    expect(await code(() => sell(s, s.roll, 4))).toBe("stop_sale");
    expect(sell(s, s.water, 5).billNo).toBeTruthy();
    expect(await code(() => setTarget(ctx, s.owner, "gate_opening", 2, "bad"))).toBe("bad_target");
  });

  it("over the API: anyone signed in can read the status; the sale is refused with 423 and the reason; resolving is allowed", async () => {
    const s = await shop();
    const cash = await signIn(s.env, "cash");
    logTemperature(s.env.ctx, s.cash, { kind: "freezer", place: "Freezer 1", readingC: -5, actionTaken: "Door open" });
    expect((await call(s.env, cash, "GET", "/safety/status")).json().stopSale).toBe(true);
    const r = await call(s.env, cash, "POST", "/sales", { lines: [{ productId: s.roll, qtyMilli: 1000 }], payments: [{ method: "upi", amountPaise: 15000, reference: "X1" }] }, { "idempotency-key": "k-stop-1" });
    expect(r.statusCode).toBe(423);
    expect(JSON.stringify(r.json())).toMatch(/Food sales are stopped/);
    expect((await call(s.env, cash, "POST", "/safety/temperature", { kind: "freezer", place: "Freezer 1", readingC: -20 })).statusCode).toBe(201);
    expect((await call(s.env, cash, "GET", "/safety/status")).json().stopSale).toBe(false);
  });
});
