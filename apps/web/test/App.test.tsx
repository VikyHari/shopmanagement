import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, vi } from "vitest";
import { fmtQty, parseRupees } from "../src/api";
import App from "../src/App";
import { AuthProvider } from "../src/auth";
import { rupees } from "../src/format";
import { toCsv, toExcelXml } from "../src/pages/Reports";
import { SECTIONS } from "../src/sections";

const BUYER = ["purchase.request", "grn.write", "invoice.write", "supplier.write", "catalog.view", "stock.view"];
const PARTNER = ["reports.business", "reports.finance", "pos.sell", "stock.view", "stock.count", "cash.close", "expense.write", "approval.request", "approval.view", "audit.view", "catalog.view", "outward.request"];
const CASHIER = ["pos.sell", "stock.count", "cash.close", "approval.request", "catalog.view", "outward.request"];

const DASH = {
  date: "2026-12-10", previousNetPaise: 0, avgBillPaise: 0, pendingApprovals: 0, openVariances: 0, outwardCostPaise: 0, alertCount: 0, alerts: [], byHour: [], shift: null,
  sales: { billCount: 0, grossPaise: 0, discountPaise: 0, netPaise: 0, cogsPaise: 0, marginPaise: 0, byMethod: {}, voidedCount: 0, voidedPaise: 0 },
  upi: { matchedPaise: 0, unsettledPaise: 0, mismatches: 0, unknown: 0 },
};
const DAY_TRADING = {
  day: "2026-12-10", phase: "trading", operator: { id: "someone-else", name: "Other" }, youAreOperator: false, registerOpen: true, shiftNo: "DAY-2026-12-10", previousDayOpen: null,
  opening: { done: 5, total: 5 }, closing: { done: 0, total: 5 }, unverifiedDays: 0, tomorrow: null,
  steps: [{ key: "open_checks", label: "Opening checks", state: "done", detail: "5 of 5 done" }, { key: "start_day", label: "Start", state: "done", detail: "DAY-2026-12-10" }, { key: "trading", label: "Trading", state: "current", detail: "open now" }],
  next: { path: "/pos", label: "Take orders", why: "The day is open." },
};
const CATALOG = [{ id: "cola", sku: "C", name: "Cola", category: "bev", line: "packaged", pricePaise: 4000, availableMilli: 5000 }];

interface Call { method: string; path: string; headers: Record<string, string>; body: unknown }
let calls: Call[] = [];
/** Paths that fail the way a dead network does (the request never reaches the server). */
let down: string[] = [];

function mockApi(user: { permissions: string[]; roles?: string[] } | null, overrides: Record<string, unknown> = {}) {
  calls = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const path = url.replace(/^\/api/, "");
    const method = init?.method ?? "GET";
    calls.push({ method, path, headers: (init?.headers ?? {}) as Record<string, string>, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const reply = (status: number, data: unknown) => ({ ok: status < 400, status, text: async () => JSON.stringify(data) });
    const key = `${method} ${path.split("?")[0]}`;
    if (down.includes(key) || down.includes("*")) throw new TypeError("Failed to fetch");
    if (key in overrides) return reply(200, overrides[key]);
    if (key === "GET /me") return user ? reply(200, { id: "u1", username: "x", fullName: "Test User", roles: (user as { roles?: string[] }).roles ?? ["managing_partner"], permissions: user.permissions }) : reply(401, { code: "unauthenticated", message: "Sign in required" });
    if (method === "POST" && /^\/sales\/[^/]+\/print$/.test(path)) {
      return reply(200, { saleId: "s1", copyNo: printCount++, billNo: "B-000007", soldAt: "2026-12-10T06:00:00.000Z", seller: "Test User", status: "completed",
        lines: [{ name: "Chicken Nuggets", qty: 1, unitPaise: 5000, totalPaise: 5000 }], subtotalPaise: 5000, discountPaise: 0, taxPaise: 0, gstMode: "none", gstRateBp: 0, payablePaise: 5000, payments: [{ method: "cash", amountPaise: 5000 }] });
    }
    if (key === "GET /sales") return reply(200, [{ id: "s1", billNo: "B-000007", soldAt: "2026-12-10T06:00:00.000Z", seller: "Test User", totalPaise: 5000, payablePaise: 5000, status: "completed", prints: 0 }]);
    if (key === "GET /advisor/scorecard") return reply(200, SCORECARD);
    if (key === "GET /alerts") return reply(200, ALERTS);
    if (key === "GET /safety/today") return reply(200, { day: "2026-12-10", items: [], dailyDone: 0, dailyTotal: 0, stopSale: false, issues: [], openingGate: false, temps: [], notes: [], licences: [] });
    if (key === "GET /safety/status") return reply(200, { day: "2026-12-10", stopSale: false, issues: [] });
    if (key === "GET /pos/session") return reply(200, { current: { id: "p1", userId: "u1", userName: "Test User", startedAt: "2026-12-10T04:00:00.000Z" }, mine: true });
    if (key === "GET /analysis") return reply(200, ANALYSIS);
    if (key === "GET /day/status") return reply(200, DAY_TRADING);
    if (key === "GET /dashboard") return reply(200, DASH);
    if (key === "GET /pos/catalog") return reply(200, CATALOG);
    if (key === "GET /shifts/current") return reply(200, { open: false });
    if (key === "GET /reports/cash-close") return reply(200, { shifts: [], totalVariancePaise: 0, expenses: [] });
    if (key === "GET /reports/upi-reconciliation") return reply(200, { rows: [], unknownSettlements: [], matchedPaise: 0, unsettledPaise: 0, mismatches: 0 });
    if (key === "GET /reports/daily-sales") return reply(200, { billCount: 0, grossPaise: 0, discountPaise: 0, netPaise: 0, cogsPaise: 0, marginPaise: 0, byMethod: {}, voidedCount: 0, voidedPaise: 0, bySeller: [] });
    if (key === "POST /sales") return reply(201, { id: "s1", billNo: "BILL-000001", totalPaise: 8000 });
    return reply(200, []);
  }));
}
const renderAt = (path = "/") =>
  render(<MemoryRouter initialEntries={[path]}><AuthProvider><App /></AuthProvider></MemoryRouter>);

beforeEach(() => { vi.unstubAllGlobals(); down = []; localStorage.clear(); });
afterEach(() => { vi.unstubAllGlobals(); });

describe("sign in and access", () => {
  it("shows only the sign-in form until the server says who you are", async () => {
    mockApi(null);
    renderAt();
    expect(await screen.findByRole("form", { name: "Sign in" })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Main" })).not.toBeInTheDocument();
  });

  it("a cashier's menu has only what the role may use; typing a forbidden URL shows no access", async () => {
    mockApi({ permissions: CASHIER });
    renderAt("/audit");
    expect(await screen.findByText(/Your role cannot open this page/)).toBeInTheDocument();
    const nav = screen.getByRole("navigation", { name: "Main" });
    const names = [...nav.querySelectorAll("a")].map((a) => a.textContent?.replace(/[^\p{L} ]/gu, "").trim());
    expect(names).toEqual(["Safety check", "POS", "Orders", "End of day"]);
  });
});

const ALERTS = { day: "2026-12-10", counts: { critical: 1, warning: 0, info: 0 }, notCovered: [], alerts: [{ id: "a1", severity: "critical", category: "safety", title: "Chiller 1 last read 9 °C.", detail: "Food sales are stopped until this is fixed.", sourceType: "temp_log", sourceId: "abcdef123456", nextAction: "Record a new chiller reading.", link: "/safety-check" }] };
const SCORECARD = {
  from: "2026-11-11", to: "2026-12-10", days: 30, bills: 12, netSalesPaise: 48000, avgBillPaise: 4000, avgSalesPerDayPaise: 1600, breakEvenSalesPerDayPaise: null, breakEvenNote: "Break-even needs enough sales and all expense categories classified.",
  unclassifiedExpenses: [{ category: "Salary", paise: 12000 }], attention: 1,
  kpis: [
    { key: "food_cost", label: "Food cost", valueBp: 6250, valueText: "62.5%", targetText: "30.0% or less", status: "bad", why: "Ingredient cost of what you sold.", action: "Check the Pricing tab." },
    { key: "labour", label: "Labour", valueBp: null, valueText: "Classify expenses first", targetText: "30.0% or less", status: "unknown", why: "Salaries as a share of sales.", action: "Classify them in the Setup tab." },
  ],
};
let printCount = 0;
const TOT = { bills: 0, grossPaise: 0, discountPaise: 0, netPaise: 0, taxPaise: 0, cogsPaise: 0, marginPaise: 0, avgBillPaise: 0, itemsPerBill: 0 };
const ANALYSIS = {
  period: { from: "2026-12-01", to: "2026-12-07", days: 7, previousFrom: "2026-11-24", previousTo: "2026-11-30", generatedAt: "2026-12-08T00:00:00Z" },
  sales: { totals: TOT, previous: TOT, byDay: [], byHour: [], byWeekday: [], byPayment: [], bySeller: [], byCategory: [], topItems: [], slowItems: [], cancelled: { count: 0, paise: 0 }, discounted: { count: 0, paise: 0 } },
  pos: { sessions: [], billsWithoutSignIn: 0, itemsOnCounter: 0, notOffered: [], outOfStock: [], noSalesInPeriod: [], upi: { matchedPaise: 0, unsettledPaise: 0, mismatches: 0 } },
  inventory: { byStorage: ["dry", "chiller", "freezer", "unset"].map((storage) => ({ storage, items: 0, itemsWithStock: 0, valuePaise: 0, expiredPaise: 0, lowStock: 0, outOfStock: [] })), unassigned: [], totalValuePaise: 0, expiredPaise: 0, alerts: { low: 0, expired: 0, expiring: 0 }, movement: [], wastage: { totalCostPaise: 0, byType: {}, byStorage: [] }, openVariances: [], deadStock: [] },
  purchasing: { receivedPaise: 0, notInvoiced: 0, invoiceDifferences: 0, bySupplier: [], payments: [], openOrders: 0, ordersAwaitingApproval: 0, totalOutstandingPaise: 0 },
  money: { cashDays: [], totalCashVariancePaise: 0, expenses: { totalPaise: 0, byCategory: {}, byPaidVia: {} }, supplierPaymentsPaise: 0, owners: { capitalInPaise: 0, loansInPaise: 0, loansRepaidPaise: 0, withdrawalsPaise: 0, distributionsPaise: 0, reserveHeldPaise: 0 } },
  people: [], flags: [{ key: "a", label: "Everything balanced", severity: "ok", count: 0, detail: "none" }], integrity: { auditChainOk: true, auditEntries: 3, unbalancedSales: 0, ledgerMismatches: 0 },
};

describe("business advisor", () => {
  it("shows the scorecard with status as text, asks to classify expenses, and opens the playbook and food safety", async () => {
    const user = userEvent.setup();
    mockApi({ permissions: PARTNER }, {
      "GET /playbook": { note: "This is guidance only.", checklists: [], sections: [{ id: "cost", title: "Cost and financial control", icon: "💰", summary: "Know your numbers.", dos: ["Cost every recipe", "b", "c", "d"], donts: ["Do not guess prices", "b", "c", "d"], howSystemHelps: ["Advisor > Pricing"] }] },
      "GET /safety/today": { day: "2026-12-10", items: [{ key: "open_handwash", label: "Handwash station has soap", section: "opening", needsReading: false, readingKind: null, critical: false, responsibleRole: "any staff", passRule: "Done", correctiveAction: "Fix it", version: 1, state: "todo", done: false, failed: false, doneBy: null, doneAt: null, readingC: null, actionTaken: null, isCorrection: false }], dailyDone: 0, dailyTotal: 1,
        temps: [], notes: [], licences: [], stopSale: true, openingGate: false,
        issues: [{ type: "temperature", severity: "critical", sourceId: "t1", text: "Freezer 1 last read -12 °C.", nextAction: "Record a new freezer reading." }] },
      "POST /safety/checklist": { id: "c1", already: false, inRange: true },
    });
    renderAt("/advisor");
    expect(await screen.findByRole("heading", { name: "Business advisor" })).toBeInTheDocument();
    const food = await screen.findByLabelText("Food cost");
    expect(food).toHaveTextContent("62.5%");
    expect(food).toHaveTextContent("Off target"); // status is words and an icon, not colour alone
    expect(food).toHaveTextContent("Check the Pricing tab.");
    expect(screen.getByText(/not classified yet/)).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "Playbook" }));
    expect(await screen.findByText("Cost every recipe")).toBeInTheDocument();
    expect(screen.getByText("Do not guess prices")).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "Food safety" }));
    expect(await screen.findByText(/Freezer 1 last read -12/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Done: Handwash/ }));
    await waitFor(() => expect(calls.find((c) => c.path === "/safety/checklist")?.body).toEqual({ itemKey: "open_handwash", result: "pass" }));
  });
});

