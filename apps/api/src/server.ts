import { mkdirSync } from "node:fs";
import path from "node:path";
import { buildApp } from "./app.js";
import { openDb } from "./db.js";

const dbPath = process.env.DB_PATH ?? path.resolve("data", "cipl.db");
mkdirSync(path.dirname(dbPath), { recursive: true });
const db = openDb(dbPath);
const app = buildApp(db, { production: process.env.NODE_ENV === "production" });
const port = Number(process.env.PORT ?? 3000);
await app.listen({ port, host: process.env.HOST ?? "127.0.0.1" });
console.log(`CIPL API listening on :${port}`);
