// Type-only stand-in for "better-sqlite3" (the Worker never runs it; see sqlite-shim.ts for the real database).
/* eslint-disable @typescript-eslint/no-explicit-any */
class Database {
  constructor(...a: any[]) {}
  prepare(_sql: string): { get(...a: any[]): any; all(...a: any[]): any[]; run(...a: any[]): any } { return null as never; }
  exec(_sql: string): any {}
  transaction<F extends (...a: any[]) => any>(f: F): F { return f; }
  pragma(_s: string, _o?: any): any {}
  async backup(..._a: any[]): Promise<any> {}
  close(): void {}
}
// eslint-disable-next-line @typescript-eslint/no-namespace
namespace Database { export type Database = InstanceType<typeof Database> }
export default Database;
