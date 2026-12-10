# Open Questions, Conflicts, Missing Information & Assumptions

## Conflicts between source documents
| ID | Topic | SRC-A (Food Outlet Proposal) | SRC-B (100-Day Operating Plan) | Proposed default |
|---|---|---|---|---|
| C-01 | **Business model** | Prepared food: fried snacks, shakes, sandwiches; full kitchen | Sealed packaged snacks & drinks; "avoid a full kitchen" | **RESOLVED by owner: both lines run together (D-001).** Budget/cost conflicts C-02..C-05 remain open (Q-19) |
| C-02 | Capital split | ₹3,00,000 setup + ₹1,50,000 reserve | ₹75,000 pilot + ₹3,75,000 protected | Model both as configurable "budget envelopes"; start with A |
| C-03 | Monthly fixed cost | ₹39,000 (→ ₹42,000 planning) | ₹27,000 | Use actuals once recorded |
| C-04 | Electricity | ≈ ₹10,000 (inferred from table order) | ₹3,000 placeholder | Record meter readings; actuals override |
| C-05 | Break-even | ≈ ₹76,364/mo (₹2,550/day) @ 55% margin | ₹1,08,000/mo (₹3,600/day) @ 25% margin | Compute from real recipe cost/margin |
| C-06 | Managing-partner pay | None for 100 days | Undecided; ₹10,000/mo option (raises break-even to ₹1,48,000) | None (per MP); show "unpaid-labour-adjusted" profit as a report toggle |
| C-07 | Opening hours | Turf permitted hours; may adjust | Morning–midnight; employee 7–3, managing partner 3–12 | Configurable hours; alert on off-hours transactions |
| C-08 | Day calendar | Days 1–10/11–25/26–30/31–45… | Days 1–7/8–14/15–30/31–45… with gates 30/45/60/75/100 | Gates at 30/45/60/75/100 |
| C-09 | Fuel | LPG burner + ₹ LPG cost | (not applicable) ; MP says electric + commercial LPG | Track both fuels as expenses; premises approval pending |
| C-10 | PDF table ambiguity | Monthly-expense rows are misaligned in extraction | — | Owner to confirm F-10 |
| C-11 | Doc status | "Planning/for discussion" | Header says "Confirmed plan" yet text says assumptions | Treat all as unconfirmed |

## Questions requiring owner answer
| ID | Question | Why it matters | Proposed default |
|---|---|---|---|
| Q-01 | ~~Prepared food or packaged?~~ **ANSWERED 2026-12-08: both.** | Product/recipe scope | Closed (D-001) |
| Q-19 | With both lines: how is the ₹4,50,000 split between kitchen setup, packaged opening stock (SRC-B suggests ₹25k) and reserve? Which fixed-cost and break-even model applies? | Budget envelopes, break-even report | Keep SRC-A ₹3L/₹1.5L envelopes; packaged stock bought from working capital; break-even computed from actuals |
| Q-20 | Packaged goods: MRP-capped selling (SRC-B: "do not sell above MRP"), wholesale dealer terms, GST on packaged items? | Pricing rules | Selling price ≤ MRP enforced as a warning, blocked without approval |
| Q-22 | When a sale is cancelled, should stock be put back? Today it is not (food is already made); items that really return to the shelf go through a counted, approved adjustment. Also: may a cashier give a small discount without approval (today: no, every discount needs approval) | POS | Cancel keeps stock used; all discounts approved |
| Q-21 | Should the two lines be reported separately (own margin, stock, wastage) as well as combined? | Reporting | Yes, via a `product_line` tag (prepared / packaged) |
| Q-02 | Owner names given: Vigneshwar, Lakshman, Elavarasan (usernames and passwords still to be set by each owner). Partner names, roles, who holds Owner/Managing/Finance/Purchase; employee name | Accounts & approvals | Placeholder accounts |
| Q-03 | Is `Downloads\menu.png` the menu? Any Excel stock/supplier/equipment files? | Master data | Use PDF prices only |
| Q-04 | Recipe cards with ingredient quantities, packaging, yields | Cost, deduction | **Not invented**; recipe module ships empty |
| Q-05 | Supplier list, rates, MOQ, credit, return terms | Purchasing | Add after quotes |
| Q-06 | GST status/rates; price inclusive of tax? | Billing | Tax module configurable; off until confirmed |
| Q-07 | UPI provider / bank / settlement report format | Reconciliation | Manual settlement CSV import first |
| Q-08 | Hardware: tablet/PC, receipt printer, barcode scanner, cash drawer | UX, printing | Browser PWA + optional Bluetooth/USB printer |
| Q-09 | Hosting & recurring budget; permission to use a paid AI API | Cost | VPS ≤ ₹1,000/mo; AI optional |
| Q-10 | Business-day cut-off for post-midnight sales | Reports | 04:00 IST |
| Q-11 | Stock valuation method | Costing | Weighted average |
| Q-12 | Limits: employee discount cap, refund limit, daily complimentary cap, staff-meal policy, purchase approval limit, petty-cash limit | Controls | Discount ≤ 0% for cashier (approval for any); refund > ₹0 needs approval; free issue only with approval; purchase > ₹5,000 all-3 (B); petty cash ≤ ₹500/day |
| Q-13 | Credit sales allowed? (SRC-B says "no unrecorded credit") | POS | Disabled; approved-credit doc optional later |
| Q-14 | Languages for UI | UX | English |
| Q-15 | Daily report delivery (WhatsApp/email/in-app) | Reporting | In-app + email |
| Q-16 | Data-retention period and who may hold the System Admin role (should not be the cashier) | Security | 8 years financial; admin = Owner delegate |
| Q-17 | Pre-orders and deposits for teams/gaming groups: required in v1? | Scope | P2 |
| Q-18 | Will Git remote `VikyHari/shopmanagement` be used for pushes? | Git | Local commits only until confirmed |

