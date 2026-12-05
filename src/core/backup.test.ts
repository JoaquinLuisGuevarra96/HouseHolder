import { describe, test, expect, beforeAll, beforeEach } from "bun:test";

import { createBunDb } from "../server/db.ts";
import { ensureSchema, ensureDefaultHousehold } from "./db.ts";
import type { Db } from "./db.ts";
import { handle, BACKUP_TABLES } from "./handler.ts";
import type { FileStorage, StoredObject } from "./handler.ts";

const ORIGIN = "http://127.0.0.1:8787";
const TOKEN = "backup-token-for-tests-0123456789";
type Entry = { body: Uint8Array; contentType?: string; uploaded: string };

function memoryStorage(): { storage: FileStorage; entries: Map<string, Entry> } {
  const entries = new Map<string, Entry>();
  const storage: FileStorage = {
    async put(key, data, contentType) {
      entries.set(key, { body: data, contentType, uploaded: new Date().toISOString() });
    },
    async get(key) {
      const entry = entries.get(key);
      return entry ? { body: entry.body, contentType: entry.contentType } : null;
    },
    async delete(key) {
      entries.delete(key);
    },
    async list(prefix = ""): Promise<StoredObject[]> {
      return [...entries.entries()]
        .filter(([key]) => key.startsWith(prefix))
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, entry]) => ({ key, size: entry.body.byteLength, uploaded: entry.uploaded, contentType: entry.contentType }));
    },
  };
  return { storage, entries };
}

let db: Db;
let files: FileStorage;
let entries: Map<string, Entry>;

beforeAll(async () => {
  db = createBunDb(":memory:").wrappedDb;
  await ensureSchema(db);
  ({ storage: files, entries } = memoryStorage());
});

beforeEach(async () => {
  for (const table of [...BACKUP_TABLES].reverse()) await db.prepare(`DELETE FROM ${table}`).run();
  await db
    .prepare(
      "DELETE FROM sqlite_sequence WHERE name IN ('tasks','audit_log','categories','expenses','budget_limits','settlements','inventory_items','shopping_list_items','calendar_events','notifications','receipts')",
    )
    .run();
  entries.clear();
});

type CtxOptions = { backupToken?: string; db?: Db };

async function get(path: string, options: CtxOptions = {}, headers: Record<string, string> = {}) {
  return handle(new Request(`${ORIGIN}${path}`, { headers }), {
    db: options.db ?? db,
    auth: { getUser: async () => null },
    origin: ORIGIN,
    files,
    ...(options.backupToken === undefined ? {} : { backupToken: options.backupToken }),
  });
}

const bearer = (token = TOKEN) => ({ Authorization: `Bearer ${token}` });

