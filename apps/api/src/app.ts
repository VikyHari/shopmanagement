import { setupStatus } from "./setup.js";
import cookie from "@fastify/cookie";
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import { z } from "zod";
import { decideApproval, getApproval, requestApproval } from "./approvals.js";
import { audit, verifyChain } from "./audit.js";
import { type AuthUser, authenticate, createUser, deactivateUser, login, logout } from "./auth.js";
import { AppError, type Ctx, businessDay, businessDayRange, defaultNow, newId } from "./core.js";
import type { Db } from "./db.js";
import { createProduct, updateProduct, createRecipeVersion, currentPrice, getProduct, recipeCost, setPrice } from "./catalog.js";
import { withIdempotency } from "./idempotency.js";
import { stockAlerts } from "./inventory.js";
import { createOutwardDoc, getOutwardDoc, issueOutwardDoc, outwardWithoutSale } from "./outward.js";
import { billingHistory, getBillingConfig, setBillingConfig } from "./billing.js";
import { analysis } from "./analysis.js";
import { moveReserve, partnerStatement, recordCapitalEntry } from "./partnercapital.js";
import { paySupplier, supplierBalances, listSupplierPayments } from "./supplierpay.js";
import { cashCloseReport, closeShift, openShift, openShiftId, recordCashMovement, recordExpense, shiftSummary, verifyShift } from "./cash.js";
import { canAny, userActivity, userAuditTrail, itemSales, stockLedgerReport, expenseReport, wastageAndFreeIssues, discountsAndCancellations, listGrns, listPurchaseOrders, listSuppliers, purchaseOrderDetail, purchaseRegister, stockValuation } from "./reports.js";
import { inventoryScore } from "./score.js";
import { dashboard, listApprovals, ordersNow, posCatalog, shortages } from "./views.js";
import { dayStatus } from "./day.js";
import { importUpiSettlement, upiReconciliation } from "./upi.js";
import { createSale, dailySales, getSale, listBills, recordBillPrint, voidSale } from "./sales.js";
import { costWatch, expenseClasses, getTargets, pricingAdvice, scorecard, setExpenseClass, setTarget, stockPlanning } from "./advisor.js";
import { pendingDispositions, recordDisposition } from "./voiddisposition.js";
import { listConflicts, resolveConflict, syncOfflineSale } from "./offline.js";
import { existingByClientId } from "./sales.js";
import { exportCsv } from "./exports.js";
import { recordReview, reviewPack, reviewPlan } from "./reviews.js";
import { addPartner, configurePartner, listPartners, mapItem, partnerEvent, receiveOrder, sendPending, type Sender, verifySignature } from "./delivery.js";
import { changeStamps, guestHome, guestSettings, joinRewards, leaveFeedback, setGuestSettings, stampCard } from "./guest.js";
import { assertOnCafeWifi, onCafeNetwork, publicWifi, registerCafeNetwork, setWifiCheck, setWifiDetails, wifiStatus } from "./cafewifi.js";
import { drawerDetail, orderHistory, purchaseDocument } from "./history.js";
import { LIMITS, listPosBills, rotateShopQr, setShopQrActive, shopQr, addTable, billOrder, cancelOrder, placeStaffOrder, listOrders, listTables, makeLimiter, placeOrder, publicMenu, rotateTable, setOrderStatus, setTableActive, viewOrder } from "./tableorders.js";
import { alerts } from "./alerts.js";
import { heldStock, places, quarantineBatch, recall, releaseBatch, setPlace } from "./quarantine.js";
import { addLicence, checklistDefs, complianceToday, licences, logTemperature, safetyStatus, setChecklistDef, tickChecklist } from "./compliance.js";
import { CHECKLISTS, PLAYBOOK, PLAYBOOK_NOTE } from "./playbook.js";
import { currentPosSession, endPosSession, posSessionReport, startPosSession } from "./possession.js";
import { applyVarianceAdjustment, listVariances, progressVariance, recordCount, requestVarianceAdjustment, startCount } from "./stockcount.js";
import {
  approvePurchaseOrder, createPurchaseOrder, createSupplier, poProgress, poStatus, receiveGoods, recordSupplierInvoice,
} from "./purchasing.js";

declare module "fastify" {
  interface FastifyRequest {
    user?: AuthUser;
  }
}

const COOKIE = "sid";
const PUBLIC_ROUTES = new Set(["/health", "/auth/login"]);

