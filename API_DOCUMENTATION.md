# API Documentation

Conventions: JSON over HTTPS; cookie session (`sid`, httpOnly, SameSite=Strict); every non-GET needs header `X-Requested-With: cipl`; money = integer paise; quantities = integer **milli-units of the base unit** (g, ml, pcs; 2.5 kg = 2,500,000). Errors: `{code, message}`. Routes marked **IK** require an `Idempotency-Key` header (8–128 chars); a replay returns the stored response with `Idempotent-Replayed: true`.
*A formal OpenAPI spec will be generated in a later phase; this table is maintained by hand until then.*

| Method & path | Permission | Notes |
|---|---|---|
| GET `/health` | public | |
| POST `/auth/login` · `/auth/logout` · GET `/me` | public / any | lockout after 5 failures / 15 min |
| POST `/users` · `/users/:id/deactivate` | user.manage | |
| POST `/approvals` **IK** · GET `/approvals/:id` · POST `/approvals/:id/decision` | approval.request / approval.view / action-specific | requester can never decide |
| GET `/audit` · `/audit/verify` | audit.view | hash-chain verification |
| POST `/products` · GET `/products` · GET `/products/:id` | product.write / catalog.view | `productLine`: prepared, packaged, input |
| POST `/products/:id/price` | product.write | later changes need `approvalId` of an approved `price_change` request (amount must match) |
| POST `/products/:id/recipe` · GET `/products/:id/recipe-cost` | product.write / catalog.view | each POST creates a new version |
| POST `/suppliers` | supplier.write | |
| POST `/purchase-orders` **IK** · POST `/purchase-orders/:id/approve` · GET `/purchase-orders/:id` | purchase.request / purchase.approve / stock.view | approver ≠ creator; PO never changes stock |
| POST `/grns` **IK** | grn.write | approved PO only; stock += accepted (received − rejected); duplicate `deliveryRef` per supplier rejected |
| POST `/supplier-invoices` | invoice.write | duplicate (supplier, invoice no.) rejected; returns `priceDifferencePaise` vs GRN |
| GET `/stock` · `/stock/ledger/:productId` · `/stock/alerts` | stock.view | |

## Phase 4b: outward documents, counts, variances

All non-GET calls need the `X-Requested-With: cipl` header; POSTs that create records accept an `Idempotency-Key`.

| Method | Path | Purpose |
|---|---|---|
| POST | `/outward-docs` | Raise a staff meal, complimentary, sample, wastage, damage, expiry or supplier return document. Free issues, supplier returns and write-offs over the threshold return `pending_approval` and move no stock. |
| POST | `/outward-docs/:id/issue` | Hand over the stock once approved (`approval_required` otherwise, `already_issued` on repeat). |
| GET | `/outward-docs/:id` | Document with lines and status. |
| GET | `/reports/outward-without-sale?date=YYYY-MM-DD` | Every non-sale outflow for the business day: who, why, what, value, approver. |
| POST | `/counts` | Start a count session. |
| POST | `/counts/:id/lines` | Record a counted quantity (one per product per session). A difference creates a variance. |
| GET | `/variances?status=` | List variances (auditor, partners, inventory manager). |
| POST | `/variances/:id/status` | Move to `investigating` or `explained` (explained needs a reason). |
| POST | `/variances/:id/request-adjustment` | Creates the approval request. |
| POST | `/variances/:id/apply-adjustment` | Posts the adjustment once approved; `stale_count` if stock moved after the count. |

## Point of sale

| Method | Path | Purpose |
|---|---|---|
| POST | `/sales` | Ring up a sale. Body: `lines[{productId, qtyMilli}]`, `payments[{method: cash/upi/card, amountPaise, reference}]`, optional `discountPaise` + `discountApprovalId`. Prices come from the price list. `Idempotency-Key` is required. Errors: `insufficient_stock`, `no_price`, `no_recipe`, `payment_mismatch`, `approval_required`, `approval_used`. |
| GET | `/sales/:id` | Bill with lines, payments, status (completed/voided) and cost of goods. |
| POST | `/sales/:id/void` | Cancel with `approvalId` (an approved `sale_cancel` request for this sale) and `reason`. |
| GET | `/reports/daily-sales?date=` | Net sales, discounts, cost, margin, by payment method and seller, cancelled bills listed apart (partners/auditor). |

## Cash, expenses, UPI

