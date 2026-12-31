// The customer's home screen (table QR): stamp card, review and Instagram links, café Wi-Fi and a suggestion box.
import { audit } from "./audit.js";
import type { AuthUser } from "./auth.js";
import { AppError, type Ctx, newId } from "./core.js";
import { phoneOf, resolve } from "./tableorders.js";

interface Config { review_url: string; instagram_url: string; rewards_on: number; stamps_needed: number; reward: string; min_bill_paise: number }
const config = (ctx: Ctx) => ctx.db.prepare("SELECT review_url, instagram_url, rewards_on, stamps_needed, reward, min_bill_paise FROM guest_config WHERE id = 1").get() as Config;
const need = (a: AuthUser, ...any: string[]) => { if (!any.some((p) => a.permissions.has(p))) throw new AppError("forbidden", 403, "You do not have permission for this"); };

/** What the home screen shows. The token must be a real table or shop QR. */
export function guestHome(ctx: Ctx, token: string) {
  resolve(ctx, token); // refuses an unknown QR
  const c = config(ctx);
  const w = ctx.db.prepare("SELECT ssid, password FROM order_wifi WHERE id = 1").get() as { ssid: string; password: string };
  return { reviewUrl: c.review_url, instagramUrl: c.instagram_url, rewards: c.rewards_on ? { needed: c.stamps_needed, reward: c.reward, minBillPaise: c.min_bill_paise } : null, wifi: w.ssid ? w : null };
}

/** One stamp for every paid (not cancelled) phone order of at least the minimum bill, plus stamps given by hand, less those used for free items. */
export function stampCard(ctx: Ctx, rawPhone: string) {
  const phone = phoneOf(rawPhone), c = config(ctx);
  const m = ctx.db.prepare("SELECT name FROM loyalty_member WHERE phone = ?").get(phone) as { name: string | null } | undefined;
  if (!m) throw new AppError("not_a_member", 404, "No stamp card for this number yet");
  const paid = (ctx.db.prepare(
    `SELECT COUNT(DISTINCT o.id) n FROM table_order o JOIN table_order_event e ON e.order_id = o.id AND e.status = 'billed'
       JOIN v_sale_status s ON s.id = e.sale_id AND s.status = 'completed'
       JOIN sale b ON b.id = e.sale_id
       WHERE o.phone = ? AND b.total_paise + CASE WHEN b.tax_mode = 'exclusive' THEN b.tax_paise ELSE 0 END >= ?`).get(phone, c.min_bill_paise) as { n: number }).n;
  const hand = (ctx.db.prepare("SELECT COALESCE(SUM(stamps), 0) n FROM loyalty_entry WHERE phone = ?").get(phone) as { n: number }).n;
  const stamps = Math.max(0, paid + hand);
  return { phone, name: m.name, stamps, needed: c.stamps_needed, reward: c.reward, freeReady: Math.floor(stamps / c.stamps_needed) };
}

export function joinRewards(ctx: Ctx, token: string, rawPhone: string, name?: string) {
  resolve(ctx, token);
  if (!config(ctx).rewards_on) throw new AppError("rewards_off", 409, "The stamp card is not running right now");
  ctx.db.prepare("INSERT OR IGNORE INTO loyalty_member (phone, name, joined_at) VALUES (?,?,?)").run(phoneOf(rawPhone), name?.trim() || null, ctx.now());
  return stampCard(ctx, rawPhone);
}

export function leaveFeedback(ctx: Ctx, token: string, message: string) {
  resolve(ctx, token);
  if (!message.trim()) throw new AppError("empty", 400, "Write something first");
  ctx.db.prepare("INSERT INTO feedback (id, message, at) VALUES (?,?,?)").run(newId(), message.trim().slice(0, 1000), ctx.now());
}

/** Staff: give a stamp by hand, or hand over a free item (uses up the stamps). */
export function changeStamps(ctx: Ctx, actor: AuthUser, rawPhone: string, action: "stamp" | "redeem") {
  need(actor, "pos.sell");
  ctx.db.transaction(() => {
    const card = stampCard(ctx, rawPhone);
    if (action === "redeem" && card.freeReady < 1) throw new AppError("not_enough", 409, `Needs ${card.needed} stamps; this card has ${card.stamps}`);
    const stamps = action === "stamp" ? 1 : -card.needed;
    ctx.db.prepare("INSERT INTO loyalty_entry (id, phone, stamps, by_user, at) VALUES (?,?,?,?,?)").run(newId(), card.phone, stamps, actor.id, ctx.now());
    audit(ctx, { userId: actor.id, action: `loyalty.${action}`, entityType: "loyalty_member", entityId: card.phone.slice(-4), newValue: { stamps } });
  })();
  return stampCard(ctx, rawPhone);
}

export function guestSettings(ctx: Ctx, actor: AuthUser) {
  need(actor, "billing.config", "reports.business");
  const c = config(ctx);
  return { reviewUrl: c.review_url, instagramUrl: c.instagram_url, rewardsOn: c.rewards_on === 1, stampsNeeded: c.stamps_needed, reward: c.reward, minBillPaise: c.min_bill_paise,
    feedback: ctx.db.prepare("SELECT message, at FROM feedback ORDER BY rowid DESC LIMIT 100").all() as { message: string; at: string }[] };
}

export function setGuestSettings(ctx: Ctx, actor: AuthUser, s: { reviewUrl: string; instagramUrl: string; rewardsOn: boolean; stampsNeeded: number; reward: string; minBillPaise?: number }) {
  need(actor, "billing.config");
  for (const u of [s.reviewUrl, s.instagramUrl]) if (u.trim() && !/^https:\/\/\S+$/.test(u.trim())) throw new AppError("bad_link", 400, "A link must start with https://");
  if (!s.reward.trim()) throw new AppError("bad_reward", 400, "Name the free item");
  ctx.db.transaction(() => {
    ctx.db.prepare("UPDATE guest_config SET review_url = ?, instagram_url = ?, rewards_on = ?, stamps_needed = ?, reward = ?, min_bill_paise = ? WHERE id = 1").run(s.reviewUrl.trim(), s.instagramUrl.trim(), s.rewardsOn ? 1 : 0, s.stampsNeeded, s.reward.trim(), s.minBillPaise ?? config(ctx).min_bill_paise);
    audit(ctx, { userId: actor.id, action: "guest.settings", entityType: "guest_config", entityId: "1", newValue: s });
  })();
  return guestSettings(ctx, actor);
}
