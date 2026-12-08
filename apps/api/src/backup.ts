// Backup, verification and restore of the single SQLite database (T-017).
//   npx tsx src/backup.ts backup  [outDir]        -> data/backups/cipl-<timestamp>.db (safe while the app runs)
//   npx tsx src/backup.ts verify  <file>          -> integrity + migrations + audit hash chain + row counts
//   npx tsx src/backup.ts restore <file>          -> verifies the file, keeps the current db aside, then restores
import Database from "better-sqlite3";
import { copyFileSync, existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { verifyChain } from "./audit.js";
import { defaultNow } from "./core.js";
import type { Db } from "./db.js";

export interface VerifyReport {
  ok: boolean;
  problems: string[];
  auditEntries: number;
  migrations: number;
  counts: Record<string, number>;
}

const COUNTED = ["user", "sale", "stock_ledger", "grn", "expense", "shift", "audit_log"];

/** Checks a database file without changing it. */
export function verifyDatabase(db: Db): VerifyReport {
  const problems: string[] = [];
  const integrity = db.pragma("integrity_check") as { integrity_check: string }[];
  if (integrity.length !== 1 || integrity[0]!.integrity_check !== "ok") problems.push("SQLite integrity_check failed");
  const fk = db.pragma("foreign_key_check") as unknown[];
  if (fk.length > 0) problems.push(`${fk.length} foreign key violation(s)`);
  const chain = verifyChain({ db, now: defaultNow });
  if (!chain.ok) problems.push(`audit chain broken at entry ${chain.brokenAtSeq}: ${chain.reason}`);
  const counts: Record<string, number> = {};
  for (const t of COUNTED) {
    try { counts[t] = (db.prepare(`SELECT COUNT(*) c FROM ${t}`).get() as { c: number }).c; }
    catch { problems.push(`table ${t} missing`); }
  }
  const migrations = (db.prepare("SELECT COUNT(*) c FROM schema_migration").get() as { c: number }).c;
  return { ok: problems.length === 0, problems, auditEntries: chain.checked, migrations, counts };
}

/** Consistent copy of a live database using SQLite's online backup. */
export async function backupTo(db: Db, dest: string): Promise<void> {
  mkdirSync(path.dirname(dest), { recursive: true });
  await db.backup(dest);
}

export function verifyFile(file: string): VerifyReport {
  const db = new Database(file, { readonly: true, fileMustExist: true });
  try { return verifyDatabase(db); } finally { db.close(); }
}

/** Replaces `target` with `backupFile` after verifying it; the old database is kept as <target>.before-restore-<ts>. */
export function restoreFile(backupFile: string, target: string): { report: VerifyReport; keptOld?: string } {
  const report = verifyFile(backupFile);
  if (!report.ok) return { report };
  let keptOld: string | undefined;
  if (existsSync(target)) {
    keptOld = `${target}.before-restore-${defaultNow().replace(/[:.]/g, "-")}`;
    renameSync(target, keptOld);
  }
  for (const ext of ["-wal", "-shm"]) if (existsSync(target + ext)) rmSync(target + ext);
  copyFileSync(backupFile, target);
  return { report, keptOld };
}

const print = (r: VerifyReport) => {
  console.log(r.ok ? "VERIFIED OK" : "PROBLEMS FOUND");
  for (const p of r.problems) console.log("  - " + p);
  console.log(`  audit entries: ${r.auditEntries}, migrations: ${r.migrations}`);
  console.log("  rows: " + Object.entries(r.counts).map(([k, v]) => `${k}=${v}`).join(", "));
};

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const [cmd, arg] = process.argv.slice(2);
  const dbPath = process.env.DB_PATH ?? path.resolve("data", "cipl.db");
  const run = async () => {
    if (cmd === "backup") {
      const dest = path.resolve(arg ?? path.join("data", "backups"), `cipl-${defaultNow().replace(/[:.]/g, "-")}.db`);
      const db = new Database(dbPath, { fileMustExist: true });
      await backupTo(db as Db, dest);
      db.close();
      const r = verifyFile(dest);
      console.log("Backup written: " + dest);
      print(r);
      process.exit(r.ok ? 0 : 1);
    } else if (cmd === "verify" && arg) {
      const r = verifyFile(path.resolve(arg)); print(r); process.exit(r.ok ? 0 : 1);
    } else if (cmd === "restore" && arg) {
      const { report, keptOld } = restoreFile(path.resolve(arg), dbPath);
      print(report);
      if (!report.ok) { console.error("Restore refused: the backup failed verification."); process.exit(1); }
      console.log(`Restored into ${dbPath}` + (keptOld ? `; previous database kept at ${keptOld}` : ""));
    } else {
      console.error("Usage: backup [outDir] | verify <file> | restore <file>"); process.exit(2);
    }
  };
  run().catch((e) => { console.error(e); process.exit(1); });
}
