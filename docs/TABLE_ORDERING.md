# Orders board and table QR ordering

A customer scans the QR on their table, picks items, enters a mobile number and sends the order. Staff accept it, serve it and bill it. **Payment is taken by staff at the counter or table** (the owners chose this; no payment happens on the page).

## Customer
1. Scan the shop QR (the same one on every table; opens `/t/<secret>`). No account or sign-in. Choose your table from the list.
2. The page shows the table, the menu with prices, and whether each item can be ordered (sold out and "not available right now" are shown in words).
3. Enter a 10-digit mobile number (name and note optional) and press **Place order**.
4. The page shows progress: Order sent, Kitchen accepted, Ready, Served, Paid. The order is found again by the same phone if the page is reopened.
5. The customer can cancel only until the kitchen accepts. After that, ask the staff.

## Staff (Orders screen, needs the POS permission)
- **Take a new order**: choose At a table, Takeaway or Counter, add items (name and phone optional), Send order. It lands on the board already accepted, in your name. Orders from customers' phones appear on the same board marked "Customer QR".
- New orders appear by themselves (refresh every 8 s). Accept, reject (with a reason the customer sees), mark ready, mark served.
- **Bill**: choose cash, UPI or card, give the UPI/card reference, press Bill. This makes a normal POS sale in the staff member's name (they must be signed in to the POS; cash needs the open register). The server prices again and **refuses if the price changed** since the customer ordered, so the customer is never charged a different total than shown.
- An order becomes only one bill (unique sale id per order).

## Owners (Logins & setup page)
- Print **one** shop QR for all tables. Add the table names customers may choose, switch a table off, switch ordering off, or **rotate** the QR (the old printed one stops working at once). Each change is in the audit log.
- Because one QR serves every table, a customer could choose a table they are not at. Staff confirm by the phone number and by looking at the table before serving.

## Safety and control
- Food orders cannot be accepted while food sales are stopped for safety; the menu shows food as unavailable.
- Stock is taken when the order is billed (same as any sale), not when it is placed.
- The public side exposes no stock numbers, costs or margins. Limits: 30 lines per order, 20 per item, 3 open orders per phone, 12 open per table, 8 order requests per minute per IP. These slow abuse; they are not a guarantee.
- The phone number is used only to identify and reach the customer about that order. It is stored with the order (append-only). How long to keep it is an owner decision (Q-32).

## Not built
- Online payment on the page (needs a payment-gateway account and keys).
- SMS/OTP verification of the phone number (needs an SMS provider). Today the number is trusted as typed; the order code + number protect status viewing only.
- Kitchen display, order printing to a kitchen printer, order changes after accepting.
- The customer's phone must be able to reach the server: localhost does not work for them. It needs the shop Wi-Fi address or a hosted address (Q-32).
