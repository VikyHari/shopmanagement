import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { addPartner, configurePartner, listPartners, mapItem, partnerEvent, receiveOrder, sendPending, sign } from "../src/delivery.js";
import { billOrder, listOrders, setOrderStatus } from "../src/tableorders.js";
import { code, stocked } from "./fixtures.js";

beforeEach(() => { process.env.DELIVERY_SECRET_SWG = "swiggy-test-secret"; });
afterEach(() => { delete process.env.DELIVERY_SECRET_SWG; delete process.env.DELIVERY_PUSH_URL_SWG; });

async function shop() {
  const s = await stocked();
  s.env.db.prepare("INSERT INTO product_price (id, product_id, price_paise, effective_from, created_at, created_by) VALUES ('pp-d',?,4000,?,?,?)").run(s.cola, s.env.ctx.now(), s.env.ctx.now(), s.owner.id);
  configurePartner(s.env.ctx, s.owner, "SWG", { enabled: true, storeRef: "REST-42" });
  const incoming = (over: Record<string, unknown> = {}) => ({ partnerOrderId: "SW-1001", customerName: "Meera", customerPhone: "XXXXXX3210", totalPaise: 8000, items: [{ partnerItemId: "COLA-SW", name: "Cola", qty: 2, unitPaise: 4000 }], ...over });
  return { ...s, incoming };
}

describe("delivery partners: switching on and receiving orders", () => {
  it("lists Swiggy and Zomato by short code, off until the owners switch them on, and a partner cannot be switched on without its secret on the server", async () => {
    const s = await stocked();
    expect(listPartners(s.env.ctx).map((p) => [p.code, p.enabled])).toEqual([["SWG", false], ["ZMT", false]]);
    expect(await code(() => configurePartner(s.env.ctx, s.owner, "ZMT", { enabled: true }))).toBe("secret_missing");
    process.env.DELIVERY_SECRET_SWG = "x";
    configurePartner(s.env.ctx, s.owner, "SWG", { enabled: true, storeRef: "R1" });
    expect(listPartners(s.env.ctx)[0]).toMatchObject({ enabled: true, storeRef: "R1", secretSet: true, pushUrlSet: false });
    expect(await code(() => configurePartner(s.env.ctx, s.cash, "SWG", { enabled: false }))).toBe("forbidden");
    addPartner(s.env.ctx, s.owner, "ndl", "Another App");
    expect(await code(() => addPartner(s.env.ctx, s.owner, "NDL", "x"))).toBe("duplicate_partner");
    expect(await code(() => addPartner(s.env.ctx, s.owner, "1X", "x"))).toBe("bad_code");
  });
  it("an order from a partner appears on the board labelled with the partner code; a repeat is the same order; a masked phone is simply none", async () => {
    const s = await shop();
    const a = receiveOrder(s.env.ctx, "SWG", s.incoming());
    expect(a.orderNo).toMatch(/^SWG-/);
    expect(receiveOrder(s.env.ctx, "SWG", s.incoming())).toMatchObject({ orderNo: a.orderNo, repeated: true });
    const [o] = listOrders(s.env.ctx, s.cash);
    expect(o).toMatchObject({ source: "partner", where: "SWG", partner: "SWG", partnerOrderId: "SW-1001", status: "placed", phone: null, name: "Meera", payablePaise: 8000 });
    expect(o!.lines[0]).toMatchObject({ name: "Cola", matched: false });
  });
  it("refuses bad orders and partners that are off or unknown", async () => {
    const s = await shop();
    expect(await code(() => receiveOrder(s.env.ctx, "ZMT", s.incoming()))).toBe("partner_off");
    expect(await code(() => receiveOrder(s.env.ctx, "XXX", s.incoming()))).toBe("not_found");
    expect(await code(() => receiveOrder(s.env.ctx, "SWG", s.incoming({ items: [] })))).toBe("bad_order");
    expect(await code(() => receiveOrder(s.env.ctx, "SWG", s.incoming({ totalPaise: -1 })))).toBe("bad_order");
    expect(await code(() => receiveOrder(s.env.ctx, "SWG", s.incoming({ partnerOrderId: "bad id!" })))).toBe("bad_order");
    expect(await code(() => receiveOrder(s.env.ctx, "SWG", s.incoming({ items: [{ partnerItemId: "A", name: "x", qty: 1.5, unitPaise: 1 }] })))).toBe("bad_order");
  });
});

