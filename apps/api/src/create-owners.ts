// One-time setup of the three owner logins (one personal login per owner, no shared or role-only accounts).
//
//   npm run create-owners -w @cipl/api
//
// It asks, one owner at a time, for the username (Enter keeps the suggestion) and a password that only that owner types:
// hidden while typing, typed twice, at least 10 characters. Nothing is stored except the password's hash.
// For scripted setup you can instead set CIPL_OWNER<n>_USERNAME / _FULLNAME / _PASSWORD (n = 1..3) in the environment.
// Refuses to run if any user already exists, and creates nothing unless all three are valid.
import { mkdirSync } from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { MIN_PASSWORD_LENGTH, createUser } from "./auth.js";
import { defaultNow } from "./core.js";
import { openDb } from "./db.js";

const NAMES: [string, string][] = [["vigneshwar", "Vigneshwar"], ["lakshman", "Lakshman"], ["elavarasan", "Elavarasan"]];

const dbPath = process.env.DB_PATH ?? path.resolve("data", "cipl.db");
mkdirSync(path.dirname(dbPath), { recursive: true });
const db = openDb(dbPath);
if ((db.prepare("SELECT COUNT(*) c FROM user").get() as { c: number }).c > 0) {
  console.error("Users already exist; setup refused. Add or change users from the system instead.");
  process.exit(1);
}

const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
let muted = false;
// hide what is typed for password prompts
const out = rl as unknown as { _writeToOutput: (s: string) => void };
const write = out._writeToOutput.bind(rl);
out._writeToOutput = (s: string) => { if (!muted) write(s); else if (s.includes("\n") || s.includes("\r")) write("\n"); };
const ask = (q: string, hidden = false) => new Promise<string>((res) => { process.stdout.write(q); muted = hidden; rl.question("", (a) => { muted = false; res(a); }); });

const owners: { username: string; fullName: string; password: string }[] = [];
for (const [i, [suggest, fullName]] of NAMES.entries()) {
  const n = i + 1;
  const envU = process.env[`CIPL_OWNER${n}_USERNAME`], envP = process.env[`CIPL_OWNER${n}_PASSWORD`];
  if (envU && envP) { owners.push({ username: envU, fullName: process.env[`CIPL_OWNER${n}_FULLNAME`] ?? fullName, password: envP }); continue; }
  console.log(`\nOwner ${n}: ${fullName}. Only ${fullName} should type here.`);
  const u = (await ask(`  Username [${suggest}]: `)).trim() || suggest;
  let pw = "";
  for (;;) {
    pw = await ask(`  Choose a password (at least ${MIN_PASSWORD_LENGTH} characters, hidden): `, true);
    if (pw.length < MIN_PASSWORD_LENGTH) { console.log(`  Too short: use at least ${MIN_PASSWORD_LENGTH} characters.`); continue; }
    if (pw === (await ask("  Type it again: ", true))) break;
    console.log("  The two passwords did not match. Try again.");
  }
  owners.push({ username: u, fullName, password: pw });
}
rl.close();

if (new Set(owners.map((o) => o.username.toLowerCase())).size !== 3) {
  console.error("The three owners need three different usernames. Nothing was created; run it again.");
  process.exit(1);
}
const ctx = { db, now: defaultNow };
for (const o of owners) {
  const id = await createUser(ctx, null, { username: o.username, fullName: o.fullName, password: o.password, roles: ["owner"] });
  console.log(`Created owner login ${o.username} (${o.fullName}) ${id}`);
}
console.log("\nDone. Each owner signs in with their own username and password. Start the app with: npm run dev -w @cipl/api");
