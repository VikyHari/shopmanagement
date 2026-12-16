import type { AuthUser } from "./auth.js";
import { backupStatus } from "./autobackup.js";
import type { Ctx } from "./core.js";

export interface SetupStep { key: string; label: string; done: boolean; detail: string; link: string }

const count = (ctx: Ctx, sql: string): number => (ctx.db.prepare(sql).get() as { n: number }).n;

/** "Get your shop ready": what a new shop still has to enter before it can trade properly.
 *  It only reads what is recorded. It never invents a menu, a rate, a tax setting or a licence. */
export function setupStatus(ctx: Ctx, _actor: AuthUser): { steps: SetupStep[]; done: number; total: number } {
  const roleUsers = (codes: string[]) => count(ctx, `SELECT COUNT(DISTINCT u.id) n FROM user u JOIN user_role ur ON ur.user_id = u.id WHERE u.active = 1 AND ur.role_code IN (${codes.map((c) => `'${c}'`).join(",")})`);
  const sellable = count(ctx, "SELECT COUNT(*) n FROM product WHERE active = 1 AND product_line IN ('prepared','packaged')");
  const prepared = count(ctx, "SELECT COUNT(*) n FROM product WHERE active = 1 AND product_line = 'prepared'");
  const withRecipe = count(ctx, "SELECT COUNT(*) n FROM product p WHERE p.active = 1 AND p.product_line = 'prepared' AND EXISTS (SELECT 1 FROM recipe r JOIN recipe_version v ON v.recipe_id = r.id WHERE r.product_id = p.id)");
  const approvers = roleUsers(["super_admin", "owner", "purchase_manager"]);
  const backup = backupStatus(ctx);
  const steps: SetupStep[] = [
    { key: "cashier", label: "Create a login for each cashier", done: roleUsers(["cashier"]) > 0, detail: "The cashier runs the whole day: checks, billing and closing.", link: "/staff" },
    { key: "owners", label: "Add the owners' names for the audit trail", done: count(ctx, "SELECT COUNT(*) n FROM owner_name WHERE active = 1") > 0, detail: "Names only, not logins. The super admin picks one at every sign-in.", link: "/staff" },
    { key: "approver", label: "Add a second login that can approve", done: approvers >= 2, detail: "A purchase order cannot be approved by the person who made it, so approvals need two different logins (for example a purchase manager).", link: "/staff" },
    { key: "menu", label: "Add the menu items", done: sellable > 0, detail: "Made-here dishes, packaged items you sell as bought, and the ingredients.", link: "/menu" },
    { key: "recipes", label: "Give every made-here item a recipe", done: prepared > 0 && withRecipe >= prepared, detail: prepared === 0 ? "Add a made-here item first." : `${withRecipe} of ${prepared} made-here items have a recipe. Without one, stock is not reduced when it sells.`, link: "/menu" },
    { key: "suppliers", label: "Add your suppliers", done: count(ctx, "SELECT COUNT(*) n FROM supplier WHERE active = 1") > 0, detail: "Needed to raise purchase orders and record goods received.", link: "/purchasing" },
    { key: "gst", label: "Set the GST on the bill", done: count(ctx, "SELECT COUNT(*) n FROM billing_config") > 0, detail: "Choose the mode and rate with your accountant. Nothing is assumed.", link: "/menu" },
    { key: "licence", label: "Record your food licence and its expiry", done: count(ctx, "SELECT COUNT(*) n FROM licence") > 0, detail: "So the app can warn you before it expires. Please verify the details with the issuing office.", link: "/safety-check" },
    { key: "tables", label: "Add the tables for QR ordering", done: count(ctx, "SELECT COUNT(*) n FROM dining_table WHERE active = 1") > 0, detail: "Then print the shop QR so customers can order from their table.", link: "/connections" },
    { key: "backup", label: "Switch on daily backups", done: !!backup?.lastOkAt, detail: backup?.lastOkAt ? "A backup has been taken." : "No backup has run yet. Until one does, a fault could lose records.", link: "/audit" },
  ];
  return { steps, done: steps.filter((s) => s.done).length, total: steps.length };
}
