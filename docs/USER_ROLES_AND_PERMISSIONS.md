# User Roles and Permissions

Legend: **V** view · **C** create · **A** approve · **—** none · **own** only own records · **req** may request, cannot approve.
Principle: nobody approves their own restricted transaction (enforced in DB/service layer). Permissions are checked server-side.
Roles are *capabilities*; one person may hold several (e.g., a partner may hold Owner + Purchase Manager) but self-approval is still blocked per transaction.

| Capability | Owner/ Partner | Managing Partner | Cashier | Purchase Mgr | Inventory Mgr | Accountant | Auditor | SysAdmin |
|---|---|---|---|---|---|---|---|---|
| Business-wide dashboards/reports | V | V | own shift | V purchase | V stock | V finance | V all | — (no business data by default) |
| POS sale / payment | — | C | C | — | — | — | — | — |
| Price override / discount ≤ limit | A | A | req | — | — | — | — | — |
| Cancel/refund bill | A | A (≤ limit) | req | — | — | — | — | — |
| Product & recipe master | A | C | V | C (supplier maps) | C | V | V | — |
| Selling-price change | A | req/C* | — | — | — | — | — | — |
| Purchase request | V | C | — | C | C | V | V | — |
| PO approval | A | A (≤ limit) | — | req | — | — | — | — |
| Goods receipt / QC | V | C | — | C | C | V | V | — |
| Supplier invoice entry | V | C | — | C | — | C | V | — |
| Supplier payment | A | req | — | req | — | C (execute after approval) | V | — |
| Stock count / variance entry | V | C | C (closing key items) | — | C | V | V | — |
| Stock adjustment approval | A | A (≤ limit) | — | — | req | — | V | — |
| Free issue (complimentary/sample) | A | A (≤ daily cap) | req | — | req | — | V | — |
| Staff meal | A | A | req | — | — | — | V | — |
| Wastage record | V | C | C | — | C | V | V | — |
| Expenses | A (> limit) | C ≤ limit | — | C (purchase-related) | — | C | V | — |
| Cash close | V | C | C (shift) | — | — | V/verify | V | — |
| Partner capital / loans / profit distribution | A (all 3) | V | — | — | — | C (record) | V | — |
| User management | A | — | — | — | — | — | V | C (no approvals of own) |
| Audit log | V | V | — | — | — | V | V | V (read) |
| System config / backups | A | — | — | — | — | — | V | C |

*Selling price change: requires Owner/Partner approval per FR-PRD-03.*
Default approval matrix (from SRC-B §9, ratify in D-006): new supplier — 2 partners; equipment > ₹5,000 — all 3; reserve use, borrowing, profit distribution, partner compensation, rent/location/model change — all 3 in writing. Numeric limits for discount, refund, adjustment and daily free-issue caps are **proposed in OPEN_QUESTIONS Q-12** and require owner decision.

Account rules: individual accounts, activate/deactivate (no deletion), lockout after repeated failures, optional/required TOTP (FR-AUTH-08), login history visible to Owner and Auditor.