| Method | Path | Purpose |
|---|---|---|
| POST | `/shifts` | Open the till with `openingFloatPaise`. One open shift at a time. |
| GET | `/shifts/current` | Open shift with live drawer figures, or `{open:false}`. |
| POST | `/shifts/:id/close` | `countedCashPaise` (+ `reason` if it differs from expected). Returns expected and variance. |
| POST | `/shifts/:id/verify` | A different person (accountant) confirms the close. |
| GET | `/shifts/:id` | Shift summary. |
| POST | `/cash-movements` | `bank_deposit` (needs slip reference) or `float_topup`. `Idempotency-Key` required. |
| POST | `/expenses` | Record an expense; over the threshold needs `approvalId` of an approved `expense` request. |
| POST | `/upi-settlements` | Import a provider statement (once per statement and per payment reference). |
| GET | `/reports/cash-close?date=` | Shifts and expenses for the business day. |
| GET | `/reports/upi-reconciliation?date=` | Matched, mismatched, unsettled and unexplained UPI payments. |

## Purchasing lists and more reports

| Method | Path | Purpose |
|---|---|---|
| GET | `/suppliers` | Active suppliers. |
| GET | `/purchase-orders` | Orders with supplier, expected cost, approval status and delivery progress (none/partial/complete). |
| GET | `/purchase-orders/:id/detail` | Order lines with item names, units, ordered and accepted quantities. |
| GET | `/grns?supplierId=` | Deliveries with accepted cost and invoice count. |
| GET | `/reports/item-sales?from=&to=` | Quantity, sales, cost and margin per item, subtotalled by product line. Cancelled bills excluded. |
| GET | `/reports/purchases?from=&to=` | Deliveries against invoices: matched, difference, not invoiced. |
| GET | `/reports/stock-valuation` | Batches valued at received cost; expired stock shown apart. |

### New reports
- `GET /reports/stock-ledger?from&to` — every stock movement (item, type, quantity, cost, balance after, source record, person, reason) with totals by movement type; capped at 2000 rows with `truncated`. Needs reports.business, reports.finance, reports.stock or audit.view.
- `GET /reports/discounts-cancellations?from&to` — discounted bills (seller, approver, approval id) and cancelled bills (who, reason, approval id). Needs reports.business, reports.finance or audit.view.
- `GET /reports/expenses?from&to` — expenses by category and payment mode with recorder, receipt and approval. Needs reports.business, reports.finance or audit.view.
- `GET /reports/wastage?from&to` — wastage, damage, expiry, supplier returns, staff meals, complimentary and samples, costed from the ledger. Needs reports.business, reports.finance, reports.stock or audit.view.

