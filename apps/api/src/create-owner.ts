// One-time bootstrap of the first Owner account:
//   $env:CIPL_USERNAME="..."; $env:CIPL_FULLNAME="..."; $env:CIPL_PASSWORD="..."; npx tsx src/create-owner.ts
// Refuses to run if any user already exists. The password is read from the environment, never from argv.
import { mkdirSync } from "node:fs";
import path from "node:path";
import { createUser } from "./auth.js";
import { defaultNow } from "./core.js";
import { openDb } from "./db.js";

const dbPath = process.env.DB_PATH ?? path.resolve("data", "cipl.db");
mkdirSync(path.dirname(dbPath), { recursive: true });
const db = openDb(dbPath);
const existing = (db.prepare("SELECT COUNT(*) c FROM user").get() as { c: number }).c;
if (existing > 0) {
  console.error("Users already exist; bootstrap refused.");
  process.exit(1);
}
const { CIPL_USERNAME: username, CIPL_FULLNAME: fullName, CIPL_PASSWORD: password } = process.env;
if (!username || !fullName || !password) {
  console.error("Set CIPL_USERNAME, CIPL_FULLNAME and CIPL_PASSWORD.");
  process.exit(1);
}
const id = await createUser({ db, now: defaultNow }, null, { username, fullName, password, roles: ["owner", "sysadmin"] });
console.log(`Created owner account ${username} (${id})`);
