// One small front door for the shop PC: serves the built web app and forwards /api/* to the API.
// No dependencies. The tunnel (cloudflared) points at this, not at the API.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dist = path.resolve(process.env.WEB_DIST ?? fileURLToPath(new URL("../../apps/web/dist", import.meta.url)));
const port = Number(process.env.GATEWAY_PORT ?? 8080);
const apiPort = Number(process.env.PORT ?? 3000);
const host = process.env.GATEWAY_HOST ?? "127.0.0.1"; // 0.0.0.0 only if staff should also reach it over the shop Wi-Fi
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg", ".ico": "image/x-icon", ".woff2": "font/woff2", ".webmanifest": "application/manifest+json", ".txt": "text/plain" };

http.createServer((req, res) => {
  const url = req.url ?? "/";
  if (url === "/api" || url.startsWith("/api/") || url.startsWith("/api?")) {
    // the visitor's real address: Cloudflare supplies it; never trust one a visitor typed themselves
    const ip = String(req.headers["cf-connecting-ip"] ?? req.socket.remoteAddress ?? "");
    const headers = { ...req.headers, host: `127.0.0.1:${apiPort}`, "x-forwarded-for": ip };
    delete headers["x-forwarded-host"];
    const up = http.request({ host: "127.0.0.1", port: apiPort, path: url.slice(4) || "/", method: req.method, headers }, (r) => {
      res.writeHead(r.statusCode ?? 502, r.headers);
      r.pipe(res);
    });
    up.on("error", () => { if (!res.headersSent) res.writeHead(502, { "content-type": "application/json" }); res.end(JSON.stringify({ error: "api_down", message: "The system is starting or stopped. Try again in a minute." })); });
    req.pipe(up);
    return;
  }
  if (req.method !== "GET" && req.method !== "HEAD") { res.writeHead(405).end(); return; }
  let rel = decodeURIComponent(url.split("?")[0] ?? "/");
  let file = path.join(dist, rel);
  if (!file.startsWith(dist)) { res.writeHead(403).end(); return; }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(dist, "index.html"); // the app's own routes
  const ext = path.extname(file);
  res.writeHead(200, { "content-type": TYPES[ext] ?? "application/octet-stream", "cache-control": file.includes(`${path.sep}assets${path.sep}`) ? "public, max-age=31536000, immutable" : "no-cache" });
  if (req.method === "HEAD") res.end(); else fs.createReadStream(file).pipe(res);
}).listen(port, host, () => console.log(`Gateway on http://${host}:${port}  (web: ${dist}, api: :${apiPort})`));
