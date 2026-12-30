import { randomBytes } from "node:crypto";
import { audit } from "./audit.js";
import type { AuthUser } from "./auth.js";
import { computeTax, getBillingConfig } from "./billing.js";
import { currentPrice } from "./catalog.js";
import { assertFoodSaleAllowed } from "./compliance.js";
import { getTargets } from "./advisor.js";
import { AppError, type Ctx, businessDay, newId } from "./core.js";
import { enqueue, mappedProduct, toldAbout } from "./delivery.js";
import { type PayMethod, createSale } from "./sales.js";
import { posCatalog } from "./views.js";

const one = <T>(ctx: Ctx, sql: string, ...a: (string | number)[]) => ctx.db.prepare(sql).get(...a) as T | undefined;
const rows = <T>(ctx: Ctx, sql: string, ...a: (string | number)[]) => ctx.db.prepare(sql).all(...a) as T[];

/** Limits that stop a printed QR from being used to flood the kitchen. Small enough for a cafe, easy to change. */
export const LIMITS = { linesPerOrder: 30, qtyPerLine: 20, openPerPhone: 3, openPerTable: 12, orderRequestsPerIpPerMin: 8, readRequestsPerIpPerMin: 120, cafeReadRequestsPerMin: 900, cafeOrderRequestsPerMin: 40, noteChars: 200 };

export function phoneOf(raw: string): string {
  let d = (raw ?? "").replace(/[^\d]/g, "");
  if (d.length === 12 && d.startsWith("91")) d = d.slice(2);
  else if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
  if (!/^[6-9]\d{9}$/.test(d)) throw new AppError("bad_phone", 400, "Enter a valid 10-digit mobile number");
  return d;
}

/** Sliding one-minute window per key. In memory on purpose: it only has to slow abuse, and it resets when the server restarts. */
export function makeLimiter(ctx: Ctx) {
  const hits = new Map<string, number[]>();
  return (key: string, max: number) => {
    const now = Date.parse(ctx.now());
    const recent = (hits.get(key) ?? []).filter((t) => now - t < 60_000);
    if (recent.length >= max) throw new AppError("too_many_requests", 429, "Too many requests. Please wait a minute and try again.");
    recent.push(now); hits.set(key, recent);
  };
}

// ---------------------------------------------------------------- tables (owners)
const newToken = () => randomBytes(16).toString("hex");
export const listTables = (ctx: Ctx) => rows<{ id: string; label: string; token: string; active: number }>(ctx, "SELECT id, label, token, active FROM dining_table ORDER BY label").map((t) => ({ id: t.id, label: t.label, token: t.token, active: t.active === 1 }));

export function addTable(ctx: Ctx, actor: AuthUser, label: string) {
  need(actor, "billing.config");
  const l = (label ?? "").trim();
  if (!l || l.length > 12) throw new AppError("bad_label", 400, "Give the table a short name or number (up to 12 characters)");
  if (one(ctx, "SELECT 1 x FROM dining_table WHERE lower(label) = lower(?)", l)) throw new AppError("duplicate_table", 409, "A table with this name already exists");
  const id = newId(), token = newToken();
  ctx.db.transaction(() => {
    ctx.db.prepare("INSERT INTO dining_table (id, label, token, active, created_by, created_at) VALUES (?,?,?,?,?,?)").run(id, l, token, 1, actor.id, ctx.now());
    audit(ctx, { userId: actor.id, action: "table.add", entityType: "dining_table", entityId: id, newValue: { label: l } });
  })();
  return { id, label: l, token };
}
export function rotateTable(ctx: Ctx, actor: AuthUser, id: string) {
  need(actor, "billing.config");
  if (!one(ctx, "SELECT 1 x FROM dining_table WHERE id = ?", id)) throw new AppError("not_found", 404, "Table not found");
  const token = newToken();
  ctx.db.transaction(() => { ctx.db.prepare("UPDATE dining_table SET token = ? WHERE id = ?").run(token, id); audit(ctx, { userId: actor.id, action: "table.rotate", entityType: "dining_table", entityId: id, newValue: { rotated: true } }); })();
  return { token };
}
export function setTableActive(ctx: Ctx, actor: AuthUser, id: string, active: boolean) {
  need(actor, "billing.config");
  if (!one(ctx, "SELECT 1 x FROM dining_table WHERE id = ?", id)) throw new AppError("not_found", 404, "Table not found");
  ctx.db.transaction(() => { ctx.db.prepare("UPDATE dining_table SET active = ? WHERE id = ?").run(active ? 1 : 0, id); audit(ctx, { userId: actor.id, action: "table.active", entityType: "dining_table", entityId: id, newValue: { active } }); })();
}
function need(a: AuthUser, p: string) { if (!a.permissions.has(p)) throw new AppError("forbidden", 403, "You do not have permission for this"); }

