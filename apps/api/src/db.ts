import Database from "better-sqlite3";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

export type Db = Database.Database;

const MIGRATIONS_DIR = fileURLToPath(new URL("../../../migrations", import.meta.url));

export function openDb(file: string): Db {
  const db = new Database(file);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  runMigrations(db);
  return db;
}

/** Applies migrations/NNNN_name.sql in order, each in one transaction, exactly once. */
export function runMigrations(db: Db, dir: string = MIGRATIONS_DIR): string[] {
  db.exec(
    "CREATE TABLE IF NOT EXISTS schema_migration (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL) STRICT",
  );
  const done = new Set(
    db.prepare("SELECT version FROM schema_migration").all().map((r) => (r as { version: string }).version),
  );
  const applied: string[] = [];
  const files = readdirSync(dir).filter((f) => /^\d{4}_.+\.sql$/.test(f)).sort();
  for (const f of files) {
    const version = path.basename(f, ".sql");
    if (done.has(version)) continue;
    const sql = readFileSync(path.join(dir, f), "utf8");
    db.transaction(() => {
      db.exec(sql);
      db.prepare("INSERT INTO schema_migration (version, applied_at) VALUES (?, ?)").run(
        version,
        new Date().toISOString(),
      );
    })();
    applied.push(version);
  }
  return applied;
}
