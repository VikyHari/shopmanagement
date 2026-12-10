import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { audit } from "./audit.js";
import type { AuthUser } from "./auth.js";
import { AppError, type Ctx, newId } from "./core.js";
import { phoneOf } from "./tableorders.js";

/**
 * Food delivery partners (Swiggy, Zomato ...). Orders arrive on a signed webhook and are shown on the Orders board under the partner's short code.
 * What we tell the partner (accepted, rejected, food ready) goes through an outbox, so it is never forgotten and never sent twice.
 * Secrets and the partner's address are read from the server's environment (DELIVERY_SECRET_<CODE>, DELIVERY_PUSH_URL_<CODE>), never stored in the database.
 * The partner's own API format is not known until the owners get its documentation: this module speaks one plain format (see docs/DELIVERY_PARTNERS.md)
 * and a small adapter per partner is added once that format is known.
 */
const one = <T>(ctx: Ctx, sql: string, ...a: (string | number)[]) => ctx.db.prepare(sql).get(...a) as T | undefined;
const rows = <T>(ctx: Ctx, sql: string, ...a: (string | number)[]) => ctx.db.prepare(sql).all(...a) as T[];
const need = (a: AuthUser, p: string) => { if (!a.permissions.has(p)) throw new AppError("forbidden", 403, "You do not have permission for this"); };
const CODE = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const code4 = () => Array.from(randomBytes(4), (b) => CODE[b % CODE.length]).join("");
const envSecret = (c: string) => process.env[`DELIVERY_SECRET_${c}`];
const envPush = (c: string) => process.env[`DELIVERY_PUSH_URL_${c}`];

export const listPartners = (ctx: Ctx) =>
  rows<{ code: string; name: string; enabled: number; store_ref: string | null }>(ctx, "SELECT code, name, enabled, store_ref FROM delivery_partner ORDER BY code").map((p) => ({
    code: p.code, name: p.name, enabled: p.enabled === 1, storeRef: p.store_ref, webhook: `/api/public/delivery/${p.code}/orders`, secretSet: !!envSecret(p.code), pushUrlSet: !!envPush(p.code),
    ordersReceived: (one<{ c: number }>(ctx, "SELECT COUNT(*) c FROM table_order WHERE partner_code = ?", p.code)!).c,
    notTold: (one<{ c: number }>(ctx, "SELECT COUNT(*) c FROM delivery_outbox o WHERE o.partner_code = ? AND NOT EXISTS (SELECT 1 FROM delivery_outbox_attempt a WHERE a.outbox_id = o.id AND a.ok = 1)", p.code)!).c,
  }));

export function configurePartner(ctx: Ctx, actor: AuthUser, c: string, v: { enabled?: boolean; storeRef?: string }) {
  need(actor, "billing.config");
  if (!one(ctx, "SELECT 1 x FROM delivery_partner WHERE code = ?", c)) throw new AppError("not_found", 404, "Unknown delivery partner");
  const cur = one<{ enabled: number; store_ref: string | null }>(ctx, "SELECT enabled, store_ref FROM delivery_partner WHERE code = ?", c)!;
  const enabled = v.enabled === undefined ? cur.enabled : v.enabled ? 1 : 0;
  const ref = v.storeRef === undefined ? cur.store_ref : v.storeRef.trim() || null;
  if (enabled === 1 && !envSecret(c)) throw new AppError("secret_missing", 409, `Set DELIVERY_SECRET_${c} on the server first. Without it orders from this partner cannot be checked, so they would be refused.`);
  ctx.db.transaction(() => {
    ctx.db.prepare("UPDATE delivery_partner SET enabled = ?, store_ref = ?, updated_by = ?, updated_at = ? WHERE code = ?").run(enabled, ref, actor.id, ctx.now(), c);
    audit(ctx, { userId: actor.id, action: "delivery.partner.configure", entityType: "delivery_partner", entityId: c, newValue: { enabled: enabled === 1, storeRef: ref } });
  })();
}
export function addPartner(ctx: Ctx, actor: AuthUser, c: string, name: string) {
  need(actor, "billing.config");
  const k = (c ?? "").trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9]{1,4}$/.test(k)) throw new AppError("bad_code", 400, "The short code is 2 to 5 letters or digits, starting with a letter (for example SWG)");
  if (!name?.trim()) throw new AppError("bad_name", 400, "Give the partner's name");
  if (one(ctx, "SELECT 1 x FROM delivery_partner WHERE code = ?", k)) throw new AppError("duplicate_partner", 409, "This short code is already used");
  ctx.db.transaction(() => { ctx.db.prepare("INSERT INTO delivery_partner (code, name, enabled, updated_by, updated_at) VALUES (?,?,0,?,?)").run(k, name.trim(), actor.id, ctx.now()); audit(ctx, { userId: actor.id, action: "delivery.partner.add", entityType: "delivery_partner", entityId: k, newValue: { name: name.trim() } }); })();
}

