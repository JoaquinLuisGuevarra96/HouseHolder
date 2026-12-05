import { describe, test, expect, beforeAll, afterAll, beforeEach } from "bun:test";
import { getPlatformProxy } from "wrangler";

import { createBunDb } from "../server/db.ts";
import { ensureSchema } from "./db.ts";
import type { Db } from "./db.ts";
import { handle } from "./handler.ts";

const ORIGIN = "http://127.0.0.1:8787";
const HID = "personal-owner";
const TABLES = ["receipts", "notifications", "calendar_events", "shopping_list_items", "inventory_items", "settlements", "budget_limits", "expense_splits", "expenses", "categories", "audit_log", "invitations", "tasks", "memberships", "households"];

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
  const rawD1 = proxy.env.DB;
  d1Db = {
    prepare: (sql: string) => rawD1.prepare(sql),
    async batch(queries: { sql: string; params?: any[] }[]) {
      const stmts = queries.map((q) => {
        const stmt = rawD1.prepare(q.sql);
        return q.params && q.params.length ? stmt.bind(...q.params) : stmt;
      });
      return rawD1.batch(stmts);
    },
  } as Db;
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
  await db.prepare("DELETE FROM sqlite_sequence WHERE name IN ('receipts','tasks','expenses','categories','budget_limits','settlements','inventory_items','shopping_list_items','calendar_events','notifications')").run();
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
      else if (key === "r2_key" && typeof val === "string" && (UUID.test(val) || /^receipts\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val))) out[key] = "<key>";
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


// Balance row order follows joined_at, which can differ by a second across
// adapters; compare the balance content, not the order.
function sortBalances(result: Result): Result {
  const rows = (result.body as any)?.balances;
  if (Array.isArray(rows)) rows.sort((a: any, b: any) => a.user_id.localeCompare(b.user_id));
  return result;
}

