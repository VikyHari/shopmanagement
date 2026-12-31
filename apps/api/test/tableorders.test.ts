import { describe, expect, it } from "vitest";
import { openShift } from "../src/cash.js";
import { changeStamps, guestHome, joinRewards, leaveFeedback, stampCard } from "../src/guest.js";
import { CLEARED, KEPT, clearTradingRecords } from "../src/cleartrade.js";
import { drawerDetail, orderHistory, purchaseDocument } from "../src/history.js";
import { logTemperature } from "../src/compliance.js";
import { placeStaffOrder, rotateShopQr, setShopQrActive, shopQr, addTable, billOrder, cancelOrder, listOrders, makeLimiter, phoneOf, placeOrder, publicMenu, rotateTable, setOrderStatus, setTableActive, viewOrder } from "../src/tableorders.js";
import { createSale } from "../src/sales.js";
import { listPosBills } from "../src/tableorders.js";
import { code, stocked } from "./fixtures.js";

async function cafe() {
  const s = await stocked();
  s.env.db.prepare("INSERT INTO product_price (id, product_id, price_paise, effective_from, created_at, created_by) VALUES ('pp-t',?,4000,?,?,?)").run(s.cola, s.env.ctx.now(), s.env.ctx.now(), s.owner.id);
  const t = addTable(s.env.ctx, s.owner, "T5");
  let n = 0;
  const order = (over: Record<string, unknown> = {}) => placeOrder(s.env.ctx, t.token, { phone: "98765 43210", lines: [{ productId: s.cola, qty: 2 }], clientKey: `ck-${++n}-abcdefgh`, ...over } as never);
  return { ...s, t, order };
}

