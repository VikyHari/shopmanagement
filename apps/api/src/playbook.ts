/**
 * The playbook: practical rules for running a food business, written for first-time owners.
 * This is general guidance and rules of thumb, not legal or financial advice, and it cannot promise success.
 * Anything about licences, tax or legal duties is marked "verify": rules differ by state and city and change over time,
 * so the owners confirm them with the food safety office or an accountant before relying on them.
 */
export interface PlaybookSection {
  id: string; title: string; icon: string; summary: string;
  dos: string[]; donts: string[]; mistakes?: string[];
  rules?: { name: string; rule: string }[];
  howSystemHelps: string[];
  verify?: string[];
}

export const PLAYBOOK_NOTE =
  "This is guidance for a first-time food business owner: common rules of thumb and good practice. It is not legal, tax or financial advice and it cannot guarantee profit. Items marked 'Verify' depend on your state and city and change over time: confirm them with the local food safety office or your accountant.";

export const PLAYBOOK: PlaybookSection[] = [
  {
    id: "operations", title: "Operations and supply chain", icon: "🚚",
    summary: "Buy the right amount, keep it safe and fresh, make it the same way every time, and get it to the customer on time. Most losses in food happen quietly here.",
    dos: [
      "Write a standard recipe for every dish with exact quantities, and cook only from it. Same recipe means same cost, same taste and same portion.",
      "Use FIFO (first in, first out): put new stock behind old stock, label with the received or expiry date, and use the oldest first.",
      "Order from par levels: how much you use per day times the days a delivery takes plus one safety day. Do not order by feeling.",
      "Keep two or more approved suppliers for important items (chicken, oil, packaging) so one supplier cannot stop or overcharge you.",
      "Check every delivery before you accept it: weight, temperature, expiry, packaging, and the price on the invoice against what you ordered.",
      "Weigh or count what you receive. Record the real accepted quantity and cost so the stock and cost are true.",
      "Cook in small batches during the day instead of one huge batch, especially for perishable items.",
      "Count stock regularly (daily for expensive or perishable items, weekly for the rest) and explain every difference.",
      "Keep raw and cooked food apart, and raw meat on the lowest shelf.",
      "Keep a simple opening and closing routine for every day and tick it off.",
    ],
    donts: [
      "Do not over-buy because a supplier offers a discount on perishables. Food you cannot use before it spoils is not a saving.",
      "Do not accept a delivery you did not check, and do not sign an invoice before the goods are counted.",
      "Do not cook or prepare far ahead of demand just to look ready.",
      "Do not leave stock without a minimum level: running out of a key item on a busy day loses sales and customers.",
      "Do not store items on the floor, near drains, or in sunlight.",
      "Do not mix old and new stock in the same container.",
      "Do not rely on one person's memory for orders, stock or recipes.",
    ],
    mistakes: [
      "Buying by habit instead of by usage, so perishables expire.",
      "No recipe costing, so nobody knows what a dish really costs.",
      "Menu too big: many items, many ingredients, more waste and slower service.",
      "No cold-storage discipline: chiller and freezer overloaded, door left open, no temperature check.",
    ],
    rules: [
      { name: "Par level", rule: "Minimum stock = average daily use x (delivery days + 1 safety day)." },
      { name: "Days of cover", rule: "Days of cover = stock on hand / average daily use. If it is below the delivery time, order now." },
      { name: "Menu size", rule: "A smaller menu of items you do very well is easier to cost, stock and cook than a long one." },
    ],
    howSystemHelps: [
      "Advisor > Stock planning shows daily use, days of cover, a suggested minimum and stock that may expire before it is used.",
      "Inventory is organised as Dry stock, Chiller and Freezer, with expiry dates, FIFO issue and stock counts.",
      "Purchasing records what you ordered, what arrived and what was invoiced, and flags differences.",
    ],
  },
  {
    id: "cost", title: "Cost and financial control", icon: "💰",
    summary: "Profit is what is left after every cost. The winners know their numbers every week, price from real costs and stop leaks early.",
    dos: [
      "Cost every recipe: add the ingredient costs for one portion, plus a small allowance for trimming and waste.",
      "Price from cost and a target food cost percentage: selling price (before GST) = cost per portion / target food cost %. Example: cost 18 rupees / 0.30 = 60 rupees.",
      "Check your food cost percentage every week: (cost of food sold / sales) x 100. Aim for about 28 to 35 percent as a starting guide.",
      "Track waste with a reason every time: spoilage, over-cooking, mistakes, staff meals, free items.",
      "Count the cash drawer every day, record every expense, and keep business money separate from personal money.",
      "Know your break-even: monthly running costs / gross margin percentage = sales you must make to stop losing money.",
      "Watch supplier prices. When an ingredient price rises, re-check the dishes that use it and reprice if needed.",
      "Keep a cash reserve so one slow month or one repair does not stop the business.",
    ],
    donts: [
      "Do not set prices by copying a competitor alone: their costs, rent and volume are not yours.",
      "Do not forget the hidden costs: packaging, gas, power, rent, staff, repairs, payment charges, licences and taxes.",
      "Do not mix your own money and the business money, and do not take cash from the drawer without a record.",
      "Do not discount to chase sales without knowing the margin. A discount of 10 percent on a 30 percent margin removes a third of your profit on that sale.",
      "Do not pay suppliers or staff in unrecorded cash.",
      "Do not ignore small leaks: a few rupees of waste per order adds up to a lot every month.",
      "Do not spend profit before you have put aside the reserve and the tax.",
    ],
    mistakes: [
      "Revenue is not profit: a busy shop can still lose money if prices are below real cost.",
      "Forgetting working capital: stock, advances and deposits tie up cash before the first sale.",
      "Underpricing to be 'cheaper than everyone' and then having no margin to survive a bad month.",
      "Not recording free items, staff meals and tastings, so stock never matches.",
    ],
    rules: [
      { name: "Food cost %", rule: "Cost of food sold / net sales. Common target: about 28% to 35%." },
      { name: "Prime cost %", rule: "(Food cost + labour) / sales. Common ceiling: about 60% to 65%." },
      { name: "Gross margin", rule: "Sales minus food cost. It must pay for labour, rent, power and profit." },
      { name: "Break-even sales", rule: "Running costs / gross margin %. Below this you lose money." },
      { name: "Price from cost", rule: "Price before GST = cost per portion / target food cost %. Then round to an easy price." },
      { name: "Discount effect", rule: "A discount comes straight out of profit, not out of cost." },
    ],
    howSystemHelps: [
      "Advisor > Pricing works out each item's cost from the latest stock and recipe and suggests the price that reaches your target.",
      "Advisor > Scorecard shows food cost, waste, labour, rent, prime cost, profit and break-even against your targets with what to do.",
      "Every sale, expense, waste, supplier payment and owner money entry is in an append-only ledger, so the numbers can be traced.",
    ],
  },
  {
    id: "safety", title: "Food safety and compliance", icon: "🛡️",
    summary: "One bad batch can close a business. Safe temperatures, clean hands, clean surfaces, separation of raw and cooked food, and the right licences protect your customers and you.",
    dos: [
      "Keep cold food at 5 degrees C or below and frozen food at minus 18 degrees C or below. Check and write down the temperature at least twice a day.",
      "Keep hot food at 60 degrees C or above until served, and cook poultry until the thickest part reaches at least 75 degrees C (check with a probe thermometer).",
      "Thaw frozen food in the chiller or under controlled conditions, not on the counter, and never refreeze thawed raw food.",
      "Wash hands with soap for 20 seconds before work, after the toilet, after touching raw meat, waste, phone or face, and between tasks.",
      "Use separate boards, knives and containers for raw meat and for ready-to-eat food, with colour coding if possible.",
      "Clean and sanitise surfaces, equipment and utensils on a schedule and record it.",
      "Keep staff in clean uniforms with hair covered, nails short, no jewellery on hands, and send anyone with vomiting, diarrhoea, fever or infected cuts home.",
      "Use only safe (potable) water and keep a pest-control routine with a record.",
      "Label everything prepared with the name and the date and time it was made, and discard on time.",
      "Keep your licence displayed and valid, and keep records of training and medical fitness of food handlers.",
      "Keep a record of suppliers and batch or expiry details so a problem item can be traced and removed fast.",
    ],
    donts: [
      "Do not leave cooked or cut food in the danger zone (between 5 and 60 degrees C) for more than about 2 hours in total.",
      "Do not reheat food many times and do not serve food past its expiry or use-by date.",
      "Do not keep raw meat above cooked food or ready-to-eat food.",
      "Do not use the same cloth, board or knife for raw and cooked food without cleaning.",
      "Do not buy from unlicensed or unknown sources, or accept dented, swollen or leaking packs.",
      "Do not ignore a customer who says they felt ill: record it, check the batch, and act.",
      "Do not hide or backdate records. A true record that shows a problem is better than a perfect-looking false one.",
      "Do not overload the chiller or freezer or leave the door open: temperature rises and food spoils.",
    ],
    mistakes: [
      "Thinking that if the food looks and smells fine it is safe. Many dangerous bacteria give no sign.",
      "No thermometer, so temperature is guessed.",
      "Cleaning only what customers can see.",
      "No written records, so nothing can be proved to an inspector or traced after a complaint.",
    ],
    rules: [
      { name: "Danger zone", rule: "Bacteria multiply fastest between 5 and 60 degrees C. Keep food out of it." },
      { name: "Chiller / freezer", rule: "Chiller 5 degrees C or below; freezer minus 18 degrees C or below." },
      { name: "Hot holding / cooking", rule: "Hot hold 60 degrees C or above; cook poultry to 75 degrees C at the centre." },
      { name: "2-hour rule", rule: "Prepared food should not sit in the danger zone for more than about 2 hours in total." },
    ],
    howSystemHelps: [
      "Compliance records twice-daily chiller and freezer temperatures and flags readings outside the safe range.",
      "Daily, weekly and monthly checklists are ticked by a named person and kept as a permanent record.",
      "The licence register warns before a licence expires.",
      "Stock batches carry expiry dates, so expired and nearly expired stock is shown and can be written off with a reason.",
    ],
    verify: [
      "FSSAI (India): every food business needs a Registration or a Licence. Small businesses (turnover up to about 12 lakh rupees a year) usually register; larger ones need a State or Central licence. The limits and the form depend on your business, so confirm on the FSSAI website or with the local food safety officer. Display the licence and print the number on bills.",
      "A trained and certified Food Safety Supervisor (FoSTaC course) is required for licensed premises: confirm how many are needed for your size.",
      "Food handlers should have a periodic medical fitness check: confirm the interval required by your licence conditions.",
      "Other local permissions can include a shops and establishment registration, trade licence from the local body, fire safety clearance, and a water or pollution consent for some businesses: confirm each with your local authority.",
      "Packaged food you make and sell must be labelled as the rules require (name, ingredients, quantity, dates, vegetarian or non-vegetarian mark, licence number and more). Do not sell packaged goods above the printed MRP.",
    ],
  },
  {
    id: "sales", title: "Branding, sales and menu strategy", icon: "📣",
    summary: "People come back for a clear promise, consistent taste and fair value, not for the lowest price. Design the menu to sell the items that earn the most.",
    dos: [
      "Decide what you are known for (for example fast, hot, well-priced chicken snacks) and make everything support it.",
      "Keep the menu short and strong: a few signature items done very well beat many average ones.",
      "Use menu engineering: find Stars (popular and profitable) and promote them; fix Plowhorses (popular, low profit); promote Puzzles (profitable, slow); rethink Dogs.",
      "Offer combos and add-ons (drink, side) that raise the bill value and carry a good margin.",
      "Make taste, portion, temperature and wait time the same every time. Consistency builds repeat customers.",
      "Ask for and answer reviews quickly and politely. Fix the repeated complaint.",
      "Set up where customers find you: a clear sign, a phone number, maps listing, and delivery apps only where the commission still leaves a margin.",
      "Run a small offer to bring people back (for example a repeat-visit reward), not a permanent deep discount.",
      "Look at your busy and slow hours and plan staff, cooking and offers around them.",
    ],
    donts: [
      "Do not copy the whole menu of the shop next door.",
      "Do not discount everything: customers then learn to wait for the discount and your margin disappears.",
      "Do not list on delivery platforms without adding the commission and packaging to the price of those items.",
      "Do not promise what you cannot deliver (speed, freshness, taste).",
      "Do not change recipes or suppliers quietly: regular customers notice.",
      "Do not ignore a fall in repeat customers: it is the earliest warning that quality or service slipped.",
    ],
    mistakes: [
      "Pricing for volume that never arrives.",
      "Spending on advertising before the product and service are consistent.",
      "No difference from the competitor, so price is the only reason to buy.",
    ],
    rules: [
      { name: "Menu engineering", rule: "Popular + profitable = Star; popular + low profit = Plowhorse; unpopular + profitable = Puzzle; unpopular + low profit = Dog." },
      { name: "Platform pricing", rule: "Item price on delivery apps = normal price + commission + packaging, or you lose money on every order." },
      { name: "Repeat customers", rule: "Keeping a customer costs far less than finding a new one." },
    ],
    howSystemHelps: [
      "Advisor > Pricing labels every item Star, Plowhorse, Puzzle or Dog from your real sales and costs.",
      "Analysis shows best and slowest sellers, sales by hour and weekday, and the average bill.",
      "Menu and billing lets owners change prices (with another owner's approval) and GST.",
    ],
  },
  {
    id: "people", title: "People and shift leadership", icon: "👥",
    summary: "Your team makes the product and meets the customer. Clear roles, simple training and fair checks keep quality high and money safe.",
    dos: [
      "Write down each job in plain steps (opening, billing, cooking, cleaning, closing) and train every new person on them.",
      "Train food hygiene first, before a new person handles food, and keep a record of who was trained and when.",
      "Give every person their own login and never share one. Everything they record is then traceable to them.",
      "Hold a short briefing before busy periods: what is low, what is on offer, who does what.",
      "Cross-train staff so one absence does not stop the shop.",
      "Pay on time and fairly, and keep a written record of salaries and advances.",
      "Check the work, not the person: use the records (cash counts, waste, voids) to coach, not to blame.",
      "Recognise good work. Staff who feel respected stay and take care of the customer.",
    ],
    donts: [
      "Do not hand the cash and the stock to the same person with nobody checking. Separate who sells, who counts and who verifies.",
      "Do not allow free food or staff meals that are not recorded.",
      "Do not hire in a hurry without checking references where you can.",
      "Do not tolerate unsafe hygiene to 'save time'. Be strict and consistent.",
      "Do not give anyone a shared password or let one person approve their own discount or cancellation.",
      "Do not leave a new person alone on the busy shift without training.",
    ],
    mistakes: [
      "Underestimating how much staff turnover costs in training and mistakes.",
      "Doing everything yourself and becoming the bottleneck.",
      "No clear rules, so each person does it their own way.",
    ],
    rules: [
      { name: "Four eyes", rule: "The person who requests a discount, cancellation or payment is never the person who approves it." },
      { name: "Labour %", rule: "Salaries and wages / sales: about 25% to 35% is a common guide for a small outlet." },
    ],
    howSystemHelps: [
      "Each owner has a personal login; POS sign-in and sign-out ties every bill to the person at the counter.",
      "Approvals make a second owner approve discounts, cancellations, price changes and payments.",
      "Analysis > People and Reports > Activity by person show what each person recorded.",
    ],
    verify: [
      "Employment rules (minimum wages, provident fund, ESI, shop hours, leave) depend on your state and staff count: confirm with your accountant or labour office.",
    ],
  },
  {
    id: "pricing", title: "Pricing handbook: how to price and earn profit", icon: "🏷️",
    summary: "Price from your real cost and the profit you need, then check it against the market and the customer's view of value.",
    dos: [
      "Step 1: work out the cost per portion (ingredients and allowance for waste) from your recipe and latest supplier prices.",
      "Step 2: choose a target food cost percentage. Selling price before GST = cost / target. At 30%: cost 18 gives price 60.",
      "Step 3: add GST correctly. If your prices include GST, the price before GST is the menu price / (1 + rate). Ask your accountant how GST applies to you.",
      "Step 4: check the market. If your price is far above similar shops, improve value (size, quality, combo) before cutting price; if it is far below, you may be giving profit away.",
      "Step 5: round to an easy price and test it. Change one item at a time and watch sales for a week or two.",
      "Step 6: add up the whole business: do the margins pay for labour, rent, power and a profit, at the sales you actually make? Use break-even.",
      "Review prices every month and whenever a supplier price changes by about 5 percent or more.",
      "Raise prices in small steps rather than one big jump, and keep your best-value items clearly visible.",
    ],
    donts: [
      "Do not price on cost alone with no thought of the customer, or on competitors alone with no thought of cost.",
      "Do not leave loss-making items on the menu unless they are deliberately a loss to bring in customers, and then limit them.",
      "Do not forget packaging, delivery and payment charges when pricing takeaway and delivery.",
      "Do not make the same discount available to everyone all the time.",
    ],
    rules: [
      { name: "Target price", rule: "Price before GST = cost per portion / target food cost %." },
      { name: "Margin per order", rule: "Price before GST minus cost per portion." },
      { name: "Contribution", rule: "Margin per order x number of orders. Compare items by this, not by price." },
      { name: "Mark-up vs margin", rule: "A price of 3 times cost is a food cost of 33%, which is the same as a margin of 67% of the price." },
    ],
    howSystemHelps: [
      "Advisor > Pricing does steps 1 to 3 and 5 for you from real data and shows the extra profit if loss-making and high-cost items are repriced.",
      "Advisor > Costs and suppliers shows which ingredient prices rose and which dishes they affect.",
      "Advisor > Scorecard does step 6 with break-even sales per day.",
    ],
  },
  {
    id: "start", title: "Starting out: the first 90 days", icon: "🚀",
    summary: "Most new food businesses fail in the first years from cash running out, not from bad food. Plan the money, the licences and the routine before you scale.",
    dos: [
      "Before opening: licences and registrations done, food safety supervisor trained, recipes costed, prices set, suppliers agreed, equipment tested.",
      "Plan your cash: set-up cost, deposits, stock, at least three months of running costs in reserve.",
      "Start with a small menu and a small number of suppliers; add items only when the basics run smoothly.",
      "In the first weeks, check the numbers every day: sales, cash count, waste, stock. Fix small problems immediately.",
      "Record everything from day one, even when it feels slow. Habits are cheaper to build at the start.",
      "Agree in writing how the owners share work, money taken out, and decisions. Money rules prevent arguments.",
      "Review every month: what sold, what lost money, what to change.",
    ],
    donts: [
      "Do not open without the required licences.",
      "Do not spend the whole budget on decoration and equipment and leave nothing for stock and running costs.",
      "Do not take profit out before the business has a reserve.",
      "Do not expand to a second outlet before the first is steady, documented and profitable.",
    ],
    mistakes: [
      "Running out of cash before the business reaches break-even.",
      "Signing a high rent on hope.",
      "Hiring too many people for the sales you actually have.",
      "Not recording, then not knowing why money is missing.",
    ],
    howSystemHelps: [
      "The ledgers, approvals, daily cash register and audit trail are built so no money or stock moves without a record.",
      "Owners' money records capital, loans, withdrawals and the reserve.",
      "Advisor > Scorecard shows break-even and runway indicators once expenses are classified.",
    ],
    verify: ["The licences and registrations needed before opening depend on your business and city: confirm the list with the local food safety officer and the municipal office."],
  },
];

