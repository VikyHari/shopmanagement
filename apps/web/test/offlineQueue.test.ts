import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../src/api";
import { dismissConflict, enqueue, isNetworkError, loadQueue, syncQueue } from "../src/offlineQueue";

const sale = (id: string, userId = "u1") => ({ clientSaleId: id, userId, userName: "T", clientAt: "2026-12-10T05:00:00.000Z", expectedPayablePaise: 5000,
  lines: [{ productId: "p1", qtyMilli: 1000, name: "Nuggets", unitPaise: 5000 }], payments: [{ method: "cash" as const, amountPaise: 5000 }] });
const server = (results: unknown[]) => vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ results }) })));

beforeEach(() => { localStorage.clear(); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("offline queue", () => {
  it("keeps sales in durable storage, numbers them locally, and a double tap cannot queue the same sale twice", () => {
    const a = enqueue(sale("OFF-AAAA-0001"))!;
    expect(a.localNo).toBe("OFF-0001");
    expect(enqueue(sale("OFF-AAAA-0001"))!.localNo).toBe("OFF-0001");
    expect(enqueue(sale("OFF-AAAA-0002"))!.localNo).toBe("OFF-0002");
    expect(loadQueue().map((x) => x.clientSaleId)).toEqual(["OFF-AAAA-0001", "OFF-AAAA-0002"]);
    expect(JSON.parse(localStorage.getItem("cipl.offline.queue.v1")!)).toHaveLength(2); // really in storage, so a reload keeps it
  });

  it("refuses (returns null) when it cannot be stored, instead of pretending it was saved", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("quota"); });
    expect(enqueue(sale("OFF-AAAA-0003"))).toBeNull();
  });

  it("a sale leaves the queue only when the server confirms a bill or keeps a conflict; a conflict stays, a retry stays", async () => {
    enqueue(sale("OFF-OK-000001")); enqueue(sale("OFF-DUP-00001")); enqueue(sale("OFF-CONF-0001")); enqueue(sale("OFF-RETRY-001")); enqueue(sale("OFF-OTHER-01", "u2"));
    server([{ clientSaleId: "OFF-OK-000001", status: "synced", billNo: "B1" }, { clientSaleId: "OFF-DUP-00001", status: "duplicate", billNo: "B2" },
      { clientSaleId: "OFF-CONF-0001", status: "conflict", conflictId: "c1", message: "price changed" }, { clientSaleId: "OFF-RETRY-001", status: "retry", message: "open the shift" }]);
    const r = await syncQueue("u1");
    expect(r).toEqual({ synced: 2, conflicts: 1, retry: 1, offline: false });
    const left = loadQueue();
    expect(left.map((x) => [x.clientSaleId, x.status])).toEqual([["OFF-CONF-0001", "conflict"], ["OFF-RETRY-001", "retry"], ["OFF-OTHER-01", "pending"]]); // another person's sale is untouched
    expect(left[0]!.message).toBe("price changed");
    const body = JSON.parse((fetch as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0]![1].body as string);
    expect(body.sales.map((x: { clientSaleId: string }) => x.clientSaleId)).toEqual(["OFF-OK-000001", "OFF-DUP-00001", "OFF-CONF-0001", "OFF-RETRY-001"]); // only this person's sales were sent
  });

  it("if the network is still down nothing is lost, and a conflict is only hidden by the person, not deleted by sync", async () => {
    enqueue(sale("OFF-NET-000001"));
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    expect(await syncQueue("u1")).toEqual({ synced: 0, conflicts: 0, retry: 0, offline: true });
    expect(loadQueue()).toHaveLength(1);
    dismissConflict("OFF-NET-000001"); // only conflicts can be dismissed
    expect(loadQueue()).toHaveLength(1);
  });

  it("tells a dead network from the server saying no", () => {
    expect(isNetworkError(new TypeError("Failed to fetch"))).toBe(true);
    expect(isNetworkError(new ApiError("error", "x", 0))).toBe(true);
    expect(isNetworkError(new ApiError("error", "x", 503))).toBe(true);
    expect(isNetworkError(new ApiError("insufficient_stock", "x", 409))).toBe(false);
  });
});