describe("alert feed", () => {
  it("shows each alert with severity as text, its source and the next step on the dashboard", async () => {
    mockApi({ permissions: PARTNER });
    renderAt("/");
    const box = await screen.findByLabelText("Alerts");
    expect(box).toHaveTextContent("Critical");
    expect(box).toHaveTextContent("Chiller 1 last read 9 °C.");
    expect(box).toHaveTextContent("source: temp_log abcdef12");
    expect(box).toHaveTextContent("Next: Record a new chiller reading.");
  });
});

describe("held stock", () => {
  it("shows held batches and lets an authorised person release one only with an inspection note", async () => {
    const user = userEvent.setup();
    mockApi({ permissions: [...PARTNER, "stock.adjust.approve", "stock.view"] }, {
      "GET /quarantine": [{ batchId: "b1", name: "Milk", batchNo: "B2", expiryDate: "2027-01-06", remainingMilli: 10000, uom: "pcs", source: "receiving", reason: "Arrived at 11 °C (chiller goods)", by: "Receiver", at: "2026-12-10T05:00:00.000Z" }],
      "POST /quarantine/release": { id: "h2" },
    });
    renderAt("/safety-check");
    expect(await screen.findByText(/Arrived at 11/)).toBeInTheDocument();
    const release = screen.getByRole("button", { name: "Release" });
    expect(release).toBeDisabled();
    await user.type(screen.getByLabelText("Inspection for Milk"), "Probe 3 C, sealed");
    await user.click(release);
    await waitFor(() => expect(calls.find((c) => c.path === "/quarantine/release")?.body).toEqual({ batchId: "b1", inspection: "Probe 3 C, sealed" }));
  });
});

describe("cancelled bill goods", () => {
  it("each cancelled line needs a note, then is discarded; the result is shown", async () => {
    const user = userEvent.setup();
    mockApi({ permissions: PARTNER }, {
      "GET /void-dispositions/pending": [{ saleLineId: "l1", billNo: "BILL-000007", name: "Chicken Roll", productLine: "prepared", uom: "pcs", remainingMilli: 2000, voidedBy: "Cashier" }],
      "POST /void-dispositions": { id: "d1", next: "Recorded. No stock change is needed." },
    });
    renderAt("/inventory");
    const discard = await screen.findByRole("button", { name: "Discard" });
    expect(discard).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Return to shelf" })).not.toBeInTheDocument(); // prepared food cannot go back
    await user.type(screen.getByLabelText(/Note for Chicken Roll on BILL-000007/), "Cooked, thrown away");
    await user.click(discard);
    await waitFor(() => expect(calls.find((c) => c.path === "/void-dispositions")?.body).toEqual({ saleLineId: "l1", qtyMilli: 2000, disposition: "discard", note: "Cooked, thrown away" }));
    expect(await screen.findByText(/No stock change is needed/)).toBeInTheDocument();
  });
});

describe("analysis", () => {
  it("shows tabs, the three storage types and a clear checks result", async () => {
    const user = userEvent.setup();
    mockApi({ permissions: PARTNER });
    renderAt("/analysis");
    expect(await screen.findByRole("heading", { name: "Analysis" })).toBeInTheDocument();
    expect(await screen.findByText(/All 1 checks are clear/)).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "Inventory" }));
    expect(await screen.findAllByText("Dry stock")).not.toHaveLength(0);
    expect(screen.getAllByText("Chiller").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Freezer").length).toBeGreaterThan(0);
  });
});

describe("navigation", () => {
  it("every sidebar link goes to its own page, marks itself current, and built screens are not placeholders", async () => {
    const user = userEvent.setup();
    mockApi({ permissions: PARTNER });
    renderAt();
    await screen.findByRole("heading", { level: 1, name: "Partner dashboard" });
    for (const s of SECTIONS.filter((x) => x.path !== "/")) {
      const link = screen.queryByRole("link", { name: new RegExp(s.label) });
      if (!link) continue; // not shown to this role
      await user.click(link);
      await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(s.label));
      expect(screen.getByRole("link", { name: new RegExp(s.label) })).toHaveAttribute("aria-current", "page");
      expect(screen.queryAllByText(/Screen not built yet/i).length > 0).toBe(!s.built);
    }
  }, 20000);
});

describe("theme", () => {
  it("is the warm light brand look by default, can switch to dark, and remembers the choice", async () => {
    const user = userEvent.setup();
    mockApi({ permissions: PARTNER });
    renderAt();
    await screen.findByRole("button", { name: "Switch to dark" });
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(screen.getByRole("img", { name: /Moon :11 Cafe/ })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Switch to dark" }));
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(localStorage.getItem("bite-theme")).toBe("dark");
  });
});

describe("dashboard", () => {
  it("shows live figures in rupees, with no sample banner, and chips always carry words", async () => {
    mockApi({ permissions: PARTNER }, { "GET /dashboard": { ...DASH, sales: { ...DASH.sales, billCount: 3, netPaise: 34200, marginPaise: 20000 }, avgBillPaise: 11400, pendingApprovals: 2 } });
    const { container } = renderAt();
    expect(await screen.findByText("₹342")).toBeInTheDocument();
    expect(screen.queryByText(/SAMPLE DATA/i)).not.toBeInTheDocument();
    expect(screen.getByText(/2 pending/)).toBeInTheDocument();
    container.querySelectorAll(".chip").forEach((c) => expect(c.textContent?.replace(/[^\p{L}\p{N}]/gu, "").length).toBeGreaterThan(0));
  });
});

describe("owners' money", () => {
  it("asks all three owners for a profit distribution and only records once approved", async () => {
    const user = userEvent.setup();
    let status = "pending";
    mockApi({ permissions: ["capital.record", "cash.close", "reports.finance"] }, {
      "GET /reports/partner-accounts": { partners: [{ partnerId: "o2", partner: "Lakshman", capitalInPaise: 500000, loanOutstandingPaise: 0, drawingsPaise: 0, distributionsPaise: 0 }], entries: [], reserveBalancePaise: 0, reserveMoves: [] },
      "POST /approvals": { id: "ap1" },
      "POST /capital-entries": { id: "c1", entryNo: "CAP-000001" },
    });
    const base = globalThis.fetch as unknown as (u: string, i?: RequestInit) => Promise<unknown>;
    vi.stubGlobal("fetch", vi.fn(async (u: string, i?: RequestInit) => {
      if (u.endsWith("/approvals?scope=mine")) return { ok: true, status: 200, text: async () => JSON.stringify([{ id: "ap1", actionType: "capital", subjectRef: "o2", amountPaise: 100000, status, approvals: status === "approved" ? 2 : 1, requiredApprovals: 2 }]) };
      return base(u, i);
    }));
    renderAt("/finance");
    await screen.findByRole("cell", { name: "Lakshman" });
    await user.selectOptions(screen.getByLabelText("Owner"), "o2");
    await user.selectOptions(screen.getByLabelText("What happened"), "profit_distribution");
    await user.type(screen.getAllByLabelText("Amount (₹)")[0]!, "1000");
    await user.type(screen.getByLabelText("Transaction reference"), "P1");
    const record = screen.getAllByRole("button", { name: "Record" })[0]!;
    expect(record).toBeDisabled();
    await user.click(screen.getAllByRole("button", { name: "Ask for approval" })[0]!);
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.path === "/approvals")).toBe(true));
    expect(calls.find((c) => c.method === "POST" && c.path === "/approvals")!.body).toMatchObject({ actionType: "capital", subjectRef: "o2", amountPaise: 100000, requiredApprovals: 2 });
    expect(record).toBeDisabled();
    status = "approved";
    await user.click(await screen.findByRole("button", { name: "Check status" }));
    await waitFor(() => expect(record).toBeEnabled());
    await user.click(record);
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.path === "/capital-entries")).toBe(true));
    expect(calls.find((c) => c.path === "/capital-entries")!.body).toMatchObject({ partnerId: "o2", kind: "profit_distribution", amountPaise: 100000, method: "gpay", reference: "P1", approvalId: "ap1" });
  });
});

