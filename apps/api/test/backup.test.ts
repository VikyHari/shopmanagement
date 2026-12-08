import Database from "better-sqlite3";
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { backupTo, restoreFile, verifyDatabase, verifyFile } from "../src/backup.js";
import { openDb } from "../src/db.js";

const tmp = () => mkdtempSync(path.join(os.tmpdir(), "cipl-bk-"));

function liveDb(file: string) {
  const db = openDb(file);
  db.prepare("INSERT INTO user (id, username, full_name, password_hash, active, created_at) VALUES ('u1','a','A','x',1,'2026-01-01T00:00:00Z')").run();
  return db;
}

describe("backup and restore (T-017)", () => {
  it("backs up a live database and the copy verifies", async () => {
    const dir = tmp();
    const db = liveDb(path.join(dir, "live.db"));
    await backupTo(db, path.join(dir, "b.db"));
    const r = verifyFile(path.join(dir, "b.db"));
    expect(r.ok).toBe(true);
    expect(r.counts.user).toBe(1);
    expect(verifyDatabase(db).ok).toBe(true);
  });

  it("restore refuses a corrupted backup and leaves the live database alone", async () => {
    const dir = tmp();
    const live = path.join(dir, "live.db");
    liveDb(live).close();
    const bad = path.join(dir, "bad.db");
    writeFileSync(bad, "this is not a database");
    expect(() => restoreFile(bad, live)).toThrow();
    expect(new Database(live).prepare("SELECT COUNT(*) c FROM user").get()).toEqual({ c: 1 });
  });

  it("restore brings back a good backup and keeps the old database aside", async () => {
    const dir = tmp();
    const live = path.join(dir, "live.db");
    const db = liveDb(live);
    await backupTo(db, path.join(dir, "b.db"));
    db.prepare("INSERT INTO user (id, username, full_name, password_hash, active, created_at) VALUES ('u2','b','B','x',1,'2026-01-02T00:00:00Z')").run();
    db.close();
    const { report, keptOld } = restoreFile(path.join(dir, "b.db"), live);
    expect(report.ok).toBe(true);
    expect(keptOld && existsSync(keptOld)).toBe(true);
    expect(new Database(live).prepare("SELECT COUNT(*) c FROM user").get()).toEqual({ c: 1 });
    expect(readFileSync(live).length).toBeGreaterThan(0);
  });
});