export interface ChecklistItem { key: string; label: string; section: "opening" | "during" | "closing" | "weekly" | "monthly"; needsReading?: boolean }

/** Checklists the owners can tick. A reading item (temperature) is recorded as a number, not just ticked. */
export const CHECKLISTS: ChecklistItem[] = [
  { key: "open_handwash", section: "opening", label: "Handwash station has soap, clean water and paper towels" },
  { key: "open_chiller_temp", section: "opening", label: "Chiller temperature checked and recorded", needsReading: true },
  { key: "open_freezer_temp", section: "opening", label: "Freezer temperature checked and recorded", needsReading: true },
  { key: "open_surfaces", section: "opening", label: "Counters, boards and equipment cleaned and sanitised" },
  { key: "open_stock_check", section: "opening", label: "Stock and expiry dates checked; oldest stock at the front" },
  { key: "open_staff_health", section: "opening", label: "Staff are well, in clean uniform, hair covered" },
  { key: "open_cash_float", section: "opening", label: "Opening cash counted and ready to put in the register" },
  { key: "during_chiller_temp", section: "during", label: "Mid-day chiller temperature recorded", needsReading: true },
  { key: "during_freezer_temp", section: "during", label: "Mid-day freezer temperature recorded", needsReading: true },
  { key: "during_hot_hold", section: "during", label: "Hot food held at 60 degrees C or above (probe check)", needsReading: true },
  { key: "during_labels", section: "during", label: "Prepared items labelled with date and time" },
  { key: "close_waste_logged", section: "closing", label: "All waste, spoilage and staff meals recorded" },
  { key: "close_stock_covered", section: "closing", label: "Food covered, labelled and stored at the right temperature" },
  { key: "close_cleaning", section: "closing", label: "Kitchen, floor and bins cleaned; waste removed" },
  { key: "close_cash_counted", section: "closing", label: "Cash counted and the day closed" },
  { key: "close_equipment_off", section: "closing", label: "Gas, power and equipment switched off safely" },
  { key: "week_deep_clean", section: "weekly", label: "Deep clean: chiller, freezer, drains, hood and filters" },
  { key: "week_stock_count", section: "weekly", label: "Full stock count done and differences explained" },
  { key: "week_pest", section: "weekly", label: "Pest check done (droppings, gaps, traps)" },
  { key: "week_review_numbers", section: "weekly", label: "Reviewed the scorecard: food cost, waste, discounts" },
  { key: "month_thermometer", section: "monthly", label: "Thermometers checked against ice water (0 degrees C) for accuracy" },
  { key: "month_price_review", section: "monthly", label: "Reviewed supplier prices and item prices" },
  { key: "month_licence", section: "monthly", label: "Licence, training and medical fitness dates checked" },
  { key: "month_backup_check", section: "monthly", label: "Confirmed backups are running and a copy is off the machine" },
];

/** Safe ranges used to flag a temperature reading. Fixed by food-safety practice, not owner targets. */
export const SAFE_RANGES = {
  chiller: { max: 5, label: "Chiller must be 5 degrees C or below" },
  freezer: { max: -18, label: "Freezer must be minus 18 degrees C or below" },
  hot_hold: { min: 60, label: "Hot holding must be 60 degrees C or above" },
} as const;
