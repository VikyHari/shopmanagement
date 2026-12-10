import { createProduct } from "../src/catalog.js";
import { AppError } from "../src/core.js";
import { approvePurchaseOrder, createPurchaseOrder, createSupplier, receiveGoods } from "../src/purchasing.js";
import { type Env, actor, makeEnv } from "./helpers.js";

export const KG = 1_000_000;
export const PCS = 1000;

/** Environment with real stock: 10 kg chicken (₹1,200) and 20 pcs cola (₹500), both received through a GRN. */
export async function stocked() {
  const env = await makeEnv();
  const [owner, mgr, purch, inv, cash] = await Promise.all(["owner1", "mgr", "purch", "inv", "cash"].map((u) => actor(env, u)));
  const o = owner!, m = mgr!, p = purch!, i = inv!, c = cash!;
  const supplierId = createSupplier(env.ctx, p, { name: "Wholesale Dealer" });
  const chicken = createProduct(env.ctx, o, { sku: "CHK", name: "Chicken (raw)", categoryCode: "chicken", productLine: "input", baseUom: "g", purchaseUom: "kg", perishable: true });
  const cola = createProduct(env.ctx, o, { sku: "COLA", name: "Cola 250ml", categoryCode: "beverages", productLine: "packaged", baseUom: "pcs", mrpPaise: 4000, perishable: true });
  const receive = (productId: string, qty: number, cost: number, expiryDate: string, ref: string, batchNo?: string, extra: { receiptTempC?: number; conditionOk?: boolean; qcNote?: string } = {}) => {
    const po = createPurchaseOrder(env.ctx, p, { supplierId, lines: [{ productId, qtyOrderedMilli: qty, expectedCostPaise: cost }] });
    approvePurchaseOrder(env.ctx, o, po.id);
    const line = (env.db.prepare("SELECT id FROM po_line WHERE po_id = ?").get(po.id) as { id: string }).id;
    return receiveGoods(env.ctx, i, { poId: po.id, deliveryRef: ref, lines: [{ poLineId: line, qtyReceivedMilli: qty, acceptedCostPaise: cost, expiryDate, batchNo, ...extra }] });
  };
  receive(chicken, 10 * KG, 120000, "2026-12-14", "CH-1");
  receive(cola, 20 * PCS, 50000, "2026-12-20", "CO-1");
  return { env, owner: o, mgr: m, purch: p, inv: i, cash: c, supplierId, chicken, cola, receive };
}
export type Stocked = Awaited<ReturnType<typeof stocked>>;

export const code = async (fn: () => unknown): Promise<string> => {
  try { await fn(); } catch (e) { if (e instanceof AppError) return e.code; throw e; }
  return "no_error";
};
export const count = (env: Env, table: string) => (env.db.prepare(`SELECT COUNT(*) c FROM ${table}`).get() as { c: number }).c;
export const stock = (env: Env, productId: string) => (env.db.prepare("SELECT balance_milli b FROM v_stock_balance WHERE product_id = ?").get(productId) as { b: number }).b;
