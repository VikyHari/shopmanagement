export interface Section {
  path: string;
  label: string;
  icon: string;
  /** Visible to anyone holding at least one of these permissions (empty = everyone signed in). */
  perms: string[];
  phase: string;
  description: string;
  backend: string;
  built: boolean;
}

export const SECTIONS: Section[] = [
  { path: "/", label: "Dashboard", icon: "▦", perms: ["reports.business"], phase: "Phase 6", description: "Partner dashboard from the live ledgers.", backend: "", built: true },
  { path: "/safety-check", label: "Safety check", icon: "🛡️", perms: ["pos.sell", "stock.count", "cash.close", "reports.business"], phase: "Phase 6", description: "Todays opening and food safety checks, temperatures, licences and any stop-sale.", backend: "", built: true },
  { path: "/end-of-day", label: "End of day", icon: "🌙", perms: ["pos.sell", "stock.count", "cash.close", "reports.business"], phase: "Phase 6", description: "Close the day in three steps: the closing checklist, what is left on the shelf, then count the cash and close the register.", backend: "", built: true },
  { path: "/pos", label: "POS", icon: "🧾", perms: ["pos.sell"], phase: "Phase 4", description: "Touch billing with cash, UPI and split payments, approved discounts and shift control.", backend: "", built: true },
  { path: "/orders", label: "Orders", icon: "🍽️", perms: ["pos.sell"], phase: "Phase 7", description: "Every order in one place: customers' QR orders and orders you take yourself. Accept, serve and bill them. Owners print and rotate the shop QR.", backend: "/orders", built: true },
  { path: "/connections", label: "Logins & setup", icon: "🔗", perms: ["billing.config"], phase: "Phase 7", description: "Connect Swiggy, Zomato and other delivery apps, print the shop QR code, and set the tables customers can choose.", backend: "/delivery/partners", built: true },
  { path: "/staff", label: "Staff logins", icon: "👥", perms: ["user.manage"], phase: "Phase 7", description: "Create a login for each cashier or other staff member, and switch a login off when someone leaves.", backend: "/users", built: true },
  { path: "/menu", label: "Menu & billing", icon: "🍗", perms: ["product.write", "billing.config"], phase: "Phase 4", description: "Add or change items, prices, order counts and the GST on the bill.", backend: "", built: true },
  { path: "/inventory", label: "Inventory", icon: "📦", perms: ["stock.view", "stock.count"], phase: "Phase 4", description: "Live stock and alerts, outward documents, physical counts.", backend: "", built: true },
  { path: "/purchasing", label: "Purchasing", icon: "🚚", perms: ["purchase.request", "grn.write", "purchase.approve", "supplier.pay.execute"], phase: "Phase 4", description: "Purchase orders, approvals, goods receipt, supplier invoices, supplier payments by cash or GPay.", backend: "", built: true },
  { path: "/finance", label: "Finance", icon: "💰", perms: ["cash.close", "cash.verify", "expense.write", "reports.business", "reports.finance"], phase: "Phase 5", description: "Cash shifts and close, expenses, UPI reconciliation.", backend: "", built: true },
  { path: "/approvals", label: "Approvals", icon: "✔", perms: ["approval.request", "approval.view"], phase: "Phase 4", description: "Requests waiting for you, and the status of your own.", backend: "", built: true },
  { path: "/reports", label: "Reports", icon: "📊", perms: ["reports.business", "reports.finance", "reports.stock", "reports.purchase"], phase: "Phase 6", description: "Nine reports with CSV download and print. The rest of the 18 mandatory reports, and PDF/Excel, come later.", backend: "", built: true },
  { path: "/analysis", label: "Analysis", icon: "📈", perms: ["reports.business", "reports.finance", "audit.view"], phase: "Phase 6", description: "Sales, POS, inventory by storage type, purchasing, money, people and control checks.", backend: "", built: true },
  { path: "/advisor", label: "Business advisor", icon: "🎯", perms: ["reports.business", "reports.finance", "product.write", "stock.view"], phase: "Phase 6", description: "Pricing from real costs, scorecard against targets, food safety records and a playbook of dos and don'ts.", backend: "", built: true },
  { path: "/ai", label: "AI Assistant", icon: "✦", perms: ["reports.business"], phase: "Phase 6", description: "Questions and alerts over verified records, with source transactions shown.", backend: "Not built yet.", built: false },
  { path: "/audit", label: "Audit", icon: "🛡", perms: ["audit.view"], phase: "Phase 4", description: "Audit log and hash-chain verification.", backend: "", built: true },
];
