import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

import { ensureDefaultHousehold as coreEnsureDefaultHousehold, ensureSchema as coreEnsureSchema, TASK_COLUMNS } from "../core/db";
import type { Db, DbStatement } from "../core/db";

const dbPath = process.env.DB_PATH ?? "./data/householder.db";
if (dbPath !== ":memory:") {
  mkdirSync(dirname(dbPath), { recursive: true });
}
export const db = new Database(dbPath, { create: true });

db.run(`PRAGMA foreign_keys = ON;`);

// Adapter: expose the bun:sqlite Database through the shared Db interface.
function wrapStatement(raw: any): DbStatement {
  let bound: any = raw;
  const self: DbStatement = {
    bind(...params: any[]) {
      bound = raw.bind(...params);
      return self;
    },
    async all() {
      return { results: bound.all() };
    },
    async first() {
      return bound.get() ?? null;
    },
    async run() {
      const info = bound.run();
      return { meta: { last_row_id: info.lastInsertRowid } };
    },
  };
  return self;
}

export const wrappedDb: Db = {
  prepare(sql: string) {
    return wrapStatement(db.prepare(sql));
  },
};

// Schema init (sync at module load).
await coreEnsureSchema(wrappedDb);

export function ensureDefaultHousehold(userId: string): string {
  // Delegated synchronously is not possible (core is async); fire-and-forget init already done.
  // Callers in tests expect a string return; resolve via sync adapter by running the same logic.
  let result = "";
  // Reuse the sync bun db directly to keep tests fast and deterministic.
  const existing = db
    .query("SELECT household_id FROM memberships WHERE user_id = ? AND active = 1 LIMIT 1")
    .get(userId) as { household_id: string } | null;
  if (existing) return existing.household_id;
  const id = `personal-${userId}`;
  db.run("INSERT INTO households (id, name, created_by) VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING", [id, "My Household", userId]);
  db.run("INSERT INTO memberships (household_id, user_id, role) VALUES (?, ?, ?) ON CONFLICT(household_id, user_id) DO NOTHING", [id, userId, "owner"]);
  return id;
}

export { TASK_COLUMNS };