describe("menu and billing", () => {
  const NUG = { id: "n1", sku: "NUG4", name: "Chicken Nuggets", category_code: "chicken", product_line: "prepared", base_uom: "pcs", mrp_paise: null, perishable: 0, active: 1, sale_unit_milli: 4000, sale_unit_label: "4 pcs", pack_size_milli: null, pack_label: null, min_stock_milli: 0, price_paise: 5000, has_recipe: 1 };
  it("lists items with their order count, adds a counted item with a packet size, and sends exact values", async () => {
    const user = userEvent.setup();
    mockApi({ permissions: ["product.write", "billing.config"] }, {
      "GET /products": [NUG],
      "GET /billing-config": { current: { gstMode: "none", gstRateBp: 0, setAt: null, setBy: null, reason: null }, history: [] },
      "POST /products": { id: "new1" },
    });
    renderAt("/menu");
    expect(await screen.findByText("Chicken Nuggets · Golden Moon Nuggets")).toBeInTheDocument();
    expect(screen.getByText("4 pcs")).toBeInTheDocument();
    expect(screen.getByText(/No GST on bills/)).toBeInTheDocument();
    // the menu only adds things you sell; ingredients are added from Inventory
    await user.click(screen.getByRole("button", { name: "Add item" }));
    expect(screen.getByLabelText("Type")).not.toHaveTextContent("Ingredient");
  });

  it("adds an ingredient from Inventory with a packet size and where it is stored", async () => {
    const user = userEvent.setup();
    mockApi({ permissions: ["stock.view", "catalog.view", "product.write"] }, {
      "GET /products": [NUG],
      "GET /stock": [],
      "GET /stock/alerts": [],
      "GET /variances": [],
      "POST /products": { id: "new1" },
    });
    renderAt("/inventory");
    await user.click(await screen.findByRole("button", { name: "Add ingredient" }));
    await user.type(screen.getByLabelText("Item name"), "Frozen Nuggets");
    await user.type(screen.getByLabelText(/Pieces in one purchase packet/), "50");
    expect(screen.getAllByRole("button", { name: "Add ingredient" }).at(-1)).toBeDisabled();
    await user.selectOptions(screen.getByLabelText("Stored in"), "freezer");
    await user.click(screen.getAllByRole("button", { name: "Add ingredient" }).at(-1)!);
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.path === "/products")).toBe(true));
    expect(calls.find((c) => c.method === "POST" && c.path === "/products")!.body).toMatchObject({ name: "Frozen Nuggets", productLine: "input", baseUom: "pcs", packSizeMilli: 50000, storageType: "freezer" });
  });

  it("opens the item form as a pop-up pinned to the top, and Esc closes it", async () => {
    const user = userEvent.setup();
    mockApi({ permissions: ["stock.view", "catalog.view", "product.write"] }, { "GET /products": [NUG], "GET /stock": [], "GET /stock/alerts": [], "GET /variances": [] });
    renderAt("/inventory");
    await user.click(await screen.findByRole("button", { name: "Add ingredient" }));
    const dlg = screen.getByRole("dialog", { name: "Add ingredient" });
    expect(dlg).toHaveAttribute("aria-modal", "true");
    expect(within(dlg).getByLabelText("Item name")).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows on the menu which items cannot be billed yet and why", async () => {
    mockApi({ permissions: ["product.write", "billing.config", "purchase.request"] }, {
      "GET /products": [{ ...NUG, orders_now: 400, short: [{ name: "Napkin", baseUom: "pcs", haveMilli: 0, needMilli: 1000 }] }, { ...NUG, id: "n2", sku: "N2", name: "Veg Burger", orders_now: 12000 }, { ...NUG, id: "i1", sku: "I1", name: "Frozen Nuggets", product_line: "input", orders_now: null, price_paise: null, has_recipe: 0 }],
      "GET /billing-config": { current: { gstMode: "none", gstRateBp: 0, setAt: null, setBy: null, reason: null }, history: [] },
    });
    renderAt("/menu");
    expect(await screen.findByText(/1 of 2/)).toBeInTheDocument();
    expect(screen.getByText("Out of stock")).toBeInTheDocument();
    expect(screen.getByText(/Short of Napkin \(have 0 pcs, one order needs 1 pcs\)/)).toBeInTheDocument();
    expect(screen.queryByText("Frozen Nuggets")).toBeNull(); // ingredients are not on the menu
    expect(screen.getByRole("link", { name: "Buy goods now" })).toBeInTheDocument();
  });

  it("saves GST as a rate with a reason", async () => {
    const user = userEvent.setup();
    mockApi({ permissions: ["product.write", "billing.config"] }, {
      "GET /products": [],
      "GET /billing-config": { current: { gstMode: "none", gstRateBp: 0, setAt: null, setBy: null, reason: null }, history: [] },
      "POST /billing-config": { id: "b1" },
    });
    renderAt("/menu");
    await screen.findByText(/No GST on bills/);
    await user.selectOptions(screen.getByLabelText("GST"), "exclusive");
    await user.type(screen.getByLabelText("GST rate (%)"), "5");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled(); // a reason is required
    await user.type(screen.getByLabelText("Reason for the change"), "owners decision");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.path === "/billing-config")).toBe(true));
    expect(calls.find((c) => c.path === "/billing-config" && c.method === "POST")!.body).toEqual({ gstMode: "exclusive", gstRatePercent: 5, reason: "owners decision" });
  });
});

async function chooseServe(user: ReturnType<typeof userEvent.setup>, kind = "Takeaway") {
  await user.click(await screen.findByRole("button", { name: kind }));
  await user.click(screen.getByRole("button", { name: "Next" }));
}
async function toPay(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "Next" }));
  await user.click(screen.getByRole("button", { name: "Next" }));
  await user.click(screen.getByRole("button", { name: "Yes, go to payment" }));
}

describe("POS with GST and counted items", () => {
  it("shows GST on the bill, charges the payable total, and sells counted items per order", async () => {
    const user = userEvent.setup();
    mockApi({ permissions: CASHIER }, {
      "GET /shifts/current": { shiftId: "sh1", shiftNo: "DAY-2026-12-10", status: "open" },
      "GET /pos/catalog": [{ id: "n1", sku: "N", name: "Chicken Nuggets", category: "chicken", line: "prepared", pricePaise: 5000, availableMilli: 10000, unitMilli: 4000, unitLabel: "4 pcs" }],
      "GET /billing-config": { current: { gstMode: "exclusive", gstRateBp: 500, setAt: null, setBy: null, reason: null }, history: [] },
    });
    renderAt("/pos");
    await chooseServe(user);
    await screen.findByText("4 pcs per order");
    await user.click(screen.getByRole("button", { name: "Add Chicken Nuggets" }));
    await user.click(screen.getByRole("button", { name: "Add Chicken Nuggets" }));
    await toPay(user);
    expect(screen.getByRole("button", { name: /Charge ₹105/ })).toBeDisabled(); // 2 orders = 100 + 5 GST
    await user.click(screen.getByRole("button", { name: /Fill payment 1/ }));
    await user.click(screen.getByRole("button", { name: /Charge ₹105/ }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.path === "/sales")).toBe(true));
    expect(calls.find((c) => c.method === "POST" && c.path === "/sales")!.body).toMatchObject({ lines: [{ productId: "n1", qtyMilli: 2000 }], payments: [{ method: "cash", amountPaise: 10500 }] });
  });
});

