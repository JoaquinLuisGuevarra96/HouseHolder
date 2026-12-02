import { describe, test, expect, beforeAll, beforeEach } from "bun:test";

import { createBunDb } from "../server/db.ts";
import { ensureSchema, ensureDefaultHousehold } from "./db.ts";
import type { Db } from "./db.ts";
import { handle } from "./handler.ts";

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
  for (const t of ["invitations", "tasks", "memberships", "households"]) {
    await db.prepare(`DELETE FROM ${t}`).run();
  }
  await db.prepare("DELETE FROM sqlite_sequence WHERE name = 'tasks'").run();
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
});