async function budgetScenario(db: Db): Promise<Result[]> {
  const results: Result[] = [await request(db, "/api/me", owner)];
  await db
    .prepare("INSERT INTO memberships (household_id, user_id, role, joined_at) VALUES (?, ?, 'member', '2026-01-01 00:00:00')")
    .bind(HID, "member")
    .run();

  const categories = await request(db, `/api/households/${HID}/categories`, owner);
  results.push(categories);
  const categoryId = (name: string) => (categories.body as any).categories.find((c: any) => c.name === name).id;
  const foodId = categoryId("Food");
  const rentId = categoryId("Rent");

  const equal = await request(
    db,
    `/api/households/${HID}/expenses`,
    owner,
    jsonInit("POST", { amount_cents: 1000, date: "2026-12-02", category_id: foodId }),
  );
  results.push(equal);
  const equalId = (equal.body as any)?.expense?.id;

  const rentExpense = await request(
    db,
    `/api/households/${HID}/expenses`,
    owner,
    jsonInit("POST", {
      amount_cents: 301,
      date: "2026-12-05",
      category_id: rentId,
      payer_id: "member",
      split_method: "amount",
      splits: [
        { user_id: "owner", value: 100 },
        { user_id: "member", value: 201 },
      ],
    }),
  );
  results.push(rentExpense);
  const rentExpenseId = (rentExpense.body as any)?.expense?.id;

  // Explicit amounts that do not sum to the total must be rejected the same way.
  results.push(
    await request(
      db,
      `/api/households/${HID}/expenses`,
      owner,
      jsonInit("POST", {
        amount_cents: 500,
        date: "2026-12-05",
        category_id: rentId,
        split_method: "amount",
        splits: [{ user_id: "owner", value: 400 }],
      }),
    ),
  );

  results.push(await request(db, `/api/households/${HID}/expenses`, owner));
  results.push(await request(db, `/api/households/${HID}/expenses/summary?month=2026-12`, owner));
  results.push(await request(db, `/api/households/${HID}/expenses/summary?month=2026-11`, owner));
  results.push(sortBalances(await request(db, `/api/households/${HID}/balances`, owner)));
  results.push(await request(db, `/api/households/${HID}/expenses/summary?month=2026-1`, owner));
  results.push(await request(db, `/api/households/${HID}/expenses/${equalId}`, owner, deleteInit()));
  results.push(await request(db, `/api/households/${HID}/expenses/${equalId}`, owner, deleteInit()));
  results.push(await request(db, `/api/households/${HID}/expenses`, owner));
  results.push(sortBalances(await request(db, `/api/households/${HID}/balances`, owner)));
  results.push(await request(db, `/api/households/${HID}/expenses/summary?month=2026-12`, owner));

  const audit = await db.prepare("SELECT action, target FROM audit_log WHERE household_id = ? ORDER BY id").bind(HID).all();
  results.push({ status: 200, body: { audit: audit.results || [] } });

  const limit = await request(
    db,
    `/api/households/${HID}/budgets`,
    owner,
    jsonInit("POST", { category_id: rentId, month: "2026-12", limit_cents: 100 }),
  );
  results.push(limit);
  const limitId = (limit.body as any)?.budget?.id;
  results.push(
    await request(db, `/api/households/${HID}/budgets`, owner, jsonInit("POST", { category_id: rentId, month: "2026-12", limit_cents: 200 })),
  );
  results.push(await request(db, `/api/households/${HID}/budgets?month=2026-12`, owner));
  results.push(await request(db, `/api/households/${HID}/budgets/${limitId}`, owner, jsonInit("PATCH", { limit_cents: 500 })));
  results.push(await request(db, `/api/households/${HID}/budgets/${limitId}`, owner, deleteInit()));
  results.push(await request(db, `/api/households/${HID}/budgets?month=2026-12`, owner));

  // Settlements (FR-025): member pays the owner 300 of what they owe.
  const settlement = await request(
    db,
    `/api/households/${HID}/settlements`,
    member,
    jsonInit("POST", { from_user_id: "member", to_user_id: "owner", amount_cents: 300, date: "2026-12-20" }),
  );
  results.push(settlement);
  const settlementId = (settlement.body as any)?.settlement?.id;
  results.push(sortBalances(await request(db, `/api/households/${HID}/balances`, owner)));
  results.push(await request(db, `/api/households/${HID}/settlements`, owner));
  results.push(
    await request(
      db,
      `/api/households/${HID}/settlements`,
      owner,
      jsonInit("POST", { from_user_id: "owner", to_user_id: "owner", amount_cents: 100, date: "2026-12-20" }),
    ),
  );
  results.push(await request(db, `/api/households/${HID}/settlements/${settlementId}`, owner, deleteInit()));
  results.push(await request(db, `/api/households/${HID}/settlements/${settlementId}`, owner, deleteInit()));
  results.push(sortBalances(await request(db, `/api/households/${HID}/balances`, owner)));

  // Expense edit (FR-020) and soft void (NFR-009).
  results.push(
    await request(
      db,
      `/api/households/${HID}/expenses/${rentExpenseId}`,
      owner,
      jsonInit("PATCH", {
        amount_cents: 401,
        splits: [
          { user_id: "owner", value: 100 },
          { user_id: "member", value: 301 },
        ],
      }),
    ),
  );
  results.push(await request(db, `/api/households/${HID}/expenses/summary?month=2026-12`, owner));
  results.push(sortBalances(await request(db, `/api/households/${HID}/balances`, owner)));
  results.push(await request(db, `/api/households/${HID}/expenses/${rentExpenseId}`, owner, deleteInit()));
  results.push(await request(db, `/api/households/${HID}/expenses/${rentExpenseId}`, owner, deleteInit()));
  results.push(await request(db, `/api/households/${HID}/expenses`, owner));
  results.push(await request(db, `/api/households/${HID}/expenses/summary?month=2026-12`, owner));
  results.push(sortBalances(await request(db, `/api/households/${HID}/balances`, owner)));
  const finalAudit = await db.prepare("SELECT action, target FROM audit_log WHERE household_id = ? ORDER BY id").bind(HID).all();
  results.push({ status: 200, body: { audit: finalAudit.results || [] } });
  return results;
}