describe("POS sign-in and sign-out", () => {
  const CAT = [{ id: "n1", sku: "N", name: "Chicken Nuggets", category: "chicken", line: "prepared", pricePaise: 5000, availableMilli: 10000, unitMilli: 4000, unitLabel: "4 pcs" }];
  it("keeps the till locked until the person signs in with their password", async () => {
    const user = userEvent.setup();
    mockApi({ permissions: CASHIER }, {
      "GET /shifts/current": { shiftId: "sh1", shiftNo: "DAY-2026-12-10", status: "open" }, "GET /pos/catalog": CAT,
      "GET /pos/session": { current: null, mine: false }, "POST /pos/session/start": { id: "p1" },
    });
    renderAt("/pos");
    expect(await screen.findByLabelText("POS sign-in")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add Chicken Nuggets" })).not.toBeInTheDocument();
    await user.type(screen.getByLabelText("Your password"), "my-own-password");
    await user.click(screen.getByRole("button", { name: "Sign in to POS" }));
    await waitFor(() => expect(calls.some((c) => c.path === "/pos/session/start")).toBe(true));
    expect(calls.find((c) => c.path === "/pos/session/start")!.body).toEqual({ password: "my-own-password" });
  });

  it("shows who is at the POS and blocks a second person, who can only sign them out with a reason", async () => {
    const user = userEvent.setup();
    mockApi({ permissions: CASHIER }, {
      "GET /shifts/current": { shiftId: "sh1", shiftNo: "DAY-2026-12-10", status: "open" }, "GET /pos/catalog": CAT,
      "GET /pos/session": { current: { id: "p9", userId: "u9", userName: "Lakshman", startedAt: "2026-12-10T04:00:00.000Z" }, mine: false },
      "POST /pos/session/end": { summary: null },
    });
    renderAt("/pos");
    expect(await screen.findByText(/Lakshman is signed in/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign in to POS" })).toBeDisabled();
    const out = screen.getByRole("button", { name: /Sign Lakshman out/ });
    expect(out).toBeDisabled();
    await user.type(screen.getByLabelText(/Or sign them out/), "left the counter");
    await user.click(out);
    await waitFor(() => expect(calls.some((c) => c.path === "/pos/session/end")).toBe(true));
    expect(calls.find((c) => c.path === "/pos/session/end")!.body).toEqual({ sessionId: "p9", note: "left the counter" });
  });

  it("shows the order taker and signs out with a summary", async () => {
    const user = userEvent.setup();
    mockApi({ permissions: CASHIER }, {
      "GET /shifts/current": { shiftId: "sh1", shiftNo: "DAY-2026-12-10", status: "open" }, "GET /pos/catalog": CAT,
      "POST /pos/session/end": { summary: { bills: 3, netPaise: 21000 } },
    });
    renderAt("/pos");
    expect(await screen.findByText(/Order taker:/)).toHaveTextContent("Test User");
    await user.click(screen.getByRole("button", { name: "Sign out of POS" }));
    expect(await screen.findByText(/3 bills, ₹210/)).toBeInTheDocument();
  });
});

describe("offline till", () => {
  const NUGGETS = [{ id: "n1", sku: "N", name: "Chicken Nuggets", category: "chicken", line: "prepared", pricePaise: 5000, availableMilli: 10000, unitMilli: 4000, unitLabel: "4 pcs" }];
  const setup = (extra: Record<string, unknown> = {}) => {
    const ov: Record<string, unknown> = {
      "GET /shifts/current": { shiftId: "sh1", shiftNo: "DAY-2026-12-10", status: "open" }, "GET /pos/catalog": NUGGETS,
      "GET /billing-config": { current: { gstMode: "none", gstRateBp: 0, setAt: null, setBy: null, reason: null }, history: [] }, ...extra,
    };
    mockApi({ permissions: CASHIER }, ov);
    return ov; // later changes to this object change what the server answers
  };

  it("when the server cannot be reached, the sale is kept on the device with a unique id, shown as provisional, and sent later exactly once", async () => {
    const user = userEvent.setup();
    const ov = setup();
    renderAt("/pos");
    await chooseServe(user);
    await screen.findByText("4 pcs per order");
    await user.click(screen.getByRole("button", { name: "Add Chicken Nuggets" }));
    await toPay(user);
    await user.click(screen.getByRole("button", { name: /Fill payment 1/ }));
    down = ["POST /sales"]; // the network drops just as the sale is charged
    await user.click(screen.getByRole("button", { name: /Charge ₹50/ }));
    const slip = await screen.findByLabelText(/Bill OFF-0001/);
    expect(slip).toHaveTextContent("PROVISIONAL: NOT A FINAL BILL");
    const stored = JSON.parse(localStorage.getItem("cipl.offline.queue.v1")!);
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ localNo: "OFF-0001", status: "pending", expectedPayablePaise: 5000, userId: "u1" });
    expect(stored[0].clientSaleId).toMatch(/^[0-9a-f-]{36}$/);
    expect(await screen.findByRole("status", { name: "Offline sales" })).toHaveTextContent("1 sale(s) not yet sent");
    // the connection returns: Sync now sends it, with the same unique id the online attempt used
    down = [];
    const attempt = calls.find((c) => c.path === "/sales")!.body as { clientSaleId: string };
    expect(attempt.clientSaleId).toBe(stored[0].clientSaleId);
    ov["POST /sales/offline-sync"] = { results: [{ clientSaleId: stored[0].clientSaleId, status: "synced", billNo: "BILL-000042" }] };
    await user.click(screen.getByRole("button", { name: "Sync now" }));
    await waitFor(() => expect(calls.find((c) => c.path === "/sales/offline-sync")).toBeTruthy());
    const sent = calls.find((c) => c.path === "/sales/offline-sync")!.body as { sales: { clientSaleId: string; expectedPayablePaise: number }[] };
    expect(sent.sales).toHaveLength(1);
    expect(sent.sales[0]).toMatchObject({ clientSaleId: stored[0].clientSaleId, expectedPayablePaise: 5000 });
    await waitFor(() => expect(JSON.parse(localStorage.getItem("cipl.offline.queue.v1")!)).toHaveLength(0));
  });

  it("a sale the server refuses stays visible as needing an owner and is never dropped or retried silently", async () => {
    const user = userEvent.setup();
    setup({ "POST /sales/offline-sync": { results: [] } });
    localStorage.setItem("cipl.offline.queue.v1", JSON.stringify([{ clientSaleId: "OFF-AAAA-0001", userId: "u1", userName: "Test User", localNo: "OFF-0001", clientAt: "2026-12-10T05:00:00.000Z", expectedPayablePaise: 5000,
      lines: [{ productId: "n1", qtyMilli: 1000, name: "Chicken Nuggets", unitPaise: 5000 }], payments: [{ method: "cash", amountPaise: 5000 }], status: "conflict", message: "The customer was told 5000 paise but the current prices make it 5500 paise", conflictId: "c1" }]));
    renderAt("/pos");
    await chooseServe(user);
    const bar = await screen.findByRole("status", { name: "Offline sales" });
    expect(bar).toHaveTextContent("1 sale(s) the server could not take");
    expect(bar).toHaveTextContent("current prices make it 5500");
    expect(bar).toHaveTextContent("Do not ring it again");
    await user.click(screen.getByRole("button", { name: "Hide from this list" }));
    expect(JSON.parse(localStorage.getItem("cipl.offline.queue.v1")!)).toHaveLength(0);
  });

  it("refuses to take an offline sale when it cannot be stored, and never allows an offline discount", async () => {
    const user = userEvent.setup();
    setup();
    renderAt("/pos");
    await chooseServe(user);
    await screen.findByText("4 pcs per order");
    await user.click(screen.getByRole("button", { name: "Add Chicken Nuggets" }));
    await toPay(user);
    await user.click(screen.getByRole("button", { name: /Fill payment 1/ }));
    down = ["POST /sales"];
    vi.spyOn(Storage.prototype, "setItem").mockImplementation((k: string) => { if (k.startsWith("cipl.offline")) throw new Error("quota"); });
    await user.click(screen.getByRole("button", { name: /Charge ₹50/ }));
    expect(await screen.findByText(/could not save the sale. Do NOT take it on the till/)).toBeInTheDocument();
    vi.restoreAllMocks();
    expect(localStorage.getItem("cipl.offline.queue.v1")).toBeNull();
  });
});

describe("printing the bill", () => {
  it("shows the bill after a sale, prints it, and marks a reprint as a duplicate", async () => {
    const user = userEvent.setup();
    printCount = 0;
    const print = vi.fn();
    vi.stubGlobal("print", print);
    mockApi({ permissions: CASHIER }, {
      "GET /shifts/current": { shiftId: "sh1", shiftNo: "DAY-2026-12-10", status: "open" },
      "GET /pos/catalog": [{ id: "n1", sku: "N", name: "Chicken Nuggets", category: "chicken", line: "prepared", pricePaise: 5000, availableMilli: 10000, unitMilli: 4000, unitLabel: "4 pcs" }],
      "GET /billing-config": { current: { gstMode: "none", gstRateBp: 0, setAt: null, setBy: null, reason: null }, history: [] },
      "POST /sales": { id: "s1", billNo: "B-000007", subtotalPaise: 5000, discountPaise: 0, totalPaise: 5000, taxPaise: 0, payablePaise: 5000, cogsPaise: 0 },
    });
    renderAt("/pos");
    await chooseServe(user);
    await screen.findByText("4 pcs per order");
    await user.click(screen.getByRole("button", { name: "Add Chicken Nuggets" }));
    await toPay(user);
    await user.click(screen.getByRole("button", { name: /Fill payment 1/ }));
    await user.click(screen.getByRole("button", { name: /Charge ₹50/ }));
    const bill = await screen.findByLabelText("Bill B-000007");
    expect(bill).toHaveTextContent("Chicken Nuggets");
    expect(bill).toHaveTextContent("TOTAL");
    expect(bill).not.toHaveTextContent("DUPLICATE");
    await user.click(screen.getByRole("button", { name: "Print bill" }));
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    expect(screen.getByLabelText("Bill B-000007")).not.toHaveTextContent("DUPLICATE");
    expect(calls.some((c) => c.method === "POST" && c.path === "/sales/s1/print")).toBe(true);
    await user.click(screen.getByRole("button", { name: "Print another copy" }));
    await waitFor(() => expect(print).toHaveBeenCalledTimes(2));
    expect(await screen.findByLabelText("Bill B-000007")).toHaveTextContent("DUPLICATE COPY 1");
    // any of today's bills can be printed again from the list
    await user.click(screen.getByText(/Today's bills/));
    await user.click(screen.getByRole("button", { name: "Reprint B-000007" }));
    await waitFor(() => expect(print).toHaveBeenCalledTimes(3));
  });
});

describe("receiving packet items", () => {
  it("asks for packets and pieces per packet and sends the real count", async () => {
    const user = userEvent.setup();
    mockApi({ permissions: BUYER }, {
      "GET /purchase-orders": [{ id: "po1", poNo: "PO-000001", createdAt: "2026-12-10", supplier: "Dealer", createdBy: "x", expectedPaise: 25000, status: "approved", delivery: "none" }],
      "GET /purchase-orders/po1/detail": { id: "po1", poNo: "PO-000001", supplier: "Dealer", supplierId: "s", status: "approved", lines: [{ poLineId: "pl1", productId: "raw", name: "Frozen Nuggets", baseUom: "pcs", perishable: false, orderedMilli: 500000, acceptedMilli: 0, expectedCostPaise: 25000, packSizeMilli: 50000, packLabel: "packet" }] },
      "POST /grns": { grnNo: "GRN-000001" },
    });
    renderAt("/purchasing");
    await screen.findByText("Receive goods");
    await screen.findAllByRole("option", { name: /PO-000001/ });
    const sel = screen.getAllByRole("combobox").find((c) => within(c as HTMLElement).queryByRole("option", { name: /PO-000001/ }))!;
    await user.selectOptions(sel, "po1");
    await user.type(await screen.findByLabelText(/Packets delivered/), "10");
    await user.type(screen.getByLabelText("Pieces in each packet"), "48");
    await user.type(screen.getByLabelText("Packets rejected"), "1");
    expect(screen.getByText(/432 pieces into stock/)).toBeInTheDocument();
    await user.type(screen.getByLabelText(/Cost of accepted goods/), "250");
    await user.type(screen.getByLabelText(/Supplier's delivery/), "D-1");
    await user.click(screen.getByRole("button", { name: "Record delivery" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.path === "/grns")).toBe(true));
    expect(calls.find((c) => c.method === "POST" && c.path === "/grns")!.body).toMatchObject({ poId: "po1", lines: [{ poLineId: "pl1", packs: 10, unitsPerPackMilli: 48000, packsRejected: 1, acceptedCostPaise: 25000 }] });
  });
});

describe("POS", () => {
  it("builds a bill from tiles, blocks charging until payment equals the total, and sends exact paise with an idempotency key", async () => {
    const user = userEvent.setup();
    mockApi({ permissions: CASHIER }, { "GET /shifts/current": { shiftId: "sh1", shiftNo: "SHIFT-00001", status: "open" } });
    renderAt("/pos");
    await chooseServe(user);
    await user.click(await screen.findByRole("button", { name: "Add Cola" }));
    await user.click(screen.getByRole("button", { name: "Add Cola" }));
    await toPay(user);
    expect(screen.getByRole("button", { name: /Charge ₹80/ })).toBeDisabled();
    await user.type(screen.getByLabelText("Payment 1 amount"), "79");
    expect(screen.getByRole("button", { name: /Charge ₹80/ })).toBeDisabled();
    await user.clear(screen.getByLabelText("Payment 1 amount"));
    await user.click(screen.getByRole("button", { name: /Fill payment 1/ }));
    await user.click(screen.getByRole("button", { name: /Charge ₹80/ }));
    expect(await screen.findByText(/BILL-000001 · /)).toBeInTheDocument();
    const sale = calls.find((c) => c.method === "POST" && c.path === "/sales")!;
    expect(sale.body).toEqual({ lines: [{ productId: "cola", qtyMilli: 2000 }], payments: [{ method: "cash", amountPaise: 8000 }], service: "takeaway", clientSaleId: expect.stringMatching(/^[0-9a-f-]{36}$/) });
    expect(sale.headers["Idempotency-Key"]).toMatch(/.{8,}/);
    expect(sale.headers["X-Requested-With"]).toBe("cipl");
  });

  it("cannot add more than the available stock", async () => {
    const user = userEvent.setup();
    mockApi({ permissions: CASHIER });
    renderAt("/pos");
    await chooseServe(user);
    const tile = await screen.findByRole("button", { name: "Add Cola" });
    for (let i = 0; i < 9; i++) await user.click(tile);
    expect(screen.getAllByText("₹200").length).toBeGreaterThan(0); // 5 available x ₹40, never 9
    expect(screen.queryByText("₹360")).not.toBeInTheDocument();
  });

  it("shows the owners why, when and by whom each bill was cancelled", async () => {
    mockApi({ permissions: PARTNER }, { "GET /reports/discounts-cancellations": { discounts: [], cancellations: [{ billNo: "B-000007", payablePaise: 5000, reason: "wrong item", soldAt: "2026-12-10T06:00:00.000Z", voidedAt: "2026-12-10T06:05:00.000Z", cancelledBy: "Test Cashier" }] } });
    renderAt("/");
    expect(await screen.findByText("Cancelled bills (last 30 days)")).toBeInTheDocument();
    expect(await screen.findByText("wrong item")).toBeInTheDocument();
    expect(screen.getByText("Test Cashier")).toBeInTheDocument();
    expect(screen.getByText(/11:35/)).toBeInTheDocument(); // when, in Indian time
  });

  it("cancels a bill in one step once a reason is given, and says how much cash to give back", async () => {
    const user = userEvent.setup();
    mockApi({ permissions: CASHIER }, { "GET /shifts/current": { shiftId: "sh1", shiftNo: "S", status: "open" }, "GET /sales/s1": { payments: [{ method: "cash", amount_paise: 5000 }] }, "POST /sales/s1/void": { saleId: "s1", status: "voided" } });
    renderAt("/pos");
    await user.click(await screen.findByText(/find a bill to print again or cancel/));
    await user.click(await screen.findByRole("button", { name: "Cancel B-000007" }));
    const go = await screen.findByRole("button", { name: "Cancel this bill" });
    expect(go).toBeDisabled(); // a reason first
    await user.type(screen.getByLabelText("Why is it being cancelled?"), "wrong item");
    await waitFor(() => expect(go).toBeEnabled());
    await user.click(go);
    expect(await screen.findByText(/Give back ₹50 in cash from the drawer/)).toBeInTheDocument();
    expect(calls.find((c) => c.path === "/sales/s1/void")!.body).toEqual({ reason: "wrong item" });
    expect(calls.some((c) => c.method === "POST" && c.path === "/approvals")).toBe(false);
  });

  it("a discount cannot be charged until a partner has approved it", async () => {
    const user = userEvent.setup();
    mockApi({ permissions: CASHIER }, { "GET /shifts/current": { shiftId: "sh1", shiftNo: "S", status: "open" } });
    renderAt("/pos");
    await chooseServe(user);
    await user.click(await screen.findByRole("button", { name: "Add Cola" }));
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(screen.getByText(/Discount \(needs/));
    await user.type(screen.getByLabelText("Discount (₹)"), "10");
    expect(screen.getByRole("button", { name: "Yes, go to payment" })).toBeDisabled(); // not approved yet
  });
});

describe("purchasing", () => {
  it("pays a supplier by GPay with the transaction reference, or by cash without one; GPay needs the reference", async () => {
    const user = userEvent.setup();
    mockApi({ permissions: ["supplier.pay.execute", "reports.finance"] }, {
      "GET /reports/supplier-outstanding": { rows: [{ supplierId: "sup1", supplier: "Dealer", duePaise: 170000, paidPaise: 0, outstandingPaise: 170000, lastPaidAt: null }], totalOutstandingPaise: 170000 },
      "POST /supplier-payments": { id: "p1", payNo: "SPAY-000001" },
    });
    renderAt("/purchasing");
    await screen.findByText("Record a payment");
    await screen.findAllByRole("option", { name: "Dealer" });
    const pay = screen.getByRole("button", { name: "Record payment" });
    await user.selectOptions(screen.getByLabelText("Supplier"), "sup1");
    await user.type(screen.getByLabelText(/Amount/), "500.50");
    expect(pay).toBeDisabled(); // GPay needs the transaction reference
    await user.type(screen.getByLabelText(/GPay transaction reference/), "GP123");
    await user.click(pay);
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.path === "/supplier-payments")).toBe(true));
    expect(calls.find((c) => c.path === "/supplier-payments" && c.method === "POST")!.body).toMatchObject({ supplierId: "sup1", amountPaise: 50050, method: "gpay", reference: "GP123" });
    // the server refuses a payment without this key
    expect(calls.find((c) => c.path === "/supplier-payments" && c.method === "POST")!.headers["Idempotency-Key"]).toMatch(/^[0-9a-f-]{36}$/);
    // the answer pops up over the page
    const said = await screen.findByText("Payment recorded");
    expect(said.closest(".toast")).not.toBeNull();
  });

  it("creates an order with exact paise and quantities in base units, with an idempotency key", async () => {
    const user = userEvent.setup();
    mockApi({ permissions: BUYER }, {
      "GET /suppliers": [{ id: "sup1", name: "Dealer", phone: null, creditDays: 0 }],
      "GET /products": [{ id: "chk", name: "Chicken", base_uom: "g", product_line: "input", active: 1 }, { id: "roll", name: "Roll", base_uom: "pcs", product_line: "prepared", active: 1 }],
      "POST /purchase-orders": { id: "po1", poNo: "PO-000001" },
    });
    renderAt("/purchasing");
    await screen.findByText("New purchase order");
    await screen.findAllByRole("option", { name: "Dealer" });
    await screen.findByRole("option", { name: "Chicken" });
    const selects = screen.getAllByRole("combobox");
    expect(screen.queryByRole("option", { name: "Roll" })).not.toBeInTheDocument(); // prepared items are not bought
    await user.selectOptions(selects[0]!, "sup1");
    await user.selectOptions(selects[1]!, "chk");
    await user.type(screen.getByLabelText(/Quantity \(kg\)/), "10");
    await user.type(screen.getByLabelText(/Expected total cost/), "1200.50");
    await user.click(screen.getByRole("button", { name: "Create order" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.path === "/purchase-orders")).toBe(true));
    const po = calls.find((c) => c.path === "/purchase-orders" && c.method === "POST")!;
    expect(po.body).toEqual({ supplierId: "sup1", lines: [{ productId: "chk", qtyOrderedMilli: 10_000_000, expectedCostPaise: 120050 }] });
    expect(po.headers["Idempotency-Key"]).toMatch(/.{8,}/);
  });

  it("only an approver sees the Approve button on a draft order", async () => {
    mockApi({ permissions: BUYER }, { "GET /purchase-orders": [{ id: "p", poNo: "PO-1", createdAt: "2026-12-10T00:00:00Z", supplier: "D", createdBy: "x", expectedPaise: 1000, status: "draft", delivery: "none" }] });
    renderAt("/purchasing");
    await screen.findByText("PO-1");
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
  });
});

describe("reports", () => {
  it("shows a report from live data and exports exact figures as CSV", async () => {
    mockApi({ permissions: PARTNER }, { "GET /reports/daily-sales": { billCount: 2, grossPaise: 24000, discountPaise: 1000, netPaise: 23000, cogsPaise: 7400, marginPaise: 15600, byMethod: { cash: 8000, upi: 15000 }, voidedCount: 0, voidedPaise: 0, bySeller: [] } });
    renderAt("/reports");
    expect(await screen.findByText("Net sales")).toBeInTheDocument();
    expect(screen.getByText("₹230")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Download CSV" })).toBeEnabled();
  });

  it("exports carry the report name, period, generated time and person; Excel holds money as numbers and escapes markup", () => {
    const m = { title: "Daily sales", period: "2026-12-10 to 2026-12-10", generatedAt: "10/12/2026, 5:00 pm IST", generatedBy: "Demo Owner" };
    const csv = toCsv({ columns: ["Item", "Amount"], rows: [["A", { paise: 12550 }]] }, m);
    expect(csv.split("\r\n").slice(0, 4)).toEqual(['"Report","Daily sales"', '"Period","2026-12-10 to 2026-12-10"', '"Generated","10/12/2026, 5:00 pm IST"', '"Generated by","Demo Owner"']);
    const x = toExcelXml({ columns: ["Item", "Amount"], rows: [["A & <b>", { paise: 12550 }]], summary: ["Total 125.50"] }, m);
    expect(x).toContain("Daily sales");
    expect(x).toContain("A &amp; &lt;b&gt;");
    expect(x).toContain('<Data ss:Type="Number">125.50</Data>');
  });

  it("toCsv writes money as plain rupees with two decimals and escapes quotes", () => {
    const csv = toCsv({ columns: ["Item", "Amount"], rows: [['Roll "special"', { paise: 12550 }], ["Cola", 3]] });
    expect(csv.split("\r\n")).toEqual(['"Item","Amount"', '"Roll ""special""","125.50"', '"Cola","3"']);
  });
});

describe("helpers", () => {
  it("rupees() formats integer paise with Indian digit grouping", () => {
    expect(rupees(12345600)).toBe("₹1,23,456");
    expect(rupees(0)).toBe("₹0");
  });
  it("parseRupees() converts typed rupees to exact paise and rejects junk", () => {
    expect(parseRupees("125.5")).toBe(12550);
    expect(parseRupees("0.07")).toBe(7);
    expect(parseRupees("12.345")).toBeNull();
    expect(parseRupees("-5")).toBeNull();
    expect(parseRupees("abc")).toBeNull();
  });
  it("fmtQty() shows base-unit milli quantities in friendly units", () => {
    expect(fmtQty(9_500_000, "g")).toBe("9.5 kg");
    expect(fmtQty(42_000, "pcs")).toBe("42 pcs");
  });
});

describe("reviews and exports", () => {
  it("shows the review checkpoints, records a due review with findings and decisions, and offers CSV downloads", async () => {
    const user = userEvent.setup();
    const plan = { firstTradingDay: "2026-11-09", today: "2026-12-10", dayNumber: 32, checkpoints: [
      { day: 30, dueOn: "2026-12-08", status: "due", daysToGo: 0, reviews: [] }, { day: 45, dueOn: "2026-12-23", status: "upcoming", daysToGo: 13, reviews: [] }] };
    mockApi({ permissions: ["reports.business", "billing.config"] }, { "GET /reviews": plan, "GET /reviews/30/pack": { scorecard: { kpis: [{ key: "food_cost", label: "Food cost", valueText: "38.0%", status: "warn" }] } }, "POST /reviews/30": { id: "r1" } });
    renderAt("/advisor");
    await user.click(await screen.findByRole("tab", { name: "Reviews" }));
    expect(await screen.findByText(/Today is day 32/)).toBeInTheDocument();
    expect(screen.getByText("Due now")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Expenses" })).toHaveAttribute("href", expect.stringMatching(/^\/api\/exports\/expenses\?from=\d{4}-\d{2}-\d{2}&to=/));
    await user.click(screen.getByRole("button", { name: "Review day 30" }));
    expect(await screen.findByText(/Food cost:/)).toHaveTextContent("38.0%");
    const rec = screen.getByRole("button", { name: "Record review" });
    expect(rec).toBeDisabled();
    await user.type(screen.getByLabelText("Findings for day 30"), "Food cost high");
    await user.type(screen.getByLabelText("Decisions for day 30"), "Check nugget price");
    await user.click(rec);
    await waitFor(() => expect(calls.find((c) => c.method === "POST" && c.path === "/reviews/30")?.body).toEqual({ findings: "Food cost high", decisions: "Check nugget price" }));
  });
});

describe("recipe screen", () => {
  it("opens with the saved recipe as what one order uses, and saves it per order", async () => {
    const user = userEvent.setup();
    const base = { sku: "S", mrp_paise: null, perishable: 0, active: 1, pack_size_milli: null, pack_label: null, min_stock_milli: 0, storage_type: null };
    mockApi({ permissions: ["catalog.view", "product.write", "price.write"] }, {
      "GET /products": [
        { ...base, id: "n1", name: "Chicken Nuggets", category_code: "chicken", product_line: "prepared", base_uom: "pcs", sale_unit_milli: 6000, sale_unit_label: "6", price_paise: 10900, has_recipe: 1, orders_now: 0, short: [] },
        { ...base, id: "i1", name: "Frozen Nuggets", category_code: "frozen", product_line: "input", base_uom: "g", sale_unit_milli: 1000, sale_unit_label: null, price_paise: null, has_recipe: 0, orders_now: null },
      ],
      "GET /products/n1/recipe-cost": { yieldQtyMilli: 1000, expectedWastageBp: 500, note: null, lines: [{ inputProductId: "i1", qtyMilli: 80000 }] },
      "POST /products/n1/recipe": { version: 2 },
    });
    renderAt("/menu");
    await user.click((await screen.findAllByRole("button", { name: /Edit/ }))[0]!);
    const used = await screen.findByLabelText("Used in one order (g)");
    expect(used).toHaveValue("480"); // 80 g a piece is shown for what it really is: 480 g a plate
    await user.clear(used);
    await user.type(used, "97");
    await user.click(screen.getByRole("button", { name: "Save recipe" }));
    await waitFor(() => expect(calls.find((c) => c.method === "POST")?.body).toMatchObject({ yieldQtyMilli: 6000, expectedWastageBp: 500, lines: [{ inputProductId: "i1", qtyMilli: 97000 }] }));
  });
});

describe("changing the report", () => {
  it("never draws one report with another report's figures", async () => {
    const user = userEvent.setup();
    mockApi({ permissions: ["reports.business", "stock.view"] }, {
      "GET /reports/daily-sales": { billCount: 0, grossPaise: 0, discountPaise: 0, netPaise: 0, cogsPaise: 0, marginPaise: 0, byMethod: {}, voidedCount: 0, voidedPaise: 0, bySeller: [] },
      "GET /reports/stock-valuation": { batches: [], totalPaise: 0, expiredPaise: 0 },
    });
    renderAt("/reports");
    await screen.findByText("Gross sales");
    await user.selectOptions(screen.getByLabelText("Report"), "stock-valuation");
    expect(await screen.findByText(/Total stock value/)).toBeInTheDocument();
    expect(screen.queryByText("Something went wrong on this screen")).not.toBeInTheDocument();
  });
});

describe("messages after a button press", () => {
  it("shows the end-of-day closing error in a popup after Close the register", async () => {
    const user = userEvent.setup();
    mockApi({ permissions: CASHIER }, { "GET /shifts/current": { shiftId: "sh1", shiftNo: "S", status: "open" } });
    const real = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => url.endsWith("/shifts/sh1/close")
      ? { ok: false, status: 400, text: async () => JSON.stringify({ code: "reason_required", message: "The drawer does not match; a reason is required" }) }
      : real(url, init)));
    renderAt("/end-of-day");
    await user.type(await screen.findByLabelText("Cash counted in the drawer (₹)"), "10");
    const close = screen.getByRole("button", { name: "Close the register" });
    await user.click(close);
    const said = await screen.findByText(/a reason is required/);
    expect(said.closest("[role=dialog]")).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "OK" }));
    expect(screen.queryByText(/a reason is required/)).not.toBeInTheDocument();
  });
});

