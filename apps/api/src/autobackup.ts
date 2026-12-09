import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { backupTo, verifyFile } from "./backup.js";
import { audit } from "./audit.js";
import { type Ctx, newId } from "./core.js";

export interface BackupOptions { dir: string; copyDir?: string; keep?: number }
export interface BackupResult { ok: boolean; file: string | null; copiedTo: string | null; detail: string }

/** Delete all but the newest `keep` backup files (names sort by time). */
export function pruneBackups(dir: string, keep: number): number {
  if (!existsSync(dir)) return 0;
  const files = readdirSync(dir).filter((f) => /^cipl-.*\.db$/.test(f)).sort();
  const old = files.slice(0, Math.max(0, files.length - keep));
  for (const f of old) for (const ext of ["", "-wal", "-shm"]) rmSync(path.join(dir, f + ext), { force: true });
  return old.length;
}

/**
 * One automatic backup: consistent copy, verified (integrity + audit chain), optionally copied to a second place, old copies pruned.
 * Every attempt, good or bad, is recorded so a silent failure shows up on the Analysis page.
 */
export async function runBackup(ctx: Ctx, o: BackupOptions): Promise<BackupResult> {
  const keep = o.keep ?? 30;
  let res: BackupResult;
  try {
    const file = path.resolve(o.dir, `cipl-${ctx.now().replace(/[:.]/g, "-")}.db`);
    await backupTo(ctx.db, file);
    const v = verifyFile(file);
    if (!v.ok) {
      res = { ok: false, file, copiedTo: null, detail: `Backup failed verification: ${v.problems.join("; ")}` };
    } else {
      let copiedTo: string | null = null;
      let detail = `Verified, ${v.auditEntries} audit entries`;
      if (o.copyDir) {
        try { mkdirSync(o.copyDir, { recursive: true }); copiedTo = path.resolve(o.copyDir, path.basename(file)); copyFileSync(file, copiedTo); pruneBackups(o.copyDir, keep); }
        catch (e) { copiedTo = null; detail += `; COPY TO SECOND LOCATION FAILED: ${e instanceof Error ? e.message : String(e)}`; res = { ok: false, file, copiedTo, detail }; record(ctx, res); return res; }
      }
      pruneBackups(o.dir, keep);
      res = { ok: true, file, copiedTo, detail };
    }
  } catch (e) {
    res = { ok: false, file: null, copiedTo: null, detail: e instanceof Error ? e.message : String(e) };
  }
  record(ctx, res);
  return res;
}

function record(ctx: Ctx, r: BackupResult): void {
  const id = newId();
  ctx.db.prepare("INSERT INTO backup_run (id, ran_at, ok, file, copied_to, detail) VALUES (?,?,?,?,?,?)").run(id, ctx.now(), r.ok ? 1 : 0, r.file, r.copiedTo, r.detail);
  audit(ctx, { userId: null, action: r.ok ? "backup.ok" : "backup.failed", entityType: "backup", entityId: id, newValue: { file: r.file, copiedTo: r.copiedTo, detail: r.detail } });
}

/** Latest attempt and latest success, for the Analysis page. Null when backups have never been recorded. */
export function backupStatus(ctx: Ctx): { lastRunAt: string; lastOk: boolean; lastOkAt: string | null; detail: string } | null {
  const last = ctx.db.prepare("SELECT ran_at, ok, detail FROM backup_run ORDER BY ran_at DESC, rowid DESC LIMIT 1").get() as { ran_at: string; ok: number; detail: string } | undefined;
  if (!last) return null;
  const ok = ctx.db.prepare("SELECT ran_at FROM backup_run WHERE ok = 1 ORDER BY ran_at DESC LIMIT 1").get() as { ran_at: string } | undefined;
  return { lastRunAt: last.ran_at, lastOk: last.ok === 1, lastOkAt: ok?.ran_at ?? null, detail: last.detail };
}

/** Start the schedule: shortly after start, then every `everyHours`. Returns a stop function. */
export function startBackupSchedule(ctx: Ctx, o: BackupOptions & { everyHours?: number }): () => void {
  const every = Math.max(1, o.everyHours ?? 6) * 3_600_000;
  const go = () => void runBackup(ctx, o).then((r) => console.log(r.ok ? `Backup OK: ${r.file}` : `BACKUP FAILED: ${r.detail}`));
  const first = setTimeout(go, 15_000);
  const timer = setInterval(go, every);
  first.unref(); timer.unref();
  return () => { clearTimeout(first); clearInterval(timer); };
}