describe("table QR ordering: customer side", () => {
  it("normalises Indian mobile numbers and rejects bad ones", async () => {
    expect(phoneOf("+91 98765-43210")).toBe("9876543210");
    expect(phoneOf("09876543210")).toBe("9876543210");
    expect(await code(() => phoneOf("12345"))).toBe("bad_phone");
    expect(await code(() => phoneOf("5876543210"))).toBe("bad_phone");
  });
  it("shows the menu for a table with prices and availability but no stock numbers, and a wrong or switched-off QR is refused", async () => {
    const s = await cafe();
    const m = publicMenu(s.env.ctx, s.t.token);
    expect(m.table).toBe("T5");
    const cola = m.items.find((i) => i.id === s.cola)!;
    expect(cola).toMatchObject({ pricePaise: 4000, orderable: true });
    expect(Object.keys(cola)).not.toContain("availableMilli");
    expect(Object.keys(cola)).not.toContain("mrpPaise");
    expect(await code(() => publicMenu(s.env.ctx, "nope"))).toBe("table_not_found");
    setTableActive(s.env.ctx, s.owner, s.t.id, false);
    expect(await code(() => publicMenu(s.env.ctx, s.t.token))).toBe("table_not_found");
    setTableActive(s.env.ctx, s.owner, s.t.id, true);
    const old = s.t.token, fresh = rotateTable(s.env.ctx, s.owner, s.t.id).token;
    expect(await code(() => publicMenu(s.env.ctx, old))).toBe("table_not_found"); // an old printed QR stops working
    expect(publicMenu(s.env.ctx, fresh).table).toBe("T5");
  });
  it("places an order priced by the server; the same tap sent twice is one order; only the right phone can see it", async () => {
    const s = await cafe();
    const a = s.order({ clientKey: "same-key-0001" });
    expect(a).toMatchObject({ status: "placed", table: "T5", payablePaise: 8000 });
    expect(a.orderNo).toMatch(/^T5-[A-Z2-9]{4}$/);
    const b = s.order({ clientKey: "same-key-0001" });
    expect(b.orderNo).toBe(a.orderNo);
    expect(s.env.db.prepare("SELECT COUNT(*) c FROM table_order").get()).toEqual({ c: 1 });
    expect(viewOrder(s.env.ctx, a.orderNo, "9876543210").lines).toEqual([{ name: expect.any(String), qty: 2, unitPaise: 4000, totalPaise: 8000 }]);
    expect(await code(() => viewOrder(s.env.ctx, a.orderNo, "9123456789"))).toBe("order_not_found");
    expect(await code(() => s.order({ clientKey: "same-key-0001", phone: "9123456789" }))).toBe("bad_client_key");
  });
  it("refuses bad orders: unknown item, too many, sold out, empty, duplicate lines; and caps open orders per phone", async () => {
    const s = await cafe();
    expect(await code(() => s.order({ lines: [] }))).toBe("bad_order");
    expect(await code(() => s.order({ lines: [{ productId: "nope", qty: 1 }] }))).toBe("bad_order");
    expect(await code(() => s.order({ lines: [{ productId: s.cola, qty: 0 }] }))).toBe("bad_qty");
    expect(await code(() => s.order({ lines: [{ productId: s.cola, qty: 999 }] }))).toBe("bad_qty");
    expect(await code(() => s.order({ lines: [{ productId: s.cola, qty: 1 }, { productId: s.cola, qty: 1 }] }))).toBe("bad_order");
    const left = publicMenu(s.env.ctx, s.t.token).items.find((i) => i.id === s.cola)!.maxQty;
    if (left < 20) expect(await code(() => s.order({ lines: [{ productId: s.cola, qty: left + 1 }] }))).toBe("not_available");
    s.order(); s.order(); s.order();
    expect(await code(() => s.order())).toBe("too_many_open");
    expect(s.order({ phone: "9000000001" }).status).toBe("placed"); // a different phone is unaffected
  });
  it("the customer can cancel only until the kitchen accepts", async () => {
    const s = await cafe();
    const a = s.order();
    expect(cancelOrder(s.env.ctx, a.orderNo, "9876543210").status).toBe("cancelled");
    const b = s.order();
    setOrderStatus(s.env.ctx, s.cash, listOrders(s.env.ctx, s.cash)[0]!.id, "accepted");
    expect(await code(() => cancelOrder(s.env.ctx, b.orderNo, "9876543210"))).toBe("cannot_cancel");
  });
  it("a request limiter slows floods and forgets after a minute", async () => {
    const s = await cafe();
    const lim = makeLimiter(s.env.ctx);
    for (let i = 0; i < 3; i++) lim("ip1", 3);
    expect(await code(() => lim("ip1", 3))).toBe("too_many_requests");
    lim("ip2", 3);
    s.env.clock.t += 61_000;
    lim("ip1", 3);
  });
});

describe("looking back", () => {
  it("lists paid and cancelled orders, explains the cash drawer and shows a purchase order in full", async () => {
    const s = await cafe();
    openShift(s.env.ctx, s.cash, 100_000);
    s.order();
    const id = listOrders(s.env.ctx, s.cash)[0]!.id;
    const r = billOrder(s.env.ctx, s.cash, id, [{ method: "cash", amountPaise: 8000 }]);
    const history = orderHistory(s.env.ctx, "2000-01-01", "2100-01-01");
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ billNo: r.billNo, status: "paid", where: "Table T5", totalPaise: 8000, payments: [{ method: "cash", amountPaise: 8000 }] });
    const shift = (s.env.db.prepare("SELECT shift_id i FROM sale").get() as { i: string }).i;
    const d = drawerDetail(s.env.ctx, shift, false);
    expect(d.expectedCashPaise).toBe(d.openingFloatPaise + d.entries.reduce((a, e) => a + e.amountPaise, 0));
    expect(d.entries).toEqual([expect.objectContaining({ what: "Cash sale", detail: r.billNo, amountPaise: 8000 })]);
    expect(() => drawerDetail(s.env.ctx, shift, true)).toThrow(/after the register is closed/);
    const po = (s.env.db.prepare("SELECT id FROM purchase_order LIMIT 1").get() as { id: string }).id;
    const doc = purchaseDocument(s.env.ctx, po);
    expect(doc.lines.length).toBeGreaterThan(0);
    expect(doc.deliveries.length).toBeGreaterThan(0);
  });
});

