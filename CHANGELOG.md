# Changelog

## 2027-01-01: reduced launch menu, loaded fries, recipe SOPs

- Menu cut to 25 items: 6 signature loaded fries, 4 fried snacks, 2 burgers, 2 sandwiches, 3 hot and 5 cold beverages, 3 combos (migrations 0038, 0039).
- Loading the menu file stops if an item code already belongs to another item (a clash had linked the Milo drinks to the wrong ingredient; fixed on the live site).
- Recipe SOPs and costing are generated from the menu file and kept outside git.

## 2026-12-29: hot drinks and buns

- New sections Hot drinks and Buns (migration 0033), also on the public page.

## 2026-12-29: new menu

- Menu sections Maggi, Momos, Waffles and Ice cream (migration 0032), shown on the public page too; pizza toast and pasta dropped.
- Loading the menu file before the first bill now updates prices and recipes and takes removed dishes off the menu (D-046).

## 2026-12-29: renamed to Moon :11 Cafe

- The cafe (was BITE ARENA) now shows the Moon :11 Cafe name, logo, icons and tagline "Where Taste Meets Moonlight" in the app, receipt, customer menu and public page. CIPL Turf stays as the venue name; the web address is unchanged.
- Colour theme changed to match the logo: black, white and moon greys, with no brown (replaces cream and espresso).

