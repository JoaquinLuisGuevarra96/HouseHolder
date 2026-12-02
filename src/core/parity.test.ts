import { describe, test, expect, beforeAll, afterAll, beforeEach } from "bun:test";
import { getPlatformProxy } from "wrangler";

import { createBunDb } from "../server/db.ts";
import { ensureSchema } from "./db.ts";
import type { Db } from "./db.ts";
import { handle } from "./handler.ts";

const ORIGIN = "http://127.0.0.1:8787";
const HID = "personal-owner";
const TABLES = ["invitations", "tasks", "memberships", "households"];

type TestUser = { sub: string; email?: string };
type Result = { status: number; body: unknown };

const owner: TestUser = { sub: "owner", email: "owner@example.com" };
const member: TestUser = { sub: "member", email: "b@example.com" };
const guest: TestUser = { sub: "guest" };

let bunDb: Db;
let d1Db: Db;
let proxy: any;

beforeAll(async () => {
  bunDb = createBunDb(":memory:").wrappedDb;
  proxy = await getPlatformProxy({ configPath: "./wrangler.toml", persist: false, envFiles: [] });
  d1Db = proxy.env.DB as Db;
  await ensureSchema(bunDb);
  await ensureSchema(d1Db);
}, 60000);

afterAll(async () => {
  await proxy?.dispose();
});

async function reset(db: Db): Promise<void> {
  for (const table of TABLES) {
    await db.prepare(`DELETE FROM ${table}`).run();
  }
  await db.prepare("DELETE FROM sqlite_sequence WHERE name = 'tasks'").run();
}

beforeEach(async () => {
  await reset(bunDb);
  await reset(d1Db);
});

function jsonInit(method: string, body: unknown): RequestInit {
  return {
    method,
    headers: { "Content-Type": "application/json", Origin: ORIGIN },
    body: JSON.stringify(body),
  };
}

const postInit = (): RequestInit => ({ method: "POST", headers: { Origin: ORIGIN } });
const deleteInit = (): RequestInit => ({ method: "DELETE", headers: { Origin: ORIGIN } });

async function request(db: Db, path: string, user: TestUser | null, init?: RequestInit): Promise<Result> {
  const res = await handle(new Request(`${ORIGIN}${path}`, init), {
    db,
    auth: { getUser: async () => user },
    origin: ORIGIN,
  });
  const text = await res.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }
  return { status: res.status, body };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Timestamps and invite tokens are intentionally volatile; normalize them so
// the comparison is about adapter behavior, not wall-clock or randomness.
function normalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalize);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (key === "id" && typeof val === "string" && (UUID.test(val) || /^household-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val))) out[key] = "<token>";
      else if (key.endsWith("_at") && val !== null) out[key] = "<time>";
      else out[key] = normalize(val);
    }
    return out;
  }
  return value;
}

async function expectParity(run: (db: Db) => Promise<Result[]>): Promise<Result[]> {
  const [bunResults, d1Results] = await Promise.all([run(bunDb), run(d1Db)]);
  expect(normalize(d1Results)).toEqual(normalize(bunResults));
  return bunResults;
}

async function authScenario(db: Db): Promise<Result[]> {
  return [
    await request(db, "/api/me", null),
    await request(db, "/api/me", owner),
    await request(db, "/api/me", owner),
    await request(db, `/api/households/${HID}/tasks`, owner, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://evil.example" },
      body: JSON.stringify({ title: "x" }),
    }),
    await request(db, "/api/health", null),
  ];
}

async function taskScenario(db: Db): Promise<Result[]> {
  const results: Result[] = [await request(db, "/api/me", owner)];
  const created = await request(db, `/api/households/${HID}/tasks`, owner, jsonInit("POST", { title: "Parity task", priority: "high" }));
  results.push(created);
  const id = (created.body as any)?.task?.id;
  results.push(await request(db, `/api/households/${HID}/tasks`, owner));
  results.push(await request(db, `/api/households/${HID}/tasks/${id}`, owner, jsonInit("PATCH", { completed: true })));
  results.push(await request(db, `/api/households/${HID}/tasks/${id}`, owner, deleteInit()));
  results.push(await request(db, `/api/households/${HID}/tasks`, owner));
  return results;
}

async function inviteScenario(db: Db): Promise<Result[]> {
  const results: Result[] = [await request(db, "/api/me", owner)];
  const created = await request(db, `/api/households/${HID}/invites`, owner, jsonInit("POST", { email: "b@example.com", role: "member" }));
  results.push(created);
  const token = (created.body as any)?.invite?.id;
  results.push(await request(db, `/api/invites/${token}/accept`, member, postInit()));
  const members = await request(db, `/api/households/${HID}/members`, member);
  // Member order depends on wall-clock joined_at; compare content, not order.
  (members.body as any).members.sort((a: any, b: any) => a.user_id.localeCompare(b.user_id));
  results.push(members);
  results.push(await request(db, `/api/households/${HID}/tasks`, member, jsonInit("POST", { title: "shared task" })));
  results.push(await request(db, `/api/households/${HID}/members/member`, owner, deleteInit()));
  results.push(await request(db, `/api/households/${HID}/tasks`, member));
  results.push(await request(db, "/api/me", member));
  return results;
}

