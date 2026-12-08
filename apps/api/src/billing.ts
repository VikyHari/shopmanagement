import { audit } from "./audit.js";
import type { AuthUser } from "./auth.js";
import { AppError, type Ctx, newId } from "./core.js";

export type GstMode = "none" | "inclusive" | "exclusive";
export interface BillingConfig { gstMode: GstMode; gstRateBp: number; setAt: string | null; setBy: string | null; reason: string | null }

/** GST in force now. Until the owners set it, bills carry no GST. */
export function getBillingConfig(ctx: Ctx): BillingConfig {
  const r = ctx.db
    .prepare("SELECT c.gst_mode m, c.gst_rate_bp r, c.set_at a, c.reason, u.full_name n FROM billing_config c JOIN user u ON u.id = c.set_by ORDER BY c.rowid DESC LIMIT 1")
    .get() as { m: GstMode; r: number; a: string; reason: string; n: string } | undefined;
  return r ? { gstMode: r.m, gstRateBp: r.r, setAt: r.a, setBy: r.n, reason: r.reason } : { gstMode: "none", gstRateBp: 0, setAt: null, setBy: null, reason: null };
}

export function billingHistory(ctx: Ctx) {
  return ctx.db
    .prepare("SELECT c.id, c.gst_mode AS gstMode, c.gst_rate_bp AS gstRateBp, c.reason, c.set_at AS setAt, u.full_name AS setBy FROM billing_config c JOIN user u ON u.id = c.set_by ORDER BY c.rowid DESC LIMIT 100")
    .all();
}

/** The GST owners enter is applied exactly as typed; this never guesses a rate. */
export function setBillingConfig(ctx: Ctx, actor: AuthUser, c: { gstMode: GstMode; gstRatePercent?: number; reason: string }) {
  if (!actor.permissions.has("billing.config")) throw new AppError("forbidden", 403, "You do not have permission for this");
  if (!["none", "inclusive", "exclusive"].includes(c.gstMode)) throw new AppError("bad_gst", 400, "GST mode must be none, inclusive or exclusive");
  if (!c.reason.trim()) throw new AppError("reason_required", 400, "A reason is required for a billing change");
  let bp = 0;
  if (c.gstMode !== "none") {
    const pct = c.gstRatePercent;
    if (pct === undefined || !Number.isFinite(pct) || pct <= 0 || pct > 100) throw new AppError("bad_gst", 400, "Enter the GST rate as a percentage between 0 and 100");
    bp = Math.round(pct * 100);
    if (Math.abs(bp - pct * 100) > 1e-6) throw new AppError("bad_gst", 400, "GST rate can have at most two decimals");
  }
  const old = getBillingConfig(ctx);
  const id = newId();
  ctx.db.transaction(() => {
    ctx.db.prepare("INSERT INTO billing_config (id, gst_mode, gst_rate_bp, reason, set_by, set_at) VALUES (?,?,?,?,?,?)").run(id, c.gstMode, bp, c.reason.trim(), actor.id, ctx.now());
    audit(ctx, { userId: actor.id, action: "billing.gst", entityType: "billing_config", entityId: id, oldValue: { gstMode: old.gstMode, gstRateBp: old.gstRateBp }, newValue: { gstMode: c.gstMode, gstRateBp: bp }, reason: c.reason });
  })();
  return { id, gstMode: c.gstMode, gstRateBp: bp };
}

/** GST on a bill amount (after discount). Inclusive: the GST part of the amount. Exclusive: added on top. */
export function computeTax(cfg: Pick<BillingConfig, "gstMode" | "gstRateBp">, netPaise: number): { taxPaise: number; payablePaise: number } {
  if (cfg.gstMode === "none") return { taxPaise: 0, payablePaise: netPaise };
  if (cfg.gstMode === "inclusive") return { taxPaise: Math.round((netPaise * cfg.gstRateBp) / (10000 + cfg.gstRateBp)), payablePaise: netPaise };
  const tax = Math.round((netPaise * cfg.gstRateBp) / 10000);
  return { taxPaise: tax, payablePaise: netPaise + tax };
}