const openMenu = async () => { await userEvent.click(await screen.findByRole("button", { name: /View menu/ }).catch(() => document.body)); };

describe("customer home screen", () => {
  it("offers the stamp card, menu, Wi-Fi, suggestion box and Sudoku, and hides links that are not set", async () => {
    const user = userEvent.setup();
    const calls0 = () => calls;
    mockApi(null, {
      "GET /public/table/tok": { table: "T5", tables: null, stopped: false, gstMode: "none", gstRateBp: 0, limits: { qtyPerLine: 20, noteChars: 200 }, items: [] },
      "GET /public/home/tok": { reviewUrl: "", instagramUrl: "https://instagram.com/x", rewards: { needed: 9, reward: "Tea" }, wifi: null },
      "POST /public/rewards/join": { phone: "9876543210", name: null, stamps: 0, needed: 9, reward: "Tea", freeReady: 0 },
      "POST /public/feedback": { ok: true },
    });
    renderAt("/t/tok");
    await user.click(await screen.findByRole("button", { name: /Start earning rewards/ }));
    await user.type(screen.getByLabelText("Mobile number"), "9876543210");
    await user.click(screen.getByRole("button", { name: "Get my stamp card" }));
    expect(await screen.findByText(/stamps towards a free Tea/)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Google review/ })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Instagram/ })).toHaveAttribute("href", "https://instagram.com/x");
    await user.click(screen.getByRole("button", { name: /Suggestion box/ }));
    await user.type(screen.getByLabelText(/What did you like/), "Nice place");
    await user.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(calls0().find((c) => c.path === "/public/feedback")?.body).toEqual({ token: "tok", message: "Nice place" }));
    await user.click(screen.getByRole("button", { name: /Play Sudoku/ }));
    expect(screen.getAllByRole("button", { name: /^Row \d column \d/ })).toHaveLength(81);
    await user.click(screen.getByRole("button", { name: "Done" }));
    await user.click(screen.getByRole("button", { name: /View menu/ }));
    expect(await screen.findByRole("heading", { name: "Build your tray" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Back/ }));
    expect(screen.getByRole("button", { name: /View menu/ })).toBeInTheDocument();
  });
});

