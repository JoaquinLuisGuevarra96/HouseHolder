import { describe, test, expect, beforeAll, beforeEach } from "bun:test";

import { createBunDb } from "../server/db.ts";
import { ensureSchema, ensureDefaultHousehold } from "./db.ts";
import type { Db } from "./db.ts";
import { handle, isReminderDue, matchesDue, wallClockToUtcMs, localDayStartMs, localDateInTz } from "./handler.ts";

const ORIGIN = "http://127.0.0.1:8787";
const HID = "personal-owner";

type TestUser = { sub: string; email?: string };
type Result = { status: number; body: unknown };

let db: Db;

beforeAll(async () => {
  db = createBunDb(":memory:").wrappedDb;
  await ensureSchema(db);
});

beforeEach(async () => {
  for (const t of ["maintenance_attachments", "maintenance_entries", "service_providers", "notification_preferences", "receipts", "notifications", "calendar_events", "shopping_list_items", "inventory_items", "settlements", "budget_limits", "expense_splits", "expenses", "categories", "audit_log", "invitations", "tasks", "memberships", "households"]) {
    await db.prepare(`DELETE FROM ${t}`).run();
  }
  await db.prepare("DELETE FROM sqlite_sequence WHERE name IN ('receipts','tasks','expenses','categories','budget_limits','settlements','inventory_items','shopping_list_items','calendar_events','notifications','maintenance_entries','service_providers','maintenance_attachments')").run();
});

function jsonInit(method: string, body: unknown): RequestInit {
  return { method, headers: { "Content-Type": "application/json", Origin: ORIGIN }, body: JSON.stringify(body) };
}

async function request(path: string, user: TestUser | null, init?: RequestInit): Promise<Result> {
  const res = await handle(new Request(`${ORIGIN}${path}`, init), { db, auth: { getUser: async () => user }, origin: ORIGIN });
  const text = await res.text();
  let body: unknown = null;
  if (text) { try { body = JSON.parse(text); } catch { body = text; } }
  return { status: res.status, body };
}