export function buildApp(db: Db, opts: { now?: () => string; production?: boolean; deliverySend?: Sender } = {}): FastifyInstance {
  const ctx: Ctx = { db, now: opts.now ?? defaultNow };
  // behind the Caddy proxy every request comes from 127.0.0.1; TRUST_PROXY=1 makes req.ip the real visitor so rate limits stay per person
  const app = Fastify({ logger: false, trustProxy: process.env.TRUST_PROXY === "1" });
  void app.register(cookie);

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof AppError) return reply.status(err.status).send({ code: err.code, message: err.message });
    if (err instanceof z.ZodError) return reply.status(400).send({ code: "validation", message: err.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") });
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status < 500) return reply.status(status).send({ code: "bad_request", message: String((err as Error).message) });
    app.log.error(err);
    return reply.status(500).send({ code: "internal", message: "Internal error" });
  });

  // authentication + CSRF guard for every route except the public ones
  app.addHook("onRequest", async (req) => {
    const path = req.url.split("?")[0] ?? "";
    // a delivery partner's server is checked by its signature, not by a browser cookie, so it cannot send the browser header
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && req.headers["x-requested-with"] !== "cipl" && !path.startsWith("/public/delivery/")) {
      throw new AppError("csrf", 403, "Missing X-Requested-With header");
    }
    if (PUBLIC_ROUTES.has(path) || path.startsWith("/public/")) return; // /public/* is the customer's table QR page: no sign-in, narrow routes, rate limited
    const user = authenticate(ctx, req.cookies[COOKIE]);
    if (!user) throw new AppError("unauthenticated", 401, "Sign in required");
    req.user = user;
  });

  const need = (perm: string) => async (req: FastifyRequest) => {
    if (!req.user?.permissions.has(perm)) throw new AppError("forbidden", 403, "You do not have permission for this");
  };
  const me = (req: FastifyRequest): AuthUser => {
    if (!req.user) throw new AppError("unauthenticated", 401, "Sign in required");
    return req.user;
  };
  const idemKey = (req: FastifyRequest) => req.headers["idempotency-key"] as string | undefined;

  app.get("/health", async () => ({ ok: true }));

  app.post("/auth/login", async (req, reply) => {
    const body = z.object({ username: z.string().min(1), password: z.string().min(1) }).parse(req.body);
    const r = await login(ctx, body.username, body.password, { ip: req.ip, userAgent: req.headers["user-agent"] });
    reply.setCookie(COOKIE, r.token, {
      httpOnly: true, sameSite: "strict", secure: opts.production ?? false, path: "/", expires: new Date(r.expiresAt),
    });
    return { ok: true, expiresAt: r.expiresAt };
  });

  app.post("/auth/logout", async (req, reply) => {
    logout(ctx, me(req));
    reply.clearCookie(COOKIE, { path: "/" });
    return { ok: true };
  });

  app.get("/me", async (req) => {
    const u = me(req);
    return { id: u.id, username: u.username, fullName: u.fullName, roles: u.roles, permissions: [...u.permissions].sort() };
  });

  // the shared super admin login says which owner is using it; asked at every sign-in and kept for the day
  const ownerNames = () => [...new Set([
    ...(db.prepare("SELECT name n FROM owner_name WHERE active = 1").all() as { n: string }[]).map((r) => r.n),
    ...(db.prepare("SELECT DISTINCT u.full_name n FROM user u JOIN user_role r ON r.user_id = u.id WHERE r.role_code = 'owner' AND u.active = 1").all() as { n: string }[]).map((r) => r.n),
  ])].sort((a, b) => a.localeCompare(b));
  const needSuper = (req: Parameters<typeof me>[0]) => { if (!me(req).roles.includes("super_admin")) throw new AppError("forbidden", 403, "Only the super admin login is asked this"); };
  app.get("/acting/choices", async (req) => { needSuper(req); return { names: ownerNames() }; });
  app.post("/acting", async (req) => {
    needSuper(req);
    const { name } = z.object({ name: z.string() }).parse(req.body);
    if (!ownerNames().includes(name)) throw new AppError("invalid_name", 400, "Choose one of the owners from the list");
    const u = me(req);
    db.transaction(() => {
      db.prepare("INSERT INTO in_charge (id, business_day, user_id, acting_name, at) VALUES (?,?,?,?,?)").run(newId(), businessDay(ctx.now()), u.id, name, ctx.now());
      audit(ctx, { userId: u.id, action: "super_admin.acting_as", entityType: "user", entityId: u.id, newValue: { name } });
    })();
    return { ok: true, name };
  });

  app.get("/owner-names", { preHandler: need("user.manage") }, async () =>
    (db.prepare("SELECT id, name, active FROM owner_name ORDER BY name").all() as { id: string; name: string; active: number }[]).map((r) => ({ id: r.id, name: r.name, active: r.active === 1 })));
  app.post("/owner-names", { preHandler: need("user.manage") }, async (req, reply) => {
    const { name } = z.object({ name: z.string().trim().min(1).max(80) }).parse(req.body);
    const u = me(req);
    try {
      db.transaction(() => {
        db.prepare("INSERT INTO owner_name (id, name, created_at) VALUES (?,?,?)").run(newId(), name, ctx.now());
        audit(ctx, { userId: u.id, action: "owner_name.add", entityType: "owner_name", entityId: name, newValue: { name } });
      })();
    } catch (e) { if (e instanceof Error && /UNIQUE/.test(e.message)) throw new AppError("name_taken", 409, "That name is already on the list"); throw e; }
    return reply.status(201).send({ ok: true });
  });
  app.post("/owner-names/:id/off", { preHandler: need("user.manage") }, async (req) => {
    const { id } = z.object({ id: z.string() }).parse(req.params);
    db.transaction(() => {
      db.prepare("UPDATE owner_name SET active = 0 WHERE id = ?").run(id);
      audit(ctx, { userId: me(req).id, action: "owner_name.off", entityType: "owner_name", entityId: id });
    })();
    return { ok: true };
  });

  app.get("/users", { preHandler: need("user.manage") }, async () =>
    (db.prepare("SELECT id, username, full_name, active, created_at FROM user ORDER BY created_at, username").all() as { id: string; username: string; full_name: string; active: number; created_at: string }[]).map((u) => ({
      id: u.id, username: u.username, fullName: u.full_name, active: u.active === 1, createdAt: u.created_at,
      roles: (db.prepare("SELECT role_code r FROM user_role WHERE user_id = ? ORDER BY role_code").all(u.id) as { r: string }[]).map((r) => r.r),
    })));
  app.post("/users", { preHandler: need("user.manage") }, async (req, reply) => {
    const body = z.object({ username: z.string(), fullName: z.string(), password: z.string(), roles: z.array(z.string()) }).parse(req.body);
    const id = await createUser(ctx, me(req), body);
    return reply.status(201).send({ id });
  });

  app.post("/users/:id/deactivate", { preHandler: need("user.manage") }, async (req) => {
    const { id } = z.object({ id: z.string() }).parse(req.params);
    const { reason } = z.object({ reason: z.string() }).parse(req.body);
    deactivateUser(ctx, me(req), id, reason);
    return { ok: true };
  });

  app.post("/approvals", { preHandler: need("approval.request") }, async (req, reply) => {
    const body = z
      .object({
        actionType: z.string(), subjectRef: z.string(), amountPaise: z.number().int().optional(),
        reason: z.string(), payload: z.unknown().optional(), requiredApprovals: z.number().int().min(1).max(3).optional(),
      })
      .parse(req.body);
    const user = me(req);
    const out = withIdempotency(ctx, `approval.request:${user.id}`, idemKey(req), body, () => ({
      status: 201,
      body: { id: requestApproval(ctx, user, body) },
    }));
    return reply.status(out.status).header("Idempotent-Replayed", String(out.replayed)).send(out.body);
  });

  app.get("/approvals/:id", { preHandler: need("approval.view") }, async (req) => {
    const { id } = z.object({ id: z.string() }).parse(req.params);
    return getApproval(ctx, id);
  });

  app.post("/approvals/:id/decision", async (req) => {
    const { id } = z.object({ id: z.string() }).parse(req.params);
    const body = z.object({ decision: z.enum(["approved", "rejected"]), reason: z.string().optional() }).parse(req.body);
    return decideApproval(ctx, me(req), id, body.decision, body.reason);
  });

  // Placeholder so RBAC on partner-level reporting is testable now; real reports arrive in Phase 6.
  app.get("/reports/business", { preHandler: need("reports.business") }, async (req) => {
    audit(ctx, { userId: me(req).id, action: "report.view", entityType: "report", entityId: "business" });
    return { status: "not_implemented", note: "Business reports are built in Phase 6" };
  });

  app.get("/audit", { preHandler: need("audit.view") }, async (req) => {
    const { limit } = z.object({ limit: z.coerce.number().int().min(1).max(500).default(100) }).parse(req.query);
    return db.prepare("SELECT seq, id, ts, user_id, action, entity_type, entity_id, old_value, new_value, reason, approval_id, related_txn_id FROM audit_log ORDER BY seq DESC LIMIT ?").all(limit);
  });

  app.get("/audit/verify", { preHandler: need("audit.view") }, async () => verifyChain(ctx));

  // ---- catalog ----
  const productBody = z.object({
    sku: z.string(), barcode: z.string().optional(), name: z.string(), categoryCode: z.string(),
    productLine: z.enum(["prepared", "packaged", "input"]), baseUom: z.enum(["g", "ml", "pcs"]),
    purchaseUom: z.string().optional(), mrpPaise: z.number().int().positive().optional(), taxRateBp: z.number().int().min(0).max(10000).optional(),
    minStockMilli: z.number().int().min(0).optional(), maxStockMilli: z.number().int().min(0).optional(), perishable: z.boolean().optional(),
    saleUnitMilli: z.number().int().positive().optional(), saleUnitLabel: z.string().optional(), packSizeMilli: z.number().int().positive().optional(), packLabel: z.string().optional(),
    storageType: z.enum(["dry", "chiller", "freezer"]).optional(),
  });
  app.post("/products", async (req, reply) => reply.status(201).send({ id: createProduct(ctx, me(req), productBody.parse(req.body)) }));
  app.get("/products", { preHandler: need("catalog.view") }, async () => {
    const orders = ordersNow(ctx), short = shortages(ctx);
    const rows = db.prepare(`SELECT p.id, p.sku, p.name, p.category_code, p.product_line, p.base_uom, p.purchase_uom, p.mrp_paise, p.perishable, p.active, p.sale_unit_milli, p.sale_unit_label, p.pack_size_milli, p.pack_label, p.storage_type,
      p.min_stock_milli, (SELECT price_paise FROM product_price x WHERE x.product_id = p.id AND x.effective_from <= ? ORDER BY x.effective_from DESC, x.rowid DESC LIMIT 1) AS price_paise,
      EXISTS (SELECT 1 FROM recipe r WHERE r.product_id = p.id) AS has_recipe FROM product p ORDER BY p.name`).all(ctx.now()) as { id: string }[];
    // orders the shelf can make right now (null for ingredients, and for dishes that have no recipe)
    return rows.map((r) => ({ ...r, orders_now: orders.get(r.id) ?? null, short: short.get(r.id) ?? [] }));
  });
  app.patch("/products/:id", async (req) => {
    const { id } = z.object({ id: z.string() }).parse(req.params);
    const b = z.object({
      name: z.string().optional(), categoryCode: z.string().optional(), barcode: z.string().nullable().optional(), mrpPaise: z.number().int().positive().nullable().optional(),
      minStockMilli: z.number().int().min(0).optional(), maxStockMilli: z.number().int().min(0).nullable().optional(), perishable: z.boolean().optional(),
      saleUnitMilli: z.number().int().positive().optional(), saleUnitLabel: z.string().nullable().optional(), packSizeMilli: z.number().int().positive().nullable().optional(), packLabel: z.string().nullable().optional(),
      active: z.boolean().optional(), storageType: z.enum(["dry", "chiller", "freezer"]).nullable().optional(),
    }).parse(req.body);
    return updateProduct(ctx, me(req), id, b);
  });
  app.get("/billing-config", async (req) => { me(req); return { current: getBillingConfig(ctx), history: me(req).permissions.has("billing.config") || me(req).permissions.has("audit.view") ? billingHistory(ctx) : [] }; });
  app.post("/billing-config", async (req, reply) => {
    const b = z.object({ gstMode: z.enum(["none", "inclusive", "exclusive"]), gstRatePercent: z.number().min(0).max(100).optional(), reason: z.string() }).parse(req.body);
    return reply.status(201).send(setBillingConfig(ctx, me(req), b));
  });
  app.get("/products/:id", { preHandler: need("catalog.view") }, async (req) => {
    const { id } = z.object({ id: z.string() }).parse(req.params);
    return { ...getProduct(ctx, id), currentPricePaise: currentPrice(ctx, id) };
  });
  app.post("/products/:id/price", async (req, reply) => {
    const { id } = z.object({ id: z.string() }).parse(req.params);
    const b = z.object({ pricePaise: z.number().int().min(0), approvalId: z.string().optional() }).parse(req.body);
    return reply.status(201).send({ id: setPrice(ctx, me(req), id, b.pricePaise, b.approvalId) });
  });
  app.post("/products/:id/recipe", async (req, reply) => {
    const { id } = z.object({ id: z.string() }).parse(req.params);
    const b = z.object({
      yieldQtyMilli: z.number().int().positive(), expectedWastageBp: z.number().int().min(0).max(10000).optional(), note: z.string().optional(),
      lines: z.array(z.object({ inputProductId: z.string(), qtyMilli: z.number().int().positive() })),
    }).parse(req.body);
    return reply.status(201).send(createRecipeVersion(ctx, me(req), id, b));
  });
  app.get("/products/:id/recipe-cost", { preHandler: need("catalog.view") }, async (req) => {
    const { id } = z.object({ id: z.string() }).parse(req.params);
    return recipeCost(ctx, id);
  });

  // ---- purchasing ----
  app.post("/suppliers", async (req, reply) => {
    const b = z.object({ name: z.string(), phone: z.string().optional(), creditDays: z.number().int().min(0).optional() }).parse(req.body);
    return reply.status(201).send({ id: createSupplier(ctx, me(req), b) });
  });
  app.post("/purchase-orders", async (req, reply) => {
    const b = z.object({
      supplierId: z.string(), note: z.string().optional(),
      lines: z.array(z.object({ productId: z.string(), qtyOrderedMilli: z.number().int().positive(), expectedCostPaise: z.number().int().min(0) })),
    }).parse(req.body);
    const user = me(req);
    const out = withIdempotency(ctx, `po.create:${user.id}`, idemKey(req), b, () => ({ status: 201, body: createPurchaseOrder(ctx, user, b) }));
    return reply.status(out.status).header("Idempotent-Replayed", String(out.replayed)).send(out.body);
  });
  app.post("/purchase-orders/:id/approve", async (req) => {
    const { id } = z.object({ id: z.string() }).parse(req.params);
    approvePurchaseOrder(ctx, me(req), id);
    return { ok: true };
  });
  app.get("/purchase-orders/:id", { preHandler: need("stock.view") }, async (req) => {
    const { id } = z.object({ id: z.string() }).parse(req.params);
    return { id, status: poStatus(ctx, id), lines: poProgress(ctx, id) };
  });
  app.post("/grns", async (req, reply) => {
    const b = z.object({
      poId: z.string(), deliveryRef: z.string(),
      lines: z.array(z.object({
        poLineId: z.string(), qtyReceivedMilli: z.number().int().positive().optional(), qtyRejectedMilli: z.number().int().min(0).optional(),
        packs: z.number().int().positive().optional(), unitsPerPackMilli: z.number().int().positive().optional(), packsRejected: z.number().int().min(0).optional(),
        acceptedCostPaise: z.number().int().min(0), batchNo: z.string().optional(), mfgDate: z.string().optional(), expiryDate: z.string().optional(), qcNote: z.string().optional(), receiptTempC: z.number().optional(), conditionOk: z.boolean().optional(),
      })),
    }).parse(req.body);
    const user = me(req);
    const out = withIdempotency(ctx, `grn.receive:${user.id}`, idemKey(req), b, () => ({ status: 201, body: receiveGoods(ctx, user, b) }));
    return reply.status(out.status).header("Idempotent-Replayed", String(out.replayed)).send(out.body);
  });
  app.post("/supplier-invoices", async (req, reply) => {
    const b = z.object({
      supplierId: z.string(), invoiceNo: z.string(), invoiceDate: z.string(), totalPaise: z.number().int().min(0),
      grnId: z.string().optional(), attachmentRef: z.string().optional(),
    }).parse(req.body);
    return reply.status(201).send(recordSupplierInvoice(ctx, me(req), b));
  });

  // ---- inventory (read) ----
  app.get("/stock", { preHandler: need("stock.view") }, async () =>
    db.prepare("SELECT b.product_id, b.sku, b.name, b.product_line, b.base_uom, b.balance_milli, b.min_stock_milli, p.storage_type, p.active FROM v_stock_balance b JOIN product p ON p.id = b.product_id ORDER BY b.name").all());
  app.get("/stock/ledger/:productId", { preHandler: need("stock.view") }, async (req) => {
    const { productId } = z.object({ productId: z.string() }).parse(req.params);
    return db.prepare("SELECT seq, ts, batch_id, qty_delta_milli, movement_type, ref_type, ref_id, cost_delta_paise, balance_before_milli, balance_after_milli, user_id, reason FROM stock_ledger WHERE product_id = ? ORDER BY seq").all(productId);
  });
  app.get("/stock/alerts", { preHandler: need("stock.view") }, async () => stockAlerts(ctx));
  // ---- outward documents (free issues, wastage, returns) ----
  app.post("/outward-docs", async (req, reply) => {
    const b = z.object({
      docType: z.enum(["staff_meal", "complimentary", "sample", "wastage", "damage", "expiry", "supplier_return"]),
      reason: z.string(), reasonCode: z.string().optional(), recipient: z.string().optional(),
      lines: z.array(z.object({ productId: z.string(), qtyMilli: z.number().int().positive() })),
    }).parse(req.body);
    const user = me(req);
    const out = withIdempotency(ctx, `outward.create:${user.id}`, idemKey(req), b, () => ({ status: 201, body: createOutwardDoc(ctx, user, b) }));
    return reply.status(out.status).header("Idempotent-Replayed", String(out.replayed)).send(out.body);
  });
  app.post("/outward-docs/:id/issue", async (req) => {
    const { id } = z.object({ id: z.string() }).parse(req.params);
    return issueOutwardDoc(ctx, me(req), id);
  });
  app.get("/outward-docs/:id", { preHandler: need("stock.view") }, async (req) => {
    const { id } = z.object({ id: z.string() }).parse(req.params);
    return getOutwardDoc(ctx, id);
  });
  app.get("/reports/outward-without-sale", { preHandler: need("stock.view") }, async (req) => {
    const { date } = z.object({ date: z.string() }).parse(req.query);
    return outwardWithoutSale(ctx, date);
  });

  // ---- physical counts and variances ----
  app.post("/counts", async (req, reply) => {
    const b = z.object({ note: z.string().optional() }).parse(req.body ?? {});
    return reply.status(201).send(startCount(ctx, me(req), b.note));
  });
  app.post("/counts/:id/lines", async (req, reply) => {
    const { id } = z.object({ id: z.string() }).parse(req.params);
    const b = z.object({ productId: z.string(), countedQtyMilli: z.number().int().min(0) }).parse(req.body);
    return reply.status(201).send(recordCount(ctx, me(req), id, b.productId, b.countedQtyMilli));
  });
  app.get("/variances", { preHandler: need("stock.view") }, async (req) => {
    const { status } = z.object({ status: z.string().optional() }).parse(req.query);
    return listVariances(ctx, status);
  });
  app.post("/variances/:id/status", async (req) => {
    const { id } = z.object({ id: z.string() }).parse(req.params);
    const b = z.object({ status: z.enum(["investigating", "explained"]), reason: z.string().optional() }).parse(req.body);
    progressVariance(ctx, me(req), id, b.status, b.reason);
    return { ok: true };
  });
  app.post("/variances/:id/request-adjustment", async (req, reply) => {
    const { id } = z.object({ id: z.string() }).parse(req.params);
    return reply.status(201).send({ approvalId: requestVarianceAdjustment(ctx, me(req), id) });
  });
  app.post("/variances/:id/apply-adjustment", async (req) => {
    const { id } = z.object({ id: z.string() }).parse(req.params);
    return applyVarianceAdjustment(ctx, me(req), id);
  });

  // ---- point of sale ----
  app.get("/pos/session", { preHandler: need("pos.sell") }, async (req) => {
    const cur = currentPosSession(ctx);
    return { current: cur, mine: cur !== null && cur.userId === me(req).id };
  });
  app.post("/pos/session/start", { preHandler: need("pos.sell") }, async (req) => {
    const b = z.object({ password: z.string().min(1) }).parse(req.body);
    return startPosSession(ctx, me(req), b.password);
  });
  app.post("/pos/session/end", { preHandler: need("pos.sell") }, async (req) => {
    const b = z.object({ sessionId: z.string().optional(), note: z.string().optional() }).parse(req.body ?? {});
    return { summary: endPosSession(ctx, me(req), b) };
  });
  app.get("/pos/sessions", async (req) => {
    const u = me(req);
    if (!u.permissions.has("reports.business") && !u.permissions.has("reports.finance") && !u.permissions.has("audit.view")) throw new AppError("forbidden", 403, "You do not have permission for this");
    const q = z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).parse(req.query);
    return posSessionReport(ctx, businessDayRange(q.from).start, businessDayRange(q.to).end);
  });
  app.post("/sales", { preHandler: need("pos.sell") }, async (req, reply) => {
    const b = z.object({
      lines: z.array(z.object({ productId: z.string(), qtyMilli: z.number().int().positive(), note: z.string().max(80).optional() })),
      discountPaise: z.number().int().min(0).optional(), discountApprovalId: z.string().optional(),
      payments: z.array(z.object({ method: z.enum(["cash", "upi", "card"]), amountPaise: z.number().int().positive(), reference: z.string().optional() })),
      clientSaleId: z.string().regex(/^[A-Za-z0-9-]{8,64}$/).optional(),
      service: z.enum(["dine_in", "takeaway"]).optional(), tableLabel: z.string().max(20).optional(),
    }).parse(req.body);
    const user = me(req);
    const prior = b.clientSaleId ? existingByClientId(ctx, user.id, b.clientSaleId) : null;
    if (prior) return reply.status(200).header("Idempotent-Replayed", "true").send(prior);
    const out = withIdempotency(ctx, `sale.create:${user.id}`, idemKey(req), b, () => ({ status: 201, body: createSale(ctx, user, b) }));
    return reply.status(out.status).header("Idempotent-Replayed", String(out.replayed)).send(out.body);
  });
  // ---- business advisor: pricing, costs, stock planning, scorecard, playbook, food safety ----
  const advisorView = (req: FastifyRequest) => {
    const u = me(req);
    if (!["reports.business", "reports.finance", "product.write", "stock.view"].some((p) => u.permissions.has(p))) throw new AppError("forbidden", 403, "You do not have permission for this");
  };
  const dateRange = z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) });
  app.get("/playbook", async (req) => { me(req); return { note: PLAYBOOK_NOTE, sections: PLAYBOOK, checklists: CHECKLISTS }; });
  app.get("/advisor/pricing", async (req) => { advisorView(req); const q = dateRange.parse(req.query); return pricingAdvice(ctx, q.from, q.to); });
  app.get("/advisor/costs", async (req) => { advisorView(req); return costWatch(ctx); });
  app.get("/advisor/stock", async (req) => { advisorView(req); return stockPlanning(ctx); });
  app.get("/advisor/scorecard", async (req) => { advisorView(req); const q = dateRange.parse(req.query); return scorecard(ctx, q.from, q.to); });
  app.get("/advisor/targets", async (req) => { advisorView(req); return { targets: getTargets(ctx), expenseClasses: expenseClasses(ctx) }; });
  app.post("/advisor/targets", async (req) => {
    const b = z.object({ key: z.string(), value: z.number().int(), reason: z.string() }).parse(req.body);
    setTarget(ctx, me(req), b.key, b.value, b.reason); return { ok: true };
  });
  app.post("/advisor/expense-classes", async (req) => {
    const b = z.object({ category: z.string().min(1), class: z.string() }).parse(req.body);
    setExpenseClass(ctx, me(req), b.category, b.class); return { ok: true };
  });
  const gateOn = () => getTargets(ctx).find((t) => t.key === "gate_opening")!.value === 1;
  // any signed-in person may read the safety state: it explains why a sale is refused and what to do
  app.get("/alerts", async (req) => alerts(ctx, me(req), gateOn()));
  app.get("/day/status", async (req) => dayStatus(ctx, me(req))); // the stage the working day is in; drives which screens are open
  app.get("/safety/status", async (req) => { me(req); return safetyStatus(ctx, gateOn()); });
  app.get("/safety/today", async (req) => { me(req); return complianceToday(ctx, undefined, gateOn()); });
  app.get("/safety/checklist-defs", async (req) => { me(req); return checklistDefs(ctx, true); });
  app.post("/safety/checklist-defs", async (req) => {
    const b = z.object({ itemKey: z.string(), reason: z.string(), label: z.string().optional(), responsibleRole: z.string().optional(), critical: z.boolean().optional(), passRule: z.string().optional(), correctiveAction: z.string().optional(), retired: z.boolean().optional() }).parse(req.body);
    const { itemKey, reason, ...patch } = b; return setChecklistDef(ctx, me(req), itemKey, patch, reason);
  });
  app.post("/safety/temperature", async (req, reply) => {
    const b = z.object({ kind: z.string(), place: z.string(), readingC: z.number(), actionTaken: z.string().optional() }).parse(req.body);
    return reply.status(201).send(logTemperature(ctx, me(req), b));
  });
  app.post("/safety/checklist", async (req) => tickChecklist(ctx, me(req), z.object({ itemKey: z.string(), result: z.enum(["pass", "fail"]).optional(), correctsId: z.string().optional(), readingC: z.number().optional(), place: z.string().optional(), actionTaken: z.string().optional(), note: z.string().optional() }).parse(req.body)));
  app.get("/quarantine", async (req) => { me(req); return heldStock(ctx); });
  app.post("/quarantine", async (req) => { const b = z.object({ batchId: z.string(), reason: z.string() }).parse(req.body); return quarantineBatch(ctx, me(req), b.batchId, b.reason); });
  app.post("/quarantine/release", async (req) => { const b = z.object({ batchId: z.string(), inspection: z.string() }).parse(req.body); return releaseBatch(ctx, me(req), b.batchId, b.inspection); });
  app.post("/recall", async (req) => { const b = z.object({ productId: z.string(), batchNo: z.string().optional(), reason: z.string() }).parse(req.body); return recall(ctx, me(req), b); });
  app.get("/safety/places", async (req) => { me(req); return places(ctx, true); });
  app.post("/safety/places", async (req, reply) => { const b = z.object({ name: z.string(), kind: z.string(), retired: z.boolean().optional() }).parse(req.body); return reply.status(201).send(setPlace(ctx, me(req), b.name, b.kind, b.retired)); });
  app.get("/safety/licences", async (req) => { advisorView(req); return licences(ctx); });
  app.post("/safety/licences", async (req, reply) => reply.status(201).send(addLicence(ctx, me(req), z.object({ name: z.string(), number: z.string(), authority: z.string().optional(), validFrom: z.string().optional(), expiresOn: z.string(), required: z.boolean().optional() }).parse(req.body))));
  app.get("/sales", { preHandler: need("pos.sell") }, async (req) => {
    const q = z.object({ day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).parse(req.query);
    return listBills(ctx, q.day);
  });
  app.post("/sales/:id/print", { preHandler: need("pos.sell") }, async (req) => recordBillPrint(ctx, me(req), z.object({ id: z.string() }).parse(req.params).id));
  app.get("/sales/:id", async (req) => {
    const u = me(req);
    if (!u.permissions.has("pos.sell") && !u.permissions.has("reports.business")) throw new AppError("forbidden", 403, "You do not have permission for this");
    return getSale(ctx, z.object({ id: z.string() }).parse(req.params).id);
  });
  app.post("/sales/:id/void", async (req) => {
    const { id } = z.object({ id: z.string() }).parse(req.params);
    const b = z.object({ reason: z.string() }).parse(req.body);
    return voidSale(ctx, me(req), id, b.reason);
  });
  // offline till: each sale carries its own unique id, so sending it again can never make a second bill
  app.post("/sales/offline-sync", async (req) => {
    const b = z.object({ sales: z.array(z.object({
      clientSaleId: z.string(), clientAt: z.string(), expectedPayablePaise: z.number().int().min(0),
      service: z.enum(["dine_in", "takeaway"]).optional(), tableLabel: z.string().max(20).optional(),
      lines: z.array(z.object({ productId: z.string(), qtyMilli: z.number().int(), note: z.string().max(80).optional() })).min(1),
      payments: z.array(z.object({ method: z.enum(["cash", "upi", "card"]), amountPaise: z.number().int(), reference: z.string().optional() })).min(1),
    })).min(1).max(50) }).parse(req.body);
    const u = me(req);
    return { results: b.sales.map((x) => syncOfflineSale(ctx, u, x)) };
  });
  app.get("/offline-conflicts", async (req) => { const u = me(req); anyOf(u, ["sale.cancel.approve", "billing.config", "reports.business"]); return listConflicts(ctx, (req.query as { all?: string } | undefined)?.all === "1"); });
  app.post("/offline-conflicts/:id/resolve", async (req) => {
    const { id } = z.object({ id: z.string() }).parse(req.params);
    const b = z.object({ decision: z.string(), note: z.string() }).parse(req.body);
    return resolveConflict(ctx, me(req), id, b.decision, b.note);
  });
  // read-only CSV copies of reports; cells that could run as spreadsheet formulas are neutralised
  app.get("/exports/:name", async (req, reply) => {
    const { name } = z.object({ name: z.string() }).parse(req.params);
    const q = range.parse(req.query);
    const u = me(req);
    const out = exportCsv(ctx, u, name, q.from, q.to);
    audit(ctx, { userId: u.id, action: "report.export", entityType: "export", entityId: name, newValue: { from: q.from, to: q.to, rows: out.rows } });
    return reply.header("Content-Type", "text/csv; charset=utf-8").header("Content-Disposition", `attachment; filename="${out.filename}"`).send(out.body);
  });
  app.get("/reviews", { preHandler: need("reports.business") }, async () => reviewPlan(ctx));
  app.get("/reviews/:day/pack", { preHandler: need("reports.business") }, async (req) => reviewPack(ctx, z.coerce.number().parse((req.params as { day: string }).day)));
  app.post("/reviews/:day", { preHandler: need("reports.business") }, async (req) => {
    const b = z.object({ findings: z.string(), decisions: z.string() }).parse(req.body);
    return recordReview(ctx, me(req), z.coerce.number().parse((req.params as { day: string }).day), b.findings, b.decisions);
  });
  // ---- customer table QR ordering: public side (no sign-in), then staff side ----
  const limit = makeLimiter(ctx);
  // every phone on the cafe Wi-Fi arrives from the same address, so that one address gets room for a full house
  const pubRead = (req: FastifyRequest) => limit(`r:${req.ip}`, onCafeNetwork(ctx, req.ip) ? LIMITS.cafeReadRequestsPerMin : LIMITS.readRequestsPerIpPerMin);
  const pubWrite = (req: FastifyRequest) => limit(`w:${req.ip}`, onCafeNetwork(ctx, req.ip) ? LIMITS.cafeOrderRequestsPerMin : LIMITS.orderRequestsPerIpPerMin);
  app.get("/public/table/:token", async (req) => { pubRead(req); return { ...publicMenu(ctx, z.object({ token: z.string().max(64) }).parse(req.params).token, z.object({ table: z.string().max(12).optional() }).parse(req.query ?? {}).table), wifi: publicWifi(ctx, req.ip) }; });
  app.post("/public/table/:token/orders", async (req, reply) => {
    pubWrite(req);
    const { token } = z.object({ token: z.string().max(64) }).parse(req.params);
    const b = z.object({ table: z.string().max(12).optional(), phone: z.string().max(20), name: z.string().max(60).optional(), note: z.string().max(400).optional(), clientKey: z.string().max(64),
      lines: z.array(z.object({ productId: z.string().max(64), qty: z.number().int() })).max(60) }).parse(req.body);
    assertOnCafeWifi(ctx, req.ip);
    return reply.status(201).send(placeOrder(ctx, token, b));
  });
  // the customer's home screen: stamp card, links, Wi-Fi and suggestion box
  const qr = z.string().max(64);
  app.get("/public/home/:token", async (req) => { pubRead(req); return guestHome(ctx, z.object({ token: qr }).parse(req.params).token); });
  app.post("/public/rewards/join", async (req) => { pubWrite(req); const b = z.object({ token: qr, phone: z.string().max(20), name: z.string().max(60).optional() }).parse(req.body); return { ...joinRewards(ctx, b.token, b.phone, b.name), name: null }; });
  app.post("/public/rewards/card", async (req) => { pubRead(req); return { ...stampCard(ctx, z.object({ phone: z.string().max(20) }).parse(req.body).phone), name: null }; /* the name is for staff only */ });
  app.post("/public/feedback", async (req, reply) => { pubWrite(req); const b = z.object({ token: qr, message: z.string().max(1000) }).parse(req.body); leaveFeedback(ctx, b.token, b.message); return reply.status(201).send({ ok: true }); });
  app.post("/public/orders/view", async (req) => { pubRead(req); const b = z.object({ orderNo: z.string().max(40), phone: z.string().max(20) }).parse(req.body); return viewOrder(ctx, b.orderNo, b.phone); });
  app.post("/public/orders/cancel", async (req) => { pubWrite(req); const b = z.object({ orderNo: z.string().max(40), phone: z.string().max(20) }).parse(req.body); return cancelOrder(ctx, b.orderNo, b.phone); });
  // ---- food delivery partners: signed webhook in, outbox out ----
  void app.register(async (scope) => {
    scope.addContentTypeParser("application/json", { parseAs: "string" }, (req, body, done) => {
      (req as FastifyRequest & { rawBody?: string }).rawBody = body as string;
      try { done(null, JSON.parse(body as string)); } catch (e) { done(e as Error, undefined); }
    });
    const partner = (req: FastifyRequest) => {
      const { code } = z.object({ code: z.string().max(6) }).parse(req.params);
      verifySignature(code, (req as FastifyRequest & { rawBody?: string }).rawBody ?? "", req.headers["x-signature"] as string | undefined);
      limit(`d:${req.ip}`, 300);
      return code;
    };
    scope.post("/public/delivery/:code/orders", async (req, reply) => {
      const c = partner(req);
      const b = z.object({ partnerOrderId: z.string().max(64), customerName: z.string().max(80).optional(), customerPhone: z.string().max(25).optional(), note: z.string().max(400).optional(), totalPaise: z.number().int().min(0),
        items: z.array(z.object({ partnerItemId: z.string().max(64), name: z.string().max(120), qty: z.number().int(), unitPaise: z.number().int() })).max(60) }).parse(req.body);
      const r = receiveOrder(ctx, c, b);
      return reply.status(r.repeated ? 200 : 201).send(r);
    });
    scope.post("/public/delivery/:code/events", async (req) => {
      const c = partner(req);
      const b = z.object({ partnerOrderId: z.string().max(64), event: z.string().max(20), note: z.string().max(200).optional() }).parse(req.body);
      return partnerEvent(ctx, c, b.partnerOrderId, b.event, b.note);
    });
  });
  app.get("/delivery/partners", async (req) => { if (!me(req).permissions.has("billing.config") && !me(req).permissions.has("pos.sell")) throw new AppError("forbidden", 403, "You do not have permission for this"); return listPartners(ctx); });
  app.post("/delivery/partners", async (req) => { const b = z.object({ code: z.string(), name: z.string() }).parse(req.body); addPartner(ctx, me(req), b.code, b.name); return { ok: true }; });
  app.post("/delivery/partners/:code", async (req) => { const b = z.object({ enabled: z.boolean().optional(), storeRef: z.string().max(60).optional() }).parse(req.body); configurePartner(ctx, me(req), z.object({ code: z.string() }).parse(req.params).code, b); return { ok: true }; });
  app.post("/delivery/map", async (req) => { const b = z.object({ partnerCode: z.string(), partnerItemId: z.string().max(64), productId: z.string() }).parse(req.body); mapItem(ctx, me(req), b.partnerCode, b.partnerItemId, b.productId); return { ok: true }; });
  app.post("/delivery/send", { preHandler: need("pos.sell") }, async () => sendPending(ctx, opts.deliverySend));
  app.get("/rewards/:phone", { preHandler: need("pos.sell") }, async (req) => stampCard(ctx, z.object({ phone: z.string().max(20) }).parse(req.params).phone));
  app.post("/rewards/:phone/:action", async (req) => { const p = z.object({ phone: z.string().max(20), action: z.enum(["stamp", "redeem"]) }).parse(req.params); return changeStamps(ctx, me(req), p.phone, p.action); });
  app.get("/guest-settings", async (req) => guestSettings(ctx, me(req)));
  app.post("/guest-settings", async (req) => setGuestSettings(ctx, me(req), z.object({ reviewUrl: z.string().max(300), instagramUrl: z.string().max(300), rewardsOn: z.boolean(), stampsNeeded: z.number().int().min(1).max(30), reward: z.string().max(60), minBillPaise: z.number().int().min(0).max(1_000_000).optional() }).parse(req.body)));
  app.get("/order-wifi", async (req) => wifiStatus(ctx, me(req), req.ip));
  app.post("/order-wifi/register", async (req) => { registerCafeNetwork(ctx, me(req), req.ip); return wifiStatus(ctx, me(req), req.ip); });
  app.post("/order-wifi/enabled", async (req) => { setWifiCheck(ctx, me(req), z.object({ enabled: z.boolean() }).parse(req.body).enabled); return wifiStatus(ctx, me(req), req.ip); });
  app.post("/order-wifi/details", async (req) => { const b = z.object({ ssid: z.string().max(32), password: z.string().max(63) }).parse(req.body); setWifiDetails(ctx, me(req), b.ssid, b.password); return wifiStatus(ctx, me(req), req.ip); });
  app.get("/shop-qr", async (req) => shopQr(ctx, me(req)));
  app.post("/shop-qr/rotate", async (req) => rotateShopQr(ctx, me(req)));
  app.post("/shop-qr/active", async (req) => { setShopQrActive(ctx, me(req), z.object({ active: z.boolean() }).parse(req.body).active); return { ok: true }; });
  app.get("/tables", async (req) => { canAny(me(req), ["pos.sell", "billing.config"]); return listTables(ctx); }); // the till reads it, and so does whoever sets the tables up (the super admin cannot sell)
  app.post("/tables", async (req) => addTable(ctx, me(req), z.object({ label: z.string() }).parse(req.body).label));
  app.post("/tables/:id/rotate", async (req) => rotateTable(ctx, me(req), z.object({ id: z.string() }).parse(req.params).id));
  app.post("/tables/:id/active", async (req) => { setTableActive(ctx, me(req), z.object({ id: z.string() }).parse(req.params).id, z.object({ active: z.boolean() }).parse(req.body).active); return { ok: true }; });
  app.post("/orders", async (req, reply) => {
    const b = z.object({ orderType: z.enum(["dine_in", "takeaway", "counter"]), table: z.string().max(12).optional(), phone: z.string().max(20).optional(), name: z.string().max(60).optional(), note: z.string().max(400).optional(), clientKey: z.string().max(64),
      lines: z.array(z.object({ productId: z.string().max(64), qty: z.number().int() })).max(60) }).parse(req.body);
    const r = placeStaffOrder(ctx, me(req), b);
    return reply.status(r.repeated ? 200 : 201).send(r);
  });
  app.get("/orders/history", async (req) => { canAny(me(req), ["pos.sell", "reports.business", "reports.finance"]); const q = range.parse(req.query); return orderHistory(ctx, q.from, q.to); });
  app.get("/orders/pos", async (req) => listPosBills(ctx, me(req)));
  app.get("/orders", async (req) => listOrders(ctx, me(req), (req.query as { all?: string } | undefined)?.all === "1"));
  app.post("/orders/:id/status", async (req) => { const b = z.object({ status: z.string(), note: z.string().optional() }).parse(req.body); setOrderStatus(ctx, me(req), z.object({ id: z.string() }).parse(req.params).id, b.status, b.note); return { ok: true }; });
  app.post("/orders/:id/bill", async (req) => {
    const b = z.object({ payments: z.array(z.object({ method: z.enum(["cash", "upi", "card"]), amountPaise: z.number().int(), reference: z.string().optional() })).min(1) }).parse(req.body);
    return billOrder(ctx, me(req), z.object({ id: z.string() }).parse(req.params).id, b.payments);
  });
  app.get("/void-dispositions/pending", async (req) => { me(req); return pendingDispositions(ctx); });
  app.post("/void-dispositions", async (req, reply) => {
    const b = z.object({ saleLineId: z.string(), qtyMilli: z.number().int(), disposition: z.string(), note: z.string() }).parse(req.body);
    return reply.status(201).send(recordDisposition(ctx, me(req), b));
  });
  app.get("/reports/daily-sales", { preHandler: need("reports.business") }, async (req) => {
    return dailySales(ctx, z.object({ date: z.string() }).parse(req.query).date);
  });

  // ---- cash register, expenses, UPI reconciliation ----
  const idParam = z.object({ id: z.string() });
  const anyOf = (u: AuthUser, perms: string[]) => {
    if (!perms.some((p) => u.permissions.has(p))) throw new AppError("forbidden", 403, "You do not have permission for this");
  };
  app.post("/shifts", async (req, reply) => {
    const b = z.object({ openingFloatPaise: z.number().int().min(0) }).parse(req.body);
    return reply.status(201).send(openShift(ctx, me(req), b.openingFloatPaise));
  });
  app.post("/shifts/:id/close", async (req) => {
    const b = z.object({ countedCashPaise: z.number().int().min(0), reason: z.string().optional(), handoverNote: z.string().optional() }).parse(req.body);
    return closeShift(ctx, me(req), idParam.parse(req.params).id, b.countedCashPaise, b.reason, b.handoverNote);
  });
  app.post("/shifts/:id/verify", async (req) => verifyShift(ctx, me(req), idParam.parse(req.params).id, z.object({ note: z.string().optional() }).parse(req.body ?? {}).note));
  // The count at closing is blind: while a register is open, the person counting it does not get the expected cash from the server
  // (the screen hides it, and now so does the data). Verifiers and reports see it.
  const blindWhileOpen = <T extends { status?: string; expectedCashPaise?: unknown }>(u: ReturnType<typeof me>, s: T): T =>
    s.status === "open" && !u.permissions.has("cash.verify") && !u.permissions.has("reports.business") ? { ...s, expectedCashPaise: null } : s;
  app.get("/shifts/current", async (req) => {
    const u = me(req);
    anyOf(u, ["cash.close", "cash.verify", "reports.business", "pos.sell"]);
    const sid = openShiftId(ctx);
    return sid ? blindWhileOpen(u, shiftSummary(ctx, sid)) : { open: false };
  });
  app.get("/shifts/:id/detail", async (req) => {
    const u = me(req);
    anyOf(u, ["cash.close", "cash.verify", "reports.business"]);
    return drawerDetail(ctx, idParam.parse(req.params).id, !u.permissions.has("cash.verify") && !u.permissions.has("reports.business"));
  });
  app.get("/shifts/:id", async (req) => {
    const u = me(req);
    anyOf(u, ["cash.close", "cash.verify", "reports.business"]);
    return blindWhileOpen(u, shiftSummary(ctx, idParam.parse(req.params).id));
  });
  app.post("/cash-movements", async (req, reply) => {
    const b = z.object({ kind: z.enum(["bank_deposit", "float_topup"]), amountPaise: z.number().int().positive(), reference: z.string().optional(), reason: z.string() }).parse(req.body);
    const user = me(req);
    const out = withIdempotency(ctx, `cash.move:${user.id}`, idemKey(req), b, () => ({ status: 201, body: recordCashMovement(ctx, user, b) }));
    return reply.status(out.status).header("Idempotent-Replayed", String(out.replayed)).send(out.body);
  });
  app.post("/expenses", async (req, reply) => {
    const b = z.object({ category: z.string(), description: z.string(), amountPaise: z.number().int().positive(), paidVia: z.enum(["cash", "upi", "bank"]), receiptRef: z.string().optional(), approvalId: z.string().optional() }).parse(req.body);
    const user = me(req);
    const out = withIdempotency(ctx, `expense.create:${user.id}`, idemKey(req), b, () => ({ status: 201, body: recordExpense(ctx, user, b) }));
    return reply.status(out.status).header("Idempotent-Replayed", String(out.replayed)).send(out.body);
  });
  app.post("/supplier-payments", async (req, reply) => {
    const b = z.object({ supplierId: z.string(), amountPaise: z.number().int().positive(), method: z.enum(["cash", "gpay"]), reference: z.string().optional(), invoiceId: z.string().optional(), note: z.string().optional(), approvalId: z.string().optional() }).parse(req.body);
    const user = me(req);
    const out = withIdempotency(ctx, `supplier.pay:${user.id}`, idemKey(req), b, () => ({ status: 201, body: paySupplier(ctx, user, b) }));
    return reply.status(out.status).header("Idempotent-Replayed", String(out.replayed)).send(out.body);
  });
  app.get("/supplier-payments", async (req) => { canAny(me(req), ["supplier.pay.execute", "reports.business", "reports.finance", "audit.view"]); const q = z.object({ supplierId: z.string().optional() }).parse(req.query); return listSupplierPayments(ctx, q.supplierId); });
  app.get("/reports/supplier-outstanding", async (req) => { canAny(me(req), ["supplier.pay.execute", "reports.business", "reports.finance", "audit.view"]); const rows = supplierBalances(ctx); return { rows, totalOutstandingPaise: rows.reduce((t, r) => t + r.outstandingPaise, 0) }; });
  app.post("/capital-entries", async (req, reply) => {
    const b = z.object({ partnerId: z.string(), kind: z.enum(["capital_in", "loan_in", "loan_repayment", "drawing", "profit_distribution"]), amountPaise: z.number().int().positive(), method: z.enum(["cash", "gpay", "bank"]), reference: z.string().optional(), note: z.string().optional(), approvalId: z.string() }).parse(req.body);
    const user = me(req);
    const out = withIdempotency(ctx, `capital.entry:${user.id}`, idemKey(req), b, () => ({ status: 201, body: recordCapitalEntry(ctx, user, b) }));
    return reply.status(out.status).header("Idempotent-Replayed", String(out.replayed)).send(out.body);
  });
  app.post("/reserve-movements", async (req, reply) => {
    const b = z.object({ direction: z.enum(["to_reserve", "from_reserve"]), amountPaise: z.number().int().positive(), reason: z.string(), approvalId: z.string() }).parse(req.body);
    const user = me(req);
    const out = withIdempotency(ctx, `reserve.move:${user.id}`, idemKey(req), b, () => ({ status: 201, body: moveReserve(ctx, user, b) }));
    return reply.status(out.status).header("Idempotent-Replayed", String(out.replayed)).send(out.body);
  });
  app.get("/analysis", async (req) => { canAny(me(req), ["reports.business", "reports.finance", "audit.view"]); const q = range.parse(req.query); return analysis(ctx, q.from, q.to); });
  app.get("/reports/partner-accounts", async (req) => { canAny(me(req), ["capital.record", "capital.approve", "reports.finance", "audit.view"]); return partnerStatement(ctx); });
  app.get("/reports/cash-close", async (req) => {
    anyOf(me(req), ["cash.verify", "reports.business", "reports.finance"]);
    return cashCloseReport(ctx, z.object({ date: z.string() }).parse(req.query).date);
  });
  app.post("/upi-settlements", async (req, reply) => {
    const b = z.object({ settlementRef: z.string(), settlementDate: z.string(), lines: z.array(z.object({ reference: z.string(), amountPaise: z.number().int().positive() })) }).parse(req.body);
    return reply.status(201).send(importUpiSettlement(ctx, me(req), b));
  });
  app.get("/reports/upi-reconciliation", async (req) => {
    anyOf(me(req), ["cash.verify", "reports.business", "reports.finance"]);
    return upiReconciliation(ctx, z.object({ date: z.string() }).parse(req.query).date);
  });

  // ---- views for the screens ----
  app.get("/approvals", async (req) => {
    const { scope } = z.object({ scope: z.enum(["inbox", "mine"]).default("inbox") }).parse(req.query);
    return listApprovals(ctx, me(req), scope);
  });
  app.get("/pos/catalog", { preHandler: need("pos.sell") }, async () => posCatalog(ctx));
  app.get("/dashboard", async (req) => dashboard(ctx, me(req)));
  app.get("/setup/status", { preHandler: need("reports.business") }, async (req) => setupStatus(ctx, me(req)));

  // ---- purchasing lists and more reports ----
  const PURCH = ["purchase.request", "grn.write", "purchase.approve", "invoice.write", "supplier.write"];
  const range = z.object({ from: z.string(), to: z.string() });
  app.get("/suppliers", async (req) => { canAny(me(req), [...PURCH, "catalog.view"]); return listSuppliers(ctx); });
  app.get("/purchase-orders", async (req) => { canAny(me(req), PURCH); return listPurchaseOrders(ctx); });
  app.get("/purchase-orders/:id/detail", async (req) => { canAny(me(req), PURCH); return purchaseOrderDetail(ctx, z.object({ id: z.string() }).parse(req.params).id); });
  app.get("/purchase-orders/:id/document", async (req) => { canAny(me(req), [...PURCH, "supplier.pay.execute"]); return purchaseDocument(ctx, z.object({ id: z.string() }).parse(req.params).id); });
  app.get("/grns", async (req) => { canAny(me(req), PURCH); return listGrns(ctx, z.object({ supplierId: z.string().optional() }).parse(req.query).supplierId); });
  app.get("/reports/item-sales", async (req) => { canAny(me(req), ["reports.business", "reports.finance"]); const q = range.parse(req.query); return itemSales(ctx, q.from, q.to); });
  app.get("/reports/purchases", async (req) => { canAny(me(req), ["reports.business", "reports.finance", "reports.purchase"]); const q = range.parse(req.query); return purchaseRegister(ctx, q.from, q.to); });
  app.get("/reports/stock-ledger", async (req) => { canAny(me(req), ["reports.business", "reports.finance", "reports.stock", "audit.view"]); const q = range.parse(req.query); return stockLedgerReport(ctx, q.from, q.to); });
  app.get("/reports/discounts-cancellations", async (req) => { canAny(me(req), ["reports.business", "reports.finance", "audit.view"]); const q = range.parse(req.query); return discountsAndCancellations(ctx, q.from, q.to); });
  app.get("/reports/expenses", async (req) => { canAny(me(req), ["reports.business", "reports.finance", "audit.view"]); const q = range.parse(req.query); return expenseReport(ctx, q.from, q.to); });
  app.get("/reports/wastage", async (req) => { canAny(me(req), ["reports.business", "reports.finance", "reports.stock", "audit.view"]); const q = range.parse(req.query); return wastageAndFreeIssues(ctx, q.from, q.to); });
  app.get("/reports/inventory-score", async (req) => { canAny(me(req), ["reports.business", "reports.finance", "reports.stock", "audit.view"]); return inventoryScore(ctx); });
  app.get("/reports/stock-valuation", async (req) => { canAny(me(req), ["reports.business", "reports.finance", "reports.stock"]); return stockValuation(ctx); });

  app.get("/reports/user-activity", async (req) => { canAny(me(req), ["reports.business", "audit.view"]); const q = range.parse(req.query); return userActivity(ctx, q.from, q.to); });
  app.get("/reports/user-activity/:id", async (req) => {
    canAny(me(req), ["reports.business", "audit.view"]);
    return userAuditTrail(ctx, z.object({ id: z.string() }).parse(req.params).id, ...(Object.values(range.parse(req.query)) as [string, string]));
  });

  return app;
}

export type { FastifyReply };