describe("GET /api/backup (NFR-008)", () => {
  test("fails closed when no backup token is configured", async () => {
    const res = await get("/api/backup", {}, bearer());
    expect(res.status).toBe(503);
    expect(((await res.json()) as any).error.code).toBe("backup_disabled");
    expect(entries.size).toBe(0);
  });

  test("rejects a missing or wrong token without leaking the snapshot", async () => {
    const noHeader = await get("/api/backup", { backupToken: TOKEN });
    expect(noHeader.status).toBe(401);
    expect(noHeader.headers.get("www-authenticate")).toBe("Bearer");

    const wrong = await get("/api/backup", { backupToken: TOKEN }, bearer("nope"));
    expect(wrong.status).toBe(401);
    expect(entries.size).toBe(0);
  });

  test("returns every table, an R2 inventory and a stored snapshot", async () => {
    const owner = "backup-owner";
    await ensureDefaultHousehold(db, owner);
    await db.prepare("INSERT INTO tasks (household_id, title, created_by) VALUES (?, ?, ?)").bind(`personal-${owner}`, "Water plants", owner).run();
    await files.put("receipts/receipt-1.png", new Uint8Array([1, 2, 3]), "image/png");
    await files.put("backups/2026-11-01T030000Z.json", new Uint8Array([1]), "application/json");

    const res = await get("/api/backup", { backupToken: TOKEN }, bearer());
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/json");
    expect(res.headers.get("cache-control")).toBe("no-store");

    const body = await res.text();
    const snapshot = JSON.parse(body) as any;
    expect(Object.keys(snapshot.tables).sort()).toEqual([...BACKUP_TABLES].sort());
    expect(snapshot.meta.counts).toMatchObject({ households: 1, memberships: 1, tasks: 1, receipts: 0 });
    expect(snapshot.tables.tasks[0].title).toBe("Water plants");
    expect(snapshot.r2).toEqual([
      expect.objectContaining({ key: "receipts/receipt-1.png", size: 3, contentType: "image/png" }),
    ]);

    const stored = [...entries.keys()].filter((key) => key.startsWith("backups/"));
    expect(stored.length).toBe(2);
    const fresh = stored.find((key) => key !== "backups/2026-11-01T030000Z.json") as string;
    expect(fresh).toMatch(/^backups\/\d{4}-\d{2}-\d{2}T\d{6}Z\.json$/);
    expect(new TextDecoder().decode((entries.get(fresh) as Entry).body)).toBe(body);
  });

  test("includes legacy (pre-prefix) receipt keys in inventory and object fetch", async () => {
    const legacyKey = "legacy-uuid-key";
    const hid = "personal-legacy";
    await db.prepare("INSERT INTO households (id, name, created_by) VALUES (?, ?, ?)").bind(hid, "Legacy", "legacy-user").run();
    await db.prepare("INSERT INTO memberships (household_id, user_id, role, active) VALUES (?, ?, ?, 1)").bind(hid, "legacy-user", "owner").run();
    await db.prepare("INSERT INTO categories (household_id, name, is_default) VALUES (?, ?, 1)").bind(hid, "Food").run();
    const cat = (await db.prepare("SELECT id FROM categories WHERE household_id = ?").bind(hid).first()) as any;
    await db.prepare(
      "INSERT INTO expenses (household_id, amount_cents, category_id, date, payer_id, split_method, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ).bind(hid, 100, cat.id, "2026-12-02", "legacy-user", "equal", "legacy-user").run();
    const exp = (await db.prepare("SELECT id FROM expenses WHERE household_id = ?").bind(hid).first()) as any;
    await files.put(legacyKey, new Uint8Array([9, 9]), "image/png");
    await db.prepare(
      "INSERT INTO receipts (household_id, expense_id, r2_key, filename, content_type, size_bytes, uploaded_by) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ).bind(hid, exp.id, legacyKey, "legacy.png", "image/png", 2, "legacy-user").run();

    const res = await get("/api/backup", { backupToken: TOKEN }, bearer());
    expect(res.status).toBe(200);
    const snapshot = (await res.json()) as any;
    expect(snapshot.r2.some((o: any) => o.key === legacyKey && o.size === 2)).toBe(true);

    const obj = await get(`/api/backup/object?key=${encodeURIComponent(legacyKey)}`, { backupToken: TOKEN }, bearer());
    expect(obj.status).toBe(200);
    expect([...new Uint8Array(await obj.arrayBuffer())]).toEqual([9, 9]);
  });

  test("prunes stored snapshots to the newest seven", async () => {
    for (const day of ["01", "02", "03", "04", "05", "06", "07", "08"]) {
      await files.put(`backups/2026-11-${day}T030000Z.json`, new Uint8Array([1]), "application/json");
    }

    const res = await get("/api/backup", { backupToken: TOKEN }, bearer());
    expect(res.status).toBe(200);

    const stored = [...entries.keys()].filter((key) => key.startsWith("backups/")).sort();
    expect(stored.length).toBe(7);
    expect(stored).not.toContain("backups/2026-11-01T030000Z.json");
    expect(stored).not.toContain("backups/2026-11-02T030000Z.json");
    expect(stored.some((key) => /^backups\/\d{4}-12-\d{2}T\d{6}Z\.json$/.test(key))).toBe(true);
  });
});

describe("GET /api/backup/object (NFR-008)", () => {
  test("streams a receipt object and refuses non-receipt keys", async () => {
    await files.put("receipts/receipt-1.png", new Uint8Array([7, 8, 9]), "image/png");
    await files.put("backups/2026-11-01T030000Z.json", new Uint8Array([1]), "application/json");
    await files.put("receipts-evil/secret.txt", new Uint8Array([2]), "text/plain");

    const ok = await get("/api/backup/object?key=receipts%2Freceipt-1.png", { backupToken: TOKEN }, bearer());
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-type")).toBe("image/png");
    expect([...new Uint8Array(await ok.arrayBuffer())]).toEqual([7, 8, 9]);

    const backupKey = await get("/api/backup/object?key=backups%2F2026-11-01T030000Z.json", { backupToken: TOKEN }, bearer());
    expect(backupKey.status).toBe(400);

    const wrongPrefix = await get("/api/backup/object?key=receipts-evil%2Fsecret.txt", { backupToken: TOKEN }, bearer());
    expect(wrongPrefix.status).toBe(400);

    const traversal = await get("/api/backup/object?key=receipts%2F..%2Fbackups%2Fx.json", { backupToken: TOKEN }, bearer());
    expect(traversal.status).toBe(400);

    const missing = await get("/api/backup/object?key=receipts%2Fmissing.png", { backupToken: TOKEN }, bearer());
    expect(missing.status).toBe(404);

    const unauthenticated = await get("/api/backup/object?key=receipts%2Freceipt-1.png", { backupToken: TOKEN });
    expect(unauthenticated.status).toBe(401);
  });
});

describe("GET /api/health (NFR-004)", () => {
  test("is a no-store probe that reports database failure as 503", async () => {
    const ok = await get("/api/health");
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toBe("no-store");
    expect(await ok.json()).toEqual({ ok: true });

    const broken: Db = {
      prepare() {
        throw new Error("d1 unavailable");
      },
    };
    const down = await get("/api/health", { db: broken });
    expect(down.status).toBe(503);
    expect(await down.json()).toEqual({ ok: false, db: "unavailable" });
  });
});
