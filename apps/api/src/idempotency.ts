import { AppError, type Ctx, sha256 } from "./core.js";

export interface StoredResponse {
  status: number;
  body: unknown;
  replayed: boolean;
}

/**
 * Runs `fn` at most once per (scope, key). A replay with the same request hash returns the stored
 * response; the same key with a different request is rejected. `fn` runs in the same DB transaction
 * that records the key, so a failed action leaves no key behind and can be retried.
 */
export function withIdempotency(
  ctx: Ctx,
  scope: string,
  key: string | undefined,
  request: unknown,
  fn: () => { status: number; body: unknown },
): StoredResponse {
  if (!key || key.length < 8 || key.length > 128) {
    throw new AppError("idempotency_key_required", 400, "Idempotency-Key header (8-128 chars) is required");
  }
  const reqHash = sha256(JSON.stringify(request ?? null));
  return ctx.db.transaction((): StoredResponse => {
    const prior = ctx.db.prepare("SELECT request_hash, status_code, response_json FROM idempotency_key WHERE scope = ? AND key = ?").get(scope, key) as
      | { request_hash: string; status_code: number; response_json: string }
      | undefined;
    if (prior) {
      if (prior.request_hash !== reqHash) throw new AppError("idempotency_conflict", 422, "Idempotency-Key was already used with a different request");
      return { status: prior.status_code, body: JSON.parse(prior.response_json), replayed: true };
    }
    const out = fn();
    ctx.db
      .prepare("INSERT INTO idempotency_key (scope, key, request_hash, status_code, response_json, created_at) VALUES (?,?,?,?,?,?)")
      .run(scope, key, reqHash, out.status, JSON.stringify(out.body), ctx.now());
    return { ...out, replayed: false };
  })();
}