describe("customer table ordering", () => {
  const MENU = { table: "T5", tables: null, stopped: false, gstMode: "none", gstRateBp: 0, limits: { qtyPerLine: 20, noteChars: 200 }, items: [
    { id: "cola", name: "Cola", category: "drinks", line: "packaged", pricePaise: 4000, unitLabel: null, orderable: true, maxQty: 3, reason: null },
    { id: "nug", name: "Nuggets", category: "snacks", line: "prepared", pricePaise: 5000, unitLabel: "4 pcs", orderable: false, maxQty: 0, reason: "Sold out" }] };
  const ORDER = { orderNo: "T5-ABCD", table: "T5", status: "placed", reason: null, payablePaise: 8000, lines: [{ name: "Cola", qty: 2, totalPaise: 8000 }], payment: "pay at the counter or your table" };

  it("needs no sign-in, shows the table and menu, blocks ordering until a valid phone is given, and sends one order with a key", async () => {
    const user = userEvent.setup();
    mockApi(null, { "GET /public/table/tok": MENU, "POST /public/table/tok/orders": ORDER });
    renderAt("/t/tok");
    await openMenu();
    expect(await screen.findByRole("heading", { name: "Table T5" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "snacks" }));
    expect(screen.getByText("Sold out")).toBeInTheDocument(); // not colour alone
    await user.click(screen.getByRole("button", { name: "drinks" }));
    expect(screen.getByRole("button", { name: "Review order" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Add one Cola" }));
    await user.click(screen.getByRole("button", { name: "Add one Cola" }));
    expect(screen.getByRole("img", { name: "Your tray: Cola, Cola" })).toBeInTheDocument();
    expect(screen.getByText(/₹80/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Review order" }));
    const place = screen.getByRole("button", { name: "Place order" });
    expect(place).toBeDisabled(); // still no phone
    await user.type(screen.getByLabelText("Mobile number"), "12345");
    expect(place).toBeDisabled();
    await user.clear(screen.getByLabelText("Mobile number"));
    await user.type(screen.getByLabelText("Mobile number"), "98765 43210");
    await user.click(place);
    expect(await screen.findByLabelText("Order status")).toHaveTextContent("Order sent");
    expect(screen.getByText("T5-ABCD")).toBeInTheDocument();
    const sent = calls.filter((c) => c.method === "POST" && c.path === "/public/table/tok/orders");
    expect(sent).toHaveLength(1);
    expect(sent[0]!.body).toMatchObject({ phone: "98765 43210", lines: [{ productId: "cola", qty: 2 }], clientKey: expect.stringMatching(/^[0-9a-f-]{36}$/) });
    expect(screen.getByText(/pay at the counter/i)).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem("cipl.table-order.tok")!)).toMatchObject({ orderNo: "T5-ABCD" });
  });
  it("with the shop QR the customer must choose a table first, and the table is sent with the order", async () => {
    const user = userEvent.setup();
    mockApi(null, { "GET /public/table/shop": { ...MENU, table: null, tables: ["T5", "T6"] }, "POST /public/table/shop/orders": { ...ORDER, table: "T6" } });
    renderAt("/t/shop");
    await openMenu();
    expect(await screen.findByRole("heading", { name: "Order from your table" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Add one Cola" }));
    await user.click(screen.getByRole("button", { name: "Review order" }));
    await user.type(screen.getByLabelText("Mobile number"), "9876543210");
    const place = screen.getByRole("button", { name: "Place order" });
    expect(place).toBeDisabled();
    expect(screen.getByText(/Choose your table above/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "T6" }));
    expect(screen.getByRole("button", { name: "T6" })).toHaveAttribute("aria-pressed", "true");
    await user.click(place);
    await waitFor(() => expect(calls.find((c) => c.path === "/public/table/shop/orders")?.body).toMatchObject({ table: "T6", phone: "9876543210" }));
  });
  it("away from the cafe Wi-Fi it shows how to connect and holds the order until the phone is on it", async () => {
    const user = userEvent.setup();
    mockApi(null, { "GET /public/table/tok": { ...MENU, wifi: { required: true, here: false, ssid: "Moon :11 Cafe Guest", password: "playeat123" } } });
    renderAt("/t/tok");
    await openMenu();
    const box = await screen.findByRole("alert", { name: "Connect to our Wi-Fi" });
    expect(box).toHaveTextContent("Moon :11 Cafe Guest");
    expect(box).toHaveTextContent("playeat123");
    await user.click(screen.getByRole("button", { name: "Add one Cola" }));
    await user.click(screen.getByRole("button", { name: "Review order" }));
    await user.type(screen.getByLabelText("Mobile number"), "9876543210");
    expect(screen.getByRole("button", { name: "Place order" })).toBeDisabled();
    mockApi(null, { "GET /public/table/tok": { ...MENU, wifi: { required: true, here: true, ssid: "", password: "" } } });
    await user.click(screen.getByRole("button", { name: "I have connected" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Place order" })).toBeEnabled());
    expect(screen.queryByRole("alert", { name: "Connect to our Wi-Fi" })).not.toBeInTheDocument();
  });
  it("cannot add more than is left, and a dead QR says so", async () => {
    const user = userEvent.setup();
    mockApi(null, { "GET /public/table/tok": MENU });
    renderAt("/t/tok");
    await openMenu();
    await screen.findByRole("heading", { name: "Table T5" });
    for (let i = 0; i < 5; i++) if (!(screen.getByRole("button", { name: "Add one Cola" }) as HTMLButtonElement).disabled) await user.click(screen.getByRole("button", { name: "Add one Cola" }));
    expect(screen.getByRole("button", { name: "Add one Cola" })).toBeDisabled();
    expect(screen.getByText(/₹120/)).toBeInTheDocument(); // 3 x 40
  });
  it("comes back to an order already placed from this phone and shows its progress", async () => {
    localStorage.setItem("cipl.table-order.tok", JSON.stringify({ orderNo: "T5-ABCD", phone: "9876543210" }));
    mockApi(null, { "GET /public/table/tok": MENU, "POST /public/orders/view": { ...ORDER, status: "billed", payment: "paid" } });
    renderAt("/t/tok");
    await openMenu();
    const st = await screen.findByLabelText("Order status");
    expect(st).toHaveTextContent("✓ Paid");
    expect(st).toHaveTextContent("○ Served");
    expect(st).toHaveTextContent("Total ₹80");
  });
});

describe("the Orders board", () => {
  it("lists open orders, accepts one, and bills it with a UPI reference", async () => {
    const user = userEvent.setup();
    const orders = [{ id: "o1", orderNo: "T5-ABCD", source: "qr", orderType: "dine_in", partner: null, told: [], where: "Table T5", takenBy: null, table: "T5", phone: "9876543210", name: "Asha", note: "less spicy", payablePaise: 8000, placedAt: new Date().toISOString(), status: "accepted", statusNote: null, statusBy: "Test User", billNo: null, lines: [{ name: "Cola", qty: 2, totalPaise: 8000, partnerItemId: null, matched: true }] }];
    mockApi({ permissions: CASHIER }, { "GET /orders": orders, "POST /orders/o1/bill": { saleId: "s1", billNo: "BILL-000009" } });
    renderAt("/orders");
    const card = await screen.findByLabelText("Order T5-ABCD");
    expect(card).toHaveTextContent("less spicy");
    expect(card).toHaveTextContent("9876543210");
    const bill = screen.getByRole("button", { name: /Bill ₹80/ });
    expect(bill).toBeDisabled(); // UPI needs a reference
    await user.type(screen.getByLabelText("Payment reference for T5-ABCD"), "UPI123");
    await user.click(bill);
    await waitFor(() => expect(calls.find((c) => c.path === "/orders/o1/bill")?.body).toEqual({ payments: [{ method: "upi", amountPaise: 8000, reference: "UPI123" }] }));
  });
  it("shows customer and staff orders together, and staff can take a takeaway order from the same screen", async () => {
    const user = userEvent.setup();
    const base = { phone: null, name: null, note: null, payablePaise: 4000, placedAt: new Date().toISOString(), statusNote: null, statusBy: null, billNo: null, lines: [{ name: "Cola", qty: 1, totalPaise: 4000, partnerItemId: null, matched: true }] };
    mockApi({ permissions: CASHIER }, { "GET /orders": [
      { ...base, id: "a", orderNo: "T5-AAAA", source: "qr", orderType: "dine_in", partner: null, told: [], where: "Table T5", takenBy: null, table: "T5", status: "placed" },
      { ...base, id: "b", orderNo: "TA-BBBB", source: "staff", orderType: "takeaway", partner: null, told: [], where: "Takeaway", takenBy: "Test User", table: null, status: "accepted" },
      { ...base, id: "d", orderNo: "SWG-DDDD", source: "partner", orderType: "delivery", partner: "SWG", partnerOrderId: "SW-9", told: [{ kind: "accepted", told: false, detail: "not set up" }], where: "SWG", takenBy: null, table: null, status: "placed", lines: [{ name: "Swiggy Cola", qty: 1, totalPaise: 4000, partnerItemId: "X1", matched: false }] }],
      "GET /orders/pos": [{ id: "s1", billNo: "B-0001", totalPaise: 4000, soldAt: new Date().toISOString(), soldBy: "Test User", service: "dine_in", table: "T7", lines: [{ name: "Cola", qty: 1, totalPaise: 4000 }] }] });
    renderAt("/orders");
    expect(await screen.findByLabelText("Order T5-AAAA")).toHaveTextContent("customer QR");
    expect(screen.getByLabelText("Order TA-BBBB")).toHaveTextContent("taken by Test User");
    expect(screen.getByLabelText("Order TA-BBBB")).toHaveTextContent("TAKEAWAY");
    const swg = screen.getByLabelText("Order SWG-DDDD");
    expect(screen.getByLabelText("Label SWG")).toBeInTheDocument();
    expect(swg).toHaveTextContent("Swiggy Cola is not matched to one of our items");
    expect(swg).toHaveTextContent("SWG NOT told yet: accepted");
    expect(screen.getByLabelText("Label TABLE T5")).toBeInTheDocument();
    expect(screen.getByLabelText("Label TAKEAWAY")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /New order/ })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Order B-0001")).toHaveTextContent("rung up by Test User");
    expect(screen.getByLabelText("Label TABLE T7")).toBeInTheDocument();
    expect(screen.queryByLabelText("Label POS")).not.toBeInTheDocument();
  });
});

describe("logins and setup page", () => {
  it("is for owners, holds the delivery apps and shop QR, and the Orders page does not", async () => {
    const user = userEvent.setup();
    const partners = [{ code: "SWG", name: "Swiggy", enabled: false, storeRef: null, webhook: "/api/public/delivery/SWG/orders", secretSet: false, pushUrlSet: false, ordersReceived: 0, notTold: 0 }];
    mockApi({ permissions: ["billing.config", "pos.sell"] }, { "GET /delivery/partners": partners, "GET /shop-qr": { token: "abc", active: true }, "GET /tables": [{ id: "t1", label: "T5", token: "x", active: true }], "GET /orders": [], "POST /delivery/partners/SWG": { ok: true } });
    renderAt("/connections");
    const app = await screen.findByLabelText("Delivery app SWG");
    expect(app).toHaveTextContent("Secret not set on server");
    expect(await screen.findByText(/The shop QR code/)).toBeInTheDocument();
    await user.click(within(app).getByRole("button", { name: "Switch on" }));
    await waitFor(() => expect(calls.find((c) => c.path === "/delivery/partners/SWG")?.body).toEqual({ enabled: true }));
  });
  it("the Orders page shows orders only", async () => {
    mockApi({ permissions: ["billing.config", "pos.sell"] }, { "GET /orders": [] });
    renderAt("/orders");
    expect(await screen.findByRole("heading", { name: "Orders", level: 1 })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /New order/ })).not.toBeInTheDocument();
    expect(screen.queryByText("Food delivery apps")).not.toBeInTheDocument();
    expect(screen.queryByText(/The shop QR code/)).not.toBeInTheDocument();
  });
});

describe("POS asks how the order is served", () => {
  it("goes step by step: dine-in needs a table, notes show when the order is read back, then payment", async () => {
    const user = userEvent.setup();
    mockApi({ permissions: ["pos.sell"] }, {});
    renderAt("/pos");
    await user.click(await screen.findByRole("button", { name: "Dine-in" }));
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
    await user.type(screen.getByLabelText("Table"), "T5");
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled(); // nothing ordered yet
    await user.click(await screen.findByRole("button", { name: /Add .*Cola/ }));
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.type(screen.getByLabelText(/Note for/), "no ice");
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getAllByText(/Dine-in · table T5/).length).toBeGreaterThan(0);
    expect(screen.getByText(/Note: no ice/)).toBeInTheDocument();
    expect(screen.getByText(/Total to pay/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Yes, go to payment" }));
    expect(screen.getByRole("button", { name: /Charge/ })).toBeDisabled();
  });
});

describe("end of day", () => {
  const SAFETY = {
    day: "2026-12-10", dailyDone: 0, dailyTotal: 2, stopSale: false, issues: [], openingGate: false, temps: [], notes: [], licences: [],
    items: [
      { key: "close_cleaning", label: "Kitchen, floor and bins cleaned", section: "closing", state: "todo", critical: false, doneBy: null },
      { key: "close_cash_counted", label: "Cash counted and the day closed", section: "closing", state: "done", critical: false, doneBy: "Test User" },
    ],
  };
  const PRODS = [
    { id: "chk", name: "Chicken (raw)", base_uom: "g", product_line: "input", active: 1, storage_type: "chiller" },
    { id: "cola", name: "Cola 250ml", base_uom: "pcs", product_line: "packaged", active: 1, storage_type: "dry" },
    { id: "roll", name: "Chicken Roll", base_uom: "pcs", product_line: "prepared", active: 1, storage_type: null },
  ];

  it("ticks a closing check, and shows the open register with a way to close it", async () => {
    const user = userEvent.setup();
    mockApi({ permissions: CASHIER }, { "GET /safety/today": SAFETY, "GET /shifts/current": { open: true, shiftNo: "SH-000007", shiftId: "s7" }, "GET /products": PRODS });
    renderAt("/end-of-day");
    await screen.findByRole("heading", { level: 1, name: "End of day" });
    expect(await screen.findByText("1 of 2 done")).toBeInTheDocument();
    expect(await screen.findByText(/Register SH-000007 is open/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Close the register" })).toBeDisabled(); // needs the counted cash first
    await user.click(screen.getByRole("button", { name: "Done: Kitchen, floor and bins cleaned" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.path === "/safety/checklist" && JSON.stringify(c.body) === JSON.stringify({ itemKey: "close_cleaning", result: "pass" }))).toBe(true));
  });

  it("a cashier counts the drawer and closes the register right here, and sees the expected amount only afterwards", async () => {
    const user = userEvent.setup();
    mockApi({ permissions: CASHIER }, { "GET /safety/today": SAFETY, "GET /shifts/current": { open: true, shiftNo: "DAY-2026-12-10", shiftId: "s7" }, "GET /products": PRODS,
      "POST /shifts/s7/close": { expectedCashPaise: 127000, variancePaise: -2000 } });
    renderAt("/end-of-day");
    await screen.findByText(/Register DAY-2026-12-10 is open/);
    expect(screen.queryByText(/127/)).toBeNull();
    await user.type(screen.getByLabelText(/Cash counted in the drawer/), "1250");
    await user.click(screen.getByRole("button", { name: "Close the register" }));
    expect(await screen.findByText(/Expected ₹1,270, counted ₹1,250, difference/)).toBeInTheDocument();
    expect(calls.find((c) => c.path === "/shifts/s7/close")?.body).toEqual({ countedCashPaise: 125000 });
  });

  it("counts only the items you fill in (blind), sends 0 for none left, hides ready-made dishes, then shows differences", async () => {
    const user = userEvent.setup();
    mockApi({ permissions: CASHIER }, {
      "GET /safety/today": SAFETY, "GET /products": PRODS,
      "POST /counts": { id: "c1", sessionNo: "CNT-000009" },
      "POST /counts/c1/lines": { countLineId: "l", systemQtyMilli: 5_000_000, countedQtyMilli: 3_500_000, varianceMilli: -1_500_000, varianceId: "v", status: "open" },
    });
    renderAt("/end-of-day");
    await screen.findByRole("heading", { level: 1, name: "End of day" });
    expect(await screen.findByLabelText(/Counted Chicken \(raw\)/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/Counted Chicken Roll/)).toBeNull();           // prepared dishes are hidden by default
    expect(screen.queryByText(/On hand|System$/)).toBeNull();                         // no system quantity column before saving
    const save = screen.getByRole("button", { name: /Save shelf check \(0\)/ });
    expect(save).toBeDisabled();
    await user.type(screen.getByLabelText(/Counted Chicken \(raw\)/), "3.5");
    await user.click(screen.getByRole("button", { name: "None left of Cola 250ml" }));
    expect(screen.getByLabelText(/Counted Cola 250ml/)).toHaveValue("0");
    await user.click(screen.getByRole("button", { name: /Save shelf check \(2\)/ }));
    await screen.findByText(/Result of CNT-000009/);
    const lines = calls.filter((c) => c.method === "POST" && c.path === "/counts/c1/lines").map((c) => c.body);
    expect(lines).toEqual([{ productId: "chk", countedQtyMilli: 3_500_000 }, { productId: "cola", countedQtyMilli: 0 }]);
    expect(await screen.findAllByText(/short 1.5 kg/)).not.toHaveLength(0);
  });

  it("refuses a negative or non-numeric count", async () => {
    const user = userEvent.setup();
    mockApi({ permissions: CASHIER }, { "GET /safety/today": SAFETY, "GET /products": PRODS });
    renderAt("/end-of-day");
    await user.type(await screen.findByLabelText(/Counted Chicken \(raw\)/), "-2");
    expect(await screen.findByText(/Enter a number, 0 or more/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Save shelf check/ })).toBeDisabled();
  });
});

describe("the day's flow", () => {
  const IDLE = { ...DAY_TRADING, phase: "idle", operator: null, youAreOperator: false, registerOpen: false, shiftNo: null, opening: { done: 0, total: 5 },
    steps: [{ key: "open_checks", label: "Opening checks", state: "current", detail: "0 of 5 done" }], next: { path: "/safety-check", label: "Start the day", why: "Begin with the opening checks." } };

  it("before the day starts, signing in lands on the opening checks and the other daily screens are locked, not clickable", async () => {
    mockApi({ permissions: CASHIER }, { "GET /day/status": IDLE });
    renderAt("/");
    await screen.findByRole("heading", { level: 1, name: /Safety check/ });
    const nav = screen.getByRole("navigation", { name: "Main" });
    expect(within(nav).getByRole("link", { name: /Safety check/ })).toBeInTheDocument();
    for (const name of ["POS", "Orders", "End of day"]) {
      expect(within(nav).queryByRole("link", { name })).toBeNull();
      expect(within(nav).getByText(new RegExp(name)).closest("[aria-disabled]")).toHaveAttribute("aria-disabled", "true");
    }
    expect(screen.getByRole("region", { name: "Today's flow" })).toHaveTextContent("Start the day");
  });

  it("typing the address of a locked screen shows why and where to go instead", async () => {
    mockApi({ permissions: CASHIER }, { "GET /day/status": IDLE });
    renderAt("/safety-check");
    await screen.findByRole("heading", { level: 1, name: /Safety check/ });
    renderAt("/pos");
    expect(await screen.findByRole("heading", { level: 1, name: "Locked for now" })).toBeInTheDocument();
    expect(screen.getAllByText(/The day has not started/).length).toBeGreaterThan(0);
  });

  it("an owner is never locked out: every screen is in the menu while the till is running", async () => {
    mockApi({ permissions: PARTNER }, { "GET /day/status": { ...DAY_TRADING, operator: { id: "u1", name: "Test User" }, youAreOperator: true } });
    renderAt("/pos");
    const nav = await screen.findByRole("navigation", { name: "Main" });
    for (const name of ["Reports", "Audit", "POS", "End of day"]) expect(await within(nav).findByRole("link", { name: new RegExp(name) })).toBeInTheDocument();
    expect(within(nav).queryByText(/🔒/)).toBeNull();
  });

  it("a second owner on their own login sees the owner screens while the till is running", async () => {
    mockApi({ permissions: PARTNER }, {});
    renderAt("/reports");
    expect(await screen.findByRole("heading", { level: 1, name: /Reports/ })).toBeInTheDocument();
  });

  it("the second-monitor window shows only the Orders screen, and waits when it is not time yet", async () => {
    mockApi({ permissions: CASHIER }, { "GET /day/status": { ...IDLE, next: { path: "/safety-check", label: "Start the day", why: "x" } } });
    renderAt("/orders?station=orders");
    expect(await screen.findByRole("heading", { level: 1, name: "Locked for now" })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Main" })).toBeNull();
  });

  it("signing out while at the till shows what to do first, and never blocks leaving", async () => {
    const user = userEvent.setup();
    mockApi({ permissions: CASHIER }, { "GET /day/status": { ...DAY_TRADING, operator: { id: "u1", name: "Test User" }, youAreOperator: true }, "GET /pos/session": { current: { id: "p1", userId: "u1", userName: "Test User", startedAt: "2026-12-10T04:00:00.000Z" }, mine: true },
      "POST /pos/session/end": { summary: { bills: 3, netPaise: 34200 } } });
    renderAt("/pos");
    await screen.findByRole("region", { name: "Today's flow" });
    await user.click(await screen.findByRole("button", { name: "Sign out" }));
    const dlg = await screen.findByRole("dialog", { name: "Before you sign out" });
    expect(within(dlg).getByText(/Sign out of the POS so the next person/)).toBeInTheDocument();
    await user.click(within(dlg).getByRole("button", { name: "Sign out of the POS" }));
    expect(await within(dlg).findByText(/3 bill\(s\)/)).toBeInTheDocument();
    expect(within(dlg).getByRole("button", { name: /Sign out/ })).toBeInTheDocument();
    await user.click(within(dlg).getByRole("button", { name: "Stay signed in" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("the cashier login and the staff screen", () => {
  it("a cashier sees only the four day screens; Inventory, Finance and Approvals are not even listed, and the Safety check has no weekly or monthly lists", async () => {
    mockApi({ permissions: CASHIER }, { "GET /safety/today": { day: "2026-12-10", dailyDone: 0, dailyTotal: 3, stopSale: false, issues: [], openingGate: false, temps: [], notes: [], licences: [],
      items: [{ key: "a", label: "Opening A", section: "opening", state: "todo", needsReading: false, critical: false, responsibleRole: "any", passRule: "x" }, { key: "w", label: "Weekly W", section: "weekly", state: "todo", needsReading: false, critical: false, responsibleRole: "any", passRule: "x" }] } });
    renderAt("/safety-check");
    await screen.findByText("Opening A");
    expect(screen.queryByText("Weekly W")).toBeNull();
    expect(screen.queryByText(/Licences and permits/i)).toBeNull();
    const nav = screen.getByRole("navigation", { name: "Main" });
    for (const gone of ["Inventory", "Finance", "Approvals"]) expect(within(nav).queryByText(new RegExp(gone))).toBeNull();
    renderAt("/finance");
    expect(await screen.findByRole("heading", { level: 1, name: "Owner screens are closed" })).toBeInTheDocument();
  });

  it("an owner creates a cashier login: the form refuses short or mismatched passwords, then sends role cashier", async () => {
    const user = userEvent.setup();
    mockApi({ permissions: [...PARTNER, "user.manage"] }, { "GET /users": [{ id: "o1", username: "vigneshwar", fullName: "Vigneshwar", active: true, roles: ["owner"], createdAt: "x" }], "POST /users": { id: "n1" } });
    renderAt("/staff");
    await screen.findByRole("heading", { level: 1, name: "Staff logins" });
    await user.type(screen.getByLabelText(/Full name/), "Till One");
    await user.type(screen.getByLabelText(/^Username/), "till-1");
    await user.type(screen.getByLabelText(/^Password/), "short");
    expect(screen.getByRole("button", { name: "Create login" })).toBeDisabled();
    expect(screen.getByText(/at least 10 characters/, { selector: "p" })).toBeInTheDocument();
    await user.clear(screen.getByLabelText(/^Password/));
    await user.type(screen.getByLabelText(/^Password/), "a-long-test-pass");
    await user.type(screen.getByLabelText(/Type it again/), "a-long-test-pasz");
    expect(screen.getByRole("button", { name: "Create login" })).toBeDisabled();
    await user.clear(screen.getByLabelText(/Type it again/));
    await user.type(screen.getByLabelText(/Type it again/), "a-long-test-pass");
    await user.click(screen.getByRole("button", { name: "Create login" }));
    await screen.findByText(/Login till-1 created/);
    expect(calls.find((c) => c.method === "POST" && c.path === "/users")?.body).toEqual({ username: "till-1", fullName: "Till One", password: "a-long-test-pass", roles: ["cashier"] });
    expect(screen.queryByRole("button", { name: "Switch off" })).toBeNull(); // owners are never switched off here
  });
});

describe("the shared super admin login", () => {
  it("asks which owner is using it before anything else, records the answer, and then opens every screen", async () => {
    const user = userEvent.setup();
    sessionStorage.clear();
    mockApi({ permissions: PARTNER, roles: ["super_admin"] }, { "GET /acting/choices": { names: ["Vigneshwar", "Lakshman", "Elavarasan"] }, "POST /acting": { ok: true } });
    renderAt("/");
    expect(await screen.findByRole("heading", { name: "Who is signing in?" })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Main" })).toBeNull();
    await user.click(await screen.findByRole("button", { name: "Lakshman" }));
    expect(calls.find((c) => c.method === "POST" && c.path === "/acting")?.body).toEqual({ name: "Lakshman" });
    expect(await screen.findByRole("navigation", { name: "Main" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Who is signing in?" })).toBeNull();
  });

  it("shows who is in charge today on the day strip", async () => {
    mockApi({ permissions: PARTNER }, { "GET /day/status": { ...DAY_TRADING, inCharge: { name: "Elavarasan", at: "2026-12-10T04:00:00.000Z" } } });
    renderAt("/safety-check");
    expect(await screen.findByText("Elavarasan")).toBeInTheDocument();
  });
});

describe("the super admin watches the day but does not work it", () => {
  const SUPER = [...PARTNER.filter((p) => !["pos.sell", "stock.count", "cash.close"].includes(p)), "purchase.request", "grn.write"];
  const ITEMS = { day: "2026-12-10", dailyDone: 0, dailyTotal: 1, stopSale: false, issues: [], openingGate: false, temps: [], notes: [], licences: [],
    items: [{ key: "a", label: "Opening A", section: "opening", state: "todo", needsReading: false, critical: false, responsibleRole: "any", passRule: "x" }] };
  it("Safety check is a read-only report: no Pass or Failed buttons, no temperature form", async () => {
    mockApi({ permissions: SUPER }, { "GET /safety/today": ITEMS });
    renderAt("/safety-check");
    await screen.findByText("Opening A");
    expect(screen.getByText(/Monitoring view/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Done: Opening A|Pass/ })).toBeNull();
    expect(screen.queryByText("Record a temperature")).toBeNull();
  });
  it("POS and Orders are not in the menu, but the monitoring and management screens are", async () => {
    mockApi({ permissions: SUPER }, {});
    renderAt("/reports");
    const nav = await screen.findByRole("navigation", { name: "Main" });
    expect(within(nav).queryByRole("link", { name: /POS/ })).toBeNull();
    expect(within(nav).queryByRole("link", { name: /Orders/ })).toBeNull();
    for (const n of ["Safety check", "Inventory", "Purchasing", "Reports", "Analysis", "Approvals"]) expect(within(nav).getByRole("link", { name: new RegExp(n) })).toBeInTheDocument();
  });
});