// ---------------------------------------------------------------- the one shop QR (owners)
export function shopQr(ctx: Ctx, actor: AuthUser) {
  need(actor, "billing.config");
  const r = one<{ token: string; active: number }>(ctx, "SELECT token, active FROM shop_qr WHERE id = 1")!;
  return { token: r.token, active: r.active === 1 };
}
export function rotateShopQr(ctx: Ctx, actor: AuthUser) {
  need(actor, "billing.config");
  const token = newToken();
  ctx.db.transaction(() => { ctx.db.prepare("UPDATE shop_qr SET token = ? WHERE id = 1").run(token); audit(ctx, { userId: actor.id, action: "shop_qr.rotate", entityType: "shop_qr", entityId: "1", newValue: { rotated: true } }); })();
  return { token };
}
export function setShopQrActive(ctx: Ctx, actor: AuthUser, active: boolean) {
  need(actor, "billing.config");
  ctx.db.transaction(() => { ctx.db.prepare("UPDATE shop_qr SET active = ? WHERE id = 1").run(active ? 1 : 0); audit(ctx, { userId: actor.id, action: "shop_qr.active", entityType: "shop_qr", entityId: "1", newValue: { active } }); })();
}

// ---------------------------------------------------------------- customer side (no sign-in)
/** The QR can be the shop QR (customer picks a table) or an older per-table QR (table is fixed). Returns the table when it is known. */
export function resolve(ctx: Ctx, token: string, tableLabel?: string): { table: { id: string; label: string } | null; shop: boolean } {
  const shop = one<{ active: number }>(ctx, "SELECT active FROM shop_qr WHERE token = ?", token ?? "");
  if (shop) {
    if (shop.active !== 1) throw new AppError("table_not_found", 404, "Table ordering is switched off right now. Please ask the staff.");
    if (!tableLabel) return { table: null, shop: true };
    const t = one<{ id: string; label: string }>(ctx, "SELECT id, label FROM dining_table WHERE active = 1 AND lower(label) = lower(?)", tableLabel.trim());
    if (!t) throw new AppError("bad_table", 400, "Choose your table from the list.");
    return { table: t, shop: true };
  }
  const t = one<{ id: string; label: string; active: number }>(ctx, "SELECT id, label, active FROM dining_table WHERE token = ?", token ?? "");
  if (!t || t.active !== 1) throw new AppError("table_not_found", 404, "This QR code is not in use. Please ask the staff.");
  return { table: { id: t.id, label: t.label }, shop: false };
}
function foodStopped(ctx: Ctx): boolean {
  try { assertFoodSaleAllowed(ctx, getTargets(ctx).find((x) => x.key === "gate_opening")!.value === 1); return false; } catch (e) { if (e instanceof AppError && e.code === "stop_sale") return true; throw e; }
}
/** Only what a customer needs: name, price, and whether it can be ordered right now. No stock numbers, costs or margins. */
export function publicMenu(ctx: Ctx, token: string, tableLabel?: string) {
  const r = resolve(ctx, token, tableLabel);
  const stopped = foodStopped(ctx);
  const perishable = new Set(rows<{ id: string }>(ctx, "SELECT id FROM product WHERE perishable = 1").map((p) => p.id));
  const gst = getBillingConfig(ctx);
  const items = posCatalog(ctx).map((p) => {
    const foodBlocked = stopped && (p.line === "prepared" || perishable.has(p.id));
    const left = Math.floor(p.availableMilli / 1000);
    return { id: p.id, name: p.name, category: p.category, line: p.line, pricePaise: p.pricePaise, unitLabel: p.unitLabel ?? null, orderable: !foodBlocked && left > 0, maxQty: Math.min(left, LIMITS.qtyPerLine), reason: foodBlocked ? "Not available right now" : left <= 0 ? "Sold out" : null };
  });
  // shown the way the printed menu is: sections in the order they were set up, with their proper names, and dishes in the order they were added
  const ord = new Map(rows<{ id: string; pr: number; cr: number; cn: string }>(ctx, "SELECT p.id id, p.rowid pr, c.rowid cr, c.name cn FROM product p JOIN product_category c ON c.code = p.category_code").map((x) => [x.id, x]));
  const shown = items.map((i) => ({ ...i, categoryName: ord.get(i.id)?.cn ?? i.category })).sort((a, b) => (ord.get(a.id)?.cr ?? 0) - (ord.get(b.id)?.cr ?? 0) || (ord.get(a.id)?.pr ?? 0) - (ord.get(b.id)?.pr ?? 0));
  const tables = r.shop ? rows<{ label: string }>(ctx, "SELECT label FROM dining_table WHERE active = 1 ORDER BY label").map((t) => t.label) : null;
  return { table: r.table?.label ?? null, tables, stopped, gstMode: gst.gstMode, gstRateBp: gst.gstRateBp, items: shown, limits: { qtyPerLine: LIMITS.qtyPerLine, noteChars: LIMITS.noteChars } };
}

