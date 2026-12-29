import { describe, expect, it } from "vitest";
import { assertOnCafeWifi, networkOf, onCafeNetwork, publicWifi, registerCafeNetwork, setWifiCheck, setWifiDetails, wifiStatus } from "../src/cafewifi.js";
import { addTable } from "../src/tableorders.js";
import { code, stocked } from "./fixtures.js";
import { signIn } from "./helpers.js";

describe("customer orders only from the cafe Wi-Fi", () => {
  it("compares IPv4 addresses whole and IPv6 addresses by the connection's half", () => {
    expect(networkOf("::ffff:49.204.1.7")).toEqual({ family: 4, net: "49.204.1.7" });
    expect(networkOf("2401:4900:1CE0:00AB::1")).toEqual({ family: 6, net: "2401:4900:1ce0:ab" });
    expect(networkOf("2401:4900:1ce0:ab:9:8:7:6")!.net).toBe("2401:4900:1ce0:ab");
    for (const bad of ["", "0.0.0.0", "999.1.1.1", "nonsense", "1:2:3"]) expect(networkOf(bad)).toBeNull();
  });
  it("is off until staff save the Wi-Fi and switch it on; then refuses other connections and can be switched off again", async () => {
    const s = await stocked(), ctx = s.env.ctx;
    expect(() => assertOnCafeWifi(ctx, "1.2.3.4")).not.toThrow();
    expect(await code(() => setWifiCheck(ctx, s.owner, true))).toBe("wifi_not_registered");
    registerCafeNetwork(ctx, s.owner, "49.204.1.7");
    setWifiDetails(ctx, s.owner, "Moon :11 Cafe Guest", "playeat123");
    setWifiCheck(ctx, s.owner, true);
    expect(() => assertOnCafeWifi(ctx, "49.204.1.7")).not.toThrow();
    expect(await code(() => assertOnCafeWifi(ctx, "49.204.1.8"))).toBe("not_on_cafe_wifi");
    expect(publicWifi(ctx, "49.204.1.7")).toEqual({ required: true, here: true, ssid: "", password: "" });
    expect(publicWifi(ctx, "8.8.8.8")).toEqual({ required: true, here: false, ssid: "Moon :11 Cafe Guest", password: "playeat123" });
    registerCafeNetwork(ctx, s.owner, "2401:4900:1ce0:ab::5"); // IPv6 is added beside IPv4, not instead of it
    expect(onCafeNetwork(ctx, "49.204.1.7")).toBe(true);
    expect(onCafeNetwork(ctx, "2401:4900:1ce0:ab::99")).toBe(true);
    expect(wifiStatus(ctx, s.owner, "8.8.8.8")).toMatchObject({ enabled: true, registered: true, here: false });
    setWifiCheck(ctx, s.owner, false);
    expect(() => assertOnCafeWifi(ctx, "8.8.8.8")).not.toThrow();
  });
  it("over HTTP: the cashier saves the Wi-Fi from their device, and only phones on it can place a QR order", async () => {
    const s = await stocked(), { app, ctx, db } = s.env;
    db.prepare("INSERT INTO product_price (id, product_id, price_paise, effective_from, created_at, created_by) VALUES ('pp-w',?,4000,?,?,?)").run(s.cola, ctx.now(), ctx.now(), s.owner.id);
    const t = addTable(ctx, s.owner, "T5"), sid = await signIn(s.env, "cash");
    const H = { "x-requested-with": "cipl" };
    const staff = (url: string, payload?: object) => app.inject({ method: "POST", url, payload, headers: H, cookies: { sid }, remoteAddress: "49.204.1.7" });
    expect((await staff("/order-wifi/register")).json()).toMatchObject({ registered: true, here: true, enabled: false });
    expect((await staff("/order-wifi/enabled", { enabled: true })).statusCode).toBe(200);
    expect((await staff("/order-wifi/details", { ssid: "X", password: "y" })).statusCode).toBe(403); // the name and password are the owners' to set
    let n = 0;
    const place = (remoteAddress: string) => app.inject({ method: "POST", url: `/public/table/${t.token}/orders`, headers: H, remoteAddress, payload: { phone: "9876543210", clientKey: `wifi-key-${++n}`, lines: [{ productId: s.cola, qty: 1 }] } });
    const away = await place("117.200.3.4");
    expect(away.statusCode).toBe(403);
    expect(away.json().code).toBe("not_on_cafe_wifi");
    expect((await place("49.204.1.7")).statusCode).toBe(201);
    expect((await app.inject({ method: "GET", url: `/public/table/${t.token}`, remoteAddress: "117.200.3.4" })).json().wifi).toMatchObject({ required: true, here: false });
    expect((await app.inject({ method: "POST", url: "/order-wifi/enabled", headers: H, payload: { enabled: false } })).statusCode).toBe(401); // a customer cannot switch it off
    // the whole cafe shares one address, so its page views are not throttled like a single stranger's
    for (let i = 0; i < 200; i++) await app.inject({ method: "GET", url: `/public/table/${t.token}`, remoteAddress: "49.204.1.7" });
    expect((await app.inject({ method: "GET", url: `/public/table/${t.token}`, remoteAddress: "49.204.1.7" })).statusCode).toBe(200);
  });
});
