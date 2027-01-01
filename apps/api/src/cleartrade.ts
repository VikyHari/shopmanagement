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

/** Ingredients from the menu file that no recipe on the menu uses. */
const NOT_ON_MENU = `SELECT p.id, p.name, COALESCE((SELECT balance_after_milli FROM stock_ledger g WHERE g.product_id = p.id ORDER BY g.seq DESC LIMIT 1), 0) onHand
  FROM product p WHERE p.sku LIKE 'ING-%' AND p.id NOT IN (
    SELECT l.input_product_id FROM recipe_line l JOIN recipe_version v ON v.id = l.version_id JOIN recipe r ON r.id = v.recipe_id JOIN product d ON d.id = r.product_id
    WHERE d.active = 1 AND v.version = (SELECT MAX(version) FROM recipe_version WHERE recipe_id = r.id))
  AND (p.active = 1 OR EXISTS (SELECT 1 FROM stock_ledger g WHERE g.product_id = p.id)) ORDER BY p.name`;

/** Removes the trial stock of ingredients that are not on the menu and takes them off the stock lists. Everything about
 *  ingredients the menu uses is left as it is. With `apply` false it only says what would be cleared. It cannot be undone. */
export function clearUnusedStock(ctx: Ctx, userId: string, apply: boolean): { items: { name: string; inStock: boolean }[]; stockRecords: number } {
  const onMenu = (ctx.db.prepare("SELECT COUNT(*) c FROM product d JOIN recipe r ON r.product_id = d.id WHERE d.active = 1").get() as { c: number }).c;
  if (!onMenu) throw new Error("No dish on the menu has a recipe, so every ingredient would count as unused. Load the menu first.");
  const found = ctx.db.prepare(NOT_ON_MENU).all() as { id: string; name: string; onHand: number }[];
  const items = found.map((f) => ({ name: f.name, inStock: f.onHand > 0 }));
  let stockRecords = 0;
  for (const f of found) stockRecords += (ctx.db.prepare("SELECT COUNT(*) c FROM stock_ledger WHERE product_id = ?").get(f.id) as { c: number }).c;
  if (!apply || !found.length) return { items, stockRecords };
  ctx.db.transaction(() => {
    const triggers = ctx.db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND tbl_name IN ('stock_ledger','batch_balance')").all() as { name: string; sql: string }[];
    for (const t of triggers) ctx.db.exec(`DROP TRIGGER "${t.name}"`);
    for (const f of found) {
      ctx.db.prepare("DELETE FROM stock_ledger WHERE product_id = ?").run(f.id);
      ctx.db.prepare("DELETE FROM batch_balance WHERE product_id = ?").run(f.id);
      ctx.db.prepare("UPDATE product SET active = 0 WHERE id = ?").run(f.id);
    }
    for (const t of triggers) ctx.db.exec(t.sql);
    audit(ctx, { userId, action: "records.unused_cleared", entityType: "system", entityId: "unused_stock", newValue: { items, stockRecords } });
  })();
  return { items, stockRecords };
}