export interface NewTableOrder { table?: string; phone: string; name?: string; note?: string; lines: { productId: string; qty: number }[]; clientKey: string }

const CODE = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O/1/I/L: easy to read out loud
const code = () => Array.from(randomBytes(4), (b) => CODE[b % CODE.length]).join("");
const statusOf = (ctx: Ctx, orderId: string) => one<{ status: string }>(ctx, "SELECT status FROM table_order_event WHERE order_id = ? ORDER BY rowid DESC LIMIT 1", orderId)!.status;

const has = (ctx: Ctx, orderId: string, status: string) => !!one(ctx, "SELECT 1 x FROM table_order_event WHERE order_id = ? AND status = ?", orderId, status);
/** Still on the board: not rejected or cancelled, and not yet both paid and served. A delivery-app order is finished once its sale is recorded. */
const did = (status: string) => `EXISTS (SELECT 1 FROM table_order_event e WHERE e.order_id = o.id AND e.status = '${status}')`;
const OPEN = `NOT ${did("rejected")} AND NOT ${did("cancelled")} AND NOT (${did("billed")} AND (${did("served")} OR o.partner_code IS NOT NULL))`;

export function placeOrder(ctx: Ctx, token: string, o: NewTableOrder) {
  const t = resolve(ctx, token, o.table).table;
  if (!t) throw new AppError("bad_table", 400, "Choose your table before ordering.");
  const phone = phoneOf(o.phone);
  if (!/^[A-Za-z0-9-]{8,64}$/.test(o.clientKey ?? "")) throw new AppError("bad_client_key", 400, "Order could not be identified. Reload the page and try again.");
  const again = one<{ id: string; order_no: string; phone: string }>(ctx, "SELECT id, order_no, phone FROM table_order WHERE client_key = ?", o.clientKey);
  if (again) { if (again.phone !== phone) throw new AppError("bad_client_key", 400, "Reload the page and try again."); return viewOrder(ctx, again.order_no, phone); }
  const note = (o.note ?? "").trim().slice(0, LIMITS.noteChars) || null, name = (o.name ?? "").trim().slice(0, 40) || null;
  if (o.lines.length === 0 || o.lines.length > LIMITS.linesPerOrder) throw new AppError("bad_order", 400, `Choose between 1 and ${LIMITS.linesPerOrder} items`);
  const menu = new Map(publicMenu(ctx, token, o.table).items.map((i) => [i.id, i]));
  const seen = new Set<string>();
  const lines = o.lines.map((l) => {
    const m = menu.get(l.productId);
    if (!m) throw new AppError("bad_order", 400, "One of the items is not on the menu any more. Reload the page.");
    if (seen.has(l.productId)) throw new AppError("bad_order", 400, "Each item can appear once; change its quantity instead");
    seen.add(l.productId);
    if (!Number.isInteger(l.qty) || l.qty < 1 || l.qty > LIMITS.qtyPerLine) throw new AppError("bad_qty", 400, `Quantity must be 1 to ${LIMITS.qtyPerLine}`);
    if (!m.orderable) throw new AppError("not_available", 409, `${m.name} is not available right now`);
    if (l.qty > m.maxQty) throw new AppError("not_available", 409, `Only ${m.maxQty} of ${m.name} left`);
    const price = currentPrice(ctx, l.productId)!;
    return { productId: l.productId, name: m.name, qtyMilli: l.qty * 1000, unitPaise: price, totalPaise: price * l.qty };
  });
  const openMine = one<{ c: number }>(ctx, `SELECT COUNT(*) c FROM table_order o WHERE o.phone = ? AND ${OPEN}`, phone)!.c;
  if (openMine >= LIMITS.openPerPhone) throw new AppError("too_many_open", 429, "You already have orders in progress. Please ask the staff if you need to change something.");
  const openTable = one<{ c: number }>(ctx, `SELECT COUNT(*) c FROM table_order o WHERE o.table_id = ? AND ${OPEN}`, t.id)!.c;
  if (openTable >= LIMITS.openPerTable) throw new AppError("too_many_open", 429, "This table has many orders in progress. Please ask the staff.");
  const subtotal = lines.reduce((a, l) => a + l.totalPaise, 0);
  const payable = computeTax(getBillingConfig(ctx), subtotal).payablePaise;
  const id = newId();
  let orderNo = "";
  ctx.db.transaction(() => {
    for (let i = 0; i < 10; i++) { orderNo = `${t.label}-${code()}`; if (!one(ctx, "SELECT 1 x FROM table_order WHERE order_no = ?", orderNo)) break; }
    ctx.db.prepare("INSERT INTO table_order (id, order_no, table_id, phone, customer_name, note, client_key, subtotal_paise, payable_paise, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)").run(id, orderNo, t.id, phone, name, note, o.clientKey, subtotal, payable, ctx.now());
    for (const l of lines) ctx.db.prepare("INSERT INTO table_order_line (id, order_id, product_id, name, qty_milli, unit_price_paise, line_total_paise) VALUES (?,?,?,?,?,?,?)").run(newId(), id, l.productId, l.name, l.qtyMilli, l.unitPaise, l.totalPaise);
    ctx.db.prepare("INSERT INTO table_order_event (id, order_id, status, by_user, note, sale_id, at) VALUES (?,?,?,?,?,?,?)").run(newId(), id, "placed", null, null, null, ctx.now());
    audit(ctx, { userId: null, action: "table_order.place", entityType: "table_order", entityId: id, newValue: { orderNo, table: t.label, payablePaise: payable } });
  })();
  return viewOrder(ctx, orderNo, phone);
}