describe("handler (in-memory)", () => {
  test("auth gating and default household provisioning", async () => {
    const owner: TestUser = { sub: "owner", email: "owner@example.com" };
    const r0 = await request("/api/me", null);
    expect(r0.status).toBe(401);
    const r1 = await request("/api/me", owner);
    expect((r1.body as any).memberships).toEqual([{ household_id: HID, role: "owner" }]);
    const r2 = await request(`/api/households/${HID}/tasks`, owner, { method: "POST", headers: { "Content-Type": "application/json", Origin: "http://evil.example" }, body: JSON.stringify({ title: "x" }) });
    expect(r2.status).toBe(403);
    const r3 = await request("/api/health", null);
    expect(r3.status).toBe(200);
  });

  test("GET /api/households exposes a parseable Server-Timing header", async () => {
    const owner: TestUser = { sub: "owner", email: "owner@example.com" };
    const res = await handle(new Request(`${ORIGIN}/api/households`), { db, auth: { getUser: async () => owner }, origin: ORIGIN });
    expect(res.status).toBe(200);
    const timing = res.headers.get("Server-Timing");
    expect(timing).toBeTruthy();
    const metrics = new Map(
      (timing as string).split(",").map((part) => {
        const match = part.trim().match(/^([a-z]+);dur=([\d.]+)$/);
        if (!match) throw new Error(`unparseable Server-Timing part: ${part}`);
        return [match[1], Number(match[2])] as const;
      }),
    );
    for (const name of ["auth", "db", "ensure", "total"]) {
      expect(metrics.has(name)).toBe(true);
      expect(Number.isFinite(metrics.get(name))).toBe(true);
    }
  });

  test("task lifecycle", async () => {
    const owner: TestUser = { sub: "owner" };
    await request("/api/me", owner);
    const created = await request(`/api/households/${HID}/tasks`, owner, jsonInit("POST", { title: "T", priority: "high" }));
    expect(created.status).toBe(201);
    const id = (created.body as any)?.task?.id;
    const patched = await request(`/api/households/${HID}/tasks/${id}`, owner, jsonInit("PATCH", { completed: true }));
    expect((patched.body as any).task).toMatchObject({ status: "done", completed_by: "owner" });
    const del = await request(`/api/households/${HID}/tasks/${id}`, owner, { method: "DELETE", headers: { Origin: ORIGIN } });
    expect(del.status).toBe(204);
    const list = await request(`/api/households/${HID}/tasks`, owner);
    expect((list.body as any).tasks).toEqual([]);
  });

  test("invites, roles, and removal", async () => {
    const owner: TestUser = { sub: "owner" };
    const member: TestUser = { sub: "member", email: "b@example.com" };
    await request("/api/me", owner);
    const inv = await request(`/api/households/${HID}/invites`, owner, jsonInit("POST", { email: "b@example.com", role: "member" }));
    expect(inv.status).toBe(201);
    const token = (inv.body as any)?.invite?.id;
    const acc = await request(`/api/invites/${token}/accept`, member, { method: "POST", headers: { Origin: ORIGIN } });
    expect(acc.status).toBe(200);
    const members = await request(`/api/households/${HID}/members`, member);
    expect((members.body as any).members.map((m: any) => m.user_id).sort()).toEqual(["member", "owner"]);
    const t = await request(`/api/households/${HID}/tasks`, member, jsonInit("POST", { title: "shared" }));
    expect(t.status).toBe(201);
    const rm = await request(`/api/households/${HID}/members/member`, owner, { method: "DELETE", headers: { Origin: ORIGIN } });
    expect(rm.status).toBe(204);
    const after = await request(`/api/households/${HID}/tasks`, member);
    expect(after.status).toBe(403);
  });

  test("role enforcement (guest read-only)", async () => {
    const owner: TestUser = { sub: "owner" };
    const guest: TestUser = { sub: "guest" };
    await request("/api/me", owner);
    const inv = await request(`/api/households/${HID}/invites`, owner, jsonInit("POST", { role: "guest" }));
    const token = (inv.body as any)?.invite?.id;
    await request(`/api/invites/${token}/accept`, guest, { method: "POST", headers: { Origin: ORIGIN } });
    const r = await request(`/api/households/${HID}/tasks`, guest);
    expect(r.status).toBe(200);
    const r2 = await request(`/api/households/${HID}/tasks`, guest, jsonInit("POST", { title: "nope" }));
    expect(r2.status).toBe(403);
    const r3 = await request(`/api/households/${HID}/invites`, guest, jsonInit("POST", { role: "member" }));
    expect(r3.status).toBe(403);
  });

  test("task fields and list filters", async () => {
    const owner: TestUser = { sub: "owner" };
    const member: TestUser = { sub: "member" };
    await request("/api/me", owner);
    await db.prepare("INSERT INTO memberships (household_id, user_id, role) VALUES (?, ?, 'member')").bind(HID, "member").run();
    const endOfToday = new Date(); endOfToday.setUTCHours(23, 59, 59, 0);
    const dates = { yesterday: new Date(Date.now() - 86400000).toISOString(), today: endOfToday.toISOString(), tomorrow: new Date(Date.now() + 86400000).toISOString() };
    const a = await request(`/api/households/${HID}/tasks`, owner, jsonInit("POST", { title: "overdue", assignee_id: "member", due_at: dates.yesterday, priority: "high" }));
    expect(a.status).toBe(201);
    const b = await request(`/api/households/${HID}/tasks`, owner, jsonInit("POST", { title: "today", due_at: dates.today, priority: "low" }));
    expect(b.status).toBe(201);
    const done = await request(`/api/households/${HID}/tasks`, owner, jsonInit("POST", { title: "done", assignee_id: "member", due_at: dates.tomorrow, priority: "high" }));
    const id = (done.body as any)?.task?.id;
    await request(`/api/households/${HID}/tasks/${id}`, owner, jsonInit("PATCH", { completed: true }));
    for (const q of ["assignee=member", "assignee=unassigned", "status=done", "priority=high", "due=overdue", "due=today", "due=week"]) {
      const r = await request(`/api/households/${HID}/tasks?${q}`, owner);
      expect(r.status).toBe(200);
    }
  });

  test("create household", async () => {
    const user: TestUser = { sub: "u1" };
    const r = await request("/api/households", user, jsonInit("POST", { name: "Shared", timezone: "Etc/GMT+5" }));
    expect(r.status).toBe(201);
    expect((r.body as any).household.name).toBe("Shared");
    const list = await request("/api/households", user);
    expect((list.body as any).households.length).toBeGreaterThanOrEqual(1);
  });

  test("household switching lists personal and shared", async () => {
    const owner: TestUser = { sub: "switch-owner" };
    const member: TestUser = { sub: "switch-member" };
    await ensureDefaultHousehold(db, "switch-owner");
    await ensureDefaultHousehold(db, "switch-member");
    const shared = (await db.prepare("SELECT id FROM households WHERE created_by = ?").bind("switch-owner").first()) as any;
    const hid = shared.id;
    const inv = await request(`/api/households/${hid}/invites`, owner, jsonInit("POST", { role: "member" }));
    const token = (inv.body as any)?.invite?.id;
    const acc = await request(`/api/invites/${token}/accept`, member, { method: "POST", headers: { Origin: ORIGIN } });
    expect(acc.status).toBe(200);
    const hs = await request("/api/households", member);
    expect((hs.body as any).households.length).toBe(2);
  });

  test("household settings update and export", async () => {
    const owner: TestUser = { sub: "owner" };
    await request("/api/me", owner);
    const r = await request(`/api/households/${HID}`, owner, jsonInit("PATCH", { name: "Renamed", timezone: "Etc/GMT+5", week_start: "sunday" }));
    expect(r.status).toBe(200);
    expect((r.body as any).household.name).toBe("Renamed");
    const list = await request("/api/households", owner);
    const h = (list.body as any).households.find((x: any) => x.id === HID);
    expect(h.week_start).toBe("sunday");
    const ex = await request(`/api/households/${HID}?export&format=json`, owner);
    expect(ex.status).toBe(200);
    expect((ex.body as any).tasks).toBeDefined();
    expect((ex.body as any).expenses).toBeDefined();
    expect((ex.body as any).inventory).toBeDefined();
    expect((ex.body as any).calendar).toBeDefined();
    const csv = await request(`/api/households/${HID}?export&format=csv`, owner);
    expect(csv.status).toBe(200);
  });

  test("recurring task generates next instance on completion", async () => {
    const owner: TestUser = { sub: "owner" };
    await request("/api/me", owner);
    const due = new Date(Date.now() + 86400000).toISOString();
    const created = await request(`/api/households/${HID}/tasks`, owner, jsonInit("POST", { title: "Recur", due_at: due, recurrence: "weekly" }));
    expect(created.status).toBe(201);
    const id = (created.body as any)?.task?.id;
    const patched = await request(`/api/households/${HID}/tasks/${id}`, owner, jsonInit("PATCH", { completed: true }));
    expect(patched.status).toBe(200);
    const list = await request(`/api/households/${HID}/tasks`, owner);
    const tasks = (list.body as any).tasks;
    expect(tasks.length).toBe(2);
    const next = tasks.find((t: any) => t.id !== id);
    expect(next.recurrence).toBe("weekly");
  });

  test("completing a recurring task twice does not duplicate", async () => {
    const owner: TestUser = { sub: "owner" };
    await request("/api/me", owner);
    const due = new Date(Date.now() + 86400000).toISOString();
    const created = await request(`/api/households/${HID}/tasks`, owner, jsonInit("POST", { title: "Recur2", due_at: due, recurrence: "daily" }));
    const id = (created.body as any)?.task?.id;
    await request(`/api/households/${HID}/tasks/${id}`, owner, jsonInit("PATCH", { completed: true }));
    await request(`/api/households/${HID}/tasks/${id}`, owner, jsonInit("PATCH", { completed: true }));
    const list = await request(`/api/households/${HID}/tasks`, owner);
    expect((list.body as any).tasks.length).toBe(2);
  });

  test("budget: expenses, splits, balances, summary, audit", async () => {
    const owner: TestUser = { sub: "owner" };
    await request("/api/me", owner);
    await db.prepare("INSERT INTO memberships (household_id, user_id, role) VALUES (?, ?, 'member')").bind(HID, "member").run();

    const cats = await request(`/api/households/${HID}/categories`, owner);
    expect(cats.status).toBe(200);
    const categoryId = (cats.body as any).categories[0].id;

    const date = "2026-12-02";
    const created = await request(`/api/households/${HID}/expenses`, owner, jsonInit("POST", { amount_cents: 1000, date, category_id: categoryId }));
    expect(created.status).toBe(201);
    const expense = (created.body as any).expense;
    expect(expense.splits.reduce((a: number, s: any) => a + s.amount_cents, 0)).toBe(1000);

    const balances = await request(`/api/households/${HID}/balances`, owner);
    expect((balances.body as any).balances.find((b: any) => b.user_id === "owner")).toMatchObject({
      paid_cents: 1000,
      owed_cents: 500,
      net_cents: 500,
    });

    const summary = await request(`/api/households/${HID}/expenses/summary?month=2026-12`, owner);
    expect(summary.status).toBe(200);
    expect((summary.body as any).total_cents).toBe(1000);

    const badAmounts = await request(`/api/households/${HID}/expenses`, owner, jsonInit("POST", {
      amount_cents: 1000,
      date,
      split_method: "amount",
      splits: [{ user_id: "owner", value: 400 }, { user_id: "member", value: 400 }],
    }));
    expect(badAmounts.status).toBe(400);

    const badPercent = await request(`/api/households/${HID}/expenses`, owner, jsonInit("POST", {
      amount_cents: 1000,
      date,
      split_method: "percent",
      splits: [{ user_id: "owner", value: 60 }, { user_id: "member", value: 30 }],
    }));
    expect(badPercent.status).toBe(400);

    const percent = await request(`/api/households/${HID}/expenses`, owner, jsonInit("POST", {
      amount_cents: 1000,
      date,
      split_method: "percent",
      splits: [{ user_id: "owner", value: 60 }, { user_id: "member", value: 40 }],
    }));
    expect(percent.status).toBe(201);
    expect((percent.body as any).expense.splits.find((s: any) => s.user_id === "owner").amount_cents).toBe(600);

    const audit = await db.prepare("SELECT action FROM audit_log WHERE household_id = ? ORDER BY id").bind(HID).all();
    expect((audit.results as any[]).map((a) => a.action)).toEqual(["expense.create", "expense.create"]);

    for (const id of [expense.id, (percent.body as any).expense.id]) {
      const del = await request(`/api/households/${HID}/expenses/${id}`, owner, { method: "DELETE", headers: { Origin: ORIGIN } });
      expect(del.status).toBe(204);
    }
    const afterAudit = await db.prepare("SELECT action FROM audit_log WHERE household_id = ? ORDER BY id").bind(HID).all();
    expect((afterAudit.results as any[]).map((a) => a.action)).toEqual([
      "expense.create",
      "expense.create",
      "expense.void",
      "expense.void",
    ]);

    const list = await request(`/api/households/${HID}/expenses`, owner);
    expect((list.body as any).expenses).toEqual([]);
  });

  test("budget limits raise an over-limit alert (FR-026)", async () => {
    const owner: TestUser = { sub: "owner" };
    const member: TestUser = { sub: "member" };
    await request("/api/me", owner);
    await db.prepare("INSERT INTO memberships (household_id, user_id, role) VALUES (?, ?, 'member')").bind(HID, "member").run();

    const cats = await request(`/api/households/${HID}/categories`, owner);
    const foodId = (cats.body as any).categories.find((c: any) => c.name === "Food").id;

    const created = await request(`/api/households/${HID}/budgets`, owner, jsonInit("POST", { category_id: foodId, month: "2026-12", limit_cents: 500 }));
    expect(created.status).toBe(201);
    const budgetId = (created.body as any).budget.id;
    expect((created.body as any).budget).toMatchObject({ category: "Food", spent_cents: 0, remaining_cents: 500, over: false });

    const duplicate = await request(`/api/households/${HID}/budgets`, owner, jsonInit("POST", { category_id: foodId, month: "2026-12", limit_cents: 900 }));
    expect(duplicate.status).toBe(409);
    const badMonth = await request(`/api/households/${HID}/budgets`, owner, jsonInit("POST", { category_id: foodId, month: "2026-13", limit_cents: 100 }));
    expect(badMonth.status).toBe(400);
    const memberWrite = await request(`/api/households/${HID}/budgets`, member, jsonInit("POST", { category_id: foodId, month: "2026-12", limit_cents: 100 }));
    expect(memberWrite.status).toBe(403);

    await request(`/api/households/${HID}/expenses`, owner, jsonInit("POST", { amount_cents: 600, date: "2026-12-03", category_id: foodId }));

    const over = await request(`/api/households/${HID}/budgets?month=2026-12`, owner);
    expect(over.status).toBe(200);
    expect((over.body as any).budgets[0]).toMatchObject({
      category: "Food",
      limit_cents: 500,
      spent_cents: 600,
      remaining_cents: -100,
      over: true,
    });
    expect((over.body as any).alerts).toHaveLength(1);

    const emptyMonth = await request(`/api/households/${HID}/budgets?month=2026-11`, owner);
    expect((emptyMonth.body as any).budgets).toEqual([]);
    expect((emptyMonth.body as any).alerts).toEqual([]);

    const patched = await request(`/api/households/${HID}/budgets/${budgetId}`, owner, jsonInit("PATCH", { limit_cents: 700 }));
    expect(patched.status).toBe(200);
    expect((patched.body as any).budget).toMatchObject({ spent_cents: 600, remaining_cents: 100, over: false });
    const badLimit = await request(`/api/households/${HID}/budgets/${budgetId}`, owner, jsonInit("PATCH", { limit_cents: 0 }));
    expect(badLimit.status).toBe(400);

    const del = await request(`/api/households/${HID}/budgets/${budgetId}`, owner, { method: "DELETE", headers: { Origin: ORIGIN } });
    expect(del.status).toBe(204);
    const delAgain = await request(`/api/households/${HID}/budgets/${budgetId}`, owner, { method: "DELETE", headers: { Origin: ORIGIN } });
    expect(delAgain.status).toBe(404);
    const after = await request(`/api/households/${HID}/budgets?month=2026-12`, owner);
    expect((after.body as any).budgets).toEqual([]);
  });

  test("settlements clear balances (FR-025)", async () => {
    const owner: TestUser = { sub: "owner" };
    const member: TestUser = { sub: "member" };
    const guest: TestUser = { sub: "guest" };
    await request("/api/me", owner);
    await db.prepare("INSERT INTO memberships (household_id, user_id, role) VALUES (?, ?, 'member')").bind(HID, "member").run();

    const cats = await request(`/api/households/${HID}/categories`, owner);
    const foodId = (cats.body as any).categories.find((c: any) => c.name === "Food").id;
    await request(`/api/households/${HID}/expenses`, owner, jsonInit("POST", { amount_cents: 1000, date: "2026-12-02", category_id: foodId }));

    const balanceOf = async (userId: string) => {
      const res = await request(`/api/households/${HID}/balances`, owner);
      return (res.body as any).balances.find((b: any) => b.user_id === userId);
    };

    expect(await balanceOf("owner")).toMatchObject({ paid_cents: 1000, owed_cents: 500, net_cents: 500 });
    expect(await balanceOf("member")).toMatchObject({ paid_cents: 0, owed_cents: 500, net_cents: -500 });

    const created = await request(
      `/api/households/${HID}/settlements`,
      member,
      jsonInit("POST", { from_user_id: "member", to_user_id: "owner", amount_cents: 500, date: "2026-12-03" }),
    );
    expect(created.status).toBe(201);
    expect((created.body as any).settlement).toMatchObject({
      from_user_id: "member",
      to_user_id: "owner",
      amount_cents: 500,
      created_by: "member",
    });

    expect(await balanceOf("owner")).toMatchObject({ paid_cents: 1000, owed_cents: 1000, net_cents: 0 });
    expect(await balanceOf("member")).toMatchObject({ paid_cents: 500, owed_cents: 500, net_cents: 0 });

    const sameMember = await request(
      `/api/households/${HID}/settlements`,
      owner,
      jsonInit("POST", { from_user_id: "owner", to_user_id: "owner", amount_cents: 100, date: "2026-12-03" }),
    );
    expect(sameMember.status).toBe(400);
    const nonMember = await request(
      `/api/households/${HID}/settlements`,
      owner,
      jsonInit("POST", { from_user_id: "owner", to_user_id: "outsider", amount_cents: 100, date: "2026-12-03" }),
    );
    expect(nonMember.status).toBe(400);
    const badAmount = await request(
      `/api/households/${HID}/settlements`,
      owner,
      jsonInit("POST", { from_user_id: "owner", to_user_id: "member", amount_cents: 0, date: "2026-12-03" }),
    );
    expect(badAmount.status).toBe(400);

    await db.prepare("INSERT INTO memberships (household_id, user_id, role) VALUES (?, ?, 'guest')").bind(HID, "guest").run();
    const guestWrite = await request(
      `/api/households/${HID}/settlements`,
      guest,
      jsonInit("POST", { from_user_id: "member", to_user_id: "owner", amount_cents: 100, date: "2026-12-03" }),
    );
    expect(guestWrite.status).toBe(403);

    const list = await request(`/api/households/${HID}/settlements`, owner);
    expect((list.body as any).settlements).toHaveLength(1);

    const settlementId = (created.body as any).settlement.id;
    const del = await request(`/api/households/${HID}/settlements/${settlementId}`, owner, { method: "DELETE", headers: { Origin: ORIGIN } });
    expect(del.status).toBe(204);
    const delAgain = await request(`/api/households/${HID}/settlements/${settlementId}`, owner, { method: "DELETE", headers: { Origin: ORIGIN } });
    expect(delAgain.status).toBe(404);

    expect(await balanceOf("member")).toMatchObject({ paid_cents: 0, owed_cents: 500, net_cents: -500 });
    const audit = await db.prepare("SELECT action FROM audit_log WHERE household_id = ? ORDER BY id").bind(HID).all();
    expect((audit.results as any[]).map((a) => a.action)).toEqual(["expense.create", "settlement.create", "settlement.delete"]);
  });

  test("expense edit recomputes splits and delete only voids (FR-020, NFR-009)", async () => {
    const owner: TestUser = { sub: "owner" };
    const member: TestUser = { sub: "member" };
    await request("/api/me", owner);
    await db.prepare("INSERT INTO memberships (household_id, user_id, role) VALUES (?, ?, 'member')").bind(HID, "member").run();

    const cats = await request(`/api/households/${HID}/categories`, owner);
    const foodId = (cats.body as any).categories.find((c: any) => c.name === "Food").id;
    const created = await request(
      `/api/households/${HID}/expenses`,
      owner,
      jsonInit("POST", { amount_cents: 1000, date: "2026-12-02", category_id: foodId }),
    );
    const expenseId = (created.body as any).expense.id;

    const patched = await request(`/api/households/${HID}/expenses/${expenseId}`, owner, jsonInit("PATCH", { amount_cents: 1200 }));
    expect(patched.status).toBe(200);
    expect((patched.body as any).expense).toMatchObject({ amount_cents: 1200, date: "2026-12-02", category_id: foodId });
    expect((patched.body as any).expense.splits.reduce((a: number, s: any) => a + s.amount_cents, 0)).toBe(1200);
    expect((patched.body as any).expense.splits.every((s: any) => s.amount_cents === 600)).toBe(true);

    const summary = await request(`/api/households/${HID}/expenses/summary?month=2026-12`, owner);
    expect((summary.body as any).total_cents).toBe(1200);
    const balances = await request(`/api/households/${HID}/balances`, owner);
    expect((balances.body as any).balances.find((b: any) => b.user_id === "member")).toMatchObject({ owed_cents: 600, net_cents: -600 });

    const memberEdit = await request(`/api/households/${HID}/expenses/${expenseId}`, member, jsonInit("PATCH", { amount_cents: 500 }));
    expect(memberEdit.status).toBe(403);

    const del = await request(`/api/households/${HID}/expenses/${expenseId}`, owner, { method: "DELETE", headers: { Origin: ORIGIN } });
    expect(del.status).toBe(204);

    const list = await request(`/api/households/${HID}/expenses`, owner);
    expect((list.body as any).expenses).toEqual([]);
    const zero = await request(`/api/households/${HID}/expenses/summary?month=2026-12`, owner);
    expect((zero.body as any).total_cents).toBe(0);
    const voidedBalances = await request(`/api/households/${HID}/balances`, owner);
    expect(
      (voidedBalances.body as any).balances.every(
        (b: any) => b.paid_cents === 0 && b.owed_cents === 0 && b.net_cents === 0,
      ),
    ).toBe(true);

    const row = (await db.prepare("SELECT voided FROM expenses WHERE id = ?").bind(expenseId).first()) as any;
    expect(row.voided).toBe(1);
    const kept = (await db.prepare("SELECT COUNT(*) AS n FROM expense_splits WHERE expense_id = ?").bind(expenseId).first()) as any;
    expect(kept.n).toBe(2);

    const delAgain = await request(`/api/households/${HID}/expenses/${expenseId}`, owner, { method: "DELETE", headers: { Origin: ORIGIN } });
    expect(delAgain.status).toBe(404);
    const patchVoided = await request(`/api/households/${HID}/expenses/${expenseId}`, owner, jsonInit("PATCH", { amount_cents: 900 }));
    expect(patchVoided.status).toBe(404);

    const audit = await db.prepare("SELECT action FROM audit_log WHERE household_id = ? ORDER BY id").bind(HID).all();
    expect((audit.results as any[]).map((a) => a.action)).toEqual(["expense.create", "expense.update", "expense.void"]);
  });

  test("shares splits and rounding remainder go to the payer (FR-022)", async () => {
    const owner: TestUser = { sub: "owner" };
    await request("/api/me", owner);
    for (const id of ["member", "third"]) {
      await db.prepare("INSERT INTO memberships (household_id, user_id, role) VALUES (?, ?, 'member')").bind(HID, id).run();
    }
    const cats = await request(`/api/households/${HID}/categories`, owner);
    const foodId = (cats.body as any).categories.find((c: any) => c.name === "Food").id;

    const shares = await request(
      `/api/households/${HID}/expenses`,
      owner,
      jsonInit("POST", {
        amount_cents: 1000,
        date: "2026-12-02",
        category_id: foodId,
        split_method: "shares",
        splits: [
          { user_id: "owner", value: 1 },
          { user_id: "member", value: 3 },
        ],
      }),
    );
    expect(shares.status).toBe(201);
    const splitCents = (body: any) => Object.fromEntries(body.expense.splits.map((s: any) => [s.user_id, s.amount_cents]));
    expect(splitCents(shares.body)).toEqual({ owner: 250, member: 750 });
    expect((shares.body as any).expense.splits.map((s: any) => s.share_value)).toEqual([1, 3]);

    // 1000 cents over three members does not divide evenly: the odd cent goes to the payer.
    const equal = await request(`/api/households/${HID}/expenses`, owner, jsonInit("POST", { amount_cents: 1000, date: "2026-12-02", category_id: foodId }));
    expect(equal.status).toBe(201);
    expect(splitCents(equal.body)).toEqual({ owner: 334, member: 333, third: 333 });
  });

  test("duplicate custom category is rejected (FR-021)", async () => {
    const owner: TestUser = { sub: "owner" };
    await request("/api/me", owner);

    const created = await request(`/api/households/${HID}/categories`, owner, jsonInit("POST", { name: "Groceries" }));
    expect(created.status).toBe(201);
    expect((created.body as any).category).toMatchObject({ name: "Groceries", is_default: 0 });

    const duplicate = await request(`/api/households/${HID}/categories`, owner, jsonInit("POST", { name: "groceries" }));
    expect(duplicate.status).toBe(409);
    expect((duplicate.body as any).error.code).toBe("category_exists");

    const list = await request(`/api/households/${HID}/categories`, owner);
    expect((list.body as any).categories.filter((c: any) => c.name.toLowerCase() === "groceries")).toHaveLength(1);
  });

  test("custom category delete is owner-only and blocked for defaults and in-use categories (FR-021)", async () => {
    const owner: TestUser = { sub: "owner" };
    const member: TestUser = { sub: "member" };
    await request("/api/me", owner);
    await db.prepare("INSERT INTO memberships (household_id, user_id, role) VALUES (?, ?, 'member')").bind(HID, "member").run();

    const created = await request(`/api/households/${HID}/categories`, owner, jsonInit("POST", { name: "Pets" }));
    expect(created.status).toBe(201);
    const categoryId = (created.body as any).category.id;

    const memberDelete = await request(`/api/households/${HID}/categories/${categoryId}`, member, { method: "DELETE", headers: { Origin: ORIGIN } });
    expect(memberDelete.status).toBe(403);

    const del = await request(`/api/households/${HID}/categories/${categoryId}`, owner, { method: "DELETE", headers: { Origin: ORIGIN } });
    expect(del.status).toBe(204);
    const delAgain = await request(`/api/households/${HID}/categories/${categoryId}`, owner, { method: "DELETE", headers: { Origin: ORIGIN } });
    expect(delAgain.status).toBe(404);

    const cats = await request(`/api/households/${HID}/categories`, owner);
    const defaultId = (cats.body as any).categories.find((c: any) => c.name === "Food").id;
    const defaultDelete = await request(`/api/households/${HID}/categories/${defaultId}`, owner, { method: "DELETE", headers: { Origin: ORIGIN } });
    expect(defaultDelete.status).toBe(409);
    expect((defaultDelete.body as any).error.code).toBe("category_in_use");

    const inUse = await request(`/api/households/${HID}/categories`, owner, jsonInit("POST", { name: "Travel" }));
    const inUseId = (inUse.body as any).category.id;
    await request(`/api/households/${HID}/expenses`, owner, jsonInit("POST", { amount_cents: 100, date: "2026-12-02", category_id: inUseId }));
    const inUseDelete = await request(`/api/households/${HID}/categories/${inUseId}`, owner, { method: "DELETE", headers: { Origin: ORIGIN } });
    expect(inUseDelete.status).toBe(409);
    expect((inUseDelete.body as any).error.code).toBe("category_in_use");
  });

  test("expense list filters by category, payer and date range (FR-020, FR-024)", async () => {
    const owner: TestUser = { sub: "owner" };
    const member: TestUser = { sub: "member" };
    await request("/api/me", owner);
    await db.prepare("INSERT INTO memberships (household_id, user_id, role) VALUES (?, ?, 'member')").bind(HID, "member").run();
    const cats = await request(`/api/households/${HID}/categories`, owner);
    const foodId = (cats.body as any).categories.find((c: any) => c.name === "Food").id;
    const rentId = (cats.body as any).categories.find((c: any) => c.name === "Rent").id;

    await request(`/api/households/${HID}/expenses`, owner, jsonInit("POST", { amount_cents: 100, date: "2026-12-01", category_id: foodId, payer_id: "owner" }));
    await request(`/api/households/${HID}/expenses`, owner, jsonInit("POST", { amount_cents: 200, date: "2026-12-02", category_id: rentId, payer_id: "member" }));
    await request(`/api/households/${HID}/expenses`, owner, jsonInit("POST", { amount_cents: 300, date: "2026-12-03", category_id: foodId, payer_id: "member" }));

    const byCategory = await request(`/api/households/${HID}/expenses?category=${foodId}`, owner);
    expect(byCategory.status).toBe(200);
    expect((byCategory.body as any).expenses).toHaveLength(2);
    expect((byCategory.body as any).expenses.every((e: any) => e.category_id === foodId)).toBe(true);

    const byPayer = await request(`/api/households/${HID}/expenses?payer=member`, owner);
    expect((byPayer.body as any).expenses).toHaveLength(2);
    expect((byPayer.body as any).expenses.every((e: any) => e.payer_id === "member")).toBe(true);

    const byRange = await request(`/api/households/${HID}/expenses?from=2026-12-02&to=2026-12-03`, owner);
    expect((byRange.body as any).expenses).toHaveLength(2);
    expect((byRange.body as any).expenses.map((e: any) => e.date).sort()).toEqual(["2026-12-02", "2026-12-03"]);

    const badFrom = await request(`/api/households/${HID}/expenses?from=nope`, owner);
    expect(badFrom.status).toBe(400);
    const badCategory = await request(`/api/households/${HID}/expenses?category=nope`, owner);
    expect(badCategory.status).toBe(400);
  });

  test("inventory: add, low-stock flag, shopping list seed and check-off (FR-030, FR-031, FR-032)", async () => {
    const owner: TestUser = { sub: "owner" };
    await request("/api/me", owner);
    await db.prepare("INSERT INTO memberships (household_id, user_id, role) VALUES (?, ?, 'member')").bind(HID, "member").run();

    const created = await request(`/api/households/${HID}/inventory`, owner, jsonInit("POST", {
      name: "Milk",
      quantity: 1,
      unit: "L",
      location: "fridge",
      expiry: "2026-12-10",
      low_stock_threshold: 2,
    }));
    expect(created.status).toBe(201);
    expect((created.body as any).item).toMatchObject({ name: "Milk", quantity: 1, unit: "L", low_stock: true });

    const list = await request(`/api/households/${HID}/inventory?location=fridge`, owner);
    expect(list.status).toBe(200);
    expect((list.body as any).items).toHaveLength(1);

    const lowOnly = await request(`/api/households/${HID}/inventory?low_stock=true`, owner);
    expect((lowOnly.body as any).items).toHaveLength(1);

    const seeded = await request(`/api/households/${HID}/shopping-list`, owner, jsonInit("POST", { from_low_stock: true }));
    expect(seeded.status).toBe(201);
    expect((seeded.body as any).items).toHaveLength(1);
    const shopId = (seeded.body as any).items[0].id;

    // duplicate seed is skipped
    const seededAgain = await request(`/api/households/${HID}/shopping-list`, owner, jsonInit("POST", { from_low_stock: true }));
    expect((seededAgain.body as any).items).toHaveLength(0);

    const checked = await request(`/api/households/${HID}/shopping-list/${shopId}`, owner, jsonInit("PATCH", { checked: true }));
    expect(checked.status).toBe(200);
    expect((checked.body as any).item.checked).toBe(1);

    const unchecked = await request(`/api/households/${HID}/shopping-list?checked=false`, owner);
    expect((unchecked.body as any).items).toHaveLength(0);

    const manual = await request(`/api/households/${HID}/shopping-list`, owner, jsonInit("POST", { name: "Bread", quantity: 2, unit: "loaf" }));
    expect(manual.status).toBe(201);

    const del = await request(`/api/households/${HID}/inventory/${(created.body as any).item.id}`, owner, { method: "DELETE", headers: { Origin: ORIGIN } });
    expect(del.status).toBe(204);

    // guest read-only
    await db.prepare("INSERT INTO memberships (household_id, user_id, role) VALUES (?, ?, 'guest')").bind(HID, "guest").run();
    const guestList = await request(`/api/households/${HID}/inventory`, { sub: "guest" });
    expect(guestList.status).toBe(200);
    const guestWrite = await request(`/api/households/${HID}/inventory`, { sub: "guest" }, jsonInit("POST", { name: "X", quantity: 1, unit: "u" }));
    expect(guestWrite.status).toBe(403);
  });

  test("calendar: create, range filter, recurrence advance, reminder due, guest read-only (FR-040, FR-041, FR-042)", async () => {
    const owner: TestUser = { sub: "owner" };
    await request("/api/me", owner);
    await db.prepare("INSERT INTO memberships (household_id, user_id, role) VALUES (?, ?, 'member')").bind(HID, "member").run();

    const start = new Date(Date.now() + 86400000).toISOString();
    const end = new Date(Date.now() + 2 * 86400000).toISOString();
    const created = await request(`/api/households/${HID}/calendar`, owner, jsonInit("POST", {
      title: "Standup",
      start_at: start,
      end_at: end,
      all_day: false,
      recurrence: "weekly",
      remind_at: new Date(Date.now() - 1000).toISOString(),
    }));
    expect(created.status).toBe(201);
    expect((created.body as any).event).toMatchObject({ title: "Standup", recurrence: "weekly", reminder_due: true });
    const eventId = (created.body as any).event.id;

    const list = await request(`/api/households/${HID}/calendar`, owner);
    expect(list.status).toBe(200);
    expect((list.body as any).events).toHaveLength(1);

    const ranged = await request(`/api/households/${HID}/calendar?from=${encodeURIComponent(start)}`, owner);
    expect((ranged.body as any).events).toHaveLength(1);

    const reminders = await request(`/api/households/${HID}/calendar?reminders=true`, owner);
    expect((reminders.body as any).reminders).toHaveLength(1);

    const acked = await request(`/api/households/${HID}/calendar/${eventId}`, owner, jsonInit("PATCH", { reminded: true }));
    expect(acked.status).toBe(200);
    expect((acked.body as any).event.reminded).toBe(true);

    const advanced = await request(`/api/households/${HID}/calendar/${eventId}/advance`, owner, { method: "POST", headers: { Origin: ORIGIN } });
    expect(advanced.status).toBe(201);
    expect((advanced.body as any).event.title).toBe("Standup");

    const nonRecurring = await request(`/api/households/${HID}/calendar`, owner, jsonInit("POST", { title: "One-off", start_at: start }));
    const nrId = (nonRecurring.body as any).event.id;
    const badAdvance = await request(`/api/households/${HID}/calendar/${nrId}/advance`, owner, { method: "POST", headers: { Origin: ORIGIN } });
    expect(badAdvance.status).toBe(400);

    const del = await request(`/api/households/${HID}/calendar/${eventId}`, owner, { method: "DELETE", headers: { Origin: ORIGIN } });
    expect(del.status).toBe(204);

    // guest read-only
    await db.prepare("INSERT INTO memberships (household_id, user_id, role) VALUES (?, ?, 'guest')").bind(HID, "guest").run();
    const guestList = await request(`/api/households/${HID}/calendar`, { sub: "guest" });
    expect(guestList.status).toBe(200);
    const guestWrite = await request(`/api/households/${HID}/calendar`, { sub: "guest" }, jsonInit("POST", { title: "X", start_at: start }));
    expect(guestWrite.status).toBe(403);
  });

  test("notifications: create via expense split, unread count, mark read, read-all (FR-070)", async () => {
    const owner: TestUser = { sub: "owner" };
    const member: TestUser = { sub: "member" };
    await request("/api/me", owner);
    await db.prepare("INSERT INTO memberships (household_id, user_id, role) VALUES (?, ?, 'member')").bind(HID, "member").run();

    const cats = await request(`/api/households/${HID}/categories`, owner);
    const foodId = (cats.body as any).categories[0].id;
    const exp = await request(`/api/households/${HID}/expenses`, owner, jsonInit("POST", { amount_cents: 1000, date: "2026-12-02", category_id: foodId }));
    expect(exp.status).toBe(201);

    // member should have a notification
    const list = await request("/api/notifications", member);
    expect(list.status).toBe(200);
    expect((list.body as any).notifications.length).toBe(1);
    const notifId = (list.body as any).notifications[0].id;

    const count = await request("/api/notifications/unread-count", member);
    expect((count.body as any).count).toBe(1);

    const patched = await request(`/api/notifications/${notifId}`, member, jsonInit("PATCH", { read: true }));
    expect(patched.status).toBe(200);
    expect((patched.body as any).notification.read).toBe(1);

    const count2 = await request("/api/notifications/unread-count", member);
    expect((count2.body as any).count).toBe(0);

    // owner marks all read (none unread) -> ok
    const all = await request("/api/notifications/read-all", owner, { method: "POST", headers: { Origin: ORIGIN } });
    expect(all.status).toBe(200);

    // foreign user cannot mark another's notification
    const foreign = await request(`/api/notifications/${notifId}`, owner, jsonInit("PATCH", { read: true }));
    expect(foreign.status).toBe(404);
  });

  test("recurring bill: advance generates next instance; non-recurring rejected (FR-023)", async () => {
    const owner: TestUser = { sub: "owner" };
    await request("/api/me", owner);
    const cats = await request(`/api/households/${HID}/categories`, owner);
    const foodId = (cats.body as any).categories[0].id;
    const created = await request(`/api/households/${HID}/expenses`, owner, jsonInit("POST", {
      amount_cents: 500,
      date: "2026-12-02",
      category_id: foodId,
      recurrence: "monthly",
    }));
    expect(created.status).toBe(201);
    const id = (created.body as any).expense.id;
    const advanced = await request(`/api/households/${HID}/expenses/${id}/advance`, owner, { method: "POST", headers: { Origin: ORIGIN } });
    expect(advanced.status).toBe(201);
    expect((advanced.body as any).expense.date).toBe("2027-01-02");

    const oneoff = await request(`/api/households/${HID}/expenses`, owner, jsonInit("POST", { amount_cents: 100, date: "2026-12-02", category_id: foodId }));
    const oid = (oneoff.body as any).expense.id;
    const bad = await request(`/api/households/${HID}/expenses/${oid}/advance`, owner, { method: "POST", headers: { Origin: ORIGIN } });
    expect(bad.status).toBe(400);
  });

  test("recurring bill reminders surface in-app and notify once (FR-023, FR-070)", async () => {
    const owner: TestUser = { sub: "owner" };
    const member: TestUser = { sub: "member" };
    await request("/api/me", owner);
    await db.prepare("INSERT INTO memberships (household_id, user_id, role) VALUES (?, ?, 'member')").bind(HID, "member").run();
    const cats = await request(`/api/households/${HID}/categories`, owner);
    const foodId = (cats.body as any).categories[0].id;
    const created = await request(`/api/households/${HID}/expenses`, owner, jsonInit("POST", {
      amount_cents: 500,
      date: "2026-12-02",
      category_id: foodId,
      recurrence: "monthly",
      remind_at: new Date(Date.now() - 1000).toISOString(),
    }));
    expect(created.status).toBe(201);
    const expenseId = (created.body as any).expense.id;

    const list = await request(`/api/households/${HID}/expenses`, owner);
    expect((list.body as any).expenses.find((e: any) => e.id === expenseId).reminder_due).toBe(true);

    const reminders = await request(`/api/households/${HID}/expenses?reminders=true`, owner);
    expect(reminders.status).toBe(200);
    expect((reminders.body as any).reminders).toHaveLength(1);
    expect((reminders.body as any).reminders[0]).toMatchObject({ id: expenseId, amount_cents: 500 });

    const ownerNotifs = await request("/api/notifications", owner);
    const billNotifs = (ownerNotifs.body as any).notifications.filter((n: any) => n.type === "bill.reminder");
    expect(billNotifs).toHaveLength(1);
    expect(JSON.parse(billNotifs[0].payload_json).expense_id).toBe(expenseId);

    // A second check does not duplicate the notification.
    await request(`/api/households/${HID}/expenses?reminders=true`, owner);
    const ownerNotifs2 = await request("/api/notifications", owner);
    expect((ownerNotifs2.body as any).notifications.filter((n: any) => n.type === "bill.reminder")).toHaveLength(1);

    // Another member checking gets their own reminder notification.
    const memberReminders = await request(`/api/households/${HID}/expenses?reminders=true`, member);
    expect((memberReminders.body as any).reminders).toHaveLength(1);
    const memberNotifs = await request("/api/notifications", member);
    expect((memberNotifs.body as any).notifications.filter((n: any) => n.type === "bill.reminder")).toHaveLength(1);

    // A future reminder is not due and is not listed.
    await request(`/api/households/${HID}/expenses`, owner, jsonInit("POST", {
      amount_cents: 100,
      date: "2026-12-02",
      category_id: foodId,
      remind_at: new Date(Date.now() + 86400000).toISOString(),
    }));
    const reminders2 = await request(`/api/households/${HID}/expenses?reminders=true`, owner);
    expect((reminders2.body as any).reminders).toHaveLength(1);

    // Acknowledging clears the reminder from the list.
    const ack = await request(`/api/households/${HID}/expenses/${expenseId}`, owner, jsonInit("PATCH", { reminded: true }));
    expect(ack.status).toBe(200);
    const reminders3 = await request(`/api/households/${HID}/expenses?reminders=true`, owner);
    expect((reminders3.body as any).reminders).toHaveLength(0);
  });

  test("maintenance: CRUD, isolation, provider and attachments (FR-050, FR-051, FR-052)", async () => {
    const owner: TestUser = { sub: "owner" };
    const member: TestUser = { sub: "member" };
    const guest: TestUser = { sub: "guest" };
    await request("/api/me", owner);
    await db.prepare("INSERT INTO memberships (household_id, user_id, role) VALUES (?, ?, 'member')").bind(HID, "member").run();
    await db.prepare("INSERT INTO memberships (household_id, user_id, role) VALUES (?, ?, 'guest')").bind(HID, "guest").run();

    // provider CRUD
    const prov = await request(`/api/households/${HID}/maintenance/providers`, owner, jsonInit("POST", { name: "Acme HVAC", contact: "acme@example.com" }));
    expect(prov.status).toBe(201);
    const providerId = (prov.body as any).provider.id;
    const dup = await request(`/api/households/${HID}/maintenance/providers`, owner, jsonInit("POST", { name: "acme hvac" }));
    expect(dup.status).toBe(409);
    const plist = await request(`/api/households/${HID}/maintenance/providers`, owner);
    expect((plist.body as any).providers).toHaveLength(1);

    // create entry
    const created = await request(`/api/households/${HID}/maintenance`, owner, jsonInit("POST", {
      item: "HVAC filter",
      performed_at: "2026-12-01",
      cost_cents: 2500,
      provider_id: providerId,
      next_due_at: "2027-03-01",
      notes: "replaced",
    }));
    expect(created.status).toBe(201);
    const entryId = (created.body as any).entry.id;
    expect((created.body as any).entry.provider_id).toBe(providerId);

    // validation
    const bad = await request(`/api/households/${HID}/maintenance`, owner, jsonInit("POST", { item: "X", performed_at: "nope" }));
    expect(bad.status).toBe(400);
    const badCost = await request(`/api/households/${HID}/maintenance`, owner, jsonInit("POST", { item: "X", performed_at: "2026-12-01", cost_cents: -1 }));
    expect(badCost.status).toBe(400);

    // list + filter
    const list = await request(`/api/households/${HID}/maintenance`, owner);
    expect(list.status).toBe(200);
    expect((list.body as any).entries).toHaveLength(1);
    const filtered = await request(`/api/households/${HID}/maintenance?item=HVAC`, owner);
    expect((filtered.body as any).entries).toHaveLength(1);

    // guest cannot write
    const guestWrite = await request(`/api/households/${HID}/maintenance`, { sub: "guest" }, jsonInit("POST", { item: "X", performed_at: "2026-12-01" }));
    expect(guestWrite.status).toBe(403);

    // foreign origin blocked
    const foreign = await request(`/api/households/${HID}/maintenance`, owner, { method: "POST", headers: { "Content-Type": "application/json", Origin: "http://evil.example" }, body: JSON.stringify({ item: "X", performed_at: "2026-12-01" }) });
    expect(foreign.status).toBe(403);

    // patch
    const patched = await request(`/api/households/${HID}/maintenance/${entryId}`, owner, jsonInit("PATCH", { notes: "updated", next_due_at: null }));
    expect(patched.status).toBe(200);
    expect((patched.body as any).entry.notes).toBe("updated");
    expect((patched.body as any).entry.next_due_at).toBeNull();

    // attachment upload + list + delete
    const ownerCtx = { db, auth: { getUser: async () => owner }, origin: ORIGIN };
    const form = new FormData();
    form.append("file", new File([new Uint8Array([1, 2, 3])], "m.png", { type: "image/png" }));
    const up = await handle(new Request(`${ORIGIN}/api/households/${HID}/maintenance/${entryId}/attachments`, { method: "POST", headers: { Origin: ORIGIN }, body: form }), ownerCtx);
    expect(up.status).toBe(201);
    const attId = ((await up.json()) as any).attachment.id;
    const attList = await request(`/api/households/${HID}/maintenance/${entryId}/attachments`, owner);
    expect((attList.body as any).attachments).toHaveLength(1);
    const attDel = await handle(new Request(`${ORIGIN}/api/households/${HID}/maintenance/${entryId}/attachments/${attId}`, { method: "DELETE", headers: { Origin: ORIGIN } }), ownerCtx);
    expect(attDel.status).toBe(204);

    // provider in use block
    const delProv = await request(`/api/households/${HID}/maintenance/providers/${providerId}`, owner, { method: "DELETE", headers: { Origin: ORIGIN } });
    expect(delProv.status).toBe(409);
    expect((delProv.body as any).error.code).toBe("provider_in_use");

    // delete entry cascades
    const del = await request(`/api/households/${HID}/maintenance/${entryId}`, owner, { method: "DELETE", headers: { Origin: ORIGIN } });
    expect(del.status).toBe(204);
    const gone = await request(`/api/households/${HID}/maintenance/${entryId}`, owner);
    expect(gone.status).toBe(404);

    // now provider can be deleted
    const delProv2 = await request(`/api/households/${HID}/maintenance/providers/${providerId}`, owner, { method: "DELETE", headers: { Origin: ORIGIN } });
    expect(delProv2.status).toBe(204);

    // household isolation: member of another household cannot see
    // (create a second household owned by 'other')
    await ensureDefaultHousehold(db, "other");
    const otherHid = "personal-other";
    const otherList = await request(`/api/households/${otherHid}/maintenance`, { sub: "other" });
    expect((otherList.body as any).entries).toEqual([]);
  });

  test("notification preferences: opt-in, list, unsubscribe (FR-071)", async () => {
    const owner: TestUser = { sub: "owner", email: "owner@example.com" };
    await request("/api/me", owner);
    const list = await request("/api/notification-preferences", owner);
    expect(list.status).toBe(200);
    expect((list.body as any).preferences).toHaveLength(7);
    expect((list.body as any).preferences.every((p: any) => p.enabled === false)).toBe(true);

    const patch = await request("/api/notification-preferences", owner, jsonInit("PATCH", { type: "bill.reminder", enabled: true }));
    expect(patch.status).toBe(200);
    const list2 = await request("/api/notification-preferences", owner);
    const bill = (list2.body as any).preferences.find((p: any) => p.type === "bill.reminder");
    expect(bill.enabled).toBe(true);

    // foreign origin blocked
    const foreign = await request("/api/notification-preferences", owner, { method: "PATCH", headers: { "Content-Type": "application/json", Origin: "http://evil.example" }, body: JSON.stringify({ type: "bill.reminder", enabled: false }) });
    expect(foreign.status).toBe(403);

    // unsubscribe via signed token (HMAC, no login)
    const { makeUnsubscribeToken } = await import("./handler.ts");
    const token = await makeUnsubscribeToken("dev-secret", "owner", "bill.reminder", Date.now() + 60_000);
    const unsub = await request(`/api/notifications/unsubscribe?token=${encodeURIComponent(token)}`, null);
    expect(unsub.status).toBe(200);
    const list3 = await request("/api/notification-preferences", owner);
    const bill2 = (list3.body as any).preferences.find((p: any) => p.type === "bill.reminder");
    expect(bill2.enabled).toBe(false);

    const missing = await request("/api/notifications/unsubscribe", null);
    expect(missing.status).toBe(400);
  });

  test("receipts: upload, download, delete (FR-060)", async () => {
    const owner: TestUser = { sub: "owner" };
    const member: TestUser = { sub: "member" };
    const guest: TestUser = { sub: "guest" };
    await request("/api/me", owner);
    await db.prepare("INSERT INTO memberships (household_id, user_id, role) VALUES (?, ?, 'member')").bind(HID, "member").run();
    await db.prepare("INSERT INTO memberships (household_id, user_id, role) VALUES (?, ?, 'guest')").bind(HID, "guest").run();

    const cats = await request(`/api/households/${HID}/categories`, owner);
    const catId = (cats.body as any).categories[0].id;
    const created = await request(`/api/households/${HID}/expenses`, owner, jsonInit("POST", { amount_cents: 1000, date: "2026-12-02", category_id: catId }));
    expect(created.status).toBe(201);
    const expenseId = (created.body as any).expense.id;

    const ownerCtx = { db, auth: { getUser: async () => owner }, origin: ORIGIN };
    const memberCtx = { db, auth: { getUser: async () => member }, origin: ORIGIN };
    const guestCtx = { db, auth: { getUser: async () => guest }, origin: ORIGIN };

    // missing file
    const emptyForm = new FormData();
    const noFile = await handle(
      new Request(`${ORIGIN}/api/households/${HID}/expenses/${expenseId}/receipt`, { method: "POST", headers: { Origin: ORIGIN }, body: emptyForm }),
      ownerCtx,
    );
    expect(noFile.status).toBe(400);

    // unsupported content type
    const badForm = new FormData();
    badForm.append("file", new File(["x"], "note.txt", { type: "text/plain" }));
    const badType = await handle(
      new Request(`${ORIGIN}/api/households/${HID}/expenses/${expenseId}/receipt`, { method: "POST", headers: { Origin: ORIGIN }, body: badForm }),
      ownerCtx,
    );
    expect(badType.status).toBe(400);

    // guest cannot upload
    const guestForm = new FormData();
    guestForm.append("file", new File([new Uint8Array([1, 2, 3])], "g.png", { type: "image/png" }));
    const guestUp = await handle(
      new Request(`${ORIGIN}/api/households/${HID}/expenses/${expenseId}/receipt`, { method: "POST", headers: { Origin: ORIGIN }, body: guestForm }),
      guestCtx,
    );
    expect(guestUp.status).toBe(403);

    // image upload succeeds
    const form = new FormData();
    form.append("file", new File([new Uint8Array([1, 2, 3, 4])], "r.png", { type: "image/png" }));
    const up = await handle(
      new Request(`${ORIGIN}/api/households/${HID}/expenses/${expenseId}/receipt`, { method: "POST", headers: { Origin: ORIGIN }, body: form }),
      ownerCtx,
    );
    expect(up.status).toBe(201);
    const receipt = ((await up.json()) as any).receipt;
    expect(receipt).toMatchObject({
      filename: "r.png",
      content_type: "image/png",
      size_bytes: 4,
      expense_id: expenseId,
      uploaded_by: "owner",
    });

    // pdf upload succeeds
    const pdfForm = new FormData();
    pdfForm.append("file", new File([new Uint8Array([9, 9])], "r.pdf", { type: "application/pdf" }));
    const pdfUp = await handle(
      new Request(`${ORIGIN}/api/households/${HID}/expenses/${expenseId}/receipt`, { method: "POST", headers: { Origin: ORIGIN }, body: pdfForm }),
      ownerCtx,
    );
    expect(pdfUp.status).toBe(201);
    const pdfReceipt = ((await pdfUp.json()) as any).receipt;
    expect(pdfReceipt).toMatchObject({ filename: "r.pdf", content_type: "application/pdf", size_bytes: 2 });

    // download streams bytes and content type
    const dl = await handle(
      new Request(`${ORIGIN}/api/households/${HID}/receipts/${receipt.id}`),
      ownerCtx,
    );
    expect(dl.status).toBe(200);
    expect(dl.headers.get("content-type")).toBe("image/png");
    const got = new Uint8Array(await dl.arrayBuffer());
    expect([...got]).toEqual([1, 2, 3, 4]);

    // non-owner/non-uploader cannot delete
    const forbiddenDelete = await handle(
      new Request(`${ORIGIN}/api/households/${HID}/receipts/${receipt.id}`, { method: "DELETE", headers: { Origin: ORIGIN } }),
      memberCtx,
    );
    expect(forbiddenDelete.status).toBe(403);

    // owner deletes
    const del = await handle(
      new Request(`${ORIGIN}/api/households/${HID}/receipts/${receipt.id}`, { method: "DELETE", headers: { Origin: ORIGIN } }),
      ownerCtx,
    );
    expect(del.status).toBe(204);

    const after = await handle(
      new Request(`${ORIGIN}/api/households/${HID}/receipts/${receipt.id}`),
      ownerCtx,
    );
    expect(after.status).toBe(404);

    // uploader can delete their own upload
    const form2 = new FormData();
    form2.append("file", new File([new Uint8Array([7])], "mine.png", { type: "image/png" }));
    const up2 = await handle(
      new Request(`${ORIGIN}/api/households/${HID}/expenses/${expenseId}/receipt`, { method: "POST", headers: { Origin: ORIGIN }, body: form2 }),
      memberCtx,
    );
    expect(up2.status).toBe(201);
    const r2 = ((await up2.json()) as any).receipt;
    const selfDelete = await handle(
      new Request(`${ORIGIN}/api/households/${HID}/receipts/${r2.id}`, { method: "DELETE", headers: { Origin: ORIGIN } }),
      memberCtx,
    );
    expect(selfDelete.status).toBe(204);
  });

  test("inventory PATCH updates fields, low-stock flag and validation (FR-030, FR-031)", async () => {
    const owner: TestUser = { sub: "owner" };
    await request("/api/me", owner);
    const created = await request(`/api/households/${HID}/inventory`, owner, jsonInit("POST", {
      name: "Milk", quantity: 1, unit: "L", location: "fridge", expiry: "2026-12-10", low_stock_threshold: 2,
    }));
    expect(created.status).toBe(201);
    const id = (created.body as any).item.id;

    const patched = await request(`/api/households/${HID}/inventory/${id}`, owner, jsonInit("PATCH", {
      name: "Whole Milk", quantity: 5, unit: "L", location: "pantry", expiry: null, low_stock_threshold: null,
    }));
    expect(patched.status).toBe(200);
    expect((patched.body as any).item).toMatchObject({ name: "Whole Milk", quantity: 5, location: "pantry", expiry: null, low_stock_threshold: null, low_stock: false });

    const badQty = await request(`/api/households/${HID}/inventory/${id}`, owner, jsonInit("PATCH", { quantity: -1 }));
    expect(badQty.status).toBe(400);
    const badExpiry = await request(`/api/households/${HID}/inventory/${id}`, owner, jsonInit("PATCH", { expiry: "not-a-date" }));
    expect(badExpiry.status).toBe(400);
    const badThreshold = await request(`/api/households/${HID}/inventory/${id}`, owner, jsonInit("PATCH", { low_stock_threshold: -2 }));
    expect(badThreshold.status).toBe(400);
    const empty = await request(`/api/households/${HID}/inventory/${id}`, owner, jsonInit("PATCH", {}));
    expect(empty.status).toBe(400);
    const missing = await request(`/api/households/${HID}/inventory/9999`, owner, jsonInit("PATCH", { quantity: 1 }));
    expect(missing.status).toBe(404);

    // guest cannot patch
    await db.prepare("INSERT INTO memberships (household_id, user_id, role) VALUES (?, ?, 'guest')").bind(HID, "guest").run();
    const guestPatch = await request(`/api/households/${HID}/inventory/${id}`, { sub: "guest" }, jsonInit("PATCH", { quantity: 1 }));
    expect(guestPatch.status).toBe(403);
  });

  test("calendar PATCH updates fields, recurrence, reminders and validation (FR-040, FR-041, FR-042)", async () => {
    const owner: TestUser = { sub: "owner" };
    await request("/api/me", owner);
    const start = new Date(Date.now() + 86400000).toISOString();
    const end = new Date(Date.now() + 2 * 86400000).toISOString();
    const created = await request(`/api/households/${HID}/calendar`, owner, jsonInit("POST", {
      title: "Standup", start_at: start, end_at: end, all_day: false, recurrence: "weekly", remind_at: new Date(Date.now() - 1000).toISOString(),
    }));
    expect(created.status).toBe(201);
    const id = (created.body as any).event.id;

    const patched = await request(`/api/households/${HID}/calendar/${id}`, owner, jsonInit("PATCH", {
      title: "Sync", description: "daily sync", start_at: start, end_at: null, all_day: true,
      recurrence: "monthly", remind_at: null, reminded: true,
    }));
    expect(patched.status).toBe(200);
    expect((patched.body as any).event).toMatchObject({ title: "Sync", description: "daily sync", all_day: true, recurrence: "monthly", remind_at: null, reminded: true });

    const badTitle = await request(`/api/households/${HID}/calendar/${id}`, owner, jsonInit("PATCH", { title: "" }));
    expect(badTitle.status).toBe(400);
    const badStart = await request(`/api/households/${HID}/calendar/${id}`, owner, jsonInit("PATCH", { start_at: "nope" }));
    expect(badStart.status).toBe(400);
    const badEnd = await request(`/api/households/${HID}/calendar/${id}`, owner, jsonInit("PATCH", { end_at: "nope" }));
    expect(badEnd.status).toBe(400);
    const badRecurrence = await request(`/api/households/${HID}/calendar/${id}`, owner, jsonInit("PATCH", { recurrence: "yearly" }));
    expect(badRecurrence.status).toBe(400);
    const badRemind = await request(`/api/households/${HID}/calendar/${id}`, owner, jsonInit("PATCH", { remind_at: "nope" }));
    expect(badRemind.status).toBe(400);
    const empty = await request(`/api/households/${HID}/calendar/${id}`, owner, jsonInit("PATCH", {}));
    expect(empty.status).toBe(400);
    const missing = await request(`/api/households/${HID}/calendar/9999`, owner, jsonInit("PATCH", { title: "X" }));
    expect(missing.status).toBe(404);

    // guest cannot patch
    await db.prepare("INSERT INTO memberships (household_id, user_id, role) VALUES (?, ?, 'guest')").bind(HID, "guest").run();
    const guestPatch = await request(`/api/households/${HID}/calendar/${id}`, { sub: "guest" }, jsonInit("PATCH", { title: "X" }));
    expect(guestPatch.status).toBe(403);
  });

  test("expense PATCH recurrence, remind_at, reminded and validation (FR-020, FR-023)", async () => {
    const owner: TestUser = { sub: "owner" };
    const member: TestUser = { sub: "member" };
    await request("/api/me", owner);
    await db.prepare("INSERT INTO memberships (household_id, user_id, role) VALUES (?, ?, 'member')").bind(HID, "member").run();
    const cats = await request(`/api/households/${HID}/categories`, owner);
    const foodId = (cats.body as any).categories.find((c: any) => c.name === "Food").id;
    const created = await request(`/api/households/${HID}/expenses`, owner, jsonInit("POST", {
      amount_cents: 500, date: "2026-12-02", category_id: foodId, recurrence: "monthly", remind_at: "2026-12-01",
    }));
    expect(created.status).toBe(201);
    const id = (created.body as any).expense.id;

    const patched = await request(`/api/households/${HID}/expenses/${id}`, owner, jsonInit("PATCH", {
      recurrence: "weekly", remind_at: "2026-12-05", reminded: true, notes: "rent",
    }));
    expect(patched.status).toBe(200);
    expect((patched.body as any).expense).toMatchObject({ recurrence: "weekly", remind_at: "2026-12-05", reminded: 1, notes: "rent" });

    // disable recurrence / reminder
    const cleared = await request(`/api/households/${HID}/expenses/${id}`, owner, jsonInit("PATCH", { recurrence: "none", remind_at: null, reminded: false }));
    expect(cleared.status).toBe(200);
    expect((cleared.body as any).expense).toMatchObject({ recurrence: null, remind_at: null, reminded: 0 });

    const badRecurrence = await request(`/api/households/${HID}/expenses/${id}`, owner, jsonInit("PATCH", { recurrence: "yearly" }));
    expect(badRecurrence.status).toBe(400);
    const badRemind = await request(`/api/households/${HID}/expenses/${id}`, owner, jsonInit("PATCH", { remind_at: "nope" }));
    expect(badRemind.status).toBe(400);
    const missing = await request(`/api/households/${HID}/expenses/9999`, owner, jsonInit("PATCH", { notes: "x" }));
    expect(missing.status).toBe(404);

    // non-owner/non-creator cannot patch
    const memberPatch = await request(`/api/households/${HID}/expenses/${id}`, member, jsonInit("PATCH", { notes: "x" }));
    expect(memberPatch.status).toBe(403);

    // advancing a non-recurring expense is rejected
    const adv = await request(`/api/households/${HID}/expenses/${id}/advance`, owner, { method: "POST", headers: { Origin: ORIGIN } });
    expect(adv.status).toBe(400);
  });

  test("reminder due flag and recurrence advance generate next instance (FR-023, FR-041, FR-042)", async () => {
    const owner: TestUser = { sub: "owner" };
    await request("/api/me", owner);
    const cats = await request(`/api/households/${HID}/categories`, owner);
    const foodId = (cats.body as any).categories[0].id;
    // recurring bill with a past remind_at -> reminder_due true
    const bill = await request(`/api/households/${HID}/expenses`, owner, jsonInit("POST", {
      amount_cents: 100, date: "2026-12-02", category_id: foodId, recurrence: "monthly", remind_at: new Date(Date.now() - 1000).toISOString(),
    }));
    expect(bill.status).toBe(201);
    expect((bill.body as any).expense.remind_at).toBeTruthy();
    const billId = (bill.body as any).expense.id;
    const adv = await request(`/api/households/${HID}/expenses/${billId}/advance`, owner, { method: "POST", headers: { Origin: ORIGIN } });
    expect(adv.status).toBe(201);
    expect((adv.body as any).expense.date).toBe("2027-01-02");

    // recurring event advance generates next instance
    const start = new Date(Date.now() + 86400000).toISOString();
    const ev = await request(`/api/households/${HID}/calendar`, owner, jsonInit("POST", { title: "E", start_at: start, recurrence: "weekly" }));
    const evId = (ev.body as any).event.id;
    const eAdv = await request(`/api/households/${HID}/calendar/${evId}/advance`, owner, { method: "POST", headers: { Origin: ORIGIN } });
    expect(eAdv.status).toBe(201);
    expect((eAdv.body as any).event.title).toBe("E");
    const list = await request(`/api/households/${HID}/calendar`, owner);
    expect((list.body as any).events.length).toBe(2);
  });

  test("advancing a recurring bill retires the source instance (FR-023)", async () => {
    const owner: TestUser = { sub: "advance-bill-owner" };
    await request("/api/me", owner);
    const hh = await request("/api/households", owner, jsonInit("POST", { name: "Advance Bills" }));
    const hid = (hh.body as any).household.id;
    const cats = await request(`/api/households/${hid}/categories`, owner);
    const categoryId = (cats.body as any).categories[0].id;
    const bill = await request(`/api/households/${hid}/expenses`, owner, jsonInit("POST", {
      amount_cents: 725, date: "2027-02-01", category_id: categoryId, recurrence: "monthly", remind_at: "2027-02-01",
    }));
    expect(bill.status).toBe(201);
    const billId = (bill.body as any).expense.id;

    const first = await request(`/api/households/${hid}/expenses/${billId}/advance`, owner, { method: "POST", headers: { Origin: ORIGIN } });
    expect(first.status).toBe(201);
    expect((first.body as any).expense).toMatchObject({ date: "2027-03-01", remind_at: "2027-03-01", recurrence: "monthly", reminded: 0 });

    // The copy owns the recurrence, so the source can no longer be advanced and
    // no duplicate instance is created.
    const again = await request(`/api/households/${hid}/expenses/${billId}/advance`, owner, { method: "POST", headers: { Origin: ORIGIN } });
    expect(again.status).toBe(400);
    const list = await request(`/api/households/${hid}/expenses`, owner);
    const expenses = (list.body as any).expenses as any[];
    expect(expenses.map((e) => e.date)).toEqual(["2027-03-01", "2027-02-01"]);
    expect(expenses.find((e) => e.id === billId)).toMatchObject({ recurrence: null, reminded: 1 });
  });

  test("advancing an all-day recurring event keeps date-only values and retires the source (FR-042)", async () => {
    const owner: TestUser = { sub: "advance-event-owner" };
    await request("/api/me", owner);
    const hh = await request("/api/households", owner, jsonInit("POST", { name: "Advance Events" }));
    const hid = (hh.body as any).household.id;
    const ev = await request(`/api/households/${hid}/calendar`, owner, jsonInit("POST", {
      title: "Bin day", start_at: "2027-02-01", end_at: "2027-02-01", all_day: true, recurrence: "weekly", remind_at: "2027-02-01",
    }));
    expect(ev.status).toBe(201);
    const evId = (ev.body as any).event.id;

    const next = await request(`/api/households/${hid}/calendar/${evId}/advance`, owner, { method: "POST", headers: { Origin: ORIGIN } });
    expect(next.status).toBe(201);
    expect((next.body as any).event).toMatchObject({ start_at: "2027-02-08", end_at: "2027-02-08", remind_at: "2027-02-08", recurrence: "weekly" });

    const again = await request(`/api/households/${hid}/calendar/${evId}/advance`, owner, { method: "POST", headers: { Origin: ORIGIN } });
    expect(again.status).toBe(400);
    const list = await request(`/api/households/${hid}/calendar`, owner);
    const events = (list.body as any).events as any[];
    expect(events.map((e) => e.start_at)).toEqual(["2027-02-01", "2027-02-08"]);
    expect(events.find((e) => e.id === evId)).toMatchObject({ recurrence: null, reminded: true });
  });

  test("members newly added to an expense's splits are notified (FR-020, FR-070)", async () => {
    const owner: TestUser = { sub: "split-edit-owner" };
    const member: TestUser = { sub: "split-edit-member" };
    await request("/api/me", owner);
    await request("/api/me", member);
    const hh = await request("/api/households", owner, jsonInit("POST", { name: "Split Edits" }));
    const hid = (hh.body as any).household.id;
    const invite = await request(`/api/households/${hid}/invites`, owner, jsonInit("POST", { role: "member" }));
    const accepted = await request(`/api/invites/${(invite.body as any).invite.id}/accept`, member, { method: "POST", headers: { Origin: ORIGIN } });
    expect(accepted.status).toBe(200);
    const cats = await request(`/api/households/${hid}/categories`, owner);
    const categoryId = (cats.body as any).categories[0].id;

    const created = await request(`/api/households/${hid}/expenses`, owner, jsonInit("POST", {
      amount_cents: 900, date: "2026-12-03", category_id: categoryId, split_method: "percent",
      splits: [{ user_id: owner.sub, value: 100 }],
    }));
    expect(created.status).toBe(201);
    const expenseId = (created.body as any).expense.id;
    const before = await request("/api/notifications", member);
    expect((before.body as any).notifications).toHaveLength(0);

    // Moving the split to the member notifies them once.
    const patched = await request(`/api/households/${hid}/expenses/${expenseId}`, owner, jsonInit("PATCH", {
      splits: [{ user_id: member.sub, value: 100 }],
    }));
    expect(patched.status).toBe(200);
    const after = await request("/api/notifications", member);
    const splitNotifs = (after.body as any).notifications.filter((n: any) => n.type === "expense.split");
    expect(splitNotifs).toHaveLength(1);
    expect(JSON.parse(splitNotifs[0].payload_json)).toMatchObject({ expense_id: expenseId, amount_cents: 900 });

    // Re-saving the same splits does not notify again.
    await request(`/api/households/${hid}/expenses/${expenseId}`, owner, jsonInit("PATCH", { notes: "unchanged splits" }));
    const again = await request("/api/notifications", member);
    expect((again.body as any).notifications.filter((n: any) => n.type === "expense.split")).toHaveLength(1);
  });

  test("a completed date-only recurring task keeps a date-only next due date (FR-011)", async () => {
    const owner: TestUser = { sub: "advance-task-owner" };
    await request("/api/me", owner);
    const hh = await request("/api/households", owner, jsonInit("POST", { name: "Advance Tasks" }));
    const hid = (hh.body as any).household.id;
    const created = await request(`/api/households/${hid}/tasks`, owner, jsonInit("POST", { title: "Water plants", due_at: "2027-02-01", recurrence: "weekly" }));
    expect(created.status).toBe(201);
    const taskId = (created.body as any).task.id;

    await request(`/api/households/${hid}/tasks/${taskId}`, owner, jsonInit("PATCH", { completed: true }));
    const list = await request(`/api/households/${hid}/tasks`, owner);
    const dues = ((list.body as any).tasks as any[]).filter((t) => t.title === "Water plants").map((t) => t.due_at).sort();
    expect(dues).toEqual(["2027-02-01", "2027-02-08"]);
  });

  test("shopping list PATCH quantity and checked toggle (FR-032)", async () => {
    const owner: TestUser = { sub: "owner" };
    await request("/api/me", owner);
    const manual = await request(`/api/households/${HID}/shopping-list`, owner, jsonInit("POST", { name: "Bread", quantity: 2, unit: "loaf" }));
    const id = (manual.body as any).item.id;
    const patched = await request(`/api/households/${HID}/shopping-list/${id}`, owner, jsonInit("PATCH", { quantity: 4, checked: true }));
    expect(patched.status).toBe(200);
    expect((patched.body as any).item).toMatchObject({ quantity: 4, checked: 1 });
    const bad = await request(`/api/households/${HID}/shopping-list/${id}`, owner, jsonInit("PATCH", {}));
    expect(bad.status).toBe(400);
    const missing = await request(`/api/households/${HID}/shopping-list/9999`, owner, jsonInit("PATCH", { checked: true }));
    expect(missing.status).toBe(404);
  });

  test("notifications: task assignment triggers on create and reassign (FR-070)", async () => {
    const owner: TestUser = { sub: "owner" };
    const member: TestUser = { sub: "member" };
    await request("/api/me", owner);
    await db.prepare("INSERT INTO memberships (household_id, user_id, role) VALUES (?, ?, 'member')").bind(HID, "member").run();

    const created = await request(`/api/households/${HID}/tasks`, owner, jsonInit("POST", { title: "T", assignee_id: "member" }));
    expect(created.status).toBe(201);
    const list = await request("/api/notifications", member);
    expect(list.status).toBe(200);
    expect((list.body as any).notifications).toHaveLength(1);
    expect((list.body as any).notifications[0].type).toBe("task.assigned");
    const payload = JSON.parse((list.body as any).notifications[0].payload_json);
    expect(payload.title).toBe("T");

    // reassigning an existing task notifies the new assignee
    const taskId = (created.body as any).task.id;
    const patched = await request(`/api/households/${HID}/tasks/${taskId}`, owner, jsonInit("PATCH", { assignee_id: "member" }));
    expect(patched.status).toBe(200);
    const list2 = await request("/api/notifications", member);
    expect((list2.body as any).notifications).toHaveLength(2);
    expect((list2.body as any).notifications.every((n: any) => n.type === "task.assigned")).toBe(true);

    // assigning to self does not notify
    const selfTask = await request(`/api/households/${HID}/tasks`, owner, jsonInit("POST", { title: "Self", assignee_id: "owner" }));
    expect(selfTask.status).toBe(201);
    const ownerNotifs = await request("/api/notifications", owner);
    expect((ownerNotifs.body as any).notifications).toHaveLength(0);
  });

  test("notifications: low-stock triggers on create and update (FR-031, FR-070)", async () => {
    const owner: TestUser = { sub: "owner" };
    await request("/api/me", owner);

    const created = await request(`/api/households/${HID}/inventory`, owner, jsonInit("POST", {
      name: "Milk", quantity: 1, unit: "L", low_stock_threshold: 2,
    }));
    expect(created.status).toBe(201);
    expect((created.body as any).item.low_stock).toBe(true);
    const notifs = await request("/api/notifications", owner);
    expect((notifs.body as any).notifications).toHaveLength(1);
    expect((notifs.body as any).notifications[0].type).toBe("inventory.low_stock");

    // patching into a low-stock state notifies again
    const ok = await request(`/api/households/${HID}/inventory`, owner, jsonInit("POST", { name: "Bread", quantity: 5, unit: "loaf", low_stock_threshold: 2 }));
    const breadId = (ok.body as any).item.id;
    await request(`/api/households/${HID}/inventory/${breadId}`, owner, jsonInit("PATCH", { quantity: 1 }));
    const notifs2 = await request("/api/notifications", owner);
    expect((notifs2.body as any).notifications).toHaveLength(2);
    expect((notifs2.body as any).notifications.some((n: any) => n.type === "inventory.low_stock")).toBe(true);

    // non-low-stock create does not notify
    const plenty = await request(`/api/households/${HID}/inventory`, owner, jsonInit("POST", { name: "Rice", quantity: 10, unit: "kg", low_stock_threshold: 2 }));
    expect(plenty.status).toBe(201);
    const notifs3 = await request("/api/notifications", owner);
    expect((notifs3.body as any).notifications).toHaveLength(2);
  });

  test("notifications: reminder-due triggers on reminders check (FR-041, FR-070)", async () => {
    const owner: TestUser = { sub: "owner" };
    await request("/api/me", owner);
    const start = new Date(Date.now() + 86400000).toISOString();
    const created = await request(`/api/households/${HID}/calendar`, owner, jsonInit("POST", {
      title: "Standup", start_at: start, remind_at: new Date(Date.now() - 1000).toISOString(),
    }));
    expect(created.status).toBe(201);

    const reminders = await request(`/api/households/${HID}/calendar?reminders=true`, owner);
    expect(reminders.status).toBe(200);
    expect((reminders.body as any).reminders).toHaveLength(1);

    const notifs = await request("/api/notifications", owner);
    expect((notifs.body as any).notifications).toHaveLength(1);
    expect((notifs.body as any).notifications[0].type).toBe("reminder.due");
    const payload = JSON.parse((notifs.body as any).notifications[0].payload_json);
    expect(payload.title).toBe("Standup");

    // dedup: a second reminders check does not fire another notification for the same event
    const reminders2 = await request(`/api/households/${HID}/calendar?reminders=true`, owner);
    expect(reminders2.status).toBe(200);
    const notifs2 = await request("/api/notifications", owner);
    expect((notifs2.body as any).notifications).toHaveLength(1);
  });

  test("notifications: invite acceptance notifies inviter (FR-002, FR-070)", async () => {
    const owner: TestUser = { sub: "owner" };
    const guest: TestUser = { sub: "guest", email: "g@example.com" };
    await request("/api/me", owner);
    const inv = await request(`/api/households/${HID}/invites`, owner, jsonInit("POST", { role: "member" }));
    expect(inv.status).toBe(201);
    const token = (inv.body as any).invite.id;
    const acc = await request(`/api/invites/${token}/accept`, guest, { method: "POST", headers: { Origin: ORIGIN } });
    expect(acc.status).toBe(200);

    const notifs = await request("/api/notifications", owner);
    expect((notifs.body as any).notifications).toHaveLength(1);
    expect((notifs.body as any).notifications[0].type).toBe("invite.accepted");
    const payload = JSON.parse((notifs.body as any).notifications[0].payload_json);
    expect(payload.user_id).toBe("guest");
  });

  test("notifications: expense split notifies split members (FR-020, FR-070)", async () => {
    const owner: TestUser = { sub: "owner" };
    const member: TestUser = { sub: "member" };
    await request("/api/me", owner);
    await db.prepare("INSERT INTO memberships (household_id, user_id, role) VALUES (?, ?, 'member')").bind(HID, "member").run();
    const cats = await request(`/api/households/${HID}/categories`, owner);
    const foodId = (cats.body as any).categories[0].id;
    const exp = await request(`/api/households/${HID}/expenses`, owner, jsonInit("POST", { amount_cents: 1000, date: "2026-12-02", category_id: foodId }));
    expect(exp.status).toBe(201);
    const memberNotifs = await request("/api/notifications", member);
    expect((memberNotifs.body as any).notifications).toHaveLength(1);
    expect((memberNotifs.body as any).notifications[0].type).toBe("expense.split");
    const ownerNotifs = await request("/api/notifications", owner);
    expect((ownerNotifs.body as any).notifications).toHaveLength(0);
  });
});
describe("household-timezone reminder and due boundaries", () => {
  // 18:00 UTC on 2026-12-03 is 07:00 on 2026-12-04 in Etc/GMT-13 (UTC+13)
  // and 07:00 on 2026-12-03 in Etc/GMT+11 (UTC-11).
  const now = new Date("2026-12-03T18:00:00.000Z");

  test("a date-only bill reminder is due at local midnight, not UTC midnight", () => {
    expect(isReminderDue({ remind_at: "2026-12-04" }, "Etc/GMT-13", now)).toBe(true);
    expect(isReminderDue({ remind_at: "2026-12-04" }, "UTC", now)).toBe(false);
    expect(isReminderDue({ remind_at: "2026-12-05" }, "Etc/GMT-13", now)).toBe(false);
    expect(isReminderDue({ remind_at: "2026-12-03" }, "Etc/GMT+11", now)).toBe(true);
  });

  test("a wall-clock bill reminder is read in the household timezone", () => {
    // 09:00 local on 2026-12-03 in Etc/GMT+11 is 20:00 UTC, still in the future.
    expect(isReminderDue({ remind_at: "2026-12-03T09:00" }, "Etc/GMT+11", now)).toBe(false);
    expect(isReminderDue({ remind_at: "2026-12-03T09:00" }, "UTC", now)).toBe(true);
    expect(isReminderDue({ remind_at: "2026-12-02T23:00" }, "Etc/GMT+11", now)).toBe(true);
  });

  test("an explicit UTC instant ignores the household timezone", () => {
    expect(isReminderDue({ remind_at: "2026-12-03T18:00:00Z" }, "Etc/GMT-13", now)).toBe(true);
    expect(isReminderDue({ remind_at: "2026-12-03T18:00:01Z" }, "Etc/GMT-13", now)).toBe(false);
  });

  test("an acknowledged bill reminder is never due", () => {
    expect(isReminderDue({ remind_at: "2026-12-01", reminded: 1 }, "Etc/GMT-13", now)).toBe(false);
  });

  test("date-only due filters follow the household-local date", () => {
    expect(matchesDue({ due_at: "2026-12-03", status: "open" }, "today", "Etc/GMT+11", now)).toBe(true);
    expect(matchesDue({ due_at: "2026-12-03", status: "open" }, "overdue", "Etc/GMT+11", now)).toBe(false);
    expect(matchesDue({ due_at: "2026-12-02", status: "open" }, "overdue", "Etc/GMT+11", now)).toBe(true);
    expect(matchesDue({ due_at: "2026-12-02", status: "done" }, "overdue", "Etc/GMT+11", now)).toBe(false);
    expect(matchesDue({ due_at: "2026-12-04", status: "open" }, "today", "Etc/GMT-13", now)).toBe(true);
    expect(matchesDue({ due_at: "2026-12-03", status: "open" }, "overdue", "Etc/GMT-13", now)).toBe(true);
    expect(matchesDue({ due_at: "2026-12-05", status: "open" }, "today", "Etc/GMT-13", now)).toBe(false);
  });

  test("the week window covers seven household-local days from local midnight", () => {
    expect(matchesDue({ due_at: "2026-12-03", status: "open" }, "week", "Etc/GMT+11", now)).toBe(true);
    expect(matchesDue({ due_at: "2026-12-09T23:59", status: "open" }, "week", "Etc/GMT+11", now)).toBe(true);
    expect(matchesDue({ due_at: "2026-12-10T00:00", status: "open" }, "week", "Etc/GMT+11", now)).toBe(false);
  });

  test("wall-clock due values cross local midnight with the household timezone", () => {
    expect(matchesDue({ due_at: "2026-12-03T23:00", status: "open" }, "today", "Etc/GMT+11", now)).toBe(true);
    expect(matchesDue({ due_at: "2026-12-04T01:00", status: "open" }, "today", "Etc/GMT+11", now)).toBe(false);
    expect(matchesDue({ due_at: "2026-12-03T23:00", status: "open" }, "today", "UTC", now)).toBe(true);
  });

  test("a date-only bill reminder is listed for a non-UTC household (FR-023)", async () => {
    const owner: TestUser = { sub: "tz-bill-owner" };
    await request("/api/me", owner);
    const hh = await request("/api/households", owner, jsonInit("POST", { name: "TZ Bills", timezone: "Etc/GMT+11" }));
    const hid = (hh.body as any).household.id;
    const cats = await request(`/api/households/${hid}/categories`, owner);
    const categoryId = (cats.body as any).categories[0].id;
    const localToday = new Date(Date.now() - 11 * 3600000).toISOString().slice(0, 10);
    const created = await request(`/api/households/${hid}/expenses`, owner, jsonInit("POST", {
      amount_cents: 100,
      date: localToday,
      category_id: categoryId,
      remind_at: localToday,
    }));
    expect(created.status).toBe(201);
    const id = (created.body as any).expense.id;
    const list = await request(`/api/households/${hid}/expenses`, owner);
    expect((list.body as any).expenses.find((e: any) => e.id === id).reminder_due).toBe(true);
    const reminders = await request(`/api/households/${hid}/expenses?reminders=true`, owner);
    expect(((reminders.body as any).reminders as any[]).map((r) => r.id)).toEqual([id]);
  });

  test("the task list marks overdue with the same rule as the due filter", async () => {
    const owner: TestUser = { sub: "tz-overdue-owner" };
    await request("/api/me", owner);
    const hh = await request("/api/households", owner, jsonInit("POST", { name: "TZ Overdue", timezone: "Etc/GMT+11" }));
    const hid = (hh.body as any).household.id;
    const localToday = new Date(Date.now() - 11 * 3600000).toISOString().slice(0, 10);
    const localYesterday = new Date(Date.now() - 11 * 3600000 - 86400000).toISOString().slice(0, 10);
    const create = (title: string, due_at: string) =>
      request(`/api/households/${hid}/tasks`, owner, jsonInit("POST", { title, due_at }));

    await create("local-today", localToday);
    await create("local-yesterday", localYesterday);
    const done = await create("done-yesterday", localYesterday);
    await request(`/api/households/${hid}/tasks/${(done.body as any).task.id}`, owner, jsonInit("PATCH", { completed: true }));
    await create("past-instant", new Date(Date.now() - 3600000).toISOString());
    await create("future-instant", new Date(Date.now() + 3600000).toISOString());

    const list = await request(`/api/households/${hid}/tasks`, owner);
    const flags = new Map(((list.body as any).tasks as any[]).map((t) => [t.title, t.overdue]));
    expect(flags.get("local-today")).toBe(false);
    expect(flags.get("local-yesterday")).toBe(true);
    expect(flags.get("done-yesterday")).toBe(false);
    expect(flags.get("past-instant")).toBe(true);
    expect(flags.get("future-instant")).toBe(false);

    // The badge agrees with the `due=overdue` filter.
    const overdue = await request(`/api/households/${hid}/tasks?due=overdue`, owner);
    expect(((overdue.body as any).tasks as any[]).map((t) => t.title).sort()).toEqual(["local-yesterday", "past-instant"]);
  });
});

describe("DST transition boundaries", () => {
  const springBefore = new Date("2026-03-08T06:30:00.000Z"); // 01:30 EST
  const springAfter = new Date("2026-03-08T07:30:00.000Z"); // 03:30 EDT

  test("wallClockToUtcMs shifts by the DST offset", () => {
    expect(wallClockToUtcMs("2026-03-08T01:30", "America/New_York")).toBe(springBefore.getTime());
    expect(wallClockToUtcMs("2026-03-08T03:30", "America/New_York")).toBe(springAfter.getTime());
    expect(wallClockToUtcMs("2026-03-08", "America/New_York")).toBe(new Date("2026-03-08T05:00:00.000Z").getTime());
  });

  test("localDateInTz and localDayStartMs follow the DST offset", () => {
    expect(localDateInTz("America/New_York", springBefore)).toBe("2026-03-08");
    expect(localDayStartMs("America/New_York", 0, springBefore)).toBe(new Date("2026-03-08T05:00:00.000Z").getTime());
  });

  test("matchesDue boundaries use the DST-aware local day", () => {
    const now = springBefore;
    expect(matchesDue({ due_at: "2026-03-08", status: "open" }, "today", "America/New_York", now)).toBe(true);
    expect(matchesDue({ due_at: "2026-03-08", status: "open" }, "overdue", "America/New_York", now)).toBe(false);
  });

  test("isReminderDue uses the DST offset for wall-clock values", () => {
    expect(isReminderDue({ remind_at: "2026-03-08T02:30" }, "America/New_York", springBefore)).toBe(true);
    expect(isReminderDue({ remind_at: "2026-03-08T01:45" }, "America/New_York", springBefore)).toBe(false);
  });

  test("fall-back transition keeps wall-clock resolution stable", () => {
    const beforeFallback = new Date("2026-11-01T05:30:00.000Z");
    expect(wallClockToUtcMs("2026-11-01T01:30", "America/New_York")).toBe(beforeFallback.getTime());
    expect(wallClockToUtcMs("2026-11-01", "America/New_York")).toBe(new Date("2026-11-01T04:00:00.000Z").getTime());
  });

  test("calendar from/to filters resolve bounds in a DST household", async () => {
    const owner: TestUser = { sub: "dst-cal-owner" };
    await request("/api/me", owner);
    const hh = await request("/api/households", owner, jsonInit("POST", { name: "DST Cal", timezone: "America/New_York" }));
    const hid = (hh.body as any).household.id;

    const a = await request(`/api/households/${hid}/calendar`, owner, jsonInit("POST", {
      title: "Before",
      start_at: "2026-03-07T23:00:00.000Z",
    }));
    expect(a.status).toBe(201);
    const b = await request(`/api/households/${hid}/calendar`, owner, jsonInit("POST", {
      title: "After",
      start_at: "2026-03-08T12:00:00.000Z",
    }));
    expect(b.status).toBe(201);

    const ranged = await request(`/api/households/${hid}/calendar?from=2026-03-08`, owner);
    expect(ranged.status).toBe(200);
    const titles = ((ranged.body as any).events as any[]).map((e) => e.title).sort();
    expect(titles).toEqual(["After"]);

    const ranged2 = await request(`/api/households/${hid}/calendar?to=2026-03-07`, owner);
    expect(ranged2.status).toBe(200);
    const titles2 = ((ranged2.body as any).events as any[]).map((e) => e.title).sort();
    expect(titles2).toEqual(["Before"]);

    const bad = await request(`/api/households/${hid}/calendar?from=nope`, owner);
    expect(bad.status).toBe(400);
  });
});

describe("V5 email send path and maintenance due detection", () => {
  let db: any;
  beforeAll(async () => {
    db = createBunDb(":memory:").wrappedDb;
    await ensureSchema(db);
  });
  beforeEach(async () => {
    await db.prepare("DELETE FROM notifications").run();
    await db.prepare("DELETE FROM notification_preferences").run();
    await db.prepare("DELETE FROM maintenance_entries").run();
    await db.prepare("DELETE FROM memberships").run();
    await db.prepare("DELETE FROM households").run();
  });

  const makeFetch = (calls: any[]) => (async (url: any, init: any) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify({ id: "msg-1" }), { status: 200, headers: { "content-type": "application/json" } });
  }) as any;

  const ctx = (extra: any = {}) => {
    const calls: any[] = [];
    const c: any = {
      db,
      auth: { getUser: async () => ({ sub: "owner", email: "owner@example.com" }) },
      origin: "http://127.0.0.1:8787",
      resendApiKey: "test-key",
      resendFrom: "noreply@example.com",
      unsubscribeSecret: "test-secret",
      fetchImpl: makeFetch(calls),
      _calls: calls,
      ...extra,
    };
    return c;
  };

  test("sendNotification sends email when opted in and always records in-app", async () => {
    await db.prepare("INSERT INTO notification_preferences (user_id, type, channel, enabled) VALUES (?, ?, 'email', 1)").bind("owner", "maintenance.due").run();
    const c = ctx();
    const { sendNotification } = await import("./handler.ts");
    await sendNotification(db, c, { sub: "owner", email: "owner@example.com" }, "maintenance.due", { entry_id: 1, item: "Filter", due: "2026-12-01" }, null);
    const rows = await db.prepare("SELECT * FROM notifications WHERE user_id = ?").bind("owner").all();
    expect(rows.results.length).toBe(1);
    expect(c._calls.length).toBe(1);
    const body = JSON.parse(c._calls[0].init.body);
    expect(body.to).toContain("owner@example.com");
    expect(body.subject).toBeDefined();
    expect(body.html).toContain("unsubscribe");
  });

  test("sendNotification records in-app only when opted out (no email)", async () => {
    await db.prepare("INSERT INTO notification_preferences (user_id, type, channel, enabled) VALUES (?, ?, 'email', 0)").bind("owner", "maintenance.due").run();
    const c = ctx();
    const { sendNotification } = await import("./handler.ts");
    await sendNotification(db, c, { sub: "owner", email: "owner@example.com" }, "maintenance.due", { entry_id: 1 }, null);
    const rows = await db.prepare("SELECT * FROM notifications WHERE user_id = ?").bind("owner").all();
    expect(rows.results.length).toBe(1);
    expect(c._calls.length).toBe(0);
  });

  test("sendNotification never throws on fetch failure", async () => {
    await db.prepare("INSERT INTO notification_preferences (user_id, type, channel, enabled) VALUES (?, ?, 'email', 1)").bind("owner", "maintenance.due").run();
    const fetchImpl = (async () => { throw new Error("network boom"); }) as any;
    const c = ctx({ fetchImpl });
    const { sendNotification } = await import("./handler.ts");
    await sendNotification(db, c, { sub: "owner", email: "owner@example.com" }, "maintenance.due", { entry_id: 1 }, null);
    const rows = await db.prepare("SELECT * FROM notifications WHERE user_id = ?").bind("owner").all();
    expect(rows.results.length).toBe(1);
  });

  test("maintenance due detection dedups per entry+due date", async () => {
    await db.prepare("INSERT INTO households (id, name, created_by) VALUES (?, ?, ?)").bind("h1", "Home", "owner").run();
    await db.prepare("INSERT INTO memberships (household_id, user_id, role) VALUES (?, ?, ?)").bind("h1", "owner", "owner").run();
    await db.prepare("INSERT INTO maintenance_entries (household_id, item, performed_at, next_due_at, created_by) VALUES (?, ?, ?, ?, ?)").bind("h1", "Filter", "2020-01-01", "2020-01-01", "owner").run();
    await db.prepare("INSERT INTO notification_preferences (user_id, type, channel, enabled) VALUES (?, ?, 'email', 1)").bind("owner", "maintenance.due").run();

    const c = ctx();

    const req = new Request("http://127.0.0.1:8787/api/households/h1/maintenance");
    const res = await handle(req, c);
    expect(res.status).toBe(200);
    const res2 = await handle(new Request("http://127.0.0.1:8787/api/households/h1/maintenance"), c);
    expect(res2.status).toBe(200);
    const rows = await db.prepare("SELECT * FROM notifications WHERE user_id = ?").bind("owner").all();
    expect(rows.results.length).toBe(1);
  });

  test("maintenance due detection skips completed entries", async () => {
    await db.prepare("INSERT INTO households (id, name, created_by) VALUES (?, ?, ?)").bind("h1", "Home", "owner").run();
    await db.prepare("INSERT INTO memberships (household_id, user_id, role) VALUES (?, ?, ?)").bind("h1", "owner", "owner").run();
    await db.prepare("INSERT INTO maintenance_entries (household_id, item, performed_at, next_due_at, completed_at, created_by) VALUES (?, ?, ?, ?, datetime('now'), ?)").bind("h1", "Filter", "2020-01-01", "2020-01-01", "owner").run();
    const c = ctx();
    const res = await handle(new Request("http://127.0.0.1:8787/api/households/h1/maintenance"), c);
    expect(res.status).toBe(200);
    const rows = await db.prepare("SELECT * FROM notifications WHERE user_id = ?").bind("owner").all();
    expect(rows.results.length).toBe(0);
  });

  test("unsubscribe token round-trips for signed token", async () => {
    await db.prepare("INSERT INTO notification_preferences (user_id, type, channel, enabled) VALUES (?, ?, 'email', 1)").bind("owner", "maintenance.due").run();
    const { makeUnsubscribeToken } = await import("./handler.ts");
    const token = await makeUnsubscribeToken("test-secret", "owner", "maintenance.due", Date.now() + 60_000);
    const c = ctx({ auth: { getUser: async () => null } });
    const res = await handle(new Request(`http://127.0.0.1:8787/api/notifications/unsubscribe?token=${encodeURIComponent(token)}`), c);
    expect(res.status).toBe(200);
    const pref = await db.prepare("SELECT enabled FROM notification_preferences WHERE user_id = ? AND type = ? AND channel = 'email'").bind("owner", "maintenance.due").first();
    expect(pref.enabled).toBe(0);
  });

  test("unsubscribe: expired token renders expired message and does not change prefs", async () => {
    await db.prepare("INSERT INTO notification_preferences (user_id, type, channel, enabled) VALUES (?, ?, 'email', 1)").bind("owner", "maintenance.due").run();
    const { makeUnsubscribeToken } = await import("./handler.ts");
    const token = await makeUnsubscribeToken("test-secret", "owner", "maintenance.due", Date.now() - 1000);
    const c = ctx({ auth: { getUser: async () => null } });
    const res = await handle(new Request(`http://127.0.0.1:8787/api/notifications/unsubscribe?token=${encodeURIComponent(token)}`), c);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text.toLowerCase()).toContain("expired");
    const pref = await db.prepare("SELECT enabled FROM notification_preferences WHERE user_id = ? AND type = ? AND channel = 'email'").bind("owner", "maintenance.due").first();
    expect(pref.enabled).toBe(1);
  });

  test("unsubscribe: tampered signature is rejected", async () => {
    await db.prepare("INSERT INTO notification_preferences (user_id, type, channel, enabled) VALUES (?, ?, 'email', 1)").bind("owner", "maintenance.due").run();
    const { makeUnsubscribeToken } = await import("./handler.ts");
    const token = await makeUnsubscribeToken("test-secret", "owner", "maintenance.due", Date.now() + 60_000);
    const tampered = token.slice(0, -1) + (token.endsWith("a") ? "b" : "a");
    const c = ctx({ auth: { getUser: async () => null } });
    const res = await handle(new Request(`http://127.0.0.1:8787/api/notifications/unsubscribe?token=${encodeURIComponent(tampered)}`), c);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text.toLowerCase()).toContain("invalid");
    const pref = await db.prepare("SELECT enabled FROM notification_preferences WHERE user_id = ? AND type = ? AND channel = 'email'").bind("owner", "maintenance.due").first();
    expect(pref.enabled).toBe(1);
  });

  test("unsubscribe: malformed token is rejected", async () => {
    const c = ctx({ auth: { getUser: async () => null } });
    const res = await handle(new Request(`http://127.0.0.1:8787/api/notifications/unsubscribe?token=not-a-token`), c);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text.toLowerCase()).toMatch(/invalid|expired/);
  });

  test("unsubscribe: replay is idempotent", async () => {
    await db.prepare("INSERT INTO notification_preferences (user_id, type, channel, enabled) VALUES (?, ?, 'email', 1)").bind("owner", "maintenance.due").run();
    const { makeUnsubscribeToken } = await import("./handler.ts");
    const token = await makeUnsubscribeToken("test-secret", "owner", "maintenance.due", Date.now() + 60_000);
    const c = ctx({ auth: { getUser: async () => null } });
    const r1 = await handle(new Request(`http://127.0.0.1:8787/api/notifications/unsubscribe?token=${encodeURIComponent(token)}`), c);
    expect(r1.status).toBe(200);
    const r2 = await handle(new Request(`http://127.0.0.1:8787/api/notifications/unsubscribe?token=${encodeURIComponent(token)}`), c);
    expect(r2.status).toBe(200);
    const pref = await db.prepare("SELECT enabled FROM notification_preferences WHERE user_id = ? AND type = ? AND channel = 'email'").bind("owner", "maintenance.due").first();
    expect(pref.enabled).toBe(0);
  });

  test("persistUserEmail/getUserEmail round-trips", async () => {
    await db.prepare("INSERT INTO households (id, name, created_by) VALUES (?, ?, ?)").bind("h1", "Home", "u1").run();
    await db.prepare("INSERT INTO memberships (household_id, user_id, role) VALUES (?, ?, ?)").bind("h1", "u1", "member").run();
    const { persistUserEmail, getUserEmail } = await import("./handler.ts");
    expect(await getUserEmail(db, "u1")).toBeNull();
    await persistUserEmail(db, "u1", "u1@example.com");
    expect(await getUserEmail(db, "u1")).toBe("u1@example.com");
    // null/empty email is a no-op (does not clobber existing)
    await persistUserEmail(db, "u1", null);
    expect(await getUserEmail(db, "u1")).toBe("u1@example.com");
    // unknown user returns null
    expect(await getUserEmail(db, "nobody")).toBeNull();
  });
});
