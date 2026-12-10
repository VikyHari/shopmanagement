import { mkdirSync } from "node:fs";
import path from "node:path";
import { buildApp } from "./app.js";
import { startBackupSchedule } from "./autobackup.js";
import { defaultNow } from "./core.js";
import { sendPending } from "./delivery.js";
import { openDb } from "./db.js";

const dbPath = process.env.DB_PATH ?? path.resolve("data", "cipl.db");
mkdirSync(path.dirname(dbPath), { recursive: true });
const db = openDb(dbPath);
const app = buildApp(db, { production: process.env.NODE_ENV === "production" });
const port = Number(process.env.PORT ?? 3000);
await app.listen({ port, host: process.env.HOST ?? "127.0.0.1" });
console.log(`CIPL API listening on :${port}`);
if (process.env.AUTO_BACKUP !== "off") {
  // every 6 hours by default; BACKUP_COPY_DIR (another drive or a synced cloud folder) gets a second copy
  startBackupSchedule({ db, now: defaultNow }, {
    dir: process.env.BACKUP_DIR ?? path.resolve(path.dirname(dbPath), "backups"), copyDir: process.env.BACKUP_COPY_DIR,
    keep: Number(process.env.BACKUP_KEEP ?? 30), everyHours: Number(process.env.BACKUP_EVERY_HOURS ?? 6),
  });
}
// tell the delivery partners what they have not yet been told (accepted, rejected, food ready); every try is recorded
setInterval(() => { void sendPending({ db, now: defaultNow }).catch((e) => console.error("delivery outbox", e)); }, 30_000).unref();