/** What the customer sees about their own order. The phone number is the key: no number, no order. */
export function viewOrder(ctx: Ctx, orderNo: string, rawPhone: string) {
  const phone = phoneOf(rawPhone);
  const o = one<{ id: string; order_no: string; table: string; phone: string; subtotal_paise: number; payable_paise: number; created_at: string; note: string | null }>(ctx,
    "SELECT o.id, o.order_no, t.label `table`, o.phone, o.subtotal_paise, o.payable_paise, o.created_at, o.note FROM table_order o JOIN dining_table t ON t.id = o.table_id WHERE o.order_no = ?", orderNo ?? "");
  if (!o || o.phone !== phone) throw new AppError("order_not_found", 404, "We could not find this order for that phone number.");
  const events = rows<{ status: string; note: string | null; at: string }>(ctx, "SELECT status, note, at FROM table_order_event WHERE order_id = ? ORDER BY rowid", o.id);
  const last = events[events.length - 1]!;
  const lines = rows<{ name: string; qty_milli: number; unit_price_paise: number; line_total_paise: number }>(ctx, "SELECT name, qty_milli, unit_price_paise, line_total_paise FROM table_order_line WHERE order_id = ? ORDER BY rowid", o.id);
  return { orderNo: o.order_no, table: o.table, status: last.status, reason: last.status === "rejected" || last.status === "cancelled" ? last.note : null, payablePaise: o.payable_paise, placedAt: o.created_at, note: o.note,
    lines: lines.map((l) => ({ name: l.name, qty: l.qty_milli / 1000, unitPaise: l.unit_price_paise, totalPaise: l.line_total_paise })), timeline: events.map((e) => ({ status: e.status, at: e.at })),
    payment: events.some((e) => e.status === "billed") ? "paid" : "pay at the counter or your table" };
}

/** A customer may cancel only before the kitchen has accepted it. After that, ask the staff. */
export function cancelOrder(ctx: Ctx, orderNo: string, rawPhone: string) {
  const v = viewOrder(ctx, orderNo, rawPhone);
  if (v.status !== "placed") throw new AppError("cannot_cancel", 409, "This order has already been taken up. Please ask the staff.");
  const id = one<{ id: string }>(ctx, "SELECT id FROM table_order WHERE order_no = ?", orderNo)!.id;
  ctx.db.transaction(() => {
    ctx.db.prepare("INSERT INTO table_order_event (id, order_id, status, by_user, note, sale_id, at) VALUES (?,?,?,?,?,?,?)").run(newId(), id, "cancelled", null, "Cancelled by the customer", null, ctx.now());
    audit(ctx, { userId: null, action: "table_order.cancel", entityType: "table_order", entityId: id, newValue: { by: "customer" } });
  })();
  return viewOrder(ctx, orderNo, rawPhone);
}

// ---------------------------------------------------------------- staff side: one board for every order
const where = (type: string, table: string | null, partner: string | null) => (type === "dine_in" ? `Table ${table}` : type === "takeaway" ? "Takeaway" : type === "delivery" ? (partner ?? "Delivery") : "Counter");
/** The order's lines with our item for each. A delivery-app item that is not yet matched to one of ours has productId null. */
function orderLines(ctx: Ctx, orderId: string) {
  const partner = one<{ partner_code: string | null }>(ctx, "SELECT partner_code FROM table_order WHERE id = ?", orderId)?.partner_code ?? null;
  return rows<{ product_id: string | null; partner_item_id: string | null; name: string; qty_milli: number; unit_price_paise: number; line_total_paise: number }>(ctx, "SELECT product_id, partner_item_id, name, qty_milli, unit_price_paise, line_total_paise FROM table_order_line WHERE order_id = ? ORDER BY rowid", orderId)
    .map((l) => ({ ...l, productId: l.product_id ?? (partner && l.partner_item_id ? mappedProduct(ctx, partner, l.partner_item_id) : null) }));
}
function needMapped(ctx: Ctx, orderId: string) {
  const bad = orderLines(ctx, orderId).filter((l) => !l.productId);
  if (bad.length) throw new AppError("unmapped_items", 409, `Match ${bad.map((b) => b.name).join(", ")} to your own item${bad.length > 1 ? "s" : ""} first (an owner can do this on the order)`);
}
export function listOrders(ctx: Ctx, actor: AuthUser, includeClosed = false) {
  need(actor, "pos.sell");
  // the board refreshes every few seconds, so it looks only at the last week: an order still open after that is dead, and stays in Past orders
  const since = new Date(Date.parse(ctx.now()) - 7 * 86_400_000).toISOString();
  const all = rows<{ id: string }>(ctx, `SELECT id FROM table_order o ${includeClosed ? "" : `WHERE o.created_at >= ? AND ${OPEN}`} ORDER BY created_at DESC, rowid DESC LIMIT 200`, ...(includeClosed ? [] : [since]));
  return all.map((r) => {
    const o = one<{ id: string; order_no: string; source: string; order_type: string; partner_code: string | null; partner_order_id: string | null; table: string | null; phone: string | null; name: string | null; note: string | null; payable_paise: number; created_at: string; by: string | null }>(ctx,
      "SELECT o.id, o.order_no, o.source, o.order_type, o.partner_code, o.partner_order_id, t.label `table`, o.phone, o.customer_name name, o.note, o.payable_paise, o.created_at, u.full_name by FROM table_order o LEFT JOIN dining_table t ON t.id = o.table_id LEFT JOIN user u ON u.id = o.placed_by WHERE o.id = ?", r.id)!;
    const ev = one<{ status: string; note: string | null; at: string; by: string | null }>(ctx, "SELECT e.status, e.note, e.at, u.full_name by FROM table_order_event e LEFT JOIN user u ON u.id = e.by_user WHERE e.order_id = ? ORDER BY e.rowid DESC LIMIT 1", r.id)!;
    const sale = one<{ bill_no: string }>(ctx, "SELECT s.bill_no FROM table_order_event e JOIN sale s ON s.id = e.sale_id WHERE e.order_id = ? AND e.status = 'billed'", r.id);
    return { id: o.id, orderNo: o.order_no, source: o.source, orderType: o.order_type, table: o.table, where: where(o.order_type, o.table, o.partner_code), partner: o.partner_code, partnerOrderId: o.partner_order_id, told: o.partner_code ? toldAbout(ctx, o.id) : [], takenBy: o.by, phone: o.phone, name: o.name, note: o.note, payablePaise: o.payable_paise, placedAt: o.created_at, status: ev.status, statusNote: ev.note, statusBy: ev.by, statusAt: ev.at, billNo: sale?.bill_no ?? null,
      lines: orderLines(ctx, r.id).map((l) => ({ name: l.name, qty: l.qty_milli / 1000, totalPaise: l.line_total_paise, partnerItemId: l.partner_item_id, matched: l.productId !== null })) };
  });
}

export interface StaffOrder { orderType: "dine_in" | "takeaway" | "counter"; table?: string; phone?: string; name?: string; note?: string; lines: { productId: string; qty: number }[]; clientKey: string }
/** An order the staff take themselves. It goes on the same board as customer orders and follows the same steps; the taker has already accepted it. */
export function placeStaffOrder(ctx: Ctx, actor: AuthUser, o: StaffOrder) {
  need(actor, "pos.sell");
  if (!["dine_in", "takeaway", "counter"].includes(o.orderType)) throw new AppError("bad_order", 400, "Choose dine-in, takeaway or counter");
  if (!/^[A-Za-z0-9-]{8,64}$/.test(o.clientKey ?? "")) throw new AppError("bad_client_key", 400, "Order could not be identified. Reload the page and try again.");
  const again = one<{ id: string; order_no: string; placed_by: string | null }>(ctx, "SELECT id, order_no, placed_by FROM table_order WHERE client_key = ?", o.clientKey);
  if (again) { if (again.placed_by !== actor.id) throw new AppError("bad_client_key", 400, "Reload the page and try again."); return { id: again.id, orderNo: again.order_no, repeated: true }; }
  let tableId: string | null = null, tableLabel: string | null = null;
  if (o.orderType === "dine_in") {
    const t = one<{ id: string; label: string }>(ctx, "SELECT id, label FROM dining_table WHERE active = 1 AND lower(label) = lower(?)", (o.table ?? "").trim());
    if (!t) throw new AppError("bad_table", 400, "Choose the table");
    tableId = t.id; tableLabel = t.label;
  }
  const phone = o.phone?.trim() ? phoneOf(o.phone) : null;
  if (o.lines.length === 0 || o.lines.length > LIMITS.linesPerOrder) throw new AppError("bad_order", 400, `Choose between 1 and ${LIMITS.linesPerOrder} items`);
  const catalog = new Map(posCatalog(ctx).map((p) => [p.id, p]));
  const perishable = new Set(rows<{ id: string }>(ctx, "SELECT id FROM product WHERE perishable = 1").map((p) => p.id));
  const seen = new Set<string>();
  let food = false;
  const lines = o.lines.map((l) => {
    const m = catalog.get(l.productId);
    if (!m) throw new AppError("bad_order", 400, "One of the items cannot be sold right now. Reload the page.");
    if (seen.has(l.productId)) throw new AppError("bad_order", 400, "Each item can appear once; change its quantity instead");
    seen.add(l.productId);
    if (!Number.isInteger(l.qty) || l.qty < 1 || l.qty > LIMITS.qtyPerLine) throw new AppError("bad_qty", 400, `Quantity must be 1 to ${LIMITS.qtyPerLine}`);
    if (Math.floor(m.availableMilli / 1000) < l.qty) throw new AppError("not_available", 409, `Only ${Math.floor(m.availableMilli / 1000)} of ${m.name} left`);
    if (m.line === "prepared" || perishable.has(l.productId)) food = true;
    return { productId: l.productId, name: m.name, qtyMilli: l.qty * 1000, unitPaise: m.pricePaise, totalPaise: m.pricePaise * l.qty };
  });
  if (food) assertFoodSaleAllowed(ctx, getTargets(ctx).find((t) => t.key === "gate_opening")!.value === 1);
  const subtotal = lines.reduce((a, l) => a + l.totalPaise, 0);
  const payable = computeTax(getBillingConfig(ctx), subtotal).payablePaise;
  const id = newId();
  let orderNo = "";
  const prefix = o.orderType === "dine_in" ? tableLabel! : o.orderType === "takeaway" ? "TA" : "CT";
  ctx.db.transaction(() => {
    for (let i = 0; i < 10; i++) { orderNo = `${prefix}-${code()}`; if (!one(ctx, "SELECT 1 x FROM table_order WHERE order_no = ?", orderNo)) break; }
    ctx.db.prepare("INSERT INTO table_order (id, order_no, source, order_type, table_id, phone, customer_name, note, client_key, placed_by, subtotal_paise, payable_paise, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(id, orderNo, "staff", o.orderType, tableId, phone, (o.name ?? "").trim().slice(0, 40) || null, (o.note ?? "").trim().slice(0, LIMITS.noteChars) || null, o.clientKey, actor.id, subtotal, payable, ctx.now());
    for (const l of lines) ctx.db.prepare("INSERT INTO table_order_line (id, order_id, product_id, name, qty_milli, unit_price_paise, line_total_paise) VALUES (?,?,?,?,?,?,?)").run(newId(), id, l.productId, l.name, l.qtyMilli, l.unitPaise, l.totalPaise);
    for (const st of ["placed", "accepted"]) ctx.db.prepare("INSERT INTO table_order_event (id, order_id, status, by_user, note, sale_id, at) VALUES (?,?,?,?,?,?,?)").run(newId(), id, st, actor.id, null, null, ctx.now());
    audit(ctx, { userId: actor.id, action: "order.place_staff", entityType: "table_order", entityId: id, newValue: { orderNo, orderType: o.orderType, table: tableLabel, payablePaise: payable } });
  })();
  return { id, orderNo, repeated: false };
}

// Our own orders go: placed -> billed (paid) -> served. A delivery-app order is paid by the app, so it goes: placed -> accepted -> ready -> served.
const NEXT: Record<string, string[]> = { placed: ["accepted", "rejected"], accepted: ["ready", "rejected"], billed: ["served"] };
const PARTNER_NEXT: Record<string, string[]> = { placed: ["accepted", "rejected"], accepted: ["ready", "rejected"], ready: ["served"] };
export function setOrderStatus(ctx: Ctx, actor: AuthUser, orderId: string, status: string, note?: string) {
  need(actor, "pos.sell");
  const o = one<{ id: string; partner_code: string | null }>(ctx, "SELECT id, partner_code FROM table_order WHERE id = ?", orderId);
  if (!o) throw new AppError("not_found", 404, "Order not found");
  const cur = statusOf(ctx, orderId);
  if (status === "served" && !o.partner_code && !has(ctx, orderId, "billed")) throw new AppError("not_paid", 409, "Take the payment first, then mark it served");
  if (!((o.partner_code ? PARTNER_NEXT : NEXT)[cur] ?? []).includes(status)) throw new AppError("bad_transition", 409, `An order that is ${cur} cannot become ${status}`);
  if (status === "rejected" && !note?.trim()) throw new AppError("reason_required", 400, "Tell the customer why (for example: sold out)");
  if (status === "accepted") needMapped(ctx, orderId);
  const ids = orderLines(ctx, orderId).map((l) => l.productId!).filter(Boolean);
  if (status === "accepted" && ids.length && one(ctx, `SELECT 1 x FROM product p WHERE p.id IN (${ids.map(() => "?").join(",")}) AND (p.product_line = 'prepared' OR p.perishable = 1)`, ...ids))
    assertFoodSaleAllowed(ctx, getTargets(ctx).find((t) => t.key === "gate_opening")!.value === 1); // a stopped kitchen cannot accept food orders
  ctx.db.transaction(() => {
    ctx.db.prepare("INSERT INTO table_order_event (id, order_id, status, by_user, note, sale_id, at) VALUES (?,?,?,?,?,?,?)").run(newId(), orderId, status, actor.id, note?.trim() || null, null, ctx.now());
    if (status === "accepted" || status === "rejected" || status === "ready") enqueue(ctx, orderId, status, note);
    audit(ctx, { userId: actor.id, action: `table_order.${status}`, entityType: "table_order", entityId: orderId, newValue: { status, note: note ?? null } });
  })();
}

/** Payment is taken here, at the counter or table, as an ordinary POS sale by the person signed in. The server prices it again and refuses if the customer was shown a different total. */
export function billOrder(ctx: Ctx, actor: AuthUser, orderId: string, payments: { method: PayMethod; amountPaise: number; reference?: string }[]) {
  need(actor, "pos.sell");
  const o = one<{ id: string; order_no: string; payable_paise: number }>(ctx, "SELECT id, order_no, payable_paise FROM table_order WHERE id = ?", orderId);
  if (!o) throw new AppError("not_found", 404, "Order not found");
  const cur = statusOf(ctx, orderId);
  if (has(ctx, orderId, "billed")) throw new AppError("already_billed", 409, "This order is already billed");
  const pr = one<{ partner_code: string | null; partner_order_id: string | null }>(ctx, "SELECT partner_code, partner_order_id FROM table_order WHERE id = ?", orderId)!;
  // our own order can be paid for as soon as it is placed; a delivery-app order must be accepted first
  if (!(pr.partner_code ? ["accepted", "ready", "served"] : ["placed", "accepted", "ready", "served"]).includes(cur)) throw new AppError("bad_transition", 409, `An order that is ${cur} cannot be billed${cur === "placed" ? ". Accept it first." : ""}`);
  needMapped(ctx, orderId);
  const lines = orderLines(ctx, orderId).map((l) => ({ product_id: l.productId!, qty_milli: l.qty_milli }));
  // a delivery-app order is paid to the shop by the partner for the full amount, so there is nothing for the cashier to take
  if (pr.partner_code) payments = [{ method: "partner", amountPaise: o.payable_paise, reference: `${pr.partner_code}-${pr.partner_order_id}` }];
  let sale!: { id: string; billNo: string };
  ctx.db.transaction(() => {
    sale = createSale(ctx, actor, { lines: lines.map((l) => ({ productId: l.product_id, qtyMilli: l.qty_milli })), payments, clientSaleId: `table-${o.order_no}`, expectedPayablePaise: o.payable_paise });
    ctx.db.prepare("INSERT INTO table_order_event (id, order_id, status, by_user, note, sale_id, at) VALUES (?,?,?,?,?,?,?)").run(newId(), orderId, "billed", actor.id, null, sale.id, ctx.now());
    audit(ctx, { userId: actor.id, action: "table_order.billed", entityType: "table_order", entityId: orderId, newValue: { billNo: sale.billNo } });
  })();
  return { saleId: sale.id, billNo: sale.billNo };
}

/** Bills rung up on the POS today. They are already paid, so they appear on the Orders list as read-only rows labelled POS. Bills made from a table or delivery order are left out (they already show as orders). */
export function listPosBills(ctx: Ctx, actor: AuthUser) {
  need(actor, "pos.sell");
  const day = businessDay(ctx.now());
  return rows<{ id: string; bill_no: string; total_paise: number; sold_at: string; by: string | null; service: string | null; table_label: string | null }>(ctx,
    "SELECT s.id, s.bill_no, s.total_paise, s.sold_at, u.full_name by, v.service, v.table_label FROM sale s LEFT JOIN user u ON u.id = s.sold_by LEFT JOIN sale_service v ON v.sale_id = s.id WHERE s.business_day = ? AND s.id NOT IN (SELECT sale_id FROM table_order_event WHERE sale_id IS NOT NULL) ORDER BY s.rowid DESC LIMIT 50", day)
    .map((b) => ({
      id: b.id, billNo: b.bill_no, totalPaise: b.total_paise, soldAt: b.sold_at, soldBy: b.by, service: b.service, table: b.table_label,
      lines: rows<{ name: string; qty_milli: number; line_total_paise: number; note: string | null }>(ctx, "SELECT p.name, l.qty_milli, l.line_total_paise, n.note FROM sale_line l JOIN product p ON p.id = l.product_id LEFT JOIN sale_line_note n ON n.sale_line_id = l.id WHERE l.sale_id = ?", b.id).map((l) => ({ name: l.name, qty: l.qty_milli / 1000, totalPaise: l.line_total_paise, note: l.note })),
    }));
}
