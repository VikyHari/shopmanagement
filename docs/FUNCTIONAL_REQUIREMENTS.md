# Functional Requirements Register

Priority: **P0** = required for pilot go-live / acceptance criteria · **P1** = needed in first month · **P2** = later.
Status for every row is tracked in `REQUIREMENTS_TRACEABILITY.md` (generated from this file by `tools/gen_traceability.py`). Row format must stay `| FR-… | description | priority | module |`.

| ID | Requirement | Pri | Module |
|---|---|---|---|
| FR-AUTH-01 | Individual login accounts with salted slow-hash passwords (argon2/bcrypt); no shared logins | P0 | Auth |
| FR-AUTH-02 | Eight roles with role-based permissions (see USER_ROLES_AND_PERMISSIONS) | P0 | Auth |
| FR-AUTH-03 | Session management: expiry, revoke, single-device option for POS | P0 | Auth |
| FR-AUTH-04 | Login history and failed-login tracking with lockout/backoff | P0 | Auth |
| FR-AUTH-05 | Activate/deactivate accounts (never delete users with history) | P0 | Auth |
| FR-AUTH-06 | Approval workflow engine with configurable thresholds; approver ≠ requester | P0 | Auth |
| FR-AUTH-07 | Password reset by admin/owner with audit; user must change on next login | P1 | Auth |
| FR-AUTH-08 | Optional TOTP two-factor, mandatory for Owner/Partner & Admin accounts | P1 | Auth |
| FR-PRD-01 | Product master: ID, name, category, SKU/barcode, UoM, purchase & consumption units + conversion, price, tax, min/max stock, supplier mapping, active flag | P0 | Product |
| FR-PRD-02 | Categories (raw, frozen, veg, chicken, dairy, bakery, beverages, packaging, finished, cleaning) incl. veg/non-veg flag | P0 | Product |
| FR-PRD-03 | Price changes are versioned (effective-dated), permissioned and audited; historical bills keep their price | P0 | Product |
| FR-PRD-04 | Recipe/BOM with versions; cost roll-up (ingredient + packaging + expected wastage %), margin, expected consumption | P0 | Product |
| FR-PRD-05 | Sale snapshots the recipe version used; historic sales keep linkage | P0 | Product |
| FR-PRD-06 | Support both lines from v1: recipe items (prepared) and direct-sale items (packaged, with batch/expiry); `product_line` tag on every product; same bill can mix both | P0 | Product |
| FR-PRD-08 | Packaged items hold MRP; selling above MRP is blocked without approval | P1 | Product |
| FR-RPT-03 | Every sales, margin, stock, wastage report filterable and subtotalled by product line | P1 | Reports |
| FR-PRD-07 | Combo definitions (components + combo price) deduct each component's stock | P0 | Product |
| FR-PUR-01 | Purchase request → approval → PO → GRN → QC → inward → invoice → payment → reconciliation | P0 | Purchase |
| FR-PUR-02 | PO creation never changes stock; only an authorised GRN line does | P0 | Purchase |
| FR-PUR-03 | Partial deliveries, rejections, damaged qty, price differences vs PO | P0 | Purchase |
| FR-PUR-04 | Reject duplicate supplier invoice (supplier + invoice no) and duplicate GRN (idempotency) | P0 | Purchase |
| FR-PUR-05 | Batch no., mfg & expiry dates captured at receipt; invoice image/PDF attachment | P0 | Purchase |
| FR-PUR-06 | Supplier returns with debit note and outward ledger entry | P1 | Purchase |
| FR-PUR-07 | Outstanding supplier payables and payment recording (approval required) | P0 | Purchase |
| FR-INV-01 | Append-only stock ledger; balances derived from entries; never overwritten | P0 | Inventory |
| FR-INV-02 | Stock equation Closing = Opening + Inward + Production-in − Consumption − Outward − Wastage − Returns, shown per item/day | P0 | Inventory |
| FR-INV-03 | Batch & expiry tracking; FEFO (perishables) / FIFO consumption | P0 | Inventory |
| FR-INV-04 | Low-stock and expiry alerts | P0 | Inventory |
| FR-INV-05 | Stock valuation (weighted-average or FIFO layer; method to approve) | P1 | Inventory |
| FR-INV-06 | Physical count sessions → variance records → reason → investigation → approval → adjustment entry | P0 | Inventory |
| FR-INV-07 | Item-wise movement history; every entry has a reference doc | P0 | Inventory |
| FR-INV-08 | Block negative stock by default (policy-configurable with approval) | P0 | Inventory |
| FR-INV-09 | Barcode/QR scanning (camera) for receive and count | P2 | Inventory |
| FR-POS-01 | Touch-friendly POS: item grid, qty, auto price, combo, tax | P0 | POS |
| FR-POS-02 | Unique order number and bill; no duplicate bills (idempotency key) | P0 | POS |
| FR-POS-03 | Cash, UPI and split payments recorded separately | P0 | POS |
| FR-POS-04 | Discounts require permission; over-limit needs approval; reason mandatory | P0 | POS |
| FR-POS-05 | Atomic sale commit: bill + payment + revenue + recipe deduction + audit in one DB transaction | P0 | POS |
| FR-POS-06 | Cancellation and refund as reversal entries with reason and approval; originals visible | P0 | POS |
| FR-POS-07 | Reprint is logged and marked "DUPLICATE" | P0 | POS |
| FR-POS-08 | Shift open/close with cash float and handover | P0 | POS |
| FR-POS-09 | No completed sale without payment or approved credit | P0 | POS |
| FR-POS-10 | UPI status: pending/verified/failed; verification via provider callback or settlement match, never screenshot | P1 | POS |
| FR-POS-11 | Offline-capable POS with idempotent sync and pending-sync indicator | P0 | POS |
| FR-FRE-01 | Typed outward documents: staff meal, complimentary, sample, wastage, damage, expiry, supplier return, transfer | P0 | FreeIssue |
| FR-FRE-02 | Complimentary/staff-meal/sample need approver ≠ requester and per-user/day limits | P0 | FreeIssue |
| FR-FRE-03 | Every stock-ledger outflow must reference a valid document (DB constraint) | P0 | FreeIssue |
| FR-FRE-04 | Daily report of all outward movements that are not sales | P0 | FreeIssue |
| FR-CSH-01 | Cash register with opening balance, cash sales, expenses, refunds, deposits/withdrawals, petty cash | P0 | Finance |
| FR-CSH-02 | Daily cash close: expected vs counted, variance record with reason, partner notification | P0 | Finance |
| FR-CSH-03 | UPI/bank reconciliation separate from cash | P0 | Finance |
| FR-CSH-04 | Expenses with category, payer, reason, method, proof, approval | P0 | Finance |
| FR-CSH-05 | Partner capital, contributions, loans ledgers; reserve account with all-3 approval | P0 | Finance |
| FR-CSH-06 | Profit distribution requires all-3 approval and respects reserve | P1 | Finance |
| FR-PRO-01 | Production batch: recipe version, ingredients consumed, expected vs actual output, wastage | P0 | Production |
| FR-PRO-02 | Wastage reasons; daily/product/employee wastage reports; repeated-wastage alerts | P1 | Production |
| FR-PRO-03 | Theoretical vs actual consumption comparison | P1 | Production |
| FR-SUP-01 | Supplier master: contact, products, rates, credit terms, history | P0 | Supplier |
| FR-SUP-02 | Supplier price comparison and price-change alerts | P1 | Supplier |
| FR-SUP-03 | Suppliers never auto-selected or auto-paid | P0 | Supplier |
| FR-AST-01 | Fixed-asset register (serial, warranty, location, maintenance, status) | P1 | Assets |
| FR-AST-02 | Maintenance and warranty-expiry alerts | P2 | Assets |
| FR-AST-03 | Recurring expenses (rent, electricity, LPG, salary) and meter readings | P1 | Assets |
| FR-AI-01 | AI Q&A over verified records only; answers cite source transactions; no invented numbers | P1 | AI |
| FR-AI-02 | Rules-based alerts (cancellations, discounts, refunds, adjustments, complimentary, cash diff, duplicates, price anomalies, expiry, off-hours) with explanation and source links | P0 | AI |
| FR-AI-03 | AI is advisory only: cannot approve, delete, change prices or close exceptions | P0 | AI |
| FR-AI-04 | Break-even and margin analytics from actual data | P1 | AI |
| FR-DSH-01 | Partner dashboard: business, inventory, financial, operational overviews from the same ledgers | P0 | Dashboard |
| FR-DSH-02 | Daily/weekly/monthly views; day-30/45/60/75/100 review pack | P1 | Dashboard |
| FR-DSH-03 | Capital position: invested, spent, reserve, bank, stock value, supplier dues | P0 | Dashboard |
| FR-RPT-01 | 18 mandatory reports (daily sales, item sales, category sales, cash close, UPI recon, inward, supplier outstanding, stock ledger, variance, wastage, complimentary, discount/refund, expense, employee activity, P&L, partner capital, asset register, audit exceptions) | P0 | Reports |
| FR-RPT-02 | Export PDF, Excel, CSV; each shows date range, generated time, source record IDs | P0 | Reports |
| FR-AUD-01 | Append-only audit log (who/what/when/old/new/reason/approval/related ID/device); DB-enforced immutability | P0 | Audit |
| FR-AUD-02 | Hash-chained audit entries for tamper evidence | P1 | Audit |
| FR-AUD-03 | Completed financial/inventory transactions cannot be updated or deleted; corrections via reversal/adjustment | P0 | Audit |
| FR-AUD-04 | Idempotency keys on all state-changing financial endpoints | P0 | Audit |
| FR-REL-01 | Automated encrypted backups, off-site copy, tested restores | P0 | Reliability |
| FR-REL-02 | Error logging, health monitoring, migrations with rollback plan | P0 | Reliability |
| FR-REL-03 | Export of all critical data in open formats | P1 | Reliability |
| FR-UI-01 | Design system tokens (Lemon/Charcoal/Lavender), dark default, light toggle | P0 | UI |
| FR-UI-02 | Responsive desktop/tablet/mobile; status never conveyed by colour alone | P0 | UI |
| FR-CMP-01 | Daily opening/closing checklists incl. fridge temps, oil change log (food-safety record) | P1 | Compliance |
| FR-CMP-02 | Configurable GST/tax rates and HSN/SAC on products; tax-inclusive/exclusive pricing | P1 | Compliance |
| FR-GOV-01 | Decision log with approvers, amount, reason; approval matrix enforced by system | P1 | Governance |
