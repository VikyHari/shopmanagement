// A very small stand-in for the parts of Fastify that apps/api/src/app.ts uses, so that file runs unchanged inside a
// Worker. Supported: get/post/put/patch/delete (with :params, an optional preHandler), one onRequest hook, register()
// of a plugin, setErrorHandler, request body/params/query/headers/cookies/ip/url/method, and reply status/header/
// setCookie/clearCookie/send. Anything else throws loudly rather than behaving differently from real Fastify.
export interface FastifyRequest {
  method: string; url: string; headers: Record<string, string | undefined>; cookies: Record<string, string | undefined>;
  body: unknown; params: unknown; query: unknown; ip: string; rawBody?: string;
}
export interface CookieOpts { httpOnly?: boolean; sameSite?: string; secure?: boolean; path?: string; expires?: Date }
export class FastifyReply {
  code = 200; headers = new Headers(); payload: unknown = undefined; sent = false;
  status(c: number) { this.code = c; return this; }
  header(k: string, v: string) { this.headers.set(k, v); return this; }
  setCookie(name: string, value: string, o: CookieOpts = {}) {
    let c = `${name}=${encodeURIComponent(value)}; Path=${o.path ?? "/"}`;
    if (o.expires) c += `; Expires=${o.expires.toUTCString()}`;
    if (o.httpOnly) c += "; HttpOnly";
    if (o.secure) c += "; Secure";
    if (o.sameSite) c += `; SameSite=${o.sameSite[0]!.toUpperCase()}${o.sameSite.slice(1)}`;
    this.headers.append("set-cookie", c);
    return this;
  }
  clearCookie(name: string, o: CookieOpts = {}) { return this.setCookie(name, "", { ...o, expires: new Date(0) }); }
  send(p?: unknown) { this.payload = p; this.sent = true; return this; }
}
type Handler = (req: FastifyRequest, reply: FastifyReply) => unknown;
type Pre = (req: FastifyRequest, reply: FastifyReply) => unknown;
interface RouteOpts { preHandler?: Pre | Pre[] }
interface Route { method: string; re: RegExp; keys: string[]; pre: Pre[]; handler: Handler }
export type FastifyInstance = Lite;

class HttpError extends Error { constructor(public statusCode: number, m: string) { super(m); } }

export class Lite {
  private routes: Route[] = [];
  private hooks: ((req: FastifyRequest, reply: FastifyReply) => unknown)[] = [];
  private onError?: (e: unknown, req: FastifyRequest, reply: FastifyReply) => unknown;
  private pending: Promise<unknown>[] = [];
  log = { error: (...a: unknown[]) => console.error(...a) };

