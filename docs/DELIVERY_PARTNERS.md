# Food delivery apps (Swiggy, Zomato, others)

Orders from a delivery app appear on the **Orders** list with the app's short code as the label (**SWG**, **ZMT**), next to table, TAKEAWAY and COUNTER orders. Accepting, rejecting and "food ready" are sent back to the app from the same screen.

## Read this first: what is and is not connected
- **The shop cannot just "log in" to Swiggy or Zomato from this system.** Those apps give order access only to restaurants they have approved, through their partner API or a certified integrator, with credentials and API documentation they issue. Until the owners have those, **no real order can arrive**.
- What is built is everything on the shop's side, using one plain message format (below). When the app's real format is known, a small adapter for that app is added; the board, matching, outbox, sale and tests do not change.
- Nothing here stores a partner password or API key in the database. Secrets live in the server's environment.

## Setting up one app (owners and whoever runs the server)
1. Get partner access and documentation from the app. Note the **restaurant id** it gives you.
2. On the server set `DELIVERY_SECRET_<CODE>` (the shared secret, for example `DELIVERY_SECRET_SWG`) and, for replies, `DELIVERY_PUSH_URL_<CODE>` (where we send accepted / rejected / food-ready). Restart the server.
3. On the **Logins & setup** page (owners), under **Food delivery apps**, enter the restaurant id, press **Switch on**. An app cannot be switched on until its secret is set.
4. Give the app the order address shown there: `/api/public/delivery/<CODE>/orders` on the shop's public address. It must be reachable from the internet (Q-32 and Q-33).

## Messages in (the app calls us). Signed with HMAC-SHA256 of the exact body, hex, in the `x-signature` header
- `POST /public/delivery/<CODE>/orders`: `{ partnerOrderId, customerName?, customerPhone?, note?, totalPaise, items: [{ partnerItemId, name, qty, unitPaise }] }`. Repeating an order is safe (same order returned).
- `POST /public/delivery/<CODE>/events`: `{ partnerOrderId, event: "cancelled" | "picked_up", note? }`.

## Messages out (we call the app). Same signature scheme
`{ kind: "accepted" | "rejected" | "ready", partnerOrderId, storeRef, reason?, at }`. Each is written to an outbox first and sent every 30 seconds until it succeeds. A message that could not be sent is shown on the order as **"SWG NOT told yet"** with the reason, and "Tell delivery apps now" retries it. Every attempt is kept.

## Rules
- **Matching items:** the app's menu item must be matched to one of our items before an order can be accepted (an owner does it once, on the order; it is remembered). If the app uses our SKU as the item id it matches automatically.
- **Food safety:** a delivery order with food is refused while food sales are stopped for safety.
- **Money:** the app pays the shop, so the sale is recorded with payment method `partner` for the full amount, reference `<CODE>-<partnerOrderId>`. The server prices the bill itself: **if the app's total is not the same as our prices, recording the sale is refused** (nothing is re-priced silently). Commission, app fees, GST on those, and payouts are not yet recorded or reconciled.
- A cancel from the app is applied before the sale; after the sale it is only written to the audit log.

## Not built
- A real adapter for any app's own API format (needs their documentation and approval).
- Menu, price and availability sync to the apps; rider details; delivery charges, packaging charges, coupons.
- Commission and payout reconciliation against the app's settlement statement.
- Several outlets per app.