## Assumptions (A-xx)
A-01 INR only. A-02 Single outlet. A-03 Prices in SRC-A are launch prices, tax-inclusive until Q-06 answered. A-04 No credit sales. A-05 Negative stock blocked. A-06 Time zone IST. A-07 Offline queue is for sales only; purchases/approvals need connectivity.

## Missing information (not invented)
Recipes, ingredient costs, supplier rates, partner names, premises agreement terms, licence status, hardware, hosting.
| Q-23 | Supplier payments: how are supplier payments recorded (cash, UPI, bank, part-payments, advances)? The system has no payment record yet, so a supplier outstanding report cannot be computed honestly | Purchasing & finance | Answered: cash or GPay, recorded in the system (D-014). Open: approval limit for large payments, advances to suppliers |
| Q-24 | GST: is it added on top of the prices or already included, at what rate, and does the bill need a GST invoice format and GSTIN? The editor supports both modes; nothing is set until the owners decide | Owners & accountant | Waiting for owners |
| Q-25 | Profit distribution and reserve: how is distributable profit worked out (after which costs, what reserve target), and do loan repayments and owner withdrawals also need all three owners? The system records and approves them but does not yet block a distribution against a profit figure or reserve target | Owners & accountant | Waiting for owners |
| Q-26 | 2026-12-09 | Where should the second backup copy go (another drive, or a synced cloud folder such as Google Drive/OneDrive)? Set BACKUP_COPY_DIR to that folder. Until chosen, backups stay on the same machine. | Owners | Open |
| Q-27 | 2026-12-10 | Advisor targets (food cost 30%, waste 3%, labour 30%, prime 60%, rent 10%, profit 10%, discounts 5%, cancellations 2%) are starting rules of thumb. Owners should confirm or change them in Business advisor > Setup. Also confirm which FSSAI registration/licence applies and its expiry, and enter it in Food safety. |
| Q-28 | 2026-12-10 | Safety gate policy: should incomplete opening checks stop food sales (Business advisor > Setup, gate_opening, now off)? Which checklist items are critical (now only temperature readings)? Which licences are required to trade? What are the owners' or local authority's safe temperature limits and the names of each chiller/freezer? |
| Q-29 | 2026-12-10 | Receiving: should the arrival temperature be mandatory for chilled and frozen goods (grn_temp_required, now off)? What arrival temperature limits apply (the app currently reuses the storage limits: chiller 5 C, freezer -18 C)? What are the names of each chiller, freezer and hot-holding unit? |
| Q-30 | 2026-12-10 | Offline POS: how long may an offline sale wait (today only until the end of the business day, 04:00 cut-off)? Should cash sales be allowed offline at all, and is a pre-numbered paper bill book in use? Which device and browser is the till, and who may clear its data? |
| Q-31 | 2026-12-10 | Reviews: confirm the 30/45/60/75/100-day checkpoints, whether they count from the first sale or from an opening date, and which owners must attend. Exports: does the accountant need other reports or a fixed column order? |
| Q-32 | 2026-12-10 | Table ordering: (a) how will customers' phones reach the app (shop Wi-Fi address or a hosted address), (b) how long may phone numbers be kept, (c) do you want online payment later (gateway account and keys) or OTP verification (SMS provider), (d) per-order limits (3 open per phone, 12 per table), (e) should an order be printed in the kitchen? |
| Q-33 | 2026-12-10 | Delivery apps: (a) which apps and do you have partner access, API documents and a restaurant id for each, or will you use an integrator, (b) are the app menu prices the same as the shop prices (otherwise sales are refused), (c) how should commission, app charges and payouts be recorded, (d) packaging and delivery charges, (e) the server must be reachable from the internet. |