// ---------------------------------------------------------------- inbound
/** The partner signs the exact bytes it sends: hex HMAC-SHA256 with the shared secret, in the x-signature header. */
export function verifySignature(c: string, raw: string, sig: string | undefined) {
  const secret = envSecret(c);
  if (!secret) throw new AppError("partner_not_configured", 503, "This partner link is not set up on the server");
  const want = createHmac("sha256", secret).update(raw).digest();
  let got: Buffer;
  try { got = Buffer.from((sig ?? "").trim(), "hex"); } catch { got = Buffer.alloc(0); }
  if (got.length !== want.length || !timingSafeEqual(got, want)) throw new AppError("bad_signature", 401, "Signature check failed");
}
export const sign = (c: string, raw: string) => createHmac("sha256", envSecret(c) ?? "").update(raw).digest("hex");

export interface PartnerOrderIn { partnerOrderId: string; customerName?: string; customerPhone?: string; note?: string; totalPaise: number; items: { partnerItemId: string; name: string; qty: number; unitPaise: number }[] }

export function mappedProduct(ctx: Ctx, c: string, partnerItemId: string): string | null {
  const m = one<{ product_id: string }>(ctx, "SELECT product_id FROM delivery_item_map WHERE partner_code = ? AND partner_item_id = ?", c, partnerItemId);
  if (m) return m.product_id;
  const bySku = one<{ id: string }>(ctx, "SELECT id FROM product WHERE active = 1 AND sku = ?", partnerItemId); // the partner may use our SKU as its item id
  return bySku?.id ?? null;
}

