// Makes a Durable Object's built-in SQLite look like better-sqlite3, so the existing API code (which calls
// db.prepare(...).get/all/run, db.transaction(fn) and db.exec) runs unchanged. Everything here is synchronous,
// and transaction() is a real all-or-nothing transaction (storage.transactionSync), which D1 does not offer.
type Bind = string | number | bigint | null | ArrayBuffer | Uint8Array;

/** better-sqlite3 lets a statement use @name placeholders with one object; a Durable Object only takes ?. Rewrite them in order. */
function named(text: string, obj: Record<string, unknown>): { text: string; binds: unknown[] } {
  const binds: unknown[] = [];
  const out = text.replace(/[@:$]([A-Za-z_][A-Za-z0-9_]*)/g, (m, k: string) => {
    if (!(k in obj)) throw new Error(`missing value for named parameter ${m}`);
    binds.push(obj[k]);
    return "?";
  });
  return { text: out, binds };
}
const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v) && !(v instanceof Uint8Array) && !(v instanceof ArrayBuffer);

const clean = (p: unknown[]): Bind[] => p.map((v) => (v === undefined ? null : typeof v === "boolean" ? (v ? 1 : 0) : (v as Bind)));

export class Statement {
  constructor(private sql: SqlStorage, private text: string) {}
  private cur(p: unknown[]): SqlStorageCursor<Record<string, SqlStorageValue>> {
    let text = this.text;
    if (p.length === 1 && isPlainObject(p[0])) { const n = named(text, p[0]); text = n.text; p = n.binds; }
    try { return this.sql.exec(text, ...clean(p)); }
    catch (e) { (e as Error).message += ` [SQL: ${this.text.replace(/\s+/g, " ").slice(0, 160)}] [${p.length} bindings]`; throw e; }
  }
  get(...p: unknown[]): unknown {
    for (const row of this.cur(p)) return row;
    return undefined;
  }
  all(...p: unknown[]): unknown[] {
    return this.cur(p).toArray();
  }
  run(...p: unknown[]): { changes: number; lastInsertRowid: number } {
    const cur = this.cur(p);
    cur.toArray(); // make sure the statement has fully run
    return { changes: cur.rowsWritten, lastInsertRowid: 0 };
  }
}

export class DoDb {
  constructor(private storage: DurableObjectStorage) {}
  prepare(text: string): Statement {
    return new Statement(this.storage.sql, text);
  }
  exec(text: string): this {
    this.storage.sql.exec(text);
    return this;
  }
  transaction<A extends unknown[], R>(fn: (...a: A) => R): (...a: A) => R {
    return (...a: A) => this.storage.transactionSync(() => fn(...a));
  }
  pragma(): unknown { return undefined; } // a Durable Object fixes its own SQLite settings
  close(): void {}
}