describe("Bun/Worker DB adapter parity (budget)", () => {
  test("expenses, summary, balances, delete, limits (FR-021, FR-022, FR-024, FR-025, FR-026)", async () => {
    const results = await expectParity(budgetScenario);

    expect((results[1].body as any).categories.map((c: any) => c.name)).toEqual([
      "Entertainment",
      "Food",
      "Other",
      "Rent",
      "Transport",
      "Utilities",
    ]);
    expect(results[2].status).toBe(201);
    expect((results[2].body as any).expense.splits.reduce((a: number, s: any) => a + s.amount_cents, 0)).toBe(1000);
    expect(results[4].status).toBe(400);

    expect((results[5].body as any).expenses.map((e: any) => e.amount_cents)).toEqual([301, 1000]);
    expect(results[6].body).toMatchObject({ month: "2026-12", total_cents: 1301, count: 2 });
    expect((results[6].body as any).by_category.map((c: any) => [c.category, c.total_cents])).toEqual([
      ["Food", 1000],
      ["Rent", 301],
    ]);
    expect((results[7].body as any).total_cents).toBe(0);

    expect((results[8].body as any).balances).toEqual([
      { user_id: "member", paid_cents: 301, owed_cents: 701, net_cents: -400 },
      { user_id: "owner", paid_cents: 1000, owed_cents: 600, net_cents: 400 },
    ]);
    expect(results[9].status).toBe(400);
    expect(results[10].status).toBe(204);
    expect(results[11].status).toBe(404);

    expect((results[12].body as any).expenses.map((e: any) => e.amount_cents)).toEqual([301]);
    expect((results[13].body as any).balances).toEqual([
      { user_id: "member", paid_cents: 301, owed_cents: 201, net_cents: 100 },
      { user_id: "owner", paid_cents: 0, owed_cents: 100, net_cents: -100 },
    ]);
    expect(results[14].body).toMatchObject({ total_cents: 301, count: 1 });
    expect((results[15].body as any).audit).toEqual([
      { action: "expense.create", target: "1" },
      { action: "expense.create", target: "2" },
      { action: "expense.void", target: "1" },
    ]);

    // Budget limits (FR-026): the surviving 301-cent Rent expense exceeds a 100-cent limit.
    expect(results[16].status).toBe(201);
    expect((results[16].body as any).budget).toMatchObject({ category: "Rent", spent_cents: 301, remaining_cents: -201, over: true });
    expect(results[17].status).toBe(409);
    expect((results[18].body as any).budgets[0]).toMatchObject({ category: "Rent", limit_cents: 100, spent_cents: 301, over: true });
    expect((results[18].body as any).alerts.map((a: any) => a.category)).toEqual(["Rent"]);
    expect((results[19].body as any).budget).toMatchObject({ limit_cents: 500, remaining_cents: 199, over: false });
    expect(results[20].status).toBe(204);
    expect((results[21].body as any).budgets).toEqual([]);
    expect((results[21].body as any).alerts).toEqual([]);

    // Settlements (FR-025) adjust balances and can be removed again.
    expect(results[22].status).toBe(201);
    expect((results[22].body as any).settlement).toMatchObject({
      from_user_id: "member",
      to_user_id: "owner",
      amount_cents: 300,
      date: "2026-12-20",
      created_by: "member",
    });
    expect((results[23].body as any).balances).toEqual([
      { user_id: "member", paid_cents: 601, owed_cents: 201, net_cents: 400 },
      { user_id: "owner", paid_cents: 0, owed_cents: 400, net_cents: -400 },
    ]);
    expect((results[24].body as any).settlements).toHaveLength(1);
    expect(results[25].status).toBe(400);
    expect(results[26].status).toBe(204);
    expect(results[27].status).toBe(404);
    expect((results[28].body as any).balances).toEqual([
      { user_id: "member", paid_cents: 301, owed_cents: 201, net_cents: 100 },
      { user_id: "owner", paid_cents: 0, owed_cents: 100, net_cents: -100 },
    ]);

    // Expense edit recomputes splits; delete voids the row instead of removing it.
    expect(results[29].status).toBe(200);
    expect((results[29].body as any).expense).toMatchObject({ amount_cents: 401, split_method: "amount" });
    expect((results[30].body as any).total_cents).toBe(401);
    expect((results[31].body as any).balances).toEqual([
      { user_id: "member", paid_cents: 401, owed_cents: 301, net_cents: 100 },
      { user_id: "owner", paid_cents: 0, owed_cents: 100, net_cents: -100 },
    ]);
    expect(results[32].status).toBe(204);
    expect(results[33].status).toBe(404);
    expect((results[34].body as any).expenses).toEqual([]);
    expect((results[35].body as any).total_cents).toBe(0);
    expect((results[36].body as any).balances).toEqual([
      { user_id: "member", paid_cents: 0, owed_cents: 0, net_cents: 0 },
      { user_id: "owner", paid_cents: 0, owed_cents: 0, net_cents: 0 },
    ]);
    expect((results[37].body as any).audit).toEqual([
      { action: "expense.create", target: "1" },
      { action: "expense.create", target: "2" },
      { action: "expense.void", target: "1" },
      { action: "settlement.create", target: "1" },
      { action: "settlement.delete", target: "1" },
      { action: "expense.update", target: "2" },
      { action: "expense.void", target: "2" },
    ]);
  }, 20000);
});

