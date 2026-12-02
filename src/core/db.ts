export const TASK_COLUMNS =
  "id, household_id, title, description, assignee_id, due_at, priority, recurrence, status, completed_by, completed_at, created_at";

export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS households (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'USD',
  timezone TEXT NOT NULL DEFAULT 'UTC',
  week_start TEXT NOT NULL DEFAULT 'monday',
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS memberships (
  household_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member',
  joined_at TEXT NOT NULL DEFAULT (datetime('now')),
  active INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (household_id, user_id),
  FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS invitations (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL,
  email TEXT,
  role TEXT NOT NULL DEFAULT 'member',
  invited_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL,
  accepted_by TEXT,
  accepted_at TEXT,
  FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE CASCADE
);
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
  recurrence TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  household_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  action TEXT NOT NULL,
  target TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE CASCADE
);
`;

export interface DbStatement {
  bind(...params: any[]): DbStatement;
  all(): Promise<{ results: any[] }>;
  first(): Promise<any | null>;
  run(): Promise<{ meta: { last_row_id: number } }>;
}

export interface Db {
  prepare(sql: string): DbStatement;
}

export async function ensureSchema(db: Db): Promise<void> {
  const statements = SCHEMA_SQL.split(";")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  for (const stmt of statements) {
    await db.prepare(stmt).run();
  }
  // Migrations for existing databases: add columns introduced after v1.
  const migrations = ["ALTER TABLE tasks ADD COLUMN recurrence TEXT"];
  for (const m of migrations) {
    try {
      await db.prepare(m).run();
    } catch {
      // Column already exists; ignore.
    }
  }
}

export async function ensureDefaultHousehold(db: Db, userId: string): Promise<string> {
  const existing = await db
    .prepare("SELECT household_id FROM memberships WHERE user_id = ? AND active = 1 LIMIT 1")
    .bind(userId)
    .first();
  if (existing) return (existing as any).household_id as string;
  const id = `personal-${userId}`;
  await db
    .prepare("INSERT INTO households (id, name, created_by) VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING")
    .bind(id, "My Household", userId)
    .run();
  await db
    .prepare("INSERT INTO memberships (household_id, user_id, role) VALUES (?, ?, ?) ON CONFLICT(household_id, user_id) DO NOTHING")
    .bind(id, userId, "owner")
    .run();
  return id;
}