describe("customer home screen", () => {
  it("stamps paid phone orders, gives the free item once the card is full, and keeps suggestions anonymous", async () => {
    const s = await cafe();
    openShift(s.env.ctx, s.cash, 100_000);
    const { token } = s.env.db.prepare("SELECT token FROM dining_table LIMIT 1").get() as { token: string };
    s.order();
    const phone = (s.env.db.prepare("SELECT phone FROM table_order LIMIT 1").get() as { phone: string }).phone;
    expect(joinRewards(s.env.ctx, token, phone, "Ravi")).toMatchObject({ stamps: 0, needed: 9, reward: "Tea" });
    billOrder(s.env.ctx, s.cash, listOrders(s.env.ctx, s.cash)[0]!.id, [{ method: "cash", amountPaise: 8000 }]);
    expect(stampCard(s.env.ctx, phone).stamps).toBe(0); // the bill is under the ₹99 smallest bill for a stamp
    s.env.db.prepare("UPDATE guest_config SET min_bill_paise = 100").run();
    expect(stampCard(s.env.ctx, phone).stamps).toBe(1);
    expect(() => changeStamps(s.env.ctx, s.cash, phone, "redeem")).toThrow(/Needs 9 stamps/);
    for (let i = 0; i < 8; i++) changeStamps(s.env.ctx, s.cash, phone, "stamp");
    expect(stampCard(s.env.ctx, phone).freeReady).toBe(1);
    expect(changeStamps(s.env.ctx, s.cash, phone, "redeem").stamps).toBe(0);
    leaveFeedback(s.env.ctx, token, "More sauce please");
    expect(s.env.db.prepare("SELECT * FROM feedback").all()).toEqual([expect.objectContaining({ message: "More sauce please" })]);
    expect(guestHome(s.env.ctx, token)).toMatchObject({ reviewUrl: "", instagramUrl: "", rewards: { needed: 9, reward: "Tea" } });
    expect(() => guestHome(s.env.ctx, "nope")).toThrow();
  });
});

describe("clearing trial records", () => {
  it("removes purchases, stock, bills and cash, keeps logins and menu, and leaves the ledgers protected", async () => {
    const s = await cafe();
    openShift(s.env.ctx, s.cash, 100_000);
    s.order();
    billOrder(s.env.ctx, s.cash, listOrders(s.env.ctx, s.cash)[0]!.id, [{ method: "cash", amountPaise: 8000 }]);
    const db = s.env.db;
    const n = (t: string) => (db.prepare(`SELECT COUNT(*) c FROM "${t}"`).get() as { c: number }).c;
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name <> 'schema_migration'").all() as { name: string }[]).map((t) => t.name);
    expect(tables.sort()).toEqual([...CLEARED, ...KEPT, "approval_request", "approval_decision"].sort()); // a new table must be put on one list
    const kept = () => ["user", "product", "product_price", "supplier", "dining_table", "recipe_line"].map(n);
    const before = kept();
    const triggers = n("sqlite_master");
    expect(n("sale")).toBe(1);
    clearTradingRecords(s.env.ctx, s.cash.id);
    for (const t of CLEARED) expect([t, n(t)]).toEqual([t, 0]);
    expect(kept()).toEqual(before);
    expect(n("sqlite_master")).toBe(triggers);
    expect(db.pragma("foreign_key_check")).toEqual([]);
    expect(() => db.exec("DELETE FROM audit_log")).toThrow();
    openShift(s.env.ctx, s.cash, 100_000);
    expect(() => db.exec("DELETE FROM shift")).toThrow();
  });
});