// Inventory (FR-030/031/032) parity: Bun vs D1.
async function inventoryScenario(db: Db): Promise<Result[]> {
  const results: Result[] = [await request(db, "/api/me", owner)];
  await db.prepare("INSERT INTO memberships (household_id, user_id, role) VALUES (?, ?, 'member')").bind(HID, "member").run();
  const created = await request(db, `/api/households/${HID}/inventory`, owner, jsonInit("POST", { name: "Milk", quantity: 1, unit: "L", low_stock_threshold: 2 }));
  results.push(created);
  const itemId = (created.body as any)?.item?.id;
  results.push(await request(db, `/api/households/${HID}/inventory?low_stock=true`, owner));
  results.push(await request(db, `/api/households/${HID}/inventory/${itemId}`, owner, jsonInit("PATCH", { quantity: 3 })));
  const seeded = await request(db, `/api/households/${HID}/shopping-list`, owner, jsonInit("POST", { from_low_stock: true }));
  results.push(seeded);
  const list = await request(db, `/api/households/${HID}/shopping-list`, owner);
  results.push(list);
  const manual = await request(db, `/api/households/${HID}/shopping-list`, owner, jsonInit("POST", { name: "Bread", quantity: 2, unit: "loaf" }));
  results.push(manual);
  const shopId = (manual.body as any)?.item?.id;
  results.push(await request(db, `/api/households/${HID}/shopping-list/${shopId}`, owner, jsonInit("PATCH", { checked: true })));
  results.push(await request(db, `/api/households/${HID}/shopping-list?checked=false`, owner));
  results.push(await request(db, `/api/households/${HID}/inventory/${itemId}`, owner, deleteInit()));
  results.push(await request(db, `/api/households/${HID}/inventory/${itemId}`, owner, deleteInit()));
  return results;
}

describe("Bun/Worker DB adapter parity (inventory)", () => {
  test("inventory items and shopping list (FR-030, FR-031, FR-032)", async () => {
    const results = await expectParity(inventoryScenario);
    expect(results[1].status).toBe(201);
    expect((results[1].body as any).item.low_stock).toBe(true);
    expect((results[2].body as any).items).toHaveLength(1);
    expect((results[3].body as any).item.low_stock).toBe(false);
    // After quantity raised to 3, no low-stock items -> seed creates none.
    expect((results[4].body as any).items).toHaveLength(0);
    expect(results[6].status).toBe(201);
    expect((results[7].body as any).item.checked).toBe(1);
    expect((results[8].body as any).items).toHaveLength(0);
    expect(results[9].status).toBe(204);
    expect(results[10].status).toBe(404);
  }, 20000);
});

// Calendar (FR-040/041/042) parity: Bun vs D1.
async function calendarScenario(db: Db): Promise<Result[]> {
  const results: Result[] = [await request(db, "/api/me", owner)];
  await db.prepare("INSERT INTO memberships (household_id, user_id, role) VALUES (?, ?, 'member')").bind(HID, "member").run();
  const start = new Date(Date.now() + 86400000).toISOString();
  const created = await request(db, `/api/households/${HID}/calendar`, owner, jsonInit("POST", { title: "Standup", start_at: start, recurrence: "weekly", remind_at: new Date(Date.now() - 1000).toISOString() }));
  results.push(created);
  const eventId = (created.body as any)?.event?.id;
  results.push(await request(db, `/api/households/${HID}/calendar`, owner));
  results.push(await request(db, `/api/households/${HID}/calendar?reminders=true`, owner));
  results.push(await request(db, `/api/households/${HID}/calendar/${eventId}`, owner, jsonInit("PATCH", { reminded: true })));
  results.push(await request(db, `/api/households/${HID}/calendar/${eventId}/advance`, owner, postInit()));
  const oneoff = await request(db, `/api/households/${HID}/calendar`, owner, jsonInit("POST", { title: "One-off", start_at: start }));
  results.push(oneoff);
  const oneoffId = (oneoff.body as any)?.event?.id;
  results.push(await request(db, `/api/households/${HID}/calendar/${oneoffId}/advance`, owner, postInit()));
  results.push(await request(db, `/api/households/${HID}/calendar/${eventId}`, owner, deleteInit()));
  results.push(await request(db, `/api/households/${HID}/calendar/${eventId}`, owner, deleteInit()));
  return results;
}

describe("Bun/Worker DB adapter parity (calendar)", () => {
  test("calendar events and reminders (FR-040, FR-041, FR-042)", async () => {
    const results = await expectParity(calendarScenario);
    expect(results[1].status).toBe(201);
    expect((results[1].body as any).event.reminder_due).toBe(true);
    expect((results[2].body as any).events).toHaveLength(1);
    expect((results[3].body as any).reminders).toHaveLength(1);
    expect(results[4].status).toBe(200);
    expect(results[5].status).toBe(201);
    expect(results[6].status).toBe(201);
    expect(results[7].status).toBe(400);
    expect(results[8].status).toBe(204);
    expect(results[9].status).toBe(404);
  }, 20000);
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

// Receipts (FR-060) parity: Bun vs D1 (in-memory storage fallback).
async function receiptScenario(db: Db): Promise<Result[]> {
  const results: Result[] = [await request(db, "/api/me", owner)];
  await db.prepare("INSERT INTO memberships (household_id, user_id, role) VALUES (?, ?, 'member')").bind(HID, "member").run();

  const cats = await request(db, `/api/households/${HID}/categories`, owner);
  const catId = (cats.body as any).categories[0].id;
  const created = await request(db, `/api/households/${HID}/expenses`, owner, jsonInit("POST", { amount_cents: 1000, date: "2026-12-02", category_id: catId }));
  results.push(created);
  const expenseId = (created.body as any)?.expense?.id;

  const form = new FormData();
  form.append("file", new File([new Uint8Array([1, 2, 3, 4])], "r.png", { type: "image/png" }));
  const up = await handle(
    new Request(`${ORIGIN}/api/households/${HID}/expenses/${expenseId}/receipt`, { method: "POST", headers: { Origin: ORIGIN }, body: form }),
    { db, auth: { getUser: async () => owner }, origin: ORIGIN },
  );
  const upText = await up.text();
  let upBody: unknown = null;
  try { upBody = JSON.parse(upText); } catch { upBody = upText; }
  results.push({ status: up.status, body: upBody });
  const receiptId = (upBody as any)?.receipt?.id;

  const dl = await handle(
    new Request(`${ORIGIN}/api/households/${HID}/receipts/${receiptId}`),
    { db, auth: { getUser: async () => owner }, origin: ORIGIN },
  );
  const dlBytes = new Uint8Array(await dl.arrayBuffer());
  results.push({ status: dl.status, body: { content_type: dl.headers.get("content-type"), size: dlBytes.byteLength } });

  const forbidden = await handle(
    new Request(`${ORIGIN}/api/households/${HID}/receipts/${receiptId}`, { method: "DELETE", headers: { Origin: ORIGIN } }),
    { db, auth: { getUser: async () => member }, origin: ORIGIN },
  );
  results.push({ status: forbidden.status, body: null });

  const del = await handle(
    new Request(`${ORIGIN}/api/households/${HID}/receipts/${receiptId}`, { method: "DELETE", headers: { Origin: ORIGIN } }),
    { db, auth: { getUser: async () => owner }, origin: ORIGIN },
  );
  results.push({ status: del.status, body: null });

  const after = await handle(
    new Request(`${ORIGIN}/api/households/${HID}/receipts/${receiptId}`),
    { db, auth: { getUser: async () => owner }, origin: ORIGIN },
  );
  results.push({ status: after.status, body: null });

  return results;
}

describe("Bun/Worker DB adapter parity (receipts)", () => {
  test("receipt upload, download, delete (FR-060)", async () => {
    const results = await expectParity(receiptScenario);
    expect(results[1].status).toBe(201);
    expect(results[2].status).toBe(201);
    expect((results[2].body as any).receipt).toMatchObject({ filename: "r.png", content_type: "image/png", size_bytes: 4 });
    expect(results[3].status).toBe(200);
    expect((results[3].body as any).content_type).toBe("image/png");
    expect((results[3].body as any).size).toBe(4);
    expect(results[4].status).toBe(403);
    expect(results[5].status).toBe(204);
    expect(results[6].status).toBe(404);
  }, 20000);
});

async function notificationTriggerScenario(db: Db): Promise<Result[]> {
  const results: Result[] = [await request(db, "/api/me", owner)];
  await db
    .prepare("INSERT INTO memberships (household_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)")
    .bind(HID, "member", "member", "2026-01-01 00:00:00")
    .run();

  const task = await request(db, `/api/households/${HID}/tasks`, owner, jsonInit("POST", { title: "T", assignee_id: "member" }));
  results.push(task);
  results.push(await request(db, "/api/notifications", member));

  const inv = await request(db, `/api/households/${HID}/inventory`, owner, jsonInit("POST", { name: "Milk", quantity: 1, unit: "L", low_stock_threshold: 2 }));
  results.push(inv);
  results.push(await request(db, "/api/notifications", owner));

  const ev = await request(db, `/api/households/${HID}/calendar`, owner, jsonInit("POST", { title: "Standup", start_at: "2026-12-10T10:00:00Z", remind_at: "2020-01-01T00:00:00.000Z" }));
  results.push(ev);
  results.push(await request(db, `/api/households/${HID}/calendar?reminders=true`, owner));
  results.push(await request(db, "/api/notifications", owner));

  const invite = await request(db, `/api/households/${HID}/invites`, owner, jsonInit("POST", { role: "member" }));
  results.push(invite);
  const token = (invite.body as any)?.invite?.id;
  results.push(await request(db, `/api/invites/${token}/accept`, guest, postInit()));
  results.push(await request(db, "/api/notifications", owner));

  const cats = await request(db, `/api/households/${HID}/categories`, owner);
  results.push(cats);
  const foodId = (cats.body as any).categories[0].id;
  const exp = await request(db, `/api/households/${HID}/expenses`, owner, jsonInit("POST", { amount_cents: 1000, date: "2026-12-02", category_id: foodId }));
  results.push(exp);
  results.push(await request(db, "/api/notifications", member));
  results.push(await request(db, "/api/notifications", owner));

  return results;
}

async function categoryFilterScenario(db: Db): Promise<Result[]> {
  const results: Result[] = [await request(db, "/api/me", owner)];
  await db
    .prepare("INSERT INTO memberships (household_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)")
    .bind(HID, "member", "member", "2026-01-01 00:00:00")
    .run();
  const cats = await request(db, `/api/households/${HID}/categories`, owner);
  results.push(cats);
  const foodId = (cats.body as any).categories.find((c: any) => c.name === "Food").id;
  const pets = await request(db, `/api/households/${HID}/categories`, owner, jsonInit("POST", { name: "Pets" }));
  results.push(pets);
  const petsId = (pets.body as any).category.id;
  const unused = await request(db, `/api/households/${HID}/categories`, owner, jsonInit("POST", { name: "Unused" }));
  results.push(unused);
  const unusedId = (unused.body as any).category.id;
  results.push(await request(db, `/api/households/${HID}/expenses`, owner, jsonInit("POST", { amount_cents: 100, date: "2026-12-01", category_id: foodId, payer_id: "owner" })));
  results.push(await request(db, `/api/households/${HID}/expenses`, owner, jsonInit("POST", { amount_cents: 200, date: "2026-12-02", category_id: petsId, payer_id: "member" })));
  results.push(await request(db, `/api/households/${HID}/expenses?category=${petsId}`, owner));
  results.push(await request(db, `/api/households/${HID}/expenses?payer=member`, owner));
  results.push(await request(db, `/api/households/${HID}/expenses?from=2026-12-02&to=2026-12-02`, owner));
  results.push(await request(db, `/api/households/${HID}/categories/${unusedId}`, owner, deleteInit()));
  results.push(await request(db, `/api/households/${HID}/categories/${petsId}`, owner, deleteInit()));
  results.push(await request(db, `/api/households/${HID}/categories/${foodId}`, owner, deleteInit()));
  return results;
}

describe("Bun/Worker DB adapter parity (categories and expense filters)", () => {
  test("category delete and expense list filters match on both adapters (FR-020, FR-021)", async () => {
    const results = await expectParity(categoryFilterScenario);
    expect(results[2].status).toBe(201);
    expect(results[3].status).toBe(201);
    expect((results[6].body as any).expenses).toHaveLength(1);
    expect((results[6].body as any).expenses[0].category_id).toBe((results[2].body as any).category.id);
    expect((results[7].body as any).expenses).toHaveLength(1);
    expect((results[7].body as any).expenses[0].payer_id).toBe("member");
    expect((results[8].body as any).expenses).toHaveLength(1);
    expect(results[9].status).toBe(204);
    expect(results[10].status).toBe(409);
    expect(results[11].status).toBe(409);
  }, 30000);
});

async function billReminderScenario(db: Db): Promise<Result[]> {
  const results: Result[] = [await request(db, "/api/me", owner)];
  const cats = await request(db, `/api/households/${HID}/categories`, owner);
  results.push(cats);
  const foodId = (cats.body as any).categories[0].id;
  const bill = await request(db, `/api/households/${HID}/expenses`, owner, jsonInit("POST", {
    amount_cents: 500,
    date: "2026-12-02",
    category_id: foodId,
    recurrence: "monthly",
    remind_at: new Date(Date.now() - 1000).toISOString(),
  }));
  results.push(bill);
  const expenseId = (bill.body as any).expense.id;
  results.push(await request(db, `/api/households/${HID}/expenses`, owner));
  results.push(await request(db, `/api/households/${HID}/expenses?reminders=true`, owner));
  results.push(await request(db, "/api/notifications", owner));
  results.push(await request(db, `/api/households/${HID}/expenses?reminders=true`, owner));
  results.push(await request(db, `/api/households/${HID}/expenses/${expenseId}`, owner, jsonInit("PATCH", { reminded: true })));
  results.push(await request(db, `/api/households/${HID}/expenses?reminders=true`, owner));
  return results;
}

describe("Bun/Worker DB adapter parity (bill reminders)", () => {
  test("due bill reminders and notifications match on both adapters (FR-023, FR-070)", async () => {
    const results = await expectParity(billReminderScenario);
    expect(results[2].status).toBe(201);
    expect((results[3].body as any).expenses[0].reminder_due).toBe(true);
    expect((results[4].body as any).reminders).toHaveLength(1);
    expect((results[5].body as any).notifications).toHaveLength(1);
    expect((results[5].body as any).notifications[0].type).toBe("bill.reminder");
    expect((results[6].body as any).reminders).toHaveLength(1);
    expect(results[7].status).toBe(200);
    expect((results[8].body as any).reminders).toHaveLength(0);
  }, 20000);
});

describe("Bun/Worker DB adapter parity (notifications)", () => {
  test("notification triggers fire on both adapters (FR-070)", async () => {
    const results = await expectParity(notificationTriggerScenario);
    expect(results[1].status).toBe(201);
    expect((results[2].body as any).notifications).toHaveLength(1);
    expect((results[2].body as any).notifications[0].type).toBe("task.assigned");
    expect(results[3].status).toBe(201);
    expect((results[4].body as any).notifications).toHaveLength(1);
    expect((results[4].body as any).notifications[0].type).toBe("inventory.low_stock");
    expect(results[5].status).toBe(201);
    expect(results[6].status).toBe(200);
    expect((results[7].body as any).notifications).toHaveLength(2);
    expect((results[7].body as any).notifications.some((n: any) => n.type === "reminder.due")).toBe(true);
    expect(results[8].status).toBe(201);
    expect(results[9].status).toBe(200);
    expect((results[10].body as any).notifications).toHaveLength(3);
    expect((results[10].body as any).notifications.some((n: any) => n.type === "invite.accepted")).toBe(true);
    expect(results[12].status).toBe(201);
    expect((results[13].body as any).notifications).toHaveLength(2);
    expect((results[13].body as any).notifications.some((n: any) => n.type === "expense.split")).toBe(true);
    expect((results[14].body as any).notifications).toHaveLength(3);
  }, 30000);
});
