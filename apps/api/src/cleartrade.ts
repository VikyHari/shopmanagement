// Start again with a clean day book: removes what was recorded while trading (purchases, stock, bills, orders, cash, checks)
// and keeps the shop itself (logins, menu, recipes, prices, suppliers, ingredients, tables, settings) and the audit log.
// For clearing trial entries before opening. It cannot be undone.
import { audit } from "./audit.js";
import type { Ctx } from "./core.js";

/** Cleared, listed children first. */
export const CLEARED = [
  "delivery_outbox_attempt", "delivery_outbox", "offline_conflict_resolution", "offline_conflict", "void_disposition",
  "table_order_event", "table_order_line", "table_order", "bill_print", "sale_line_note", "sale_service", "sale_payment", "sale_void", "stock_ledger", "batch_balance", "sale_line", "sale",
  "upi_settlement_line", "upi_settlement", "supplier_payment", "capital_entry", "reserve_movement", "expense", "cash_movement", "shift_verification", "shift_close", "shift", "pos_session",
  "variance_event", "variance", "count_line", "count_session", "outward_issue", "outward_line", "outward_doc",
  "batch_hold", "batch", "supplier_invoice", "grn_line", "grn", "po_status_event", "po_line", "purchase_order",
  "loyalty_entry", "loyalty_member", "feedback",
  "temp_log", "checklist_done", "in_charge", "business_review", "idempotency_key",
];
export const KEPT = [
  "role", "user", "user_role", "session", "login_attempt", "uom", "product_category", "product", "product_price", "recipe", "recipe_version", "recipe_line", "supplier",
  "billing_config", "business_target", "expense_class", "licence", "checklist_def", "storage_place", "dining_table", "shop_qr", "order_wifi", "owner_name",
  "delivery_partner", "delivery_item_map", "guest_config", "audit_log", "backup_run",
];
// approvals are cleared too, except the ones a kept price still points to
const UNUSED = "SELECT id FROM approval_request WHERE id NOT IN (SELECT approval_id FROM product_price WHERE approval_id IS NOT NULL)";

export function clearTradingRecords(ctx: Ctx, userId: string): { removed: Record<string, number> } {
  const removed: Record<string, number> = {};
  const count = (t: string) => (ctx.db.prepare(`SELECT COUNT(*) c FROM "${t}"`).get() as { c: number }).c;
  ctx.db.transaction(() => {
    ctx.db.exec("PRAGMA defer_foreign_keys = ON"); // links are checked once, when everything is gone
    // the ledgers refuse deletion by trigger; the triggers are lifted for this one transaction and put back exactly as they were
    const names = [...CLEARED, "approval_decision", "approval_request"];
    const triggers = (ctx.db.prepare("SELECT name, tbl_name t, sql FROM sqlite_master WHERE type = 'trigger'").all() as { name: string; t: string; sql: string }[]).filter((x) => names.includes(x.t));
    for (const t of triggers) ctx.db.exec(`DROP TRIGGER "${t.name}"`);
    for (const t of CLEARED) { const n = count(t); if (n) removed[t] = n; ctx.db.exec(`DELETE FROM "${t}"`); }
    const approvals = count("approval_request");
    ctx.db.exec(`DELETE FROM approval_decision WHERE request_id IN (${UNUSED})`);
    ctx.db.exec(`DELETE FROM approval_request WHERE id IN (${UNUSED})`);
    if (approvals > count("approval_request")) removed.approval_request = approvals - count("approval_request");
    for (const t of triggers) ctx.db.exec(t.sql);
    audit(ctx, { userId, action: "records.cleared", entityType: "system", entityId: "trading", newValue: removed });
  })();
  return { removed };
}
