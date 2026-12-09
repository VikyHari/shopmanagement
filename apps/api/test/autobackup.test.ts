import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { analysis } from "../src/analysis.js";
import { backupStatus, pruneBackups, runBackup } from "../src/autobackup.js";
import { openDb } from "../src/db.js";
import { type Ctx } from "../src/core.js";

const dbs = (d: string) => readdirSync(d).filter((f) => f.endsWith(".db"));
const tmp = () => mkdtempSync(path.join(os.tmpdir(), "cipl-bk-"));

describe("automatic backups", () => {
  it("writes a verified copy, a second copy, prunes old ones, and records each run", async () => {
    const dir = tmp(), copy = tmp();
    const dbFile = path.join(tmp(), "live.db");
    const db = openDb(dbFile);
    let t = Date.parse("2026-12-10T06:00:00.000Z");
    const ctx: Ctx = { db, now: () => new Date(t).toISOString() };
    expect(backupStatus(ctx)).toBeNull();
    for (let i = 0; i < 4; i++) { const r = await runBackup(ctx, { dir, copyDir: copy, keep: 2 }); expect(r.ok).toBe(true); t += 3_600_000; }
    expect(dbs(dir).length).toBe(2);
    expect(dbs(copy).length).toBe(2);
    expect(readdirSync(dir).filter((f) => /cipl-.*-(wal|shm)$/.test(f) && !dbs(dir).includes(f.replace(/-(wal|shm)$/, ""))).length).toBe(0);
    expect(backupStatus(ctx)).toMatchObject({ lastOk: true });
    expect(db.prepare("SELECT COUNT(*) c FROM backup_run").get()).toEqual({ c: 4 });
    expect(() => db.prepare("DELETE FROM backup_run").run()).toThrow(/append-only/);
    // the copy opens and is the real database
    const open = new Database(path.join(copy, dbs(copy)[0]!), { readonly: true });
    expect(open.prepare("SELECT COUNT(*) c FROM audit_log").get()).toBeTruthy();
    open.close();
    db.close();
    for (const d of [dir, copy]) rmSync(d, { recursive: true, force: true });
  });

  it("a failed backup is recorded and shown as a problem; a stale one is flagged after 26 hours", async () => {
    const db = openDb(":memory:");
    let t = Date.parse("2026-12-10T06:00:00.000Z");
    const ctx: Ctx = { db, now: () => new Date(t).toISOString() };
    const blocker = path.join(tmp(), "afile");
    writeFileSync(blocker, "x");
    const bad = await runBackup(ctx, { dir: path.join(blocker, "nested") }); // a folder cannot be created under a file
    expect(bad.ok).toBe(false);
    const flagOf = () => analysis(ctx, "2026-12-10", "2026-12-10").flags.find((f) => f.key === "backups")!;
    expect(flagOf().severity).toBe("bad");
    const dir = tmp();
    expect((await runBackup(ctx, { dir })).ok).toBe(true);
    expect(flagOf().severity).toBe("ok");
    t += 27 * 3_600_000;
    expect(flagOf().severity).toBe("bad");
    rmSync(dir, { recursive: true, force: true });
  });

  it("pruning keeps only the newest files", () => {
    const d = tmp();
    for (const n of ["cipl-1.db", "cipl-2.db", "cipl-3.db", "other.txt"]) writeFileSync(path.join(d, n), "x");
    expect(pruneBackups(d, 1)).toBe(2);
    expect(existsSync(path.join(d, "cipl-3.db"))).toBe(true);
    expect(existsSync(path.join(d, "other.txt"))).toBe(true);
    rmSync(d, { recursive: true, force: true });
  });
});
