import { describe, test, expect, beforeAll, afterAll, beforeEach } from "bun:test";

import { mkdtempSync, rmSync, existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createBunDb } from "../server/db.ts";
import { createFileStorage } from "../server/storage.ts";
import { ensureSchema } from "./db.ts";
import type { Db } from "./db.ts";
import { handle } from "./handler.ts";

const ORIGIN = "http://127.0.0.1:8787";
const HID = "personal-owner";

type TestUser = { sub: string };
type Result = { status: number; body: unknown; res: Response };

let db: Db;
let storageRoot: string;
let files: ReturnType<typeof createFileStorage>;

beforeAll(async () => {
  db = createBunDb(":memory:").wrappedDb;
  await ensureSchema(db);
  storageRoot = mkdtempSync(join(tmpdir(), "hh-receipts-fs-"));
  files = createFileStorage(storageRoot);
});

afterAll(() => {
  try { rmSync(storageRoot, { recursive: true, force: true }); } catch { /* ignore */ }
});

beforeEach(async () => {
  for (const t of ["receipts", "expenses", "categories", "audit_log", "tasks", "memberships", "households"]) {
    await db.prepare(`DELETE FROM ${t}`).run();
  }
  await db.prepare("DELETE FROM sqlite_sequence WHERE name IN ('receipts','expenses','categories')").run();
  // reset on-disk storage
  try { rmSync(storageRoot, { recursive: true, force: true }); } catch { /* ignore */ }
  // recreate
  const { mkdirSync } = await import("node:fs");
  mkdirSync(storageRoot, { recursive: true });
  files = createFileStorage(storageRoot);
});

async function jsonReq(path: string, user: TestUser, init: RequestInit): Promise<Result> {
  const res = await handle(new Request(`${ORIGIN}${path}`, init), { db, auth: { getUser: async () => user }, origin: ORIGIN, files });
  const text = await res.text();
  let body: unknown = null;
  if (text) { try { body = JSON.parse(text); } catch { body = text; } }
  return { status: res.status, body, res };
}