### Cash register is per day (D-013)
`/shifts` endpoints now mean the day's single register. `POST /shifts` starts today's day (409 `day_already_opened` if today's was already opened, `shift_already_open` if one is open). Cash sales, cash expenses and cash movements return 409 `previous_day_open` while an earlier day is not closed.

### Supplier payments (D-014)
- `POST /supplier-payments` (needs `supplier.pay.execute`, `idempotency-key` header) body `{ supplierId, amountPaise, method: "cash" | "gpay", reference?, invoiceId?, note?, approvalId? }`. GPay needs `reference`. Cash needs today's register to be started and enough cash in the drawer. Errors: `reference_required`, `exceeds_outstanding`, `shift_required`, `insufficient_cash`, `approval_required`, `approval_mismatch`, `approval_used`.
- `GET /supplier-payments?supplierId` - payments, newest first.
- `GET /reports/supplier-outstanding` - per supplier delivered/invoiced, paid, still to pay, last payment date.

### Menu, counted items, GST (D-015 to D-017)
- `PATCH /products/:id` (product.write): name, categoryCode, barcode, mrpPaise, minStockMilli, maxStockMilli, perishable, saleUnitMilli, saleUnitLabel, packSizeMilli, packLabel, active. SKU, type and base unit never change. `unit_locked` (409) if the sale unit is changed after the item was sold. `active:false` removes an item from the menu; products are never deleted.
- `POST /products` also accepts saleUnitMilli, saleUnitLabel, packSizeMilli, packLabel. `GET /products` now returns the current price, sale unit, pack size and whether a recipe exists.
- `GET /pos/catalog` returns `unitMilli`, `unitLabel`; `availableMilli` is in orders (x1000). Sale quantities are counted in orders; stock falls by orders x unit.
- `POST /grns` lines accept `packs`, `unitsPerPackMilli`, `packsRejected` instead of `qtyReceivedMilli`. Products with a pack size must be received this way (`pack_count_required`). The packet counts are stored on the delivery line.
- `GET /billing-config` (current + history), `POST /billing-config` (billing.config) body `{ gstMode: none|inclusive|exclusive, gstRatePercent?, reason }`. Sales return `taxPaise` and `payablePaise`; payments must equal `payablePaise`. Daily sales report includes `taxPaise`.

### Owners' money (D-018)
- `POST /capital-entries` (capital.record, `idempotency-key`) `{ partnerId, kind: capital_in|loan_in|loan_repayment|drawing|profit_distribution, amountPaise, method: cash|gpay|bank, reference?, note?, approvalId }`. The approval must be a `capital` request for that owner and amount, approved. `profit_distribution` needs an approval raised with `requiredApprovals: 2` (all three owners). Cash needs today's register and moves the drawer. Errors: `approval_required`, `approval_mismatch`, `all_owners_required`, `exceeds_loan`, `insufficient_cash`, `shift_required`, `not_an_owner`, `approval_used`.
- `POST /reserve-movements` `{ direction: to_reserve|from_reserve, amountPaise, reason, approvalId }`: approval raised for subject `reserve` with `requiredApprovals: 2`.
- `GET /reports/partner-accounts` - each owner's capital, loans, withdrawals, profit received; reserve held; recent entries.

## GET /analysis?from=YYYY-MM-DD&to=YYYY-MM-DD
Read-only. Returns period, sales, pos, inventory (byStorage dry/chiller/freezer/unset), purchasing, money, people, flags (ok/warn/bad checks) and integrity. Range up to 366 days; 400 on a bad range; 403 without reports.business, reports.finance or audit.view.

## Product storageType
POST /products accepts `storageType` ("dry" | "chiller" | "freezer"); PATCH accepts it too (null clears). GET /products and /stock return `storage_type` (null = not set).

## POS sign-in
GET /pos/session -> { current, mine }. POST /pos/session/start { password } (401 wrong password, 409 counter_busy). POST /pos/session/end { sessionId?, note? } (note of 5+ chars needed to sign out someone else). GET /pos/sessions?from&to (reports.business, reports.finance or audit.view). POST /sales returns 409 pos_not_signed_in without a POS sign-in.

## Bills and printing
GET /sales?day=YYYY-MM-DD (pos.sell) lists the day's bills. POST /sales/:id/print records a print and returns the bill to print with copyNo (0 = original).

## Business advisor
- GET /playbook; GET /advisor/pricing|scorecard?from&to; GET /advisor/costs|stock|targets; POST /advisor/targets (billing.config); POST /advisor/expense-classes.
- GET /safety/today|licences; POST /safety/temperature|checklist|licences. Out-of-range temperatures need an action note.

- GET /safety/status, /safety/today, /safety/checklist-defs (any signed-in user); POST /safety/checklist-defs (billing.config, reason required, new version); POST /safety/checklist accepts result pass|fail, correctsId; POST /sales returns 423 stop_sale while a critical safety issue is open.

- POST /grns lines accept receiptTempC, conditionOk (+qcNote). GET /quarantine; POST /quarantine, /quarantine/release (stock.adjust.approve, different person), /recall. GET/POST /safety/places (billing.config).

- GET /void-dispositions/pending; POST /void-dispositions { saleLineId, qtyMilli, disposition: discard|return_to_shelf, note }.

- GET /alerts: { day, alerts[{ id, severity, category, title, detail, sourceType, sourceId, nextAction, link }], counts, notCovered }. Read-only.

- POST /sales accepts clientSaleId; a repeat returns the same bill (200). POST /sales/offline-sync { sales[ {clientSaleId, clientAt, expectedPayablePaise, lines, payments} ] } -> per sale synced | duplicate | retry | conflict. GET /offline-conflicts; POST /offline-conflicts/:id/resolve { decision, note }.

- GET /exports/:name?from&to (item-sales, purchases, expenses, wastage, discounts, cancellations, stock-ledger) returns CSV. GET /reviews, GET /reviews/:day/pack, POST /reviews/:day { findings, decisions }.

- Public (no sign-in, rate limited): GET /public/table/:token, POST /public/table/:token/orders { phone, name?, note?, clientKey, lines[{productId, qty}] }, POST /public/orders/view { orderNo, phone }, POST /public/orders/cancel. Staff: GET /table-orders, POST /table-orders/:id/status { status, note? }, POST /table-orders/:id/bill { payments }, GET/POST /tables, POST /tables/:id/rotate, POST /tables/:id/active.

- Shop QR: GET /public/table/:token?table= (a shop token returns the list of tables), POST /public/table/:token/orders accepts `table`. Owners: GET /shop-qr, POST /shop-qr/rotate, POST /shop-qr/active.

- Orders board (staff): GET /orders, POST /orders { orderType: dine_in|takeaway|counter, table?, phone?, name?, note?, clientKey, lines[{productId, qty}] }, POST /orders/:id/status, POST /orders/:id/bill. These replace /table-orders.

- Delivery: POST /public/delivery/:code/orders and /events (HMAC x-signature, no browser header); GET/POST /delivery/partners, POST /delivery/partners/:code { enabled?, storeRef? }, POST /delivery/map { partnerCode, partnerItemId, productId }, POST /delivery/send. Bill a partner order with POST /orders/:id/bill { payments: [] }.
