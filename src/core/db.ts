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
  email TEXT,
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
CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  household_id TEXT NOT NULL,
  name TEXT NOT NULL,
  is_default INTEGER NOT NULL DEFAULT 0,
  UNIQUE (household_id, name),
  FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  household_id TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'USD',
  category_id INTEGER,
  date TEXT NOT NULL,
  payer_id TEXT NOT NULL,
  split_method TEXT NOT NULL DEFAULT 'equal',
  notes TEXT,
  voided INTEGER NOT NULL DEFAULT 0,
  recurrence TEXT,
  remind_at TEXT,
  reminded INTEGER NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE CASCADE,
  FOREIGN KEY (category_id) REFERENCES categories(id)
);
CREATE TABLE IF NOT EXISTS expense_splits (
  expense_id INTEGER NOT NULL,
  user_id TEXT NOT NULL,
  share_value REAL NOT NULL DEFAULT 0,
  amount_cents INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (expense_id, user_id),
  FOREIGN KEY (expense_id) REFERENCES expenses(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS budget_limits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  household_id TEXT NOT NULL,
  category_id INTEGER NOT NULL,
  month TEXT NOT NULL,
  limit_cents INTEGER NOT NULL,
  UNIQUE (household_id, category_id, month),
  FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE CASCADE,
  FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS settlements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  household_id TEXT NOT NULL,
  from_user_id TEXT NOT NULL,
  to_user_id TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  date TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS inventory_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  household_id TEXT NOT NULL,
  name TEXT NOT NULL,
  quantity REAL NOT NULL DEFAULT 0,
  unit TEXT NOT NULL DEFAULT '',
  location TEXT,
  expiry TEXT,
  low_stock_threshold REAL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS shopping_list_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  household_id TEXT NOT NULL,
  name TEXT NOT NULL,
  quantity REAL,
  unit TEXT,
  checked INTEGER NOT NULL DEFAULT 0,
  source_item_id INTEGER,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  checked_at TEXT,
  checked_by TEXT,
  FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE CASCADE,
  FOREIGN KEY (source_item_id) REFERENCES inventory_items(id) ON DELETE SET NULL
);
CREATE TABLE IF NOT EXISTS calendar_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  household_id TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT,
  start_at TEXT NOT NULL,
  end_at TEXT,
  all_day INTEGER NOT NULL DEFAULT 0,
  recurrence TEXT,
  remind_at TEXT,
  reminded INTEGER NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  household_id TEXT,
  type TEXT NOT NULL,
  payload_json TEXT,
  read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS receipts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  household_id TEXT NOT NULL,
  expense_id INTEGER NOT NULL,
  r2_key TEXT NOT NULL,
  filename TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  uploaded_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE CASCADE,
  FOREIGN KEY (expense_id) REFERENCES expenses(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS maintenance_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  household_id TEXT NOT NULL,
  item TEXT NOT NULL,
  performed_at TEXT NOT NULL,
  cost_cents INTEGER,
  notes TEXT,
  provider_id INTEGER,
  next_due_at TEXT,
  completed_at TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE CASCADE,
  FOREIGN KEY (provider_id) REFERENCES service_providers(id) ON DELETE SET NULL
);
CREATE TABLE IF NOT EXISTS service_providers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  household_id TEXT NOT NULL,
  name TEXT NOT NULL,
  contact TEXT,
  notes TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (household_id, name),
  FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS maintenance_attachments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  household_id TEXT NOT NULL,
  entry_id INTEGER NOT NULL,
  r2_key TEXT NOT NULL,
  filename TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  uploaded_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE CASCADE,
  FOREIGN KEY (entry_id) REFERENCES maintenance_entries(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS notification_preferences (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  household_id TEXT,
  type TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT 'email',
  enabled INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (user_id, type, channel),
  FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE CASCADE
);
-- Indexes for V2 query performance (NFR-003): every list/filter path scopes by household_id.
CREATE INDEX IF NOT EXISTS idx_memberships_user ON memberships(user_id);
CREATE INDEX IF NOT EXISTS idx_invitations_household ON invitations(household_id);
CREATE INDEX IF NOT EXISTS idx_tasks_household ON tasks(household_id);
CREATE INDEX IF NOT EXISTS idx_audit_household_created ON audit_log(household_id, created_at);
CREATE INDEX IF NOT EXISTS idx_categories_household ON categories(household_id);
CREATE INDEX IF NOT EXISTS idx_expenses_household_voided_date ON expenses(household_id, voided, date DESC);
CREATE INDEX IF NOT EXISTS idx_budget_limits_household_month ON budget_limits(household_id, month);
CREATE INDEX IF NOT EXISTS idx_settlements_household ON settlements(household_id);
CREATE INDEX IF NOT EXISTS idx_inventory_household ON inventory_items(household_id);
CREATE INDEX IF NOT EXISTS idx_shopping_household ON shopping_list_items(household_id);
CREATE INDEX IF NOT EXISTS idx_calendar_household_start ON calendar_events(household_id, start_at);
CREATE INDEX IF NOT EXISTS idx_notifications_user_read ON notifications(user_id, read);
CREATE INDEX IF NOT EXISTS idx_receipts_household ON receipts(household_id);
CREATE INDEX IF NOT EXISTS idx_receipts_expense ON receipts(expense_id);
CREATE INDEX IF NOT EXISTS idx_maintenance_household ON maintenance_entries(household_id);
CREATE INDEX IF NOT EXISTS idx_maintenance_next_due ON maintenance_entries(household_id, next_due_at);
CREATE INDEX IF NOT EXISTS idx_service_providers_household ON service_providers(household_id);
CREATE INDEX IF NOT EXISTS idx_maintenance_attachments_entry ON maintenance_attachments(entry_id);
CREATE INDEX IF NOT EXISTS idx_maintenance_attachments_household ON maintenance_attachments(household_id);
CREATE INDEX IF NOT EXISTS idx_notification_prefs_user ON notification_preferences(user_id);
`;

export const INVENTORY_COLUMNS = "id, household_id, name, quantity, unit, location, expiry, low_stock_threshold, created_by, created_at, updated_at";
export const SHOPPING_COLUMNS = "id, household_id, name, quantity, unit, checked, source_item_id, created_by, created_at, checked_at, checked_by";
export const CALENDAR_COLUMNS = "id, household_id, title, description, start_at, end_at, all_day, recurrence, remind_at, reminded, created_by, created_at, updated_at";
export const NOTIFICATION_COLUMNS = "id, user_id, household_id, type, payload_json, read, created_at";
export const RECEIPT_COLUMNS = "id, household_id, expense_id, r2_key, filename, content_type, size_bytes, uploaded_by, created_at";
export const MAINTENANCE_COLUMNS = "id, household_id, item, performed_at, cost_cents, notes, provider_id, next_due_at, completed_at, created_by, created_at";
export const SERVICE_PROVIDER_COLUMNS = "id, household_id, name, contact, notes, created_by, created_at";
export const MAINTENANCE_ATTACHMENT_COLUMNS = "id, household_id, entry_id, r2_key, filename, content_type, size_bytes, uploaded_by, created_at";
export const NOTIFICATION_PREFERENCE_COLUMNS = "id, user_id, household_id, type, channel, enabled, created_at, updated_at";

export interface DbStatement {
  bind(...params: any[]): DbStatement;
  all(): Promise<{ results: any[] }>;
  first(): Promise<any | null>;
  run(): Promise<{ meta: { last_row_id: number } }>;
}

export interface Db {
  prepare(sql: string): DbStatement;
  batch?(queries: { sql: string; params?: any[] }[]): Promise<{ results: any[] }[]>;
}

export async function ensureSchema(db: Db): Promise<void> {
  const statements = SCHEMA_SQL.split(";")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  // D1 (and the local shim) can run the whole schema in one batched round trip
  // instead of one statement per network call. This matters most on a cold
  // isolate, where ensureSchema runs before the first response.
  if (typeof db.batch === "function") {
    await db.batch(statements.map((sql) => ({ sql })));
  } else {
    for (const stmt of statements) {
      await db.prepare(stmt).run();
    }
  }
  // Migrations for existing databases: add columns introduced after v1.
  // These stay individual so a duplicate-column error cannot roll back the
  // schema batch above.
  const migrations = [
    "ALTER TABLE tasks ADD COLUMN recurrence TEXT",
    "ALTER TABLE expenses ADD COLUMN recurrence TEXT",
    "ALTER TABLE expenses ADD COLUMN remind_at TEXT",
    "ALTER TABLE expenses ADD COLUMN reminded INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE memberships ADD COLUMN email TEXT",
    "ALTER TABLE maintenance_entries ADD COLUMN completed_at TEXT",
  ];
  for (const m of migrations) {
    try {
      await db.prepare(m).run();
    } catch {
      // Column already exists; ignore.
    }
  }
  // Dedup race hardening (T3-7): unique index on the maintenance-due dedup key.
  try {
    await db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS idx_notifications_maint_dedup ON notifications(user_id, type, json_extract(payload_json, '$.entry_id'), json_extract(payload_json, '$.due')) WHERE type = 'maintenance.due'").run();
  } catch {
    // Duplicates may exist on legacy DBs; ignore so schema init never fails.
  }
}

export async function ensureDefaultHousehold(db: Db, userId: string, email?: string | null): Promise<string> {
  const existing = await db
    .prepare("SELECT household_id FROM memberships WHERE user_id = ? AND active = 1 LIMIT 1")
    .bind(userId)
    .first();
  if (existing) {
    if (email) {
      await db.prepare("UPDATE memberships SET email = COALESCE(?, email) WHERE user_id = ?").bind(email, userId).run();
    }
    return (existing as any).household_id as string;
  }
  const id = `personal-${userId}`;
  await db
    .prepare("INSERT INTO households (id, name, created_by) VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING")
    .bind(id, "My Household", userId)
    .run();
  await db
    .prepare("INSERT INTO memberships (household_id, user_id, role, email) VALUES (?, ?, ?, ?) ON CONFLICT(household_id, user_id) DO NOTHING")
    .bind(id, userId, "owner", email ?? null)
    .run();
  return id;
}