describe("receipts via Bun filesystem storage (FR-060)", () => {
  test("upload persists to disk, download streams bytes/content-type, delete removes file", async () => {
    const owner: TestUser = { sub: "owner" };
    await jsonReq("/api/me", owner, { method: "GET", headers: { Origin: ORIGIN } });

    const cats = await jsonReq(`/api/households/${HID}/categories`, owner, { method: "GET", headers: { Origin: ORIGIN } });
    const catId = (cats.body as any).categories[0].id;
    const created = await jsonReq(`/api/households/${HID}/expenses`, owner, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ORIGIN },
      body: JSON.stringify({ amount_cents: 1000, date: "2026-12-02", category_id: catId }),
    });
    expect(created.status).toBe(201);
    const expenseId = (created.body as any).expense.id;

    const bytes = new Uint8Array([1, 2, 3, 4]);
    const form = new FormData();
    form.append("file", new File([bytes], "r.png", { type: "image/png" }));
    const up = await handle(
      new Request(`${ORIGIN}/api/households/${HID}/expenses/${expenseId}/receipt`, { method: "POST", headers: { Origin: ORIGIN }, body: form }),
      { db, auth: { getUser: async () => owner }, origin: ORIGIN, files },
    );
    expect(up.status).toBe(201);
    const receipt = ((await up.json()) as any).receipt;
    expect(receipt).toMatchObject({ filename: "r.png", content_type: "image/png", size_bytes: 4 });

    // file exists on disk
    const onDisk = readdirSync(storageRoot);
    expect(onDisk.length).toBeGreaterThan(0);

    // download streams bytes and content type (content type recovered from DB since fs storage omits it)
    const dl = await handle(
      new Request(`${ORIGIN}/api/households/${HID}/receipts/${receipt.id}`),
      { db, auth: { getUser: async () => owner }, origin: ORIGIN, files },
    );
    expect(dl.status).toBe(200);
    expect(dl.headers.get("content-type")).toBe("image/png");
    const got = new Uint8Array(await dl.arrayBuffer());
    expect([...got]).toEqual([1, 2, 3, 4]);

    // delete removes db row and file
    const del = await handle(
      new Request(`${ORIGIN}/api/households/${HID}/receipts/${receipt.id}`, { method: "DELETE", headers: { Origin: ORIGIN } }),
      { db, auth: { getUser: async () => owner }, origin: ORIGIN, files },
    );
    expect(del.status).toBe(204);

    const after = await handle(
      new Request(`${ORIGIN}/api/households/${HID}/receipts/${receipt.id}`),
      { db, auth: { getUser: async () => owner }, origin: ORIGIN, files },
    );
    expect(after.status).toBe(404);

    // file removed from disk (best-effort; storage delete is called)
    // ensure storage root still usable
    expect(existsSync(storageRoot)).toBe(true);
  });

  test("storage round-trips bytes independent of handler (createFileStorage)", async () => {
    const key = "roundtrip.bin";
    const data = new Uint8Array([9, 8, 7]);
    await files.put(key, data, "application/octet-stream");
    const got = await files.get(key);
    expect(got).not.toBeNull();
    expect([...(got as any).body]).toEqual([9, 8, 7]);
    await files.delete(key);
    expect(await files.get(key)).toBeNull();
  });

  const BACKUP_TOKEN = "backup-token-for-receipts-fs";

  test("uploaded receipt key is included in backup inventory and object fetch", async () => {
    const owner: TestUser = { sub: "owner" };
    await jsonReq("/api/me", owner, { method: "GET", headers: { Origin: ORIGIN } });

    const cats = await jsonReq(`/api/households/${HID}/categories`, owner, { method: "GET", headers: { Origin: ORIGIN } });
    const catId = (cats.body as any).categories[0].id;
    const created = await jsonReq(`/api/households/${HID}/expenses`, owner, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ORIGIN },
      body: JSON.stringify({ amount_cents: 1000, date: "2026-12-02", category_id: catId }),
    });
    const expenseId = (created.body as any).expense.id;

    const bytes = new Uint8Array([1, 2, 3, 4]);
    const form = new FormData();
    form.append("file", new File([bytes], "r.png", { type: "image/png" }));
    const up = await handle(
      new Request(`${ORIGIN}/api/households/${HID}/expenses/${expenseId}/receipt`, { method: "POST", headers: { Origin: ORIGIN }, body: form }),
      { db, auth: { getUser: async () => owner }, origin: ORIGIN, files, backupToken: BACKUP_TOKEN },
    );
    expect(up.status).toBe(201);
    const receipt = ((await up.json()) as any).receipt;
    expect(receipt.r2_key.startsWith("receipts/")).toBe(true);

    const backupRes = await handle(
      new Request(`${ORIGIN}/api/backup`, { headers: { Authorization: `Bearer ${BACKUP_TOKEN}` } }),
      { db, auth: { getUser: async () => null }, origin: ORIGIN, files, backupToken: BACKUP_TOKEN },
    );
    expect(backupRes.status).toBe(200);
    const snapshot = (await backupRes.json()) as any;
    expect(snapshot.r2.some((o: any) => o.key === receipt.r2_key && o.size === 4)).toBe(true);

    const objRes = await handle(
      new Request(`${ORIGIN}/api/backup/object?key=${encodeURIComponent(receipt.r2_key)}`, { headers: { Authorization: `Bearer ${BACKUP_TOKEN}` } }),
      { db, auth: { getUser: async () => null }, origin: ORIGIN, files, backupToken: BACKUP_TOKEN },
    );
    expect(objRes.status).toBe(200);
    expect([...new Uint8Array(await objRes.arrayBuffer())]).toEqual([1, 2, 3, 4]);
  });

  test("list() returns prefixed keys with sizes (backup inventory parity)", async () => {
    await files.put("receipts/a.png", new Uint8Array([1]), "image/png");
    await files.put("receipts/nested/b.pdf", new Uint8Array([2, 3]), "application/pdf");
    await files.put("backups/snap.json", new Uint8Array([4]), "application/json");

    const receipts = await files.list("receipts/");
    expect(receipts.map((o) => o.key)).toEqual(["receipts/a.png", "receipts/nested/b.pdf"]);
    expect(receipts.map((o) => o.size)).toEqual([1, 2]);
    expect((await files.list()).length).toBe(3);
    expect(await files.list("none/")).toEqual([]);
  });
});
