import { getTargets } from "./advisor.js";
import { assertFoodSaleAllowed } from "./compliance.js";
import { openSessionFor } from "./possession.js";
import { getApproval } from "./approvals.js";
import { audit } from "./audit.js";
import type { AuthUser } from "./auth.js";
import { computeTax, getBillingConfig } from "./billing.js";
import { currentPrice } from "./catalog.js";
import { AppError, type Ctx, businessDay, newId } from "./core.js";
import { todaysOpenShiftId } from "./cash.js";
import { issueStock, prorate } from "./inventory.js";

/** "partner" is only used internally for a delivery-app order, which the partner pays to the shop; the till and the public routes never offer it. */
export type PayMethod = "cash" | "upi" | "card" | "partner";

export interface NewSale {
  lines: { productId: string; qtyMilli: number; note?: string }[];
  /** Any discount needs an approved `discount` request raised by this seller for exactly this amount. */
  discountPaise?: number;
  discountApprovalId?: string;
  payments: { method: PayMethod; amountPaise: number; reference?: string }[];
  /** Offline sales only: the id the till made, the time it was rung, and the total the customer was told. The server still prices the bill itself. */
  clientSaleId?: string;
  /** How the order was served: dine-in needs the table, takeaway needs none. Shown as the label on the Orders list. */
  service?: "dine_in" | "takeaway";
  tableLabel?: string;
  /** True when the sale was rung offline and sent later. */
  offline?: boolean;
  clientAt?: string;
  expectedPayablePaise?: number;
}

export interface SaleResult {
  id: string;
  billNo: string;
  subtotalPaise: number;
  discountPaise: number;
  totalPaise: number;
  /** GST on the bill (included in the total when inclusive, added on top when exclusive). */
  taxPaise: number;
  /** What the customer actually pays. */
  payablePaise: number;
  cogsPaise: number;
}

const need = (u: AuthUser, p: string) => {
  if (!u.permissions.has(p)) throw new AppError("forbidden", 403, "You do not have permission for this");
};

/**
 * One atomic sale: price lookup, discount check, stock deduction (packaged: the item; prepared: its recipe
 * ingredients), bill, lines, payments, audit entry. If ANY step fails nothing is saved (FR-SAL-*).
 * Prices always come from the price list, never from the client.
 */
/** The bill already made for a till-made sale id by this person, if any. Lets a retry after a lost reply return the same bill. */
export function existingByClientId(ctx: Ctx, userId: string, clientSaleId: string): SaleResult | null {
  const r = ctx.db.prepare("SELECT id, bill_no, subtotal_paise, discount_paise, total_paise, tax_paise, tax_mode FROM sale WHERE client_sale_id = ? AND sold_by = ?").get(clientSaleId, userId) as
    { id: string; bill_no: string; subtotal_paise: number; discount_paise: number; total_paise: number; tax_paise: number; tax_mode: string } | undefined;
  if (!r) return null;
  return { id: r.id, billNo: r.bill_no, subtotalPaise: r.subtotal_paise, discountPaise: r.discount_paise, totalPaise: r.total_paise, taxPaise: r.tax_paise, payablePaise: r.tax_mode === "exclusive" ? r.total_paise + r.tax_paise : r.total_paise, cogsPaise: 0 };
}