## Unreleased
- Stock actions by one person (D-044): an owner or partner issues free items, supplier returns and large write-offs, adjusts stock after a count and approves their own purchase order without a second person. Staff without that permission still need one owner.
- Owners' Dashboard lists cancelled bills of the last 30 days: bill, amount, why, when and who.
- Cancel a paid bill from the till (POS > Today's bills) in one step: give a reason and it is cancelled against your name, showing the money to give back. No second approval (D-043). If the day is already closed it warns that the cash given back is in no day's figures.
- Public website restyled after the layout the owners chose: menu button, plate hero, visit strip, About card, gallery (drawings until real photos arrive), food-outline background and pill-labelled questions.
- Public website rebuilt: animated hero, about, menu with tabs and real ingredients, how it is made, how to order, questions and contact; scroll effects in `visit.js`, still readable without it and calm when the phone asks for reduced motion.
- Public website at `/visit/`: one page about the cafe (opening menu, address, hours, Google map), with search tags, `robots.txt` and `sitemap.xml`. The till's offline cache leaves it alone.
- Customer QR orders can be limited to the cafe Wi-Fi (D-042), off until switched on: staff save the connection with "This is the cafe Wi-Fi" (Orders or Logins & setup); away from it the order page shows the network name and password and refuses the order. Rate limits are higher for the cafe's own shared address.
- GST added on top of prices (exclusive) is the shop default (D-041); the customer QR page shows the price, the GST and the total; the menu rehearsal test runs with GST on top.
- Buy, stock and menu made clear: the sidebar is grouped (Today, Stock and menu in the order goods travel, Money and reports, Shop settings); a Buy, Stock, Menu strip on all three screens; Menu and billing lists only what is sold and shows per item whether it can be billed now (out of stock, no recipe, no price) with what to do; ingredients moved to Inventory (add and edit there); `GET /products` now returns `orders_now`.
- Whole-system polish: "Get your shop ready" checklist on the Dashboard (`GET /setup/status`, reads records only); one consistent set of menu icons; unbuilt screens hidden from the menu; skip-to-content link, page titles and focus on screen change; a safety net so one broken screen cannot blank the app; installable app (manifest); browser security headers (CSP, no framing, HSTS, nosniff) on every response.
- Guided working day: `GET /day/status` works out the stage (idle, opening, ready, trading, closing, closed) from existing records; screens follow it (locked when not needed, owner screens hidden from whoever runs the day), a progress strip with the next step, a second-monitor window (`/orders?station=orders`), a "Before you sign out" dialog, and an End of day screen.
- Free go-live kit: deploy/ (setup, update, Caddy, systemd, Drive backup sync), docs/GO_LIVE.md, TRUST_PROXY=1 so rate limits are per visitor behind the proxy.
- Shop-PC go-live (free): deploy/windows (gateway, start, autostart, Cloudflare Tunnel) and docs/GO_LIVE_SHOP_PC.md.

## [Unreleased]
### Added
- Discovery baseline: `docs/` (13 required docs + `FILE_INVENTORY.md`).
- Design system: tokens + 4 guideline docs. Dashboard prototype built in React (`apps/web`, Vite + TS, sample data, dark/light theme); the earlier static HTML prototype was removed at the owner's request.
- Foundation (`apps/api`, `migrations/0001_foundation.sql`): users/roles/sessions, argon2id login with lockout, approval engine (approver != requester, multi-approver), hash-chained append-only audit log, idempotency keys, DB immutability triggers, CSRF header guard, 27 tests.
- Phase 4a (`migrations/0002`, `catalog.ts`, `purchasing.ts`, `inventory.ts`): product master with prepared/packaged/input lines, effective-dated prices (approval-gated changes, MRP guard), versioned recipes with cost roll-up, suppliers, PO -> approval -> GRN (accepted qty only) -> supplier invoice (duplicate rejected), append-only stock ledger with chained balances, FEFO issuing, stock alerts, API routes. 53 tests.
- Web: sidebar navigation now works (React Router, one URL per section). Sections other than the dashboard show an honest "not built yet" page. Previously the links were inert `href="#"` placeholders. 7 web tests.
- Typography: Poppins (400/500/600/700) used app-wide, self-hosted via @fontsource/poppins; token `--font` updated.
- Tracking files: status, tasks, traceability (generator in `tools/`), bugs, changelog.
- Phase 4b (`migrations/0003`, `outward.ts`, `stockcount.ts`, `policy.ts`): typed outward documents (free issues, supplier returns and large write-offs need another person's approval; small write-offs need a reason code), per-user daily cap, no expired stock for free issues, daily outward-without-sale report, physical counts with blind entry, variance workflow (open > investigating > explained > adjustment requested > adjusted), approved adjustments that fail if stock moved after the count, surplus becomes a batch. DB triggers block unapproved ledger movements. 19 new tests (72 total). Limits are placeholders until Q-12.
- POS backend (`migrations/0004`, `sales.ts`): atomic sale (price from price list, recipe or packaged deduction, payments that must equal the bill, audit) rolled back entirely on any failure; discounts need another person's single-use approval; cancellation is an approved `sale_void` row, never an edit; COGS read from the stock ledger; daily sales report. Ledger rows must now cite a real sale line. 12 new tests (84 total). No POS screen, shifts or tax yet.
- T-015 backend (`migrations/0005`, `cash.ts`, `upi.ts`): shifts with opening float and one-till rule, cash movements (bank deposit, top-up), expenses (approval over placeholder threshold; cash expenses leave the drawer), close with counted vs expected and mandatory reason, frozen close figures, verification by another person, UPI settlement import and reconciliation. Cash sales now require an open shift. 10 new tests (94 total).
- Screens (web): sign-in gate and role-based menu; live partner dashboard (sales, hourly chart vs yesterday, payment split, UPI status, alerts, controls) replacing the sample-data prototype; POS (tiles, bill, split payments, discount request, open shift); Inventory (stock, alerts, outward documents, counts, count differences workflow); Finance (shift close, deposits, expenses, day report, verify, UPI import and reconciliation); Approvals inbox; Audit log with chain verification. API additions: GET /approvals, /pos/catalog, /dashboard. `npm run dev:demo -w @cipl/api` loads clearly labelled invented demo data. Purchasing, Reports and AI screens remain placeholders.
- Purchasing screen (orders, approve, receive goods with rejected quantity and expiry, supplier invoice with difference warning, add supplier) and Reports screen (daily sales, item-wise sales and margin by product line, stock value, stock out without a sale, count differences, cash close, UPI reconciliation, purchases and invoices; CSV download and print). New API: GET /suppliers, /purchase-orders, /purchase-orders/:id/detail, /grns, /reports/item-sales, /reports/purchases, /reports/stock-valuation. 4 new API tests, 4 new web tests.
- Three owner logins (D-012): Owner role now holds every operating permission; `create-owners.ts` creates the three personal logins; new report "Activity by person" (sales, discounts, cancellations, free issues, write-offs, counts, expenses, deliveries, orders, approvals given and asked, shifts, sign-ins, recorded actions) with a per-person action trail. 4 new API tests (105 total).
- Backup/verify/restore tool (`backup.ts`, npm scripts `backup`, `backup:verify`, `backup:restore`); restore refuses unverified or tampered backups. 3 new tests (108 total).
- Reports: Stock movements (ledger) and Discounts and cancelled bills (11 reports now). 2 new API tests (110 total).
- Reports: Expenses by category and Wastage and free issues (13 reports). 1 new API test (111 total).
- One cash register per business day (D-013): register number is DAY-<date>; second register on the same day refused (`day_already_opened`); unclosed earlier day blocks new cash (`previous_day_open`). Screens say Day, not Shift. API routes keep the `/shifts` path. 1 new test.
- Reports: Download Excel (.xls workbook, money as numbers); CSV, Excel and print now carry report name, period, generated time and person. Print / Save as PDF. 1 new web test (16 total).
- Supplier payments by cash or GPay (migration 0006, D-014): append-only, cash leaves the day's drawer, GPay needs the reference, cannot overpay, large payments need another owner's approval; Supplier outstanding report (14 reports); Purchasing screen payment panel. 4 API tests and 1 web test.
- Menu and billing editor (D-015 to D-017, migration 0007): add/edit/remove items, prices (changes via approval), recipes, order counts (4 nuggets for Rs 50), packet sizes with packets x pieces on delivery, bill-level GST with history; POS shows GST and charges the payable total. 5 API and 4 web tests.
- Owners' money (D-018, migration 0008): capital, loans, repayments, withdrawals, profit distribution and reserve, each approved by another owner (all three for distribution and reserve); cash entries move the drawer; Owners' money panel on Finance and Owners' accounts report (15 reports). 5 API and 1 web test.

## 2026-12-08 - Analysis page and storage types (D-019)
- New Analysis page (/analysis): period presets, tabs Overview, Sales, POS, Inventory, Purchasing, Money, People, Checks; every control check shows OK / Check / Problem with icon and text; print to PDF.
- Inventory is now split into Dry stock, Chiller and Freezer (migration 0009); set in Menu and billing, filter and column on Inventory, storage column in the stock valuation report.
- API: GET /analysis?from&to (up to 366 days; needs reports.business, reports.finance or audit.view); products accept/return storageType.

## 2026-12-08 - Printable bill at the POS
- After each sale the bill is shown on the POS with a Print bill button (80 mm till-roll layout; only the bill prints). Optional "Print automatically after each bill". Reprints are marked DUPLICATE COPY n.
- Responsive layout pass: phone menu, scrollable filters and tabs, tables scroll inside their card.

## 2026-12-09 - POS sign-in and sign-out (D-020)
- Taking orders needs a POS sign-in with the person's own password; Sign out of POS ends it. One person at a time; forced sign-out needs a reason. App logout/expiry also ends it. Every bill stores its POS sign-in (migration 0010).
- Analysis > POS lists who was at the POS, when, how it ended, bills and sales.

## 2026-12-09 - Automatic backups (D-021)
- Server backs up every 6 h, verifies, keeps 30, optional second copy (BACKUP_COPY_DIR), AUTO_BACKUP=off to disable. Migration 0011 backup_run records each attempt; Analysis check "Automatic backups are running and verified".

## 2026-12-09 - Reprint any bill (D-022)
- POS: Today's bills list with Print/Reprint; prints are recorded and numbered by the server (original, then DUPLICATE COPY n), audited as sale.print / sale.reprint. Migration 0012 bill_print.

## 2026-12-09 - Owner login setup
- npm run create-owners asks each owner for a username and a hidden, confirmed password (min 10 characters); env-variable mode kept for scripted setup.

## 2026-12-10 - Business advisor
- Added Business advisor page: Scorecard, Pricing (menu engineering), Costs and stock, Food safety, Playbook, Setup. Migrations 0013 (targets, expense classes) and 0014 (temperature log, checklists, licences). 153 API and 28 web tests.

## 2026-12-10 - Safety gate
- Server-side stop-sale gate, versioned checklist definitions, pass/fail with corrective action, linked corrections, required licences (migration 0015). New Safety check screen shown after sign-in when something is open; POS banner. docs/GAP_REPORT.md added. 159 API and 28 web tests.

## 2026-12-10 - Receiving checks and quarantine
- Arrival temperature and condition check on goods receipt, automatic hold, quarantine/release/recall, named storage places (migration 0016). 166 API and 29 web tests.

## 2026-12-10 - Cancelled-bill goods
- Disposition record for cancelled lines, Analysis flag, Inventory card (migration 0017). 171 API and 30 web tests.

## 2026-12-10 - Alert feed
- /alerts and an Alerts panel on the Dashboard and Safety check page. 175 API and 31 web tests.

## 2026-12-10 - Offline POS
- Unique till sale ids, /sales/offline-sync, conflict records and owner settlement, durable local queue, provisional slips, offline catalogue cache, service worker, cached sign-in for offline reload (migration 0018). 181 API and 39 web tests.

## 2026-12-10 - Exports and reviews
- CSV exports with formula-injection protection and audit, 30/45/60/75/100-day business reviews with a due alert (migration 0019).

## 2026-12-10 - Table QR ordering
- Customer page /t/<token>, staff Table orders screen, table and QR management, order status events, billing as a POS sale (migration 0020). 196 API and 44 web tests.

## 2026-12-10 - One shop QR
- A single QR for all tables; the customer chooses their table on the page (migration 0021). 198 API and 45 web tests.

## 2026-12-10 - Orders board
- Scroll bars are hidden on every screen permanently (CSS only; scrolling still works).
- Table orders renamed Orders: customer QR orders and staff-taken orders (table, takeaway, counter) on one board (migration 0022). 201 API and 46 web tests.

## 2026-12-10 - Delivery apps and the Orders list
- Orders is one labelled list; delivery apps (SWG, ZMT) via signed webhook, item matching, outbox, partner payment method (migration 0023). 209 API and 46 web tests.
- Font sizes: all screen text is 14 to 20px on every page (checked in the browser); the printed bill keeps its paper size.
- POS simplified: one bottom bar with the total and Back / Next on every step, shorter words, stock count shown only when 5 or fewer are left, single column on small screens.
- POS is step by step: dine-in or takeaway, order, extras (a note per item and add-ons), confirm (order read back with the total), payment, bill. Notes are stored per line (migration 0025).
- POS asks Dine-in (with table) or Takeaway before charging; the Orders list labels the bill TABLE Tn or TAKEAWAY (older bills: COUNTER). Migration 0024 sale_service.
- Orders page has no "New order" button; it lists POS bills (label POS, read-only), table QR orders and delivery-app orders only.
- Spacing: one scale on every page (4 in a metric, 12 inside cards, 16 between cards, 24 under the header); inline margins removed.
- UI polish: one spacing scale and control height, aligned forms, tinted status chips, compact sidebar, cleaner Orders list; fixed a literal "$Day {...}" text on the dashboard cash card.
- Logins & setup page for delivery-app connections, shop QR and tables; Orders now shows orders only. 209 API and 48 web tests.