export function receiveOrder(ctx: Ctx, c: string, o: PartnerOrderIn) {
  const p = one<{ enabled: number }>(ctx, "SELECT enabled FROM delivery_partner WHERE code = ?", c);
  if (!p) throw new AppError("not_found", 404, "Unknown delivery partner");
  if (p.enabled !== 1) throw new AppError("partner_off", 403, "This partner is not switched on in the shop's system");
  if (!/^[A-Za-z0-9._:-]{1,64}$/.test(o.partnerOrderId ?? "")) throw new AppError("bad_order", 400, "partnerOrderId is missing or not valid");
  const have = one<{ id: string; order_no: string }>(ctx, "SELECT id, order_no FROM table_order WHERE partner_code = ? AND partner_order_id = ?", c, o.partnerOrderId);
  if (have) return { id: have.id, orderNo: have.order_no, repeated: true };
  if (!Number.isInteger(o.totalPaise) || o.totalPaise < 0) throw new AppError("bad_order", 400, "totalPaise must be whole paise");
  if (!Array.isArray(o.items) || o.items.length === 0 || o.items.length > 60) throw new AppError("bad_order", 400, "An order needs 1 to 60 items");
  for (const i of o.items) {
    if (!i.partnerItemId || !i.name || !Number.isInteger(i.qty) || i.qty < 1 || i.qty > 99 || !Number.isInteger(i.unitPaise) || i.unitPaise < 0) throw new AppError("bad_order", 400, "Each item needs partnerItemId, name, a whole quantity 1-99 and unitPaise");
  }
  const subtotal = o.items.reduce((a, i) => a + i.qty * i.unitPaise, 0);
  let phone: string | null = null;
  try { phone = o.customerPhone ? phoneOf(o.customerPhone) : null; } catch { phone = null; } // partners often mask the number: then there is none
  const id = newId();
  let orderNo = "";
  ctx.db.transaction(() => {
    for (let i = 0; i < 10; i++) { orderNo = `${c}-${code4()}`; if (!one(ctx, "SELECT 1 x FROM table_order WHERE order_no = ?", orderNo)) break; }
    ctx.db.prepare("INSERT INTO table_order (id, order_no, source, order_type, table_id, phone, customer_name, note, client_key, placed_by, partner_code, partner_order_id, subtotal_paise, payable_paise, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(id, orderNo, "partner", "delivery", null, phone, (o.customerName ?? "").trim().slice(0, 40) || null, (o.note ?? "").trim().slice(0, 300) || null, `partner-${c}-${o.partnerOrderId}`.slice(0, 120), null, c, o.partnerOrderId, subtotal, o.totalPaise, ctx.now());
    for (const i of o.items) ctx.db.prepare("INSERT INTO table_order_line (id, order_id, product_id, partner_item_id, name, qty_milli, unit_price_paise, line_total_paise) VALUES (?,?,?,?,?,?,?,?)")
      .run(newId(), id, null, i.partnerItemId, i.name.slice(0, 80), i.qty * 1000, i.unitPaise, i.qty * i.unitPaise);
    ctx.db.prepare("INSERT INTO table_order_event (id, order_id, status, by_user, note, sale_id, at) VALUES (?,?,?,?,?,?,?)").run(newId(), id, "placed", null, `Received from ${c}`, null, ctx.now());
    audit(ctx, { userId: null, action: "delivery.order.received", entityType: "table_order", entityId: id, newValue: { partner: c, partnerOrderId: o.partnerOrderId, totalPaise: o.totalPaise } });
  })();
  return { id, orderNo, repeated: false };
}

/** The partner tells us the customer cancelled, or the rider has collected the food. */
export function partnerEvent(ctx: Ctx, c: string, partnerOrderId: string, event: string, note?: string) {
  const o = one<{ id: string }>(ctx, "SELECT id FROM table_order WHERE partner_code = ? AND partner_order_id = ?", c, partnerOrderId ?? "");
  if (!o) throw new AppError("not_found", 404, "We have no such order from this partner");
  const cur = one<{ status: string }>(ctx, "SELECT status FROM table_order_event WHERE order_id = ? ORDER BY rowid DESC LIMIT 1", o.id)!.status;
  let next: string | null = null;
  if (event === "cancelled" && ["placed", "accepted", "ready"].includes(cur)) next = "cancelled";
  else if (event === "picked_up" && cur === "ready") next = "served";
  if (!["cancelled", "picked_up"].includes(event)) throw new AppError("bad_event", 400, "event must be cancelled or picked_up");
  ctx.db.transaction(() => {
    if (next) ctx.db.prepare("INSERT INTO table_order_event (id, order_id, status, by_user, note, sale_id, at) VALUES (?,?,?,?,?,?,?)").run(newId(), o.id, next, null, next === "cancelled" ? (note?.trim() || `Cancelled by ${c}`) : `Picked up by the rider (${c})`, null, ctx.now());
    audit(ctx, { userId: null, action: `delivery.order.${event}`, entityType: "table_order", entityId: o.id, newValue: { partner: c, from: cur, applied: next !== null } });
  })();
  return { applied: next !== null, status: next ?? cur };
}

// ---------------------------------------------------------------- item mapping
export function mapItem(ctx: Ctx, actor: AuthUser, c: string, partnerItemId: string, productId: string) {
  if (!actor.permissions.has("product.write") && !actor.permissions.has("billing.config")) throw new AppError("forbidden", 403, "Only an owner can match a partner's item to ours");
  if (!one(ctx, "SELECT 1 x FROM delivery_partner WHERE code = ?", c)) throw new AppError("not_found", 404, "Unknown delivery partner");
  if (!one(ctx, "SELECT 1 x FROM product WHERE id = ? AND active = 1 AND product_line != 'input'", productId)) throw new AppError("bad_product", 400, "Choose one of our sellable items");
  ctx.db.transaction(() => {
    ctx.db.prepare("INSERT INTO delivery_item_map (partner_code, partner_item_id, product_id, mapped_by, mapped_at) VALUES (?,?,?,?,?) ON CONFLICT(partner_code, partner_item_id) DO UPDATE SET product_id = excluded.product_id, mapped_by = excluded.mapped_by, mapped_at = excluded.mapped_at")
      .run(c, partnerItemId, productId, actor.id, ctx.now());
    audit(ctx, { userId: actor.id, action: "delivery.item.map", entityType: "delivery_item_map", entityId: `${c}:${partnerItemId}`, newValue: { productId } });
  })();
}

// ---------------------------------------------------------------- outbox: what we tell the partner
export function enqueue(ctx: Ctx, orderId: string, kind: "accepted" | "rejected" | "ready", reason?: string) {
  const o = one<{ partner_code: string | null; partner_order_id: string | null }>(ctx, "SELECT partner_code, partner_order_id FROM table_order WHERE id = ?", orderId);
  if (!o?.partner_code) return;
  const ref = one<{ store_ref: string | null }>(ctx, "SELECT store_ref FROM delivery_partner WHERE code = ?", o.partner_code)!.store_ref;
  ctx.db.prepare("INSERT OR IGNORE INTO delivery_outbox (id, order_id, partner_code, kind, payload_json, created_at) VALUES (?,?,?,?,?,?)")
    .run(newId(), orderId, o.partner_code, kind, JSON.stringify({ kind, partnerOrderId: o.partner_order_id, storeRef: ref, reason: reason ?? null, at: ctx.now() }), ctx.now());
}
export interface OutboxRow { id: string; partnerCode: string; payload: string }
export type Sender = (row: OutboxRow) => Promise<{ ok: boolean; detail: string }>;

/** Sends what the partner has not yet been told. Every try, good or bad, is kept. */
export async function sendPending(ctx: Ctx, send: Sender = defaultSender) {
  const todo = rows<{ id: string; partner_code: string; payload_json: string }>(ctx, "SELECT o.id, o.partner_code, o.payload_json FROM delivery_outbox o WHERE NOT EXISTS (SELECT 1 FROM delivery_outbox_attempt a WHERE a.outbox_id = o.id AND a.ok = 1) ORDER BY o.rowid LIMIT 50");
  let sent = 0, failed = 0;
  for (const t of todo) {
    let r: { ok: boolean; detail: string };
    try { r = await send({ id: t.id, partnerCode: t.partner_code, payload: t.payload_json }); } catch (e) { r = { ok: false, detail: e instanceof Error ? e.message : String(e) }; }
    ctx.db.prepare("INSERT INTO delivery_outbox_attempt (id, outbox_id, ok, detail, at) VALUES (?,?,?,?,?)").run(newId(), t.id, r.ok ? 1 : 0, r.detail.slice(0, 300), ctx.now());
    if (r.ok) sent++; else failed++;
  }
  return { sent, failed };
}
export const defaultSender: Sender = async (row) => {
  const url = envPush(row.partnerCode), secret = envSecret(row.partnerCode);
  if (!url || !secret) return { ok: false, detail: `The link to ${row.partnerCode} is not set up on the server (DELIVERY_PUSH_URL_${row.partnerCode} and DELIVERY_SECRET_${row.partnerCode}). The partner has NOT been told.` };
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json", "x-signature": sign(row.partnerCode, row.payload) }, body: row.payload, signal: AbortSignal.timeout(8000) });
  return { ok: res.ok, detail: `HTTP ${res.status}` };
};
/** For the board: what the partner has and has not been told about one order. */
export function toldAbout(ctx: Ctx, orderId: string) {
  return rows<{ kind: string; ok: number | null; detail: string | null }>(ctx, `SELECT o.kind, (SELECT MAX(ok) FROM delivery_outbox_attempt a WHERE a.outbox_id = o.id) ok, (SELECT detail FROM delivery_outbox_attempt a WHERE a.outbox_id = o.id ORDER BY a.rowid DESC LIMIT 1) detail FROM delivery_outbox o WHERE o.order_id = ? ORDER BY o.rowid`, orderId)
    .map((r) => ({ kind: r.kind, told: r.ok === 1, detail: r.detail }));
}
