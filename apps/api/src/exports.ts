import type { AuthUser } from "./auth.js";
import { AppError, type Ctx } from "./core.js";
import { canAny, discountsAndCancellations, expenseReport, itemSales, purchaseRegister, stockLedgerReport, wastageAndFreeIssues } from "./reports.js";

/** A spreadsheet runs any cell that starts with = + - @ (or tab/CR) as a formula. Prefix those with an apostrophe so exported text is only ever text. Numbers stay numbers. */
export function csvCell(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return String(v);
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}
export function toCsv(cols: string[], rows: Record<string, unknown>[]): string {
  return `${[cols.map(csvCell).join(","), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(","))].join("\r\n")}\r\n`;
}

type Def = { perms: string[]; build: (ctx: Ctx, from: string, to: string) => { cols: string[]; rows: Record<string, unknown>[] } };
const cols = (c: string[], rows: Record<string, unknown>[]) => ({ cols: c, rows });

/** Every export is a read-only copy of an existing report; money stays in paise and quantities in milli-units so nothing is rounded. */
export const EXPORTS: Record<string, Def> = {
  "item-sales": { perms: ["reports.business", "reports.finance"], build: (c, f, t) => cols(["productId", "name", "line", "qtyMilli", "revenueGrossPaise", "cogsPaise", "marginPaise"], itemSales(c, f, t).items) },
  purchases: { perms: ["reports.business", "reports.finance", "reports.purchase"], build: (c, f, t) => cols(["grnNo", "receivedAt", "supplier", "deliveryRef", "receivedCostPaise", "invoicedPaise", "invoiceNos", "status", "differencePaise"], purchaseRegister(c, f, t).rows) },
  expenses: { perms: ["reports.business", "reports.finance", "audit.view"], build: (c, f, t) => cols(["expNo", "at", "category", "description", "amountPaise", "paidVia", "receiptRef", "approvalId", "recordedBy"], expenseReport(c, f, t).rows) },
  wastage: { perms: ["reports.business", "reports.finance", "reports.stock", "audit.view"], build: (c, f, t) => cols(["ts", "movementType", "docNo", "reasonCode", "reason", "recipient", "product", "uom", "qtyMilli", "costPaise", "issuedBy", "approvalId"], wastageAndFreeIssues(c, f, t).rows) },
  discounts: { perms: ["reports.business", "reports.finance", "audit.view"], build: (c, f, t) => { const r = discountsAndCancellations(c, f, t).discounts as Record<string, unknown>[]; return cols(["billNo", "soldAt", "subtotalPaise", "discountPaise", "seller", "approvalId", "approvedBy"], r); } },
  cancellations: { perms: ["reports.business", "reports.finance", "audit.view"], build: (c, f, t) => { const r = discountsAndCancellations(c, f, t).cancellations as Record<string, unknown>[]; return cols(["billNo", "soldAt", "totalPaise", "reason", "voidedAt", "cancelledBy", "approvalId"], r); } },
  "stock-ledger": { perms: ["reports.business", "reports.finance", "reports.stock", "audit.view"], build: (c, f, t) => { const r = stockLedgerReport(c, f, t, 100000).entries as unknown as Record<string, unknown>[]; return cols(["seq", "ts", "product", "uom", "movementType", "qtyMilli", "costPaise", "balanceAfterMilli", "refType", "refId", "user", "reason"], r); } },
};

export function exportCsv(ctx: Ctx, actor: AuthUser, name: string, from: string, to: string) {
  const d = EXPORTS[name];
  if (!d) throw new AppError("not_found", 404, `Unknown export. Choose one of: ${Object.keys(EXPORTS).join(", ")}`);
  canAny(actor, d.perms);
  const { cols: c, rows } = d.build(ctx, from, to);
  return { filename: `${name}_${from}_to_${to}.csv`, body: toCsv(c, rows), rows: rows.length };
}