describe("table QR ordering: staff side", () => {
  it("is paid first and then served, billed as a normal POS sale exactly once; the customer sees both", async () => {
    const s = await cafe();
    const a = s.order();
    const id = listOrders(s.env.ctx, s.cash)[0]!.id;
    expect(await code(() => setOrderStatus(s.env.ctx, s.cash, id, "served"))).toBe("not_paid");
    expect(await code(() => billOrder(s.env.ctx, s.cash, id, [{ method: "upi", amountPaise: 7000, reference: "U9" }]))).toBe("payment_mismatch");
    const r = billOrder(s.env.ctx, s.cash, id, [{ method: "upi", amountPaise: 8000, reference: "U9" }]); // straight from "placed"
    expect(r.billNo).toMatch(/^BILL-/);
    expect(await code(() => billOrder(s.env.ctx, s.cash, id, [{ method: "upi", amountPaise: 8000, reference: "U10" }]))).toBe("already_billed");
    expect(viewOrder(s.env.ctx, a.orderNo, "9876543210")).toMatchObject({ status: "billed", payment: "paid" });
    expect(listOrders(s.env.ctx, s.cash)).toHaveLength(1); // paid, still to be served
    setOrderStatus(s.env.ctx, s.cash, id, "served");
    expect(viewOrder(s.env.ctx, a.orderNo, "9876543210")).toMatchObject({ status: "served", payment: "paid" });
    expect(await code(() => billOrder(s.env.ctx, s.cash, id, [{ method: "upi", amountPaise: 8000, reference: "U11" }]))).toBe("already_billed");
    expect(s.env.db.prepare("SELECT COUNT(*) c FROM sale").get()).toEqual({ c: 1 });
    expect(listOrders(s.env.ctx, s.cash)).toHaveLength(0);
    expect(listOrders(s.env.ctx, s.cash, true)[0]).toMatchObject({ billNo: r.billNo, status: "served" });
  });
  it("a changed price before billing is refused, and the order stays open for the staff to sort out", async () => {
    const s = await cafe();
    s.order();
    const id = listOrders(s.env.ctx, s.cash)[0]!.id;
    setOrderStatus(s.env.ctx, s.cash, id, "accepted");
    s.env.db.prepare("INSERT INTO product_price (id, product_id, price_paise, effective_from, created_at, created_by) VALUES ('pp-t2',?,3500,?,?,?)").run(s.cola, s.env.ctx.now(), s.env.ctx.now(), s.owner.id);
    expect(await code(() => billOrder(s.env.ctx, s.cash, id, [{ method: "upi", amountPaise: 7000, reference: "U1" }]))).toBe("price_changed");
    expect(listOrders(s.env.ctx, s.cash)[0]).toMatchObject({ status: "accepted", billNo: null });
    expect(s.env.db.prepare("SELECT COUNT(*) c FROM sale").get()).toEqual({ c: 0 });
  });
  it("rejecting needs a reason the customer can read; permissions and append-only are enforced", async () => {
    const s = await cafe();
    const a = s.order();
    const id = listOrders(s.env.ctx, s.cash)[0]!.id;
    expect(await code(() => setOrderStatus(s.env.ctx, s.cash, id, "rejected", " "))).toBe("reason_required");
    setOrderStatus(s.env.ctx, s.cash, id, "rejected", "Sold out");
    expect(viewOrder(s.env.ctx, a.orderNo, "9876543210")).toMatchObject({ status: "rejected", reason: "Sold out" });
    expect(await code(() => listOrders(s.env.ctx, { permissions: new Set() } as never))).toBe("forbidden");
    expect(await code(() => addTable(s.env.ctx, s.cash, "T9"))).toBe("forbidden");
    expect(await code(() => addTable(s.env.ctx, s.owner, "t5"))).toBe("duplicate_table");
    expect(() => s.env.db.prepare("DELETE FROM table_order_event").run()).toThrow(/append-only/);
    expect(() => s.env.db.prepare("UPDATE table_order SET phone = '9999999999'").run()).toThrow(/append-only/);
  });
  it("food orders cannot be accepted while food sales are stopped for safety, but dry packaged ones can", async () => {
    const s = await cafe();
    s.env.db.prepare("UPDATE product SET perishable = 1 WHERE id = ?").run(s.cola);
    logTemperature(s.env.ctx, s.cash, { kind: "chiller", place: "Chiller 1", readingC: 9, actionTaken: "Door open" });
    expect(publicMenu(s.env.ctx, s.t.token)).toMatchObject({ stopped: true });
    expect(publicMenu(s.env.ctx, s.t.token).items.find((i) => i.id === s.cola)).toMatchObject({ orderable: false, reason: "Not available right now" });
    expect(await code(() => s.order())).toBe("not_available");
  });
});

