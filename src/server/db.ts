import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

import { ensureSchema as coreEnsureSchema } from "../core/db";
import type { Db, DbStatement } from "../core/db";

// Adapter: expose a bun:sqlite Database through the shared Db interface.
function wrapStatement(raw: any): DbStatement {
  // Bun's Statement has no .bind(); keep the params here and pass them to the
  // terminal methods instead.
  let params: any[] = [];
  const self: DbStatement = {
    bind(...next: any[]) {
      params = next;
      return self;
    },
    async all() {
      return { results: raw.all(...params) };
    },
    async first() {
      return raw.get(...params) ?? null;
    },
    async run() {
      const info = raw.run(...params);
      return { meta: { last_row_id: info.lastInsertRowid } };
    },
  };
  return self;
}

export function createBunDb(path: string): { db: Database; wrappedDb: Db } {
  if (path !== ":memory:") {
    mkdirSync(dirname(path), { recursive: true });
  }
  const db = new Database(path, { create: true });
  db.run(`PRAGMA foreign_keys = ON;`);
  const wrappedDb: Db = {
    prepare(sql: string) {
      return wrapStatement(db.prepare(sql));
    },
    async batch(queries) {
      const out: { results: any[] }[] = [];
      for (const q of queries) {
        const stmt = db.prepare(q.sql);
        const params = q.params || [];
        out.push({ results: stmt.all(...params) });
      }
      return out;
    },
  };
  return { db, wrappedDb };
}

const connection = createBunDb(process.env.DB_PATH ?? "./data/householder.db");
export const db = connection.db;
export const wrappedDb = connection.wrappedDb;

// Schema init (sync at module load).
await coreEnsureSchema(wrappedDb);

export function ensureDefaultHousehold(userId: string): string {
  const existing = db
    .query("SELECT household_id FROM memberships WHERE user_id = ? AND active = 1 LIMIT 1")
    .get(userId) as { household_id: string } | null;
  if (existing) return existing.household_id;
  const id = `personal-${userId}`;
  db.run("INSERT INTO households (id, name, created_by) VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING", [id, "My Household", userId]);
  db.run("INSERT INTO memberships (household_id, user_id, role) VALUES (?, ?, ?) ON CONFLICT(household_id, user_id) DO NOTHING", [id, userId, "owner"]);
  return id;
}
