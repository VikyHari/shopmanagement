# To-Be Business Process

Principle: **every outward movement has a reference; every inward movement has an authorised receipt; corrections are new entries, never edits.**

## 1. Procure-to-pay
`Purchase Request (Purchase Mgr) → Approval (per limit; not by requester) → Purchase Order → Goods Receipt (against an approved PO only; qty, batch, expiry, QC) → Stock Inward (ledger +) → Supplier Invoice (unique supplier+invoice no; attachment) → 3-way match (PO/GRN/Invoice) → Payment (approved) → Reconciliation`
- Stock increases **only** on an authorised GRN line. Partial/rejected/damaged qty recorded separately. Supplier return = outward ledger entry with debit note.

## 2. Order-to-cash (POS)
`Open shift (cash float) → Build order (items/combos, price from master) → Discount/override (permission/approval) → Take payment (cash/UPI/split) → Atomic commit {bill, payment, revenue, recipe-based stock deduction (FEFO), audit} → Print/share bill`
- Idempotency key per order prevents double bills. Cancel/refund = reversal entries with reason + approval; original stays visible.
- A sale cannot complete without payment or an approved credit record.
- UPI is "pending-verified" until matched to provider/settlement record; screenshot never proves payment.

## 3. Production & wastage
Prep batch (recipe version, ingredients consumed, expected vs actual output) → wastage entries with reason → daily theoretical-vs-actual consumption comparison.

## 4. Non-sale outward (free-issue control)
Staff meal, complimentary, sample, wastage, damage, expiry, supplier return, transfer — each is a typed document with reason, qty, value, responsible user and approver (≠ self). Daily "outward without sale" report.

## 5. Stock control
Daily reconcile of key items; weekly full physical count (SRC-B §8). Count vs system → **variance record** → reason → investigation → approval → adjustment entry. Shortages never silently erased.

## 6. Cash & finance
Opening cash → cash sales/receipts − expenses − refunds − deposits/withdrawals = expected cash; count physical; variance needs reason and notifies partners. UPI/bank reconciled separately. Partner capital, contributions, loans in separate ledgers. Reserve spend requires all-3 approval.

## 7. Shift handover & closing
Handover = both parties count cash and confirm in log. Closing checklist drives day-close; closing report auto-emailed/pushed to partners.

## 8. Governance
Approval matrix (default from SRC-B §9) enforced by the system; decisions logged with approvers, amount, reason.

## 9. Day gates
System reports at Day 30/45/60/75/100 using actual data (sales, margin, break-even, stock loss, cash variance, capital position).

## 10. Offline
POS keeps working offline (PWA queue). Bills get device-block numbers + client UUIDs; sync is idempotent; "pending sync" visible; reconciliation report after reconnect. Fallback paper procedure documented in the user manual.