export function createSale(ctx: Ctx, actor: AuthUser, s: NewSale): SaleResult {
  need(actor, "pos.sell");
  if (s.service === "dine_in" && !s.tableLabel?.trim()) throw new AppError("bad_sale", 400, "Enter the table for a dine-in order");
  if (s.service && !["dine_in", "takeaway"].includes(s.service)) throw new AppError("bad_sale", 400, "Choose dine-in or takeaway");
  if ((s.tableLabel ?? "").trim().length > 20) throw new AppError("bad_sale", 400, "Table name is too long");
  const posSessionId = openSessionFor(ctx, actor.id);
  if (!posSessionId) throw new AppError("pos_not_signed_in", 409, "Sign in to the POS before taking orders, so the bill is tied to you");
  if (s.lines.length === 0) throw new AppError("bad_sale", 400, "A sale needs at least one item");
  if (s.payments.length === 0) throw new AppError("bad_sale", 400, "A sale needs at least one payment");
  const seen = new Set<string>();
  for (const l of s.lines) {
    if (!Number.isInteger(l.qtyMilli) || l.qtyMilli <= 0) throw new AppError("bad_qty", 400, "Quantity must be a positive integer (milli-units)");
    if (seen.has(l.productId)) throw new AppError("bad_sale", 400, "Duplicate product in sale; combine the quantities");
    seen.add(l.productId);
    if (l.note !== undefined && l.note.trim().length > 80) throw new AppError("bad_sale", 400, "A note on an item can be at most 80 characters");
  }
  const discount = s.discountPaise ?? 0;
  if (!Number.isInteger(discount) || discount < 0) throw new AppError("bad_discount", 400, "Discount must be integer paise >= 0");

  const id = newId();
  let result: SaleResult | undefined;
  try {
    ctx.db.transaction(() => {
      // 1. price every line from the price list
      const priced = s.lines.map((l) => {
        const p = ctx.db.prepare("SELECT id, name, product_line, base_uom, active, tax_rate_bp, sale_unit_milli, perishable FROM product WHERE id = ?").get(l.productId) as
          | { id: string; name: string; product_line: string; base_uom: string; active: number; tax_rate_bp: number; sale_unit_milli: number; perishable: number } | undefined;
        if (!p || p.active !== 1) throw new AppError("bad_sale", 400, `Unknown or inactive product ${l.productId}`);
        // server-side safety gate: prepared and perishable food cannot be sold while a critical safety issue is open
        if (p.product_line === "prepared" || p.perishable === 1) assertFoodSaleAllowed(ctx, getTargets(ctx).find((t) => t.key === "gate_opening")!.value === 1);
        if (p.product_line === "input") throw new AppError("not_sellable", 400, `${p.name} is an ingredient and cannot be sold`);
        if (p.base_uom === "pcs" && l.qtyMilli % 1000 !== 0) throw new AppError("bad_qty", 400, `${p.name} is sold in whole pieces`);
        const price = currentPrice(ctx, l.productId);
        if (price === null) throw new AppError("no_price", 409, `${p.name} has no selling price set`);
        // stock falls by orders x the sale unit (4 pcs per order for "4 nuggets for Rs 50")
        return { ...l, p, price, total: prorate(price, l.qtyMilli, 1000), stockQty: prorate(l.qtyMilli, p.sale_unit_milli, 1000) };
      });
      const subtotal = priced.reduce((a, l) => a + l.total, 0);
      if (discount > subtotal) throw new AppError("bad_discount", 400, "Discount cannot exceed the bill");

      // 2. discount control: approved by someone else, for this amount, this seller, used once
      if (discount > 0) {
        if (!s.discountApprovalId) throw new AppError("approval_required", 403, "A discount needs an approved discount request");
        const a = getApproval(ctx, s.discountApprovalId);
        if (a.actionType !== "discount" || a.amountPaise !== discount || a.requestedBy !== actor.id) {
          throw new AppError("approval_mismatch", 403, "Approval does not match this seller and discount amount");
        }
        if (a.status !== "approved") throw new AppError("approval_required", 403, `Discount approval is ${a.status}`);
      } else if (s.discountApprovalId) {
        throw new AppError("bad_discount", 400, "An approval was supplied but there is no discount");
      }

      const gst = getBillingConfig(ctx);
      const { taxPaise, payablePaise } = computeTax(gst, subtotal - discount);

      if (s.expectedPayablePaise !== undefined && s.expectedPayablePaise !== payablePaise)
        throw new AppError("price_changed", 409, `The customer was told ${s.expectedPayablePaise} paise but the current prices make it ${payablePaise} paise`);
      // 3. payments must add up exactly
      const paid = s.payments.reduce((a, p) => a + p.amountPaise, 0);
      for (const p of s.payments) {
        if (!Number.isInteger(p.amountPaise) || p.amountPaise <= 0) throw new AppError("bad_payment", 400, "Payment amounts must be positive integer paise");
        if (p.method !== "cash" && !p.reference?.trim()) throw new AppError("reference_required", 400, `${p.method.toUpperCase()} payments need a transaction reference`);
      }
      if (paid !== payablePaise) {
        throw new AppError("payment_mismatch", 409, `Payments (${paid}) must equal the bill total (${payablePaise}) in paise`);
      }

      // cash needs a till: the open shift (the drawer the cash goes into)
      const shiftId = todaysOpenShiftId(ctx);
      if (!shiftId && s.payments.some((p) => p.method === "cash")) throw new AppError("shift_required", 409, "Open a shift before taking cash");

      // 4. bill + lines + stock, so every ledger row can reference its sale line
      const n = (ctx.db.prepare("SELECT COUNT(*) c FROM sale").get() as { c: number }).c + 1;
      const billNo = `BILL-${String(n).padStart(6, "0")}`;
      ctx.db
        .prepare("INSERT INTO sale (id, bill_no, business_day, subtotal_paise, discount_paise, total_paise, discount_approval_id, sold_by, sold_at, shift_id, tax_mode, tax_rate_bp, tax_paise, pos_session_id, client_sale_id, offline, client_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
        .run(id, billNo, businessDay(ctx.now()), subtotal, discount, subtotal - discount, s.discountApprovalId ?? null, actor.id, ctx.now(), shiftId, gst.gstMode, gst.gstRateBp, taxPaise, posSessionId, s.clientSaleId ?? null, s.offline ? 1 : 0, s.clientAt ?? null);
      if (s.service) ctx.db.prepare("INSERT INTO sale_service (sale_id, service, table_label) VALUES (?, ?, ?)").run(id, s.service, s.service === "dine_in" ? s.tableLabel!.trim() : null);
      let cogsTotal = 0;
      for (const l of priced) {
        const lineId = newId();
        let recipeVersionId: string | null = null;
        const consumptions: { productId: string; qty: number; movement: "sale_out" | "recipe_consumption" }[] = [];
        if (l.p.product_line === "packaged") {
          consumptions.push({ productId: l.productId, qty: l.stockQty, movement: "sale_out" });
        } else {
          const rv = ctx.db
            .prepare("SELECT rv.id, rv.yield_qty_milli y FROM recipe_version rv JOIN recipe r ON r.id = rv.recipe_id WHERE r.product_id = ? ORDER BY rv.version DESC LIMIT 1")
            .get(l.productId) as { id: string; y: number } | undefined;
          if (!rv) throw new AppError("no_recipe", 409, `${l.p.name} has no recipe, so its ingredients cannot be deducted`);
          recipeVersionId = rv.id;
          const rl = ctx.db.prepare("SELECT input_product_id i, qty_milli q FROM recipe_line WHERE version_id = ?").all(rv.id) as { i: string; q: number }[];
          for (const r of rl) {
            const qty = prorate(r.q, l.stockQty, rv.y);
            if (qty > 0) consumptions.push({ productId: r.i, qty, movement: "recipe_consumption" });
          }
        }
        // the line row comes first: every ledger row references it
        ctx.db
          .prepare("INSERT INTO sale_line (id, sale_id, product_id, qty_milli, unit_price_paise, line_total_paise, tax_rate_bp, recipe_version_id, unit_milli) VALUES (?,?,?,?,?,?,?,?,?)")
          .run(lineId, id, l.productId, l.qtyMilli, l.price, l.total, l.p.tax_rate_bp, recipeVersionId, l.p.sale_unit_milli);
        if (l.note?.trim()) ctx.db.prepare("INSERT INTO sale_line_note (sale_line_id, note) VALUES (?, ?)").run(lineId, l.note.trim());
        for (const c of consumptions) {
          cogsTotal += issueStock(ctx, { productId: c.productId, qtyMilli: c.qty, movementType: c.movement, refType: "sale_line", refId: lineId, userId: actor.id })
            .reduce((a, x) => a + x.costPaise, 0);
        }
      }
      for (const p of s.payments) {
        ctx.db.prepare("INSERT INTO sale_payment (id, sale_id, method, amount_paise, reference) VALUES (?,?,?,?,?)").run(newId(), id, p.method, p.amountPaise, p.reference?.trim() ?? null);
      }
      audit(ctx, { userId: actor.id, action: "sale.create", entityType: "sale", entityId: id, newValue: { billNo, subtotal, discount, total: subtotal - discount, lines: priced.map((l) => ({ productId: l.productId, qtyMilli: l.qtyMilli, unitPricePaise: l.price })), payments: s.payments }, approvalId: s.discountApprovalId ?? null, relatedTxnId: id });
      result = { id, billNo, subtotalPaise: subtotal, discountPaise: discount, totalPaise: subtotal - discount, taxPaise, payablePaise, cogsPaise: cogsTotal };
    })();
  } catch (e) {
    if (e instanceof Error && /UNIQUE constraint failed: sale\.discount_approval_id/.test(e.message)) throw new AppError("approval_used", 409, "This discount approval has already been used");
    throw e;
  }
  return result!;
}

/**
 * Cancel a sale. Needs an approved sale_cancel request for this exact sale (approver != requester, enforced by the
 * approval engine and by a DB trigger). The sale and its history stay; stock is NOT restored automatically because
 * prepared food cannot be un-cooked: any item that really goes back on the shelf is put back through a counted,
 * approved adjustment (decision pending, see OPEN_QUESTIONS Q-22).
 */
export function voidSale(ctx: Ctx, actor: AuthUser, saleId: string, approvalId: string, reason: string): { saleId: string; status: "voided" } {
  if (!actor.permissions.has("pos.sell") && !actor.permissions.has("sale.cancel.approve")) throw new AppError("forbidden", 403, "You do not have permission for this");
  if (!reason.trim()) throw new AppError("reason_required", 400, "A reason is required");
  const sale = ctx.db.prepare("SELECT id, total_paise FROM sale WHERE id = ?").get(saleId) as { id: string; total_paise: number } | undefined;
  if (!sale) throw new AppError("not_found", 404, "Sale not found");
  if (ctx.db.prepare("SELECT 1 x FROM sale_void WHERE sale_id = ?").get(saleId)) throw new AppError("already_voided", 409, "This sale is already cancelled");
  const a = getApproval(ctx, approvalId);
  if (!["sale_cancel", "refund"].includes(a.actionType) || a.subjectRef !== saleId) throw new AppError("approval_mismatch", 403, "Approval does not match this sale");
  if (a.status !== "approved") throw new AppError("approval_required", 403, `Cancellation approval is ${a.status}`);
  try {
    ctx.db.transaction(() => {
      ctx.db.prepare("INSERT INTO sale_void (id, sale_id, approval_id, reason, voided_by, voided_at) VALUES (?,?,?,?,?,?)").run(newId(), saleId, approvalId, reason.trim(), actor.id, ctx.now());
      audit(ctx, { userId: actor.id, action: "sale.void", entityType: "sale", entityId: saleId, newValue: { totalPaise: sale.total_paise }, reason, approvalId, relatedTxnId: saleId });
    })();
  } catch (e) {
    if (e instanceof Error && /UNIQUE constraint failed: sale_void\.approval_id/.test(e.message)) throw new AppError("approval_used", 409, "This approval has already been used");
    throw e;
  }
  return { saleId, status: "voided" };
}

export function getSale(ctx: Ctx, saleId: string) {
  const s = ctx.db.prepare("SELECT * FROM v_sale_status WHERE id = ?").get(saleId) as Record<string, unknown> | undefined;
  if (!s) throw new AppError("not_found", 404, "Sale not found");
  const cogs = (ctx.db.prepare("SELECT cogs_paise c FROM v_sale_cogs WHERE sale_id = ?").get(saleId) as { c: number } | undefined)?.c ?? 0;
  return {
    ...s, cogsPaise: cogs,
    lines: ctx.db.prepare("SELECT l.product_id, p.name, l.qty_milli, l.unit_price_paise, l.line_total_paise, l.recipe_version_id FROM sale_line l JOIN product p ON p.id = l.product_id WHERE l.sale_id = ?").all(saleId),
    payments: ctx.db.prepare("SELECT method, amount_paise, reference FROM sale_payment WHERE sale_id = ?").all(saleId),
  };
}

export interface DailySales {
  date: string; billCount: number; grossPaise: number; discountPaise: number; netPaise: number; taxPaise: number; cogsPaise: number; marginPaise: number;
  byMethod: Record<string, number>; voidedCount: number; voidedPaise: number;
  bySeller: { seller: string; bills: number; netPaise: number; discountPaise: number }[];
}

/** Sales for one business day. Cancelled bills are listed separately and never counted as revenue. */
export function dailySales(ctx: Ctx, date: string): DailySales {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new AppError("bad_date", 400, "date must be YYYY-MM-DD");
  const ok = ctx.db
    .prepare("SELECT COUNT(*) n, COALESCE(SUM(subtotal_paise),0) g, COALESCE(SUM(discount_paise),0) d, COALESCE(SUM(total_paise),0) t, COALESCE(SUM(tax_paise),0) x FROM v_sale_status WHERE business_day = ? AND status = 'completed'")
    .get(date) as { n: number; g: number; d: number; t: number; x: number };
  // stock consumed by every sale, cancelled ones included (the food was made), is a real cost
  const cogs = (ctx.db.prepare("SELECT COALESCE(SUM(c.cogs_paise),0) c FROM v_sale_cogs c JOIN sale s ON s.id = c.sale_id WHERE s.business_day = ?").get(date) as { c: number }).c;
  const voided = ctx.db.prepare("SELECT COUNT(*) n, COALESCE(SUM(total_paise),0) t FROM v_sale_status WHERE business_day = ? AND status = 'voided'").get(date) as { n: number; t: number };
  const byMethod: Record<string, number> = {};
  for (const r of ctx.db
    .prepare("SELECT p.method m, SUM(p.amount_paise) t FROM sale_payment p JOIN v_sale_status s ON s.id = p.sale_id WHERE s.business_day = ? AND s.status = 'completed' GROUP BY p.method")
    .all(date) as { m: string; t: number }[]) byMethod[r.m] = r.t;
  const bySeller = (ctx.db
    .prepare("SELECT u.full_name seller, COUNT(*) bills, SUM(s.total_paise) net, SUM(s.discount_paise) disc FROM v_sale_status s JOIN user u ON u.id = s.sold_by WHERE s.business_day = ? AND s.status = 'completed' GROUP BY s.sold_by ORDER BY net DESC")
    .all(date) as { seller: string; bills: number; net: number; disc: number }[]).map((r) => ({ seller: r.seller, bills: r.bills, netPaise: r.net, discountPaise: r.disc }));
  return { date, billCount: ok.n, grossPaise: ok.g, discountPaise: ok.d, netPaise: ok.t, taxPaise: ok.x, cogsPaise: cogs, marginPaise: ok.t - cogs, byMethod, voidedCount: voided.n, voidedPaise: voided.t, bySeller };
}

export interface BillRow { id: string; billNo: string; soldAt: string; seller: string; totalPaise: number; payablePaise: number; status: string; prints: number }

/** Bills for one business day, newest first, for finding one to reprint. */
export function listBills(ctx: Ctx, day: string): BillRow[] {
  return (ctx.db.prepare(
    `SELECT s.id, s.bill_no billNo, s.sold_at soldAt, u.full_name seller, s.total_paise totalPaise,
            CASE WHEN s.tax_mode = 'exclusive' THEN s.total_paise + s.tax_paise ELSE s.total_paise END payablePaise, s.status,
            (SELECT COUNT(*) FROM bill_print p WHERE p.sale_id = s.id) prints
     FROM v_sale_status s JOIN user u ON u.id = s.sold_by WHERE s.business_day = ? ORDER BY s.sold_at DESC`).all(day)) as BillRow[];
}

/** Record one print of a bill and return what to print. Copy 0 is the original; every later print is a numbered duplicate. */
export function recordBillPrint(ctx: Ctx, actor: AuthUser, saleId: string) {
  need(actor, "pos.sell");
  const sale = getSale(ctx, saleId) as Record<string, unknown> & { lines: { name: string; qty_milli: number; unit_price_paise: number; line_total_paise: number }[]; payments: { method: string; amount_paise: number; reference: string | null }[] };
  const seller = (ctx.db.prepare("SELECT full_name n FROM user WHERE id = ?").get(sale.sold_by as string) as { n: string }).n;
  let copyNo = 0;
  ctx.db.transaction(() => {
    copyNo = (ctx.db.prepare("SELECT COUNT(*) c FROM bill_print WHERE sale_id = ?").get(saleId) as { c: number }).c;
    ctx.db.prepare("INSERT INTO bill_print (id, sale_id, copy_no, printed_by, printed_at) VALUES (?,?,?,?,?)").run(newId(), saleId, copyNo, actor.id, ctx.now());
    audit(ctx, { userId: actor.id, action: copyNo === 0 ? "sale.print" : "sale.reprint", entityType: "sale", entityId: saleId, newValue: { billNo: sale.bill_no, copyNo }, relatedTxnId: saleId });
  })();
  const tax = (sale.tax_paise as number) ?? 0;
  const mode = sale.tax_mode as "none" | "inclusive" | "exclusive";
  return {
    saleId, copyNo, billNo: sale.bill_no as string, soldAt: sale.sold_at as string, seller, status: sale.status as string,
    lines: sale.lines.map((l) => ({ name: l.name, qty: l.qty_milli / 1000, unitPaise: l.unit_price_paise, totalPaise: l.line_total_paise })),
    subtotalPaise: sale.subtotal_paise as number, discountPaise: sale.discount_paise as number, taxPaise: tax, gstMode: mode, gstRateBp: sale.tax_rate_bp as number,
    payablePaise: mode === "exclusive" ? (sale.total_paise as number) + tax : (sale.total_paise as number),
    payments: sale.payments.map((p) => ({ method: p.method, amountPaise: p.amount_paise, reference: p.reference ?? undefined })),
  };
}