describe("one Orders board for staff and customer orders", () => {
  it("staff take dine-in, takeaway and counter orders on the same board; they are accepted at once, need no phone, and bill like any other", async () => {
    const s = await cafe();
    const line = [{ productId: s.cola, qty: 1 }];
    const qr = s.order(); // a customer's own order
    const d = placeStaffOrder(s.env.ctx, s.cash, { orderType: "dine_in", table: "t5", lines: line, clientKey: "staff-key-0001" });
    const t = placeStaffOrder(s.env.ctx, s.cash, { orderType: "takeaway", name: "Ravi", lines: line, clientKey: "staff-key-0002" });
    const c = placeStaffOrder(s.env.ctx, s.cash, { orderType: "counter", phone: "98765 11111", lines: line, clientKey: "staff-key-0003" });
    expect(d.orderNo).toMatch(/^T5-/); expect(t.orderNo).toMatch(/^TA-/); expect(c.orderNo).toMatch(/^CT-/);
    const board = listOrders(s.env.ctx, s.cash);
    expect(board).toHaveLength(4);
    const by = (n: string) => board.find((o) => o.orderNo === n)!;
    expect(by(qr.orderNo)).toMatchObject({ source: "qr", status: "placed", where: "Table T5", takenBy: null });
    expect(by(d.orderNo)).toMatchObject({ source: "staff", status: "accepted", where: "Table T5", takenBy: "cash" });
    expect(by(t.orderNo)).toMatchObject({ source: "staff", where: "Takeaway", phone: null, name: "Ravi", table: null });
    expect(by(c.orderNo)).toMatchObject({ where: "Counter", phone: "9876511111" });
    const r = billOrder(s.env.ctx, s.cash, t.id, [{ method: "upi", amountPaise: 4000, reference: "U55" }]);
    expect(r.billNo).toMatch(/^BILL-/);
    setOrderStatus(s.env.ctx, s.cash, t.id, "served");
    expect(listOrders(s.env.ctx, s.cash)).toHaveLength(3);
  });
  it("sending the same staff order twice makes one order; bad tables, empty and unavailable orders are refused; only people who may sell can place one", async () => {
    const s = await cafe();
    const line = [{ productId: s.cola, qty: 1 }];
    const a = placeStaffOrder(s.env.ctx, s.cash, { orderType: "counter", lines: line, clientKey: "staff-key-0010" });
    expect(placeStaffOrder(s.env.ctx, s.cash, { orderType: "counter", lines: line, clientKey: "staff-key-0010" })).toMatchObject({ orderNo: a.orderNo, repeated: true });
    expect(s.env.db.prepare("SELECT COUNT(*) c FROM table_order").get()).toEqual({ c: 1 });
    expect(await code(() => placeStaffOrder(s.env.ctx, s.owner, { orderType: "counter", lines: line, clientKey: "staff-key-0010" }))).toBe("bad_client_key");
    expect(await code(() => placeStaffOrder(s.env.ctx, s.cash, { orderType: "dine_in", table: "T99", lines: line, clientKey: "staff-key-0011" }))).toBe("bad_table");
    expect(await code(() => placeStaffOrder(s.env.ctx, s.cash, { orderType: "dine_in", lines: line, clientKey: "staff-key-0012" }))).toBe("bad_table");
    expect(await code(() => placeStaffOrder(s.env.ctx, s.cash, { orderType: "counter", lines: [], clientKey: "staff-key-0013" }))).toBe("bad_order");
    expect(await code(() => placeStaffOrder(s.env.ctx, s.cash, { orderType: "counter", lines: [{ productId: s.cola, qty: 21 }], clientKey: "staff-key-0014" }))).toBe("bad_qty");
    expect(await code(() => placeStaffOrder(s.env.ctx, s.cash, { orderType: "counter", phone: "123", lines: line, clientKey: "staff-key-0015" }))).toBe("bad_phone");
    expect(await code(() => placeStaffOrder(s.env.ctx, { permissions: new Set() } as never, { orderType: "counter", lines: line, clientKey: "staff-key-0016" }))).toBe("forbidden");
  });
  it("food cannot be taken as an order while food sales are stopped for safety", async () => {
    const s = await cafe();
    s.env.db.prepare("UPDATE product SET perishable = 1 WHERE id = ?").run(s.cola);
    logTemperature(s.env.ctx, s.cash, { kind: "chiller", place: "Chiller 1", readingC: 9, actionTaken: "Door open" });
    expect(await code(() => placeStaffOrder(s.env.ctx, s.cash, { orderType: "counter", lines: [{ productId: s.cola, qty: 1 }], clientKey: "staff-key-0020" }))).toBe("stop_sale");
    expect(s.env.db.prepare("SELECT COUNT(*) c FROM table_order").get()).toEqual({ c: 0 });
  });
});