describe("delivery partners: matching items, accepting, food ready, billing", () => {
  it("an unmatched item blocks accepting until an owner matches it; the match is kept and applies to later orders", async () => {
    const s = await shop();
    const a = receiveOrder(s.env.ctx, "SWG", s.incoming());
    expect(await code(() => setOrderStatus(s.env.ctx, s.cash, a.id, "accepted"))).toBe("unmapped_items");
    expect(await code(() => mapItem(s.env.ctx, s.cash, "SWG", "COLA-SW", s.cola))).toBe("forbidden");
    mapItem(s.env.ctx, s.owner, "SWG", "COLA-SW", s.cola);
    expect(listOrders(s.env.ctx, s.cash)[0]!.lines[0]).toMatchObject({ matched: true });
    setOrderStatus(s.env.ctx, s.cash, a.id, "accepted");
    const b = receiveOrder(s.env.ctx, "SWG", s.incoming({ partnerOrderId: "SW-1002" }));
    setOrderStatus(s.env.ctx, s.cash, b.id, "accepted"); // no need to match again
  });
  it("accepting, rejecting and food-ready are written to an outbox and sent once; failures are kept and shown, and are retried", async () => {
    const s = await shop();
    mapItem(s.env.ctx, s.owner, "SWG", "COLA-SW", s.cola);
    const a = receiveOrder(s.env.ctx, "SWG", s.incoming());
    setOrderStatus(s.env.ctx, s.cash, a.id, "accepted");
    expect(listOrders(s.env.ctx, s.cash)[0]!.told).toEqual([{ kind: "accepted", told: false, detail: null }]);
    expect(await sendPending(s.env.ctx)).toEqual({ sent: 0, failed: 1 }); // no push URL on the server: honest failure, not a pretend success
    expect(listOrders(s.env.ctx, s.cash)[0]!.told[0]!.detail).toMatch(/NOT been told/);
    setOrderStatus(s.env.ctx, s.cash, a.id, "ready");
    const calls: string[] = [];
    const ok = async (row: { payload: string }) => { calls.push(JSON.parse(row.payload).kind); return { ok: true, detail: "HTTP 200" }; };
    expect(await sendPending(s.env.ctx, ok)).toEqual({ sent: 2, failed: 0 });
    expect(calls).toEqual(["accepted", "ready"]);
    expect(await sendPending(s.env.ctx, ok)).toEqual({ sent: 0, failed: 0 }); // never told twice
    expect(listOrders(s.env.ctx, s.cash)[0]!.told.every((t) => t.told)).toBe(true);
    const payload = s.env.db.prepare("SELECT payload_json p FROM delivery_outbox WHERE kind = 'ready'").get() as { p: string };
    expect(JSON.parse(payload.p)).toMatchObject({ kind: "ready", partnerOrderId: "SW-1001", storeRef: "REST-42" });
    expect(() => s.env.db.prepare("DELETE FROM delivery_outbox").run()).toThrow(/append-only/);
  });
  it("a rejected partner order needs a reason and tells the partner", async () => {
    const s = await shop();
    const a = receiveOrder(s.env.ctx, "SWG", s.incoming());
    expect(await code(() => setOrderStatus(s.env.ctx, s.cash, a.id, "rejected", " "))).toBe("reason_required");
    setOrderStatus(s.env.ctx, s.cash, a.id, "rejected", "Kitchen closed");
    const row = s.env.db.prepare("SELECT payload_json p FROM delivery_outbox WHERE kind = 'rejected'").get() as { p: string };
    expect(JSON.parse(row.p)).toMatchObject({ reason: "Kitchen closed" });
  });
  it("the partner can cancel or confirm pick-up; billing is a sale paid by the partner, once, and refuses a price that differs", async () => {
    const s = await shop();
    mapItem(s.env.ctx, s.owner, "SWG", "COLA-SW", s.cola);
    const a = receiveOrder(s.env.ctx, "SWG", s.incoming());
    setOrderStatus(s.env.ctx, s.cash, a.id, "accepted");
    setOrderStatus(s.env.ctx, s.cash, a.id, "ready");
    expect(partnerEvent(s.env.ctx, "SWG", "SW-1001", "picked_up")).toEqual({ applied: true, status: "served" });
    const r = billOrder(s.env.ctx, s.cash, a.id, []);
    expect(r.billNo).toMatch(/^BILL-/);
    expect(s.env.db.prepare("SELECT method, amount_paise a, reference r FROM sale_payment").get()).toEqual({ method: "partner", a: 8000, r: "SWG-SW-1001" });
    expect(await code(() => billOrder(s.env.ctx, s.cash, a.id, []))).toBe("already_billed");
    expect(listOrders(s.env.ctx, s.cash, true)[0]).toMatchObject({ status: "billed", billNo: r.billNo });
    // a partner price that is not ours is refused, never silently re-priced
    const b = receiveOrder(s.env.ctx, "SWG", s.incoming({ partnerOrderId: "SW-1003", totalPaise: 9000, items: [{ partnerItemId: "COLA-SW", name: "Cola", qty: 2, unitPaise: 4500 }] }));
    setOrderStatus(s.env.ctx, s.cash, b.id, "accepted");
    expect(await code(() => billOrder(s.env.ctx, s.cash, b.id, []))).toBe("price_changed");
    // the customer cancels through the partner
    expect(partnerEvent(s.env.ctx, "SWG", "SW-1003", "cancelled", "Customer changed mind")).toEqual({ applied: true, status: "cancelled" });
    expect(partnerEvent(s.env.ctx, "SWG", "SW-1001", "cancelled")).toMatchObject({ applied: false }); // already billed: recorded in the audit log, not undone
    expect(await code(() => partnerEvent(s.env.ctx, "SWG", "NOPE", "cancelled"))).toBe("not_found");
    expect(await code(() => partnerEvent(s.env.ctx, "SWG", "SW-1001", "dance"))).toBe("bad_event");
  });
});

