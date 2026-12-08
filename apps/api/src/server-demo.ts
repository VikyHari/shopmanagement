// LOCAL DEMO ONLY. Starts the API on data/demo.db and, the first time, fills it with INVENTED demo data
// (demo users, "Demo" products, made-up prices and costs) so the screens can be tried. Never use for real records.
import { mkdirSync } from "node:fs";
import path from "node:path";
import { createProduct, createRecipeVersion, setPrice } from "./catalog.js";
import { authenticate, createUser, login } from "./auth.js";
import { defaultNow } from "./core.js";
import { openDb } from "./db.js";
import { approvePurchaseOrder, createPurchaseOrder, createSupplier, receiveGoods } from "./purchasing.js";

const DEMO_PASSWORD = "demo-password-123";
const dbPath = path.resolve("data", "demo.db");
mkdirSync(path.dirname(dbPath), { recursive: true });
const db = openDb(dbPath);
const ctx = { db, now: defaultNow };
const actorFor = async (_c: unknown, username: string) => authenticate(ctx, (await login(ctx, username, DEMO_PASSWORD, {})).token);

if ((db.prepare("SELECT COUNT(*) c FROM user").get() as { c: number }).c === 0) {
  const users: [string, string, string[]][] = [
    ["demo-owner", "Demo Owner", ["owner"]], ["demo-owner2", "Demo Owner Two", ["owner"]], ["demo-partner", "Demo Partner", ["managing_partner"]],
    ["demo-cashier", "Demo Cashier", ["cashier"]], ["demo-accountant", "Demo Accountant", ["accountant"]],
    ["demo-stock", "Demo Stock Manager", ["inventory_manager"]], ["demo-purchase", "Demo Purchase Manager", ["purchase_manager"]],
  ];
  for (const [u, n, r] of users) await createUser(ctx, null, { username: u, fullName: n, password: DEMO_PASSWORD, roles: r });
  const owner = (await actorFor(ctx, "demo-owner"))!, purch = (await actorFor(ctx, "demo-purchase"))!, stock = (await actorFor(ctx, "demo-stock"))!;
  const sup = createSupplier(ctx, purch, { name: "Demo Wholesale Dealer" });
  const chicken = createProduct(ctx, owner, { sku: "D-CHK", name: "Demo Chicken (raw)", categoryCode: "chicken", productLine: "input", baseUom: "g", purchaseUom: "kg", perishable: true, minStockMilli: 3_000_000 });
  const cola = createProduct(ctx, owner, { sku: "D-COLA", name: "Demo Cola 250ml", categoryCode: "beverages", productLine: "packaged", baseUom: "pcs", mrpPaise: 4000, perishable: true });
  const roll = createProduct(ctx, owner, { sku: "D-ROLL", name: "Demo Chicken Roll", categoryCode: "chicken", productLine: "prepared", baseUom: "pcs" });
  createRecipeVersion(ctx, owner, roll, { yieldQtyMilli: 1000, lines: [{ inputProductId: chicken, qtyMilli: 200_000 }] });
  setPrice(ctx, owner, cola, 4000);
  setPrice(ctx, owner, roll, 15000);
  const exp = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
  for (const [pid, qty, cost, ref] of [[chicken, 10_000_000, 120000, "DEMO-1"], [cola, 24_000, 60000, "DEMO-2"]] as const) {
    const po = createPurchaseOrder(ctx, purch, { supplierId: sup, lines: [{ productId: pid, qtyOrderedMilli: qty, expectedCostPaise: cost }] });
    approvePurchaseOrder(ctx, owner, po.id);
    const line = (db.prepare("SELECT id FROM po_line WHERE po_id = ?").get(po.id) as { id: string }).id;
    receiveGoods(ctx, stock, { poId: po.id, deliveryRef: ref, lines: [{ poLineId: line, qtyReceivedMilli: qty, acceptedCostPaise: cost, expiryDate: exp }] });
  }
  console.log("Demo data created. Users demo-owner, demo-partner, demo-cashier, demo-accountant, demo-stock; password is DEMO_PASSWORD in src/server-demo.ts");
}
db.close();
process.env.DB_PATH = dbPath;
await import("./server.js");