describe("one QR for the whole shop", () => {
  it("the shop QR lists the active tables, the customer chooses theirs, and the order is for that table", async () => {
    const s = await cafe();
    addTable(s.env.ctx, s.owner, "T6");
    const off = addTable(s.env.ctx, s.owner, "T7");
    setTableActive(s.env.ctx, s.owner, off.id, false);
    const { token } = shopQr(s.env.ctx, s.owner);
    expect(token).toMatch(/^[0-9a-f]{32}$/);
    const m = publicMenu(s.env.ctx, token);
    expect(m.table).toBeNull();
    expect(m.tables).toEqual(["T5", "T6"]); // a switched-off table is not offered
    expect(await code(() => placeOrder(s.env.ctx, token, { phone: "9876543210", lines: [{ productId: s.cola, qty: 1 }], clientKey: "shop-key-0001" }))).toBe("bad_table");
    expect(await code(() => placeOrder(s.env.ctx, token, { table: "T7", phone: "9876543210", lines: [{ productId: s.cola, qty: 1 }], clientKey: "shop-key-0002" }))).toBe("bad_table");
    const o = placeOrder(s.env.ctx, token, { table: "t6", phone: "9876543210", lines: [{ productId: s.cola, qty: 1 }], clientKey: "shop-key-0003" });
    expect(o.table).toBe("T6");
    expect(o.orderNo).toMatch(/^T6-/);
    expect(listOrders(s.env.ctx, s.cash)[0]).toMatchObject({ table: "T6" });
    expect(publicMenu(s.env.ctx, token, "T6").table).toBe("T6");
  });
  it("owners can switch the shop QR off or rotate it; the old printed one stops working; staff cannot see it", async () => {
    const s = await cafe();
    const { token } = shopQr(s.env.ctx, s.owner);
    expect(await code(() => shopQr(s.env.ctx, s.cash))).toBe("forbidden");
    setShopQrActive(s.env.ctx, s.owner, false);
    expect(await code(() => publicMenu(s.env.ctx, token))).toBe("table_not_found");
    setShopQrActive(s.env.ctx, s.owner, true);
    const fresh = rotateShopQr(s.env.ctx, s.owner).token;
    expect(fresh).not.toBe(token);
    expect(await code(() => publicMenu(s.env.ctx, token))).toBe("table_not_found");
    expect(publicMenu(s.env.ctx, fresh).tables).toEqual(["T5"]);
    expect(s.env.db.prepare("SELECT COUNT(*) c FROM audit_log WHERE action LIKE 'shop_qr.%'").get()).toEqual({ c: 3 });
  });
});