describe("delivery webhook over HTTP", () => {
  it("accepts only correctly signed requests, needs no browser header, and a bad signature or wrong partner is refused", async () => {
    const s = await shop();
    const body = JSON.stringify(s.incoming());
    const post = (b: string, sig: string, url = "/public/delivery/SWG/orders") => s.env.app.inject({ method: "POST", url, headers: { "content-type": "application/json", "x-signature": sig }, payload: b });
    expect((await post(body, "")).statusCode).toBe(401);
    expect((await post(body, "ab".repeat(32))).statusCode).toBe(401);
    expect((await post(body + " ", sign("SWG", body))).statusCode).toBe(401); // any change to the bytes breaks the signature
    const ok = await post(body, createHmac("sha256", "swiggy-test-secret").update(body).digest("hex"));
    expect(ok.statusCode).toBe(201);
    expect(ok.json().orderNo).toMatch(/^SWG-/);
    expect((await post(body, sign("SWG", body))).statusCode).toBe(200); // the same order again
    const ev = JSON.stringify({ partnerOrderId: "SW-1001", event: "cancelled" });
    expect((await post(ev, sign("SWG", ev), "/public/delivery/SWG/events")).json()).toMatchObject({ applied: true });
    expect((await post(body, sign("SWG", body), "/public/delivery/ZMT/orders")).statusCode).toBe(503); // ZMT has no secret on the server
    expect((await s.env.app.inject({ method: "POST", url: "/delivery/send", headers: { "x-requested-with": "cipl" }, payload: {} })).statusCode).toBe(401);
  });
});