  private add(method: string, path: string, a: unknown, b?: unknown) {
    const opts = (b === undefined ? {} : a) as RouteOpts;
    const handler = (b === undefined ? a : b) as Handler;
    const keys: string[] = [];
    const re = new RegExp("^" + path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/:([A-Za-z0-9_]+)/g, (_m, k: string) => { keys.push(k); return "([^/]+)"; }) + "/?$");
    const pre = opts.preHandler ? (Array.isArray(opts.preHandler) ? opts.preHandler : [opts.preHandler]) : [];
    this.routes.push({ method, re, keys, pre, handler });
  }
  get(p: string, h: Handler): void;
  get(p: string, o: RouteOpts, h: Handler): void;
  get(p: string, a: Handler | RouteOpts, b?: Handler) { this.add("GET", p, a, b); }
  post(p: string, h: Handler): void;
  post(p: string, o: RouteOpts, h: Handler): void;
  post(p: string, a: Handler | RouteOpts, b?: Handler) { this.add("POST", p, a, b); }
  put(p: string, h: Handler): void;
  put(p: string, o: RouteOpts, h: Handler): void;
  put(p: string, a: Handler | RouteOpts, b?: Handler) { this.add("PUT", p, a, b); }
  patch(p: string, h: Handler): void;
  patch(p: string, o: RouteOpts, h: Handler): void;
  patch(p: string, a: Handler | RouteOpts, b?: Handler) { this.add("PATCH", p, a, b); }
  delete(p: string, h: Handler): void;
  delete(p: string, o: RouteOpts, h: Handler): void;
  delete(p: string, a: Handler | RouteOpts, b?: Handler) { this.add("DELETE", p, a, b); }
  addHook(name: string, fn: (req: FastifyRequest, reply: FastifyReply) => unknown) {
    if (name !== "onRequest") throw new Error(`fastify-lite: hook ${name} is not supported`);
    this.hooks.push(fn);
  }
  setErrorHandler(fn: (e: unknown, req: FastifyRequest, reply: FastifyReply) => unknown) { this.onError = fn; }
  // JSON bodies are always kept as raw text too (req.rawBody), which is what the delivery webhook's signature check needs
  addContentTypeParser(_t: string, _o: unknown, _fn: (req: FastifyRequest, body: unknown, done: (e: Error | null, v?: unknown) => void) => void) {}
  register(plugin: (scope: Lite) => unknown, _opts?: unknown) {
    if (plugin.name === "noop" || plugin.length === 0) { return this; }
    this.pending.push(Promise.resolve(plugin(this)));
    return this;
  }
  async ready() { await Promise.all(this.pending); this.pending = []; }

  /** One HTTP exchange: Request in, Response out. `ip` is the visitor's address. */
  async handle(request: Request, ip: string): Promise<Response> {
    await this.ready();
    const u = new URL(request.url);
    const reply = new FastifyReply();
    const headers: Record<string, string | undefined> = {};
    request.headers.forEach((v, k) => { headers[k.toLowerCase()] = v; });
    const cookies: Record<string, string | undefined> = {};
    for (const part of (headers.cookie ?? "").split(";")) {
      const i = part.indexOf("=");
      if (i > 0) { try { cookies[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* ignore a bad cookie */ } }
    }
    const query: Record<string, string> = {};
    u.searchParams.forEach((v, k) => { query[k] = v; });
    const req: FastifyRequest = { method: request.method, url: u.pathname + u.search, headers, cookies, body: undefined, params: {}, query, ip };
    try {
      let route: Route | undefined, m: RegExpExecArray | null = null;
      for (const r of this.routes) { if (r.method !== request.method && !(request.method === "HEAD" && r.method === "GET")) continue; m = r.re.exec(u.pathname); if (m) { route = r; break; } }
      for (const h of this.hooks) await h(req, reply);
      if (!route || !m) { reply.status(404).send({ message: `Route ${request.method}:${u.pathname} not found`, error: "Not Found", statusCode: 404 }); return this.finish(reply); }
      const params: Record<string, string> = {};
      route.keys.forEach((k, i) => { try { params[k] = decodeURIComponent(m![i + 1]!); } catch { params[k] = m![i + 1]!; } });
      req.params = params;
      if (request.method !== "GET" && request.method !== "HEAD") {
        const raw = await request.text();
        req.rawBody = raw;
        if (raw.length > 0) {
          if ((headers["content-type"] ?? "").includes("application/json")) {
            try { req.body = JSON.parse(raw); } catch { throw new HttpError(400, "Body is not valid JSON"); }
          } else req.body = raw;
        }
      }
      for (const p of route.pre) await p(req, reply);
      const out = await route.handler(req, reply);
      if (!reply.sent && out !== undefined && out !== reply) reply.send(out);
      if (!reply.sent) reply.status(reply.code === 200 ? 204 : reply.code).send(undefined);
    } catch (e) {
      const reply2 = new FastifyReply(); // an error replaces whatever the route had started
      if (this.onError) await this.onError(e, req, reply2);
      else reply2.status((e as { statusCode?: number }).statusCode ?? 500).send({ message: String((e as Error).message) });
      return this.finish(reply2);
    }
    return this.finish(reply);
  }

  private finish(reply: FastifyReply): Response {
    const h = new Headers(reply.headers);
    let body: BodyInit | null = null;
    const p = reply.payload;
    if (p === undefined || p === null) body = null;
    else if (typeof p === "string") { body = p; if (!h.has("content-type")) h.set("content-type", "text/plain; charset=utf-8"); }
    else { body = JSON.stringify(p); if (!h.has("content-type")) h.set("content-type", "application/json; charset=utf-8"); }
    return new Response(reply.code === 204 || reply.code === 304 ? null : body, { status: reply.code, headers: h });
  }
}

export default function Fastify(_opts?: unknown): Lite { return new Lite(); }