describe("table QR ordering over HTTP", () => {
  it("works with no sign-in, needs the CSRF header on writes, and is rate limited", async () => {
    const s = await cafe();
    const H = { "x-requested-with": "cipl" };
    expect((await s.env.app.inject({ method: "GET", url: `/public/table/${s.t.token}` })).statusCode).toBe(200);
    expect((await s.env.app.inject({ method: "GET", url: "/orders" })).statusCode).toBe(401); // staff routes still need sign-in
    const body = { phone: "9876543210", clientKey: "http-key-0001", lines: [{ productId: s.cola, qty: 1 }] };
    expect((await s.env.app.inject({ method: "POST", url: `/public/table/${s.t.token}/orders`, payload: body })).statusCode).toBe(403);
    const ok = await s.env.app.inject({ method: "POST", url: `/public/table/${s.t.token}/orders`, headers: H, payload: body });
    expect(ok.statusCode).toBe(201);
    const v = await s.env.app.inject({ method: "POST", url: "/public/orders/view", headers: H, payload: { orderNo: ok.json().orderNo, phone: "9876543210" } });
    expect(v.json()).toMatchObject({ status: "placed", payablePaise: 4000 });
    let last = 201;
    for (let i = 0; i < 12; i++) last = (await s.env.app.inject({ method: "POST", url: `/public/table/${s.t.token}/orders`, headers: H, payload: { ...body, phone: `90000000${10 + i}`, clientKey: `flood-key-${i}-abc` } })).statusCode;
    expect(last).toBe(429);
  });
});

describe("POS bills carry how they were served", () => {
  it("stores dine-in with its table or takeaway, refuses a dine-in with no table, and lists them with that label", async () => {
    const s = await cafe();
    const pay = [{ method: "upi" as const, amountPaise: 4000, reference: "U1" }];
    const items = [{ productId: s.cola, qtyMilli: 1000 }];
    expect(await code(() => createSale(s.env.ctx, s.cash, { lines: items, payments: pay, service: "dine_in" }))).toBe("bad_sale");
    createSale(s.env.ctx, s.cash, { lines: items, payments: pay, service: "dine_in", tableLabel: "T7" });
    createSale(s.env.ctx, s.cash, { lines: items, payments: [{ method: "upi", amountPaise: 4000, reference: "U2" }], service: "takeaway" });
    const bills = listPosBills(s.env.ctx, s.cash);
    expect(bills.map((b) => [b.service, b.table]).sort()).toEqual([["dine_in", "T7"], ["takeaway", null]]);
    expect(() => s.env.db.prepare("UPDATE sale_service SET service = 'takeaway'").run()).toThrow(/append-only/);
  });
  it("keeps a note on a line, refuses a long one, and shows the note on the list", async () => {
    const s = await cafe();
    const pay = [{ method: "upi" as const, amountPaise: 4000, reference: "U3" }];
    expect(await code(() => createSale(s.env.ctx, s.cash, { lines: [{ productId: s.cola, qtyMilli: 1000, note: "x".repeat(81) }], payments: pay, service: "takeaway" }))).toBe("bad_sale");
    createSale(s.env.ctx, s.cash, { lines: [{ productId: s.cola, qtyMilli: 1000, note: "no ice" }], payments: pay, service: "takeaway" });
    expect(listPosBills(s.env.ctx, s.cash)[0]!.lines[0]).toMatchObject({ note: "no ice" });
    expect(() => s.env.db.prepare("DELETE FROM sale_line_note").run()).toThrow(/append-only/);
  });
});

describe("batch totals", () => {
  it("always equal the ledger they are kept from", async () => {
    const s = await cafe();
    openShift(s.env.ctx, s.cash, 100_000);
    s.order();
    billOrder(s.env.ctx, s.cash, listOrders(s.env.ctx, s.cash)[0]!.id, [{ method: "cash", amountPaise: 8000 }]);
    const off = s.env.db.prepare(`SELECT b.batch_id FROM v_batch_balance b WHERE b.remaining_milli <> (SELECT COALESCE(SUM(qty_delta_milli),0) FROM stock_ledger l WHERE l.batch_id = b.batch_id)`).all();
    expect(off).toEqual([]);
    expect((s.env.db.prepare("SELECT COUNT(*) n FROM batch_balance").get() as { n: number }).n).toBeGreaterThan(0);
  });
});
