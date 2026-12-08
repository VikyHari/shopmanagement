// One-time setup of the three owner logins (one personal login per owner, no shared or role-only accounts).
//
//   $env:CIPL_OWNER1_USERNAME="..."; $env:CIPL_OWNER1_FULLNAME="..."; $env:CIPL_OWNER1_PASSWORD="..."
//   (same for CIPL_OWNER2_* and CIPL_OWNER3_*)
//   npx tsx src/create-owners.ts
//
// Each owner chooses their own password, so nobody else knows it. Passwords are read from the environment, never from
// the command line. Refuses to run if any user already exists, and creates nothing unless all three are valid.
import { mkdirSync } from "node:fs";
import path from "node:path";
import { createUser } from "./auth.js";
import { defaultNow } from "./core.js";
import { openDb } from "./db.js";

const dbPath = process.env.DB_PATH ?? path.resolve("data", "cipl.db");
mkdirSync(path.dirname(dbPath), { recursive: true });
const db = openDb(dbPath);
if ((db.prepare("SELECT COUNT(*) c FROM user").get() as { c: number }).c > 0) {
  console.error("Users already exist; setup refused. Add or change users from the system instead.");
  process.exit(1);
}
const owners = [1, 2, 3].map((n) => ({
  username: process.env[`CIPL_OWNER${n}_USERNAME`], fullName: process.env[`CIPL_OWNER${n}_FULLNAME`], password: process.env[`CIPL_OWNER${n}_PASSWORD`],
}));
const missing = owners.flatMap((o, i) => (o.username && o.fullName && o.password ? [] : [i + 1]));
if (missing.length > 0) {
  console.error(`Missing CIPL_OWNER<n>_USERNAME / _FULLNAME / _PASSWORD for owner(s): ${missing.join(", ")}`);
  process.exit(1);
}
if (new Set(owners.map((o) => o.username!.toLowerCase())).size !== 3) {
  console.error("The three owners need three different usernames.");
  process.exit(1);
}
const ctx = { db, now: defaultNow };
for (const o of owners) {
  const id = await createUser(ctx, null, { username: o.username!, fullName: o.fullName!, password: o.password!, roles: ["owner"] });
  console.log(`Created owner login ${o.username} (${o.fullName}) ${id}`);
}
