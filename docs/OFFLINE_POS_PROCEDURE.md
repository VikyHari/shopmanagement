# Offline POS and the paper fallback

Goal: a sale is never lost and never counted twice, even when the till cannot reach the server.

## How it works
1. **Online (normal):** the till sends the sale with a unique ticket id and an idempotency key. The server prices it, checks stock and the safety gate, and returns the real bill number (`BILL-000123`).
2. **The server cannot be reached:** the till keeps selling from the last catalogue it saw (the screen says so and shows the time). Each sale is saved on the device (browser local storage) with the same unique ticket id and a local number `OFF-0001`. The slip is marked **PROVISIONAL: NOT A FINAL BILL**. If the device cannot save the sale, the till refuses it and you use the paper book.
3. **The connection returns:** the till sends the waiting sales by itself (or press **Sync now**). The server answers each one:
   - **sent**: a real bill number is created; the sale leaves the waiting list.
   - **duplicate**: the server already has it (for example the reply to the first attempt was lost). It returns the same bill; **no second bill and no second stock deduction**.
   - **needs you**: you must fix something and it will be sent again (sign in to the POS, open the day's cash register).
   - **conflict**: the server cannot accept it as rung (price changed while offline, stock gone, food sales stopped for safety, the business day is already over, wrong clock). The full sale is kept permanently on the server and an owner must write a decision. It also raises a critical alert.
4. The server always prices the bill itself. If the total differs from what the customer was told, it is a **conflict**, not a silent re-pricing.

## What you cannot do offline
- Give a discount (it needs another owner's approval).
- Sell food if food sales were already stopped for safety the last time the till connected. (The server checks again at sync; if it was stopped by then, the sale becomes a conflict.)
- Reprint a recorded bill, cancel a bill, or see live stock.
- Settle a conflict (an owner does that, online).

## Paper fallback (use it when the till cannot save the sale, or the device is lost or broken)
1. Keep a **numbered paper bill book** (carbon copy). Number the pages in advance; never tear one out.
2. Write on each bill: number, date and time, items, quantities, price, total, payment method (and UPI reference), and your name.
3. Give the customer the top copy. Keep the carbon copy in order.
4. When the system is back, an owner enters the sales. Write the paper bill number in the note, then mark the page **ENTERED** with the new `BILL-` number. Never enter a paper bill twice: if a sale was also saved on the till, settle that conflict as **duplicate of a paper bill**.
5. At close, the paper book, the till's waiting list and the cash count must agree. Any difference is explained in the cash-close note.

## Limits to know
- Sales are stored in the browser of that device. Clearing browser data, a different browser, or a different device loses the waiting list. Do not clear browser data while sales are waiting.
- Each waiting list belongs to the person signed in on that device: only that person's sales are sent when they sign in.
- The sale is recorded against the time it is sent, with the time the till says it was rung kept as `client_at`. A sale is only accepted on the **same business day** (cut-off 04:00) it was rung. A sale sent after the day is over becomes a conflict for an owner to settle, because a closed day's cash cannot be reopened.
- If the page is closed while offline, it can be reopened only if it was loaded on this device before (a service worker keeps the page and scripts; `/api` is never cached). The person who was signed in stays signed in on screen; the server checks everything again at sync.
- UPI payments rung offline carry the reference the person typed. They are matched against the settlement later, as always. A screenshot is never treated as verified payment.
- Not built yet: a printed offline-bill number range, an owner screen to enter a conflict's sale automatically, offline stock decrement across several tills (each till only knows the catalogue it last saw, so two offline tills can sell the same last item; the server stops the second one at sync and it becomes a conflict).
