# Database Design (v0.1 — proposed)

Engine: SQLite (WAL, foreign keys ON, strict tables) with a clean path to PostgreSQL (D-003).
Conventions: ids = time-sortable text (base36 time + random, `newId()`); money = INTEGER paise; quantity = INTEGER in milli-units of the base unit (base units g, ml, pcs; 1.5 kg = 1,500,000; 2 pcs = 2,000), converted for display via `uom`; timestamps = UTC ISO-8601 text; every table has `created_at`, `created_by`.

## Immutability model
- **Ledger tables** (`stock_ledger`, `cash_ledger`, `payment`, `audit_log`, `sale`, `sale_line`, `grn`, `grn_line`, …) are INSERT-only. `BEFORE UPDATE` and `BEFORE DELETE` triggers `RAISE(ABORT)`.
- Status that must change (e.g., PO approved → received) lives in **separate event tables** (`*_status_event`) so history is preserved.
- Corrections: `reversal_of` FK to the original row + new compensating row.
- `audit_log` rows carry `prev_hash` and `row_hash` (SHA-256 chain) → tamper evidence.
- `idempotency_key(key, scope, request_hash, response_ref, created_at)` UNIQUE(scope,key).

## Entity groups
**Identity:** `user`, `role`, `user_role` (role→permission map lives in code: `apps/api/src/permissions.ts`), `session`, `login_attempt`, `totp_secret`, `approval_policy`, `approval_request`, `approval_decision` (CHECK requester ≠ approver).
**Master:** `product`, `product_category`, `uom`, `uom_conversion`, `product_price` (effective-dated), `tax_rate`, `recipe`, `recipe_version`, `recipe_line`, `combo`, `combo_line`, `supplier`, `supplier_product_rate`, `asset`, `location`.
**Purchasing:** `purchase_request(+line)`, `purchase_order(+line)`, `grn(+line: batch_no, mfg_date, expiry_date, qty_received, qty_rejected, qc_status)`, `supplier_invoice` UNIQUE(supplier_id, invoice_no), `supplier_payment`, `supplier_return`, `attachment`.
**Inventory:** `batch`, `stock_ledger` (id, ts, product_id, batch_id, qty_delta, uom, movement_type, ref_type, ref_id **NOT NULL**, unit_cost, balance_before, balance_after, user_id, approval_id, reason), `count_session`, `count_line`, `variance` (+ `variance_status_event`), `outward_doc` (type: staff_meal|complimentary|sample|wastage|damage|expiry|supplier_return|transfer), `production_batch`, `production_line`.
**Sales:** `shift`, `sale` (order_no UNIQUE, status via `sale_status_event`), `sale_line` (price & recipe_version snapshot), `payment` (method cash|upi|…, status, provider_ref UNIQUE), `refund`, `discount_event`, `bill_print_log`, `offline_device`, `bill_number_block`.
**Finance:** `cash_ledger`, `cash_close`, `cash_variance`, `expense`, `expense_category`, `bank_account`, `bank_statement_line`, `reconciliation_match`, `partner`, `partner_capital_ledger`, `partner_loan`, `reserve_ledger`, `meter_reading`, `recurring_expense`.
**Intelligence & ops:** `alert` (rule_id, explanation, severity, status via events), `alert_source` (links to transactions), `exception` , `checklist_run`, `temperature_log`, `oil_log`, `decision_log`, `report_run`.

**Implemented so far:** migrations `0001` (identity/audit/idempotency) and `0002` (uom, category, product with `product_line` prepared|packaged|input, product_price, recipe/version/line, supplier, purchase_order/po_line/po_status_event, grn/grn_line, batch, supplier_invoice, stock_ledger, views `v_stock_balance`, `v_batch_balance`). Costs are stored as total paise per received batch and prorated with exact integer maths (no per-unit float cost).

