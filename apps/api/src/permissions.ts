/** Role → permission map. Source of truth for RBAC (see docs/USER_ROLES_AND_PERMISSIONS.md). */
export type RoleCode =
  | "owner"
  | "super_admin"
  | "managing_partner"
  | "cashier"
  | "purchase_manager"
  | "inventory_manager"
  | "accountant"
  | "auditor"
  | "sysadmin";

export const ROLE_PERMISSIONS: Record<RoleCode, readonly string[]> = {
  owner: [
    "stock.view", "supplier.write", "catalog.view",
    "reports.business", "audit.view", "user.manage.view", "approval.view",
    "price.override", "discount.approve", "sale.cancel.approve", "product.write",
    "price.change.approve", "purchase.approve", "supplier.pay.approve",
    "stock.adjust.approve", "freeissue.approve", "expense.approve", "capital.approve",
    "user.manage",
    // The three owners run the outlet themselves with one login each, so they also hold every operating permission.
    // Segregation of duties still holds per transaction: nobody approves, verifies or closes-and-verifies their own.
    "pos.sell", "outward.request", "stock.count", "cash.close", "cash.verify", "expense.write", "approval.request",
    "purchase.request", "grn.write", "invoice.write", "supplier.pay.execute", "billing.config", "capital.record", "reports.finance", "reports.stock", "reports.purchase", "product.supplier_map",
  ],
  super_admin: [], // filled below: the same rights as an owner
  managing_partner: [
    "outward.request", "stock.view", "supplier.write", "catalog.view",
    "pos.sell", "reports.business", "audit.view", "approval.view", "approval.request",
    "discount.approve", "sale.cancel.approve", "product.write", "purchase.request",
    "purchase.approve", "grn.write", "invoice.write", "stock.count",
    "stock.adjust.approve", "freeissue.approve", "expense.write", "cash.close",
  ],
  cashier: ["outward.request", "catalog.view", "pos.sell", "reports.own_shift", "approval.request", "stock.count", "cash.close"],
  purchase_manager: [
    "outward.request", "stock.view", "supplier.write", "catalog.view",
    "purchase.request", "grn.write", "invoice.write", "reports.purchase",
    "approval.request", "expense.write", "product.supplier_map",
  ],
  inventory_manager: ["outward.request", "stock.view", "catalog.view", "grn.write", "stock.count", "product.write", "reports.stock", "approval.request"],
  accountant: [
    "stock.view", "catalog.view",
    "reports.finance", "expense.write", "supplier.pay.execute", "cash.verify",
    "invoice.write", "approval.request", "audit.view",
  ],
  auditor: ["stock.view", "catalog.view", "reports.business", "audit.view", "approval.view"],
  sysadmin: ["user.manage", "system.config", "audit.view"],
};

// the shared super admin login runs and monitors the business (stock, buying, money, reports, approvals, audit) but never works the day itself:
// selling, the day's checks, the shelf count and closing the register belong to the cashier login. The person using it is asked for and recorded by name.
const DAY_WORK = new Set(["pos.sell", "stock.count", "cash.close"]);
(ROLE_PERMISSIONS as Record<string, readonly string[]>).super_admin = ROLE_PERMISSIONS.owner.filter((p) => !DAY_WORK.has(p));

/** Which permission is needed to decide each approval action type. */
/** Stock approvals one person may give themselves, if they hold the approving permission (D-044). */
export const ONE_PERSON_ACTIONS: readonly string[] = ["stock_adjust", "free_issue"];

export const APPROVAL_ACTIONS: Record<string, string> = {
  discount: "discount.approve",
  sale_cancel: "sale.cancel.approve",
  refund: "sale.cancel.approve",
  price_change: "price.change.approve",
  purchase_order: "purchase.approve",
  stock_adjust: "stock.adjust.approve",
  free_issue: "freeissue.approve", // complimentary, sample, staff meal
  expense: "expense.approve",
  supplier_payment: "supplier.pay.approve",
  capital: "capital.approve",
};

export function permissionsFor(roles: readonly string[]): Set<string> {
  const out = new Set<string>();
  for (const r of roles) for (const p of ROLE_PERMISSIONS[r as RoleCode] ?? []) out.add(p);
  return out;
}

export const isRole = (r: string): r is RoleCode => r in ROLE_PERMISSIONS;
