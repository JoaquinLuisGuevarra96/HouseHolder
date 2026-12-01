import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

const dbPath = process.env.DB_PATH ?? "./data/householder.db";
if (dbPath !== ":memory:") {
  mkdirSync(dirname(dbPath), { recursive: true });
}
export const db = new Database(dbPath, { create: true });

db.run(`PRAGMA foreign_keys = ON;`);

db.run(`
CREATE TABLE IF NOT EXISTS households (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'USD',
  timezone TEXT NOT NULL DEFAULT 'UTC',
  week_start TEXT NOT NULL DEFAULT 'monday',
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);

db.run(`
CREATE TABLE IF NOT EXISTS memberships (
  household_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member',
  joined_at TEXT NOT NULL DEFAULT (datetime('now')),
  active INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (household_id, user_id),
  FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE CASCADE
);
`);

db.run(`
CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  household_id TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT,
  assignee_id TEXT,
  due_at TEXT,
  priority TEXT NOT NULL DEFAULT 'medium',
  status TEXT NOT NULL DEFAULT 'open',
  completed_by TEXT,
  completed_at TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE CASCADE
);
`);

// Dev seed (idempotent)
const seedHousehold = db
  .query("SELECT id FROM households WHERE id = ?")
  .get("dev-household") as { id: string } | null;
if (!seedHousehold) {
  db.run(
    "INSERT INTO households (id, name, currency, timezone, created_by) VALUES (?, ?, ?, ?, ?)",
    ["dev-household", "Dev Household", "USD", "UTC", "dev-user"],
  );
  db.run(
    "INSERT INTO memberships (household_id, user_id, role) VALUES (?, ?, ?)",
    ["dev-household", "dev-user", "owner"],
  );
}

export const DEV_USER = { id: "dev-user", email: "dev@example.com", name: "Dev User" };
export const DEV_HOUSEHOLD_ID = "dev-household";