## Key integrity rules (DB-level)
1. `stock_ledger.ref_type/ref_id` NOT NULL and must exist in the referenced table (FK per type via typed link tables or deferred trigger).
2. `stock_ledger.balance_after = balance_before + qty_delta`, serialised per product/batch inside the transaction; no negative balance unless approved (CHECK + policy).
3. Inward movements require `grn_line_id`; outward require `sale_line` or `outward_doc`.
4. `sale.status='completed'` requires ≥1 completed `payment` or approved `credit_doc` (enforced in service + deferred trigger).
5. `approval_decision.approver_id <> approval_request.requester_id`.
6. `supplier_invoice` UNIQUE(supplier_id, invoice_no); `grn` UNIQUE(po_id, delivery_ref).
7. Derived views: `v_stock_balance`, `v_cash_expected`, `v_daily_sales`, `v_outward_without_sale`, `v_exceptions`. Dashboards and reports read only from these.

## Backup/migration
Versioned SQL migrations (`migrations/NNNN_name.sql`), applied only after backup; rollback = restore + documented down-notes. Details in `DEPLOYMENT_GUIDE.md` (Phase 8).

*Open design decisions:* valuation method (weighted-avg vs FIFO layers), quantity scale, GST model, business-day cut-off. Tracked in `OPEN_QUESTIONS.md`.

### supplier_payment (migration 0006)
Append-only. supplier, amount (paise), method cash or gpay, GPay reference (required for gpay), the day's register (required for cash), optional invoice, note, optional approval, who paid, when. Cash payments reduce the day's expected cash.

### Migration 0007
product: sale_unit_milli, sale_unit_label, pack_size_milli, pack_label. grn_line: packs_received, packs_rejected, units_per_pack_milli. sale_line: unit_milli. sale: tax_mode, tax_rate_bp, tax_paise (total_paise stays the amount before added GST; exclusive GST is paid on top). New append-only billing_config (GST history). v_sale_unbalanced now compares payments with total plus exclusive GST.

### Migration 0008
capital_entry (owner, kind, amount, cash/gpay/bank, reference, register for cash, approval, recorder) and reserve_movement, both append-only. Database triggers require an approved `capital` request, and require two approvals (all three owners) for profit distribution and reserve moves.

## Migration 0009: storage type
`product.storage_type` TEXT, CHECK in ('dry','chiller','freezer'), NULL = not set.

## Migration 0010: pos_session
pos_session(id, user_id, app_session_id, started_at, ended_at, ended_by, end_reason, force_note). One open row per user; rows are permanent (no delete, closed once). sale.pos_session_id links each bill to the sign-in.

## 0013-0014 advisor and food safety
- business_target, expense_class (append-only); temp_log, checklist_done, licence (append-only).

## 0015 safety gate
- checklist_def (append-only, versioned); checklist_done + result, corrective_action, def_version, corrects_id; licence + required.

## 0016 quarantine and places
- grn_line + receipt_temp_c10, condition_ok; batch_hold (append-only); storage_place (append-only).

## 0017 void_disposition
- void_disposition (append-only; only for lines of cancelled bills).

## 0018 offline sales
- sale + client_sale_id (unique), offline, client_at; offline_conflict and offline_conflict_resolution (append-only).

## 0019 business reviews
- business_review (append-only): checkpoint_day, period, snapshot_json, findings, decisions, reviewed_by.

## 0020 table orders
- dining_table (token, active); table_order, table_order_line, table_order_event (append-only; status = newest event; one sale per order).

## 0021 shop QR
- shop_qr: one row (token, active). Customers choose the table on the page.

## 0022 orders board
- table_order gains source (qr|staff), order_type (dine_in|takeaway|counter), placed_by; table_id and phone become optional for staff orders. Lines and events rebuilt with the same append-only triggers.

## 0023 delivery partners
- delivery_partner, delivery_item_map, delivery_outbox + delivery_outbox_attempt (append-only); sale_payment method gains partner; table_order gains partner_code/partner_order_id and source partner, order_type delivery; order lines may be unmatched.
