import { audit } from "./audit.js";
import type { AuthUser } from "./auth.js";
import { AppError, type Ctx } from "./core.js";

interface Row { enabled: number; ssid: string; password: string; net4: string; net6: string; registered_at: string | null }
const row = (ctx: Ctx) => ctx.db.prepare("SELECT enabled, ssid, password, net4, net6, registered_at FROM order_wifi WHERE id = 1").get() as Row;

/**
 * What identifies one internet connection. IPv4: the public address the router shares with every phone behind it.
 * IPv6: each phone has its own address, so only the first half (/64), which the whole connection shares, is compared.
 */
export function networkOf(ip: string): { family: 4 | 6; net: string } | null {
  let a = (ip ?? "").trim().toLowerCase().split("%")[0]!;
  if (a.startsWith("::ffff:") && a.includes(".")) a = a.slice(7);
  if (/^(\d{1,3}\.){3}\d{1,3}$/.test(a)) return a === "0.0.0.0" || a.split(".").some((n) => Number(n) > 255) ? null : { family: 4, net: a };
  if (!a.includes(":") || !/^[0-9a-f:]+$/.test(a)) return null;
  const [head = "", tail] = a.split("::");
  const h = head ? head.split(":") : [], t = tail ? tail.split(":") : [];
  const all = tail === undefined ? h : [...h, ...Array<string>(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t];
  if (all.length !== 8) return null;
  return { family: 6, net: all.slice(0, 4).map((x) => parseInt(x || "0", 16).toString(16)).join(":") };
}

export function onCafeNetwork(ctx: Ctx, ip: string): boolean {
  const n = networkOf(ip), r = row(ctx);
  return !!n && (n.family === 4 ? r.net4 : r.net6) === n.net;
}

/** Refuses a customer's order from any other connection, while the check is switched on. */
export function assertOnCafeWifi(ctx: Ctx, ip: string) {
  const r = row(ctx);
  if (r.enabled === 1 && !onCafeNetwork(ctx, ip)) {
    throw new AppError("not_on_cafe_wifi", 403, `To order, connect your phone to our Wi-Fi${r.ssid ? ` "${r.ssid}"` : ""} and press Place order again, or order at the counter.`);
  }
}

/** For the customer's page. The network name and password are sent only when the phone needs them. */
export function publicWifi(ctx: Ctx, ip: string) {
  const r = row(ctx);
  const blocked = r.enabled === 1 && !onCafeNetwork(ctx, ip);
  return { required: r.enabled === 1, here: !blocked, ssid: blocked ? r.ssid : "", password: blocked ? r.password : "" };
}

function need(a: AuthUser, ...any: string[]) { if (!any.some((p) => a.permissions.has(p))) throw new AppError("forbidden", 403, "You do not have permission for this"); }
const STAFF = ["pos.sell", "billing.config"]; // the person at the counter must be able to fix or switch off a failing check during service

export function wifiStatus(ctx: Ctx, actor: AuthUser, ip: string) {
  need(actor, ...STAFF);
  const r = row(ctx);
  return { enabled: r.enabled === 1, ssid: r.ssid, password: r.password, registered: !!(r.net4 || r.net6), registeredAt: r.registered_at, here: onCafeNetwork(ctx, ip) };
}

export function registerCafeNetwork(ctx: Ctx, actor: AuthUser, ip: string) {
  need(actor, ...STAFF);
  const n = networkOf(ip);
  if (!n) throw new AppError("unknown_network", 400, "Could not read this connection's address. Check that this device is on the cafe Wi-Fi and try again.");
  const col = n.family === 4 ? "net4" : "net6"; // the other kind is kept: some phones arrive by IPv4 and some by IPv6
  ctx.db.transaction(() => {
    ctx.db.prepare(`UPDATE order_wifi SET ${col} = ?, registered_at = ? WHERE id = 1`).run(n.net, ctx.now());
    audit(ctx, { userId: actor.id, action: "order_wifi.register", entityType: "order_wifi", entityId: "1", newValue: { family: n.family, network: n.net } });
  })();
}

export function setWifiCheck(ctx: Ctx, actor: AuthUser, enabled: boolean) {
  need(actor, ...STAFF);
  const r = row(ctx);
  if (enabled && !r.net4 && !r.net6) throw new AppError("wifi_not_registered", 409, "First connect this device to the cafe Wi-Fi and press \"This is the cafe Wi-Fi\".");
  ctx.db.transaction(() => {
    ctx.db.prepare("UPDATE order_wifi SET enabled = ? WHERE id = 1").run(enabled ? 1 : 0);
    audit(ctx, { userId: actor.id, action: "order_wifi.enabled", entityType: "order_wifi", entityId: "1", newValue: { enabled } });
  })();
}

export function setWifiDetails(ctx: Ctx, actor: AuthUser, ssid: string, password: string) {
  need(actor, "billing.config");
  ctx.db.transaction(() => {
    ctx.db.prepare("UPDATE order_wifi SET ssid = ?, password = ? WHERE id = 1").run(ssid.trim(), password.trim());
    audit(ctx, { userId: actor.id, action: "order_wifi.details", entityType: "order_wifi", entityId: "1", newValue: { ssid: ssid.trim() } });
  })();
}
