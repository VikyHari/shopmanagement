// Stand-in for "@node-rs/argon2" (a native module that cannot run in a Worker).
// Passwords are stored as PBKDF2-SHA256 with a random salt, using the Web Crypto API that Workers provide.
// Format: pbkdf2$sha256$<iterations>$<salt b64>$<hash b64>. Same hash(password) / verify(hash, password) shape as argon2.
//
// ITERATIONS is a trade-off: more is safer against a stolen database, but the Workers FREE plan allows only ~10 ms of
// CPU per request. 100,000 is the usual sweet spot; if sign-in ever fails with "Worker exceeded CPU", lower it a little.
const ITERATIONS = 100_000;
const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function derive(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations }, key, 256));
}

async function doHash(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$sha256$${ITERATIONS}$${b64(salt)}$${b64(await derive(password, salt, ITERATIONS))}`;
}

/** Lazy on purpose: auth.ts calls hash() while the module loads, where Workers forbid random numbers. It runs when first awaited. */
export function hash(password: string): Promise<string> {
  let p: Promise<string> | undefined;
  return { then: (a: never, b: never) => (p ??= doHash(password)).then(a, b) } as unknown as Promise<string>;
}

export async function verify(stored: string, password: string): Promise<boolean> {
  const [scheme, alg, it, salt, want] = stored.split("$");
  if (scheme !== "pbkdf2" || alg !== "sha256" || !it || !salt || !want) return false;
  const got = await derive(password, unb64(salt), Number(it));
  const exp = unb64(want);
  if (got.length !== exp.length) return false;
  let diff = 0;
  for (let i = 0; i < got.length; i++) diff |= (got[i] ?? 0) ^ (exp[i] ?? 0);
  return diff === 0;
}