async function roleScenario(db: Db): Promise<Result[]> {
  const results: Result[] = [await request(db, "/api/me", owner)];
  const created = await request(db, `/api/households/${HID}/invites`, owner, jsonInit("POST", { role: "guest" }));
  results.push(created);
  const token = (created.body as any)?.invite?.id;
  results.push(await request(db, `/api/invites/${token}/accept`, guest, postInit()));
  results.push(await request(db, `/api/households/${HID}/tasks`, guest));
  results.push(await request(db, `/api/households/${HID}/tasks`, guest, jsonInit("POST", { title: "nope" })));
  results.push(await request(db, `/api/households/${HID}/invites`, guest, jsonInit("POST", { role: "member" })));
  return results;
}

async function filterScenario(
  db: Db,
  dates: { yesterday: string; today: string; tomorrow: string },
): Promise<Result[]> {
  const results: Result[] = [await request(db, "/api/me", owner)];
  await db.prepare("INSERT INTO memberships (household_id, user_id, role) VALUES (?, ?, 'member')").bind(HID, "member").run();
  results.push(await request(db, `/api/households/${HID}/tasks`, owner, jsonInit("POST", { title: "overdue", assignee_id: "member", due_at: dates.yesterday, priority: "high" })));
  results.push(await request(db, `/api/households/${HID}/tasks`, owner, jsonInit("POST", { title: "today", due_at: dates.today, priority: "low" })));
  const done = await request(db, `/api/households/${HID}/tasks`, owner, jsonInit("POST", { title: "done", assignee_id: "member", due_at: dates.tomorrow, priority: "high" }));
  results.push(done);
  const id = (done.body as any)?.task?.id;
  results.push(await request(db, `/api/households/${HID}/tasks/${id}`, owner, jsonInit("PATCH", { completed: true })));
  for (const query of ["assignee=member", "assignee=unassigned", "status=done", "priority=high", "due=overdue", "due=today", "due=week"]) {
    results.push(await request(db, `/api/households/${HID}/tasks?${query}`, owner));
  }
  return results;
}

describe("Bun/Worker DB adapter parity", () => {
  test("auth gating and default household provisioning", async () => {
    const results = await expectParity(authScenario);
    expect(results[0].status).toBe(401);
    expect((results[1].body as any).memberships).toEqual([{ household_id: HID, role: "owner" }]);
    expect(results[3].status).toBe(403);
  });

  test("task lifecycle", async () => {
    const results = await expectParity(taskScenario);
    expect(results[1].status).toBe(201);
    expect(results[3].body).toMatchObject({ task: { status: "done", completed_by: "owner" } });
    expect(results[4].status).toBe(204);
    expect((results[5].body as any).tasks).toEqual([]);
  });

  test("invites, roles, and removal", async () => {
    const results = await expectParity(inviteScenario);
    expect(results[1].status).toBe(201);
    expect(results[2].status).toBe(200);
    const memberIds = (results[3].body as any).members.map((m: any) => m.user_id).sort();
    expect(memberIds).toEqual(["member", "owner"]);
    expect(results[4].status).toBe(201);
    expect(results[5].status).toBe(204);
    expect(results[6].status).toBe(403);
  });

  test("role enforcement", async () => {
    const results = await expectParity(roleScenario);
    expect(results[3].status).toBe(200);
    expect(results[4].status).toBe(403);
    expect(results[5].status).toBe(403);
  });

  test("task fields and list filters", async () => {
    const endOfToday = new Date();
    endOfToday.setUTCHours(23, 59, 59, 0);
    const dates = {
      yesterday: new Date(Date.now() - 86400000).toISOString(),
      today: endOfToday.toISOString(),
      tomorrow: new Date(Date.now() + 86400000).toISOString(),
    };
    const results = await expectParity((db) => filterScenario(db, dates));
    expect(results[1].status).toBe(201);
    expect((results[1].body as any).task).toMatchObject({
      assignee_id: "member",
      due_at: dates.yesterday,
      priority: "high",
    });
  });
});


describe("Bun/Worker DB adapter parity (households)", () => {
  test("create household parity", async () => {
    const run = async (db: Db) => {
      const user = { sub: "hc-parity" };
      const created = await request(db, "/api/households", user, jsonInit("POST", { name: "Parity House", timezone: "Etc/GMT+5" }));
      const list = await request(db, "/api/households", user);
      return [created, list];
    };
    const [bunResults, d1Results] = await Promise.all([run(bunDb), run(d1Db)]);
    expect(normalize(d1Results)).toEqual(normalize(bunResults));
    expect(bunResults[0].status).toBe(201);
    expect((bunResults[1].body as any).households.length).toBeGreaterThanOrEqual(1);
  });
});
