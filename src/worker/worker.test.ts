import { describe, test, expect, beforeAll, afterAll, beforeEach } from "bun:test";
import { getPlatformProxy } from "wrangler";
import { ensureSchema, ensureDefaultHousehold } from "../core/db.ts";
import { handle } from "../core/handler.ts";

import worker from "./index.ts";

const ORIGIN = "http://127.0.0.1:8787";

let proxy: any;
let env: any;
let db: any;

function wrapDb(raw: any): any {
  return {
    prepare: (sql: string) => raw.prepare(sql),
    async batch(queries: { sql: string; params?: any[] }[]) {
      const stmts = queries.map((q) => {
        const stmt = raw.prepare(q.sql);
        return q.params && q.params.length ? stmt.bind(...q.params) : stmt;
      });
      return raw.batch(stmts);
    },
  };
}

beforeAll(async () => {
  // envFiles: [] keeps the suite hermetic: bindings come from wrangler.toml only,
  // never from a developer's local .env.
  proxy = await getPlatformProxy({ configPath: "./wrangler.toml", persist: false, envFiles: [] });
  env = proxy.env;
  await ensureSchema(env.DB);
  db = wrapDb(env.DB);
}, 60000);

afterAll(async () => {
  await proxy?.dispose();
});

beforeEach(async () => {
  for (const t of ["invitations", "tasks", "memberships", "households"]) {
    await env.DB.prepare(`DELETE FROM ${t}`).run();
  }
});

async function wfetch(path: string, init?: RequestInit): Promise<Response> {
  const req = new Request(`${ORIGIN}${path}`, init);
  return worker.fetch(req, env, proxy.ctx);
}

type TestUser = { sub: string; email?: string };

// Exercise the shared handler directly with a stubbed auth, so access rules
// can be tested without a real OIDC session.
function api(path: string, user: TestUser | null, init: RequestInit = {}): Promise<Response> {
  return handle(new Request(`${ORIGIN}${path}`, init), {
    db,
    auth: { getUser: async () => user },
    origin: ORIGIN,
  });
}

function jsonInit(method: string, body: unknown): RequestInit {
  return {
    method,
    headers: { "Content-Type": "application/json", Origin: ORIGIN },
    body: JSON.stringify(body),
  };
}

describe("worker auth gating", () => {
  test.each([["/api/me"], ["/api/households/x/tasks"]])(
    "GET %s returns 401 when signed out",
    async (path) => {
      expect((await wfetch(path)).status).toBe(401);
    },
  );

  test.each([
    ["POST", "/api/households/x/tasks", { title: "x" }],
    ["PATCH", "/api/households/x/tasks/1", { completed: true }],
  ])("foreign-origin %s returns 403", async (method, path, body) => {
    const res = await wfetch(path, {
      method,
      headers: { "Content-Type": "application/json", Origin: "http://evil.example" },
      body: JSON.stringify(body),
    });
    expect(res.status).toBe(403);
  });
});

describe("worker D1 schema", () => {
  test("GET /api/health reports D1 reachable", async () => {
    const res = await wfetch("/api/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  test("ensureSchema creates household tables", async () => {
    const res = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all();
    const names = (res.results || []).map((r: any) => r.name);
    expect(names).toEqual(
      expect.arrayContaining(["households", "memberships", "invitations", "tasks"]),
    );
  });
});

describe("worker assets", () => {
  test("GET / serves the UI", async () => {
    const res = await wfetch("/");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(await res.text()).toContain("HouseHolder");
  });
});

describe("worker per-user data isolation", () => {
  test("two users get separate default households and cannot see each other's tasks", async () => {
    const h1 = await ensureDefaultHousehold(env.DB, "user-a");
    const h2 = await ensureDefaultHousehold(env.DB, "user-b");
    expect(h1).not.toBe(h2);

    await env.DB.prepare("INSERT INTO tasks (household_id, title, created_by) VALUES (?, ?, ?)").bind(h1, "A's task", "user-a").run();
    await env.DB.prepare("INSERT INTO tasks (household_id, title, created_by) VALUES (?, ?, ?)").bind(h2, "B's task", "user-b").run();

    const aRes = await env.DB.prepare("SELECT title FROM tasks WHERE household_id = ?").bind(h1).all();
    const bRes = await env.DB.prepare("SELECT title FROM tasks WHERE household_id = ?").bind(h2).all();
    expect((aRes.results || []).map((t: any) => t.title)).toEqual(["A's task"]);
    expect((bRes.results || []).map((t: any) => t.title)).toEqual(["B's task"]);

    const mem = await env.DB.prepare("SELECT role FROM memberships WHERE household_id = ? AND user_id = ? AND active = 1").bind(h2, "user-a").first();
    expect(mem).toBeNull();
  });

  test("ensureDefaultHousehold is idempotent", async () => {
    const first = await ensureDefaultHousehold(env.DB, "user-c");
    const second = await ensureDefaultHousehold(env.DB, "user-c");
    expect(first).toBe(second);
  });
});

describe("worker member invites and roles", () => {
  const owner: TestUser = { sub: "owner-1", email: "owner@example.com" };
  let hid: string;

  beforeEach(async () => {
    hid = await ensureDefaultHousehold(env.DB, owner.sub);
  });

  function invite(body: unknown, as: TestUser = owner): Promise<Response> {
    return api(`/api/households/${hid}/invites`, as, jsonInit("POST", body));
  }

  function accept(token: string, user: TestUser, init: RequestInit = {}): Promise<Response> {
    return api(`/api/invites/${token}/accept`, user, { method: "POST", headers: { Origin: ORIGIN }, ...init });
  }

  test("owner invites, invitee accepts, and shares the household as a member", async () => {
    const res = await invite({ email: "b@example.com", role: "member" });
    expect(res.status).toBe(201);
    const { invite: created } = (await res.json()) as any;
    expect(created.role).toBe("member");

    const member: TestUser = { sub: "member-1", email: "b@example.com" };
    expect((await accept(created.id, member)).status).toBe(200);
    expect((await api(`/api/households/${hid}/tasks`, member)).status).toBe(200);
    expect((await api(`/api/households/${hid}/tasks`, member, jsonInit("POST", { title: "Shared task" }))).status).toBe(201);

    const me = (await (await api("/api/me", member)).json()) as any;
    expect(me.memberships).toEqual([{ household_id: hid, role: "member" }]);

    const members = (await (await api(`/api/households/${hid}/members`, member)).json()) as any;
    expect(members.members.map((m: any) => m.user_id).sort()).toEqual(["member-1", "owner-1"]);
    expect((await api(`/api/households/${hid}/members`, { sub: "outsider" })).status).toBe(403);
  });

  test("guest can read tasks but cannot mutate them", async () => {
    const created = (await (await invite({ role: "guest" })).json()) as any;
    const guest: TestUser = { sub: "guest-1" };
    expect((await accept(created.invite.id, guest)).status).toBe(200);

    const task = (await (await api(`/api/households/${hid}/tasks`, owner, jsonInit("POST", { title: "x" }))).json()) as any;

    expect((await api(`/api/households/${hid}/tasks`, guest)).status).toBe(200);
    expect((await api(`/api/households/${hid}/tasks`, guest, jsonInit("POST", { title: "x" }))).status).toBe(403);
    expect((await api(`/api/households/${hid}/tasks/${task.task.id}`, guest, jsonInit("PATCH", { completed: true }))).status).toBe(403);
    expect((await api(`/api/households/${hid}/tasks/${task.task.id}`, guest, { method: "DELETE", headers: { Origin: ORIGIN } })).status).toBe(403);
  });

  test("non-owners cannot invite, change roles, or remove members", async () => {
    const created = (await (await invite({ role: "member" })).json()) as any;
    const member: TestUser = { sub: "member-1" };
    await accept(created.invite.id, member);

    expect((await invite({ role: "guest" }, member)).status).toBe(403);
    expect((await api(`/api/households/${hid}/members/member-1`, member, jsonInit("PATCH", { role: "guest" }))).status).toBe(403);
    expect((await api(`/api/households/${hid}/members/member-1`, member, { method: "DELETE", headers: { Origin: ORIGIN } })).status).toBe(403);
  });

  test("owner can change a member's role and remove them", async () => {
    const created = (await (await invite({ role: "member" })).json()) as any;
    const member: TestUser = { sub: "member-1" };
    await accept(created.invite.id, member);

    expect((await api(`/api/households/${hid}/members/member-1`, owner, jsonInit("PATCH", { role: "guest" }))).status).toBe(200);
    expect((await api(`/api/households/${hid}/tasks`, member, jsonInit("POST", { title: "x" }))).status).toBe(403);

    expect((await api(`/api/households/${hid}/members/member-1`, owner, { method: "DELETE", headers: { Origin: ORIGIN } })).status).toBe(204);
    expect((await api(`/api/households/${hid}/tasks`, member)).status).toBe(403);

    // Removal deactivates the membership but retains the row.
    const removed = (await env.DB.prepare("SELECT active FROM memberships WHERE household_id = ? AND user_id = ?").bind(hid, "member-1").first()) as any;
    expect(removed.active).toBe(0);
  });

  test("owner cannot remove themselves or demote the last owner", async () => {
    expect((await api(`/api/households/${hid}/members/owner-1`, owner, { method: "DELETE", headers: { Origin: ORIGIN } })).status).toBe(409);
    expect((await api(`/api/households/${hid}/members/owner-1`, owner, jsonInit("PATCH", { role: "member" }))).status).toBe(409);
  });

  test("invites are single-use and enforce the invited email", async () => {
    const created = (await (await invite({ email: "b@example.com", role: "member" })).json()) as any;

    expect((await api(`/api/invites/${created.invite.id}/accept`, null, { method: "POST", headers: { Origin: ORIGIN } })).status).toBe(401);
    expect((await accept(created.invite.id, { sub: "wrong", email: "other@example.com" })).status).toBe(403);

    const member: TestUser = { sub: "member-1", email: "B@Example.com" };
    expect((await accept(created.invite.id, member)).status).toBe(200);
    expect((await accept(created.invite.id, { sub: "member-2", email: "b@example.com" })).status).toBe(409);
  });

  test("expired and unknown invites are rejected", async () => {
    await env.DB.prepare(
      "INSERT INTO invitations (id, household_id, email, role, invited_by, expires_at) VALUES (?, ?, NULL, 'member', ?, datetime('now', '-1 day'))",
    ).bind("expired-token", hid, owner.sub).run();

    expect((await accept("expired-token", { sub: "member-1" })).status).toBe(410);
    expect((await accept("missing-token", { sub: "member-1" })).status).toBe(404);
  });

  test("an existing member cannot accept a second invite", async () => {
    const first = (await (await invite({ role: "member" })).json()) as any;
    const member: TestUser = { sub: "member-1" };
    await accept(first.invite.id, member);

    const second = (await (await invite({ role: "guest" })).json()) as any;
    expect((await accept(second.invite.id, member)).status).toBe(409);
  });
});

describe("worker household switching", () => {
  const owner: TestUser = { sub: "switch-owner" };
  const member: TestUser = { sub: "switch-member" };

  test("lists personal and shared households with their own tasks", async () => {
    const personal = await ensureDefaultHousehold(env.DB, member.sub);
    const shared = await ensureDefaultHousehold(env.DB, owner.sub);

    const invited = await api(`/api/households/${shared}/invites`, owner, jsonInit("POST", { role: "member" }));
    const token = ((await invited.json()) as any).invite.id;
    const accepted = await api(`/api/invites/${token}/accept`, member, { method: "POST", headers: { Origin: ORIGIN } });
    expect(accepted.status).toBe(200);

    expect((await api(`/api/households/${personal}/tasks`, member, jsonInit("POST", { title: "Personal task" }))).status).toBe(201);
    expect((await api(`/api/households/${shared}/tasks`, member, jsonInit("POST", { title: "Shared task" }))).status).toBe(201);

    const households = ((await (await api("/api/households", member)).json()) as any).households;
    expect(households.map((h: any) => h.id).sort()).toEqual([personal, shared].sort());
    expect(households.find((h: any) => h.id === shared)).toMatchObject({ role: "member" });

    const personalTasks = ((await (await api(`/api/households/${personal}/tasks`, member)).json()) as any).tasks;
    const sharedTasks = ((await (await api(`/api/households/${shared}/tasks`, member)).json()) as any).tasks;
    expect(personalTasks.map((t: any) => t.title)).toEqual(["Personal task"]);
    expect(sharedTasks.map((t: any) => t.title)).toEqual(["Shared task"]);
  });
});

describe("worker task fields and filters", () => {
  const owner: TestUser = { sub: "owner-t" };
  const member: TestUser = { sub: "member-t" };
  let hid: string;

  beforeEach(async () => {
    hid = await ensureDefaultHousehold(env.DB, owner.sub);
    await env.DB.prepare("INSERT INTO memberships (household_id, user_id, role) VALUES (?, ?, 'member')").bind(hid, member.sub).run();
  });

  const create = (body: unknown) => api(`/api/households/${hid}/tasks`, owner, jsonInit("POST", body));
  const list = (qs = "") => api(`/api/households/${hid}/tasks${qs}`, owner);
  const titles = async (res: Response) =>
    ((await res.json()) as any).tasks.map((t: any) => t.title).sort();

  test("create stores assignee, due date, and priority", async () => {
    const res = await create({ title: "Assigned", assignee_id: member.sub, due_at: "2026-12-10T09:00", priority: "high" });
    expect(res.status).toBe(201);
    const { task } = (await res.json()) as any;
    expect(task).toMatchObject({ assignee_id: member.sub, due_at: "2026-12-10T09:00", priority: "high", status: "open" });
  });

  test("create rejects invalid priority, due date, and assignee", async () => {
    expect((await create({ title: "x", priority: "urgent" })).status).toBe(400);
    expect((await create({ title: "x", due_at: "not-a-date" })).status).toBe(400);
    expect((await create({ title: "x", assignee_id: "outsider" })).status).toBe(400);
  });

  test("patch updates and clears assignment, due date, and priority", async () => {
    const created = (await (await create({ title: "Edit me" })).json()) as any;
    const id = created.task.id;

    const patched = await api(`/api/households/${hid}/tasks/${id}`, owner, jsonInit("PATCH", { assignee_id: member.sub, due_at: "2026-12-12T12:00", priority: "low" }));
    expect(patched.status).toBe(200);
    expect(((await patched.json()) as any).task).toMatchObject({ assignee_id: member.sub, due_at: "2026-12-12T12:00", priority: "low" });

    const cleared = await api(`/api/households/${hid}/tasks/${id}`, owner, jsonInit("PATCH", { assignee_id: null, due_at: null }));
    expect(cleared.status).toBe(200);
    expect(((await cleared.json()) as any).task).toMatchObject({ assignee_id: null, due_at: null });
  });

  test("list filters by assignee, status, priority, and due", async () => {
    const yesterday = new Date(Date.now() - 86400000).toISOString();
    const endOfToday = new Date();
    endOfToday.setUTCHours(23, 59, 59, 0);
    const today = endOfToday.toISOString();
    const tomorrow = new Date(Date.now() + 86400000).toISOString();

    await create({ title: "overdue", assignee_id: member.sub, due_at: yesterday, priority: "high" });
    await create({ title: "today", due_at: today, priority: "low" });
    const done = (await (await create({ title: "done", assignee_id: member.sub, due_at: tomorrow, priority: "high" })).json()) as any;
    await api(`/api/households/${hid}/tasks/${done.task.id}`, owner, jsonInit("PATCH", { completed: true }));

    expect(await titles(await list("?assignee=member-t"))).toEqual(["done", "overdue"]);
    expect(await titles(await list("?assignee=unassigned"))).toEqual(["today"]);
    expect(await titles(await list("?status=done"))).toEqual(["done"]);
    expect(await titles(await list("?priority=high"))).toEqual(["done", "overdue"]);
    expect(await titles(await list("?due=overdue"))).toEqual(["overdue"]);
    expect(await titles(await list("?due=today"))).toEqual(["today"]);
    expect(await titles(await list("?due=week"))).toEqual(["done", "today"]);
  });

  test("due=week covers today through six days ahead", async () => {
    const sixDays = new Date(Date.now() + 6 * 86400000).toISOString();
    const sevenDays = new Date(Date.now() + 7 * 86400000).toISOString();
    await create({ title: "six days", due_at: sixDays });
    await create({ title: "seven days", due_at: sevenDays });
    expect(await titles(await list("?due=week"))).toEqual(["six days"]);
  });
});


describe("worker household creation", () => {
  test("POST /api/households returns 401 when signed out", async () => {
    const res = await wfetch("/api/households", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ORIGIN },
      body: JSON.stringify({ name: "x" }),
    });
    expect(res.status).toBe(401);
  });

  test("POST /api/households rejects missing name with 400", async () => {
    const user: TestUser = { sub: "hc-user" };
    const res = await api("/api/households", user, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ORIGIN },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(400);
  });

  test("POST /api/households creates a household owned by the caller", async () => {
    const user: TestUser = { sub: "hc-owner" };
    const res = await api("/api/households", user, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ORIGIN },
      body: JSON.stringify({ name: "Shared Home", timezone: "Etc/GMT+5" }),
    });
    expect(res.status).toBe(201);
    const { household } = (await res.json()) as any;
    expect(household.name).toBe("Shared Home");
    expect(household.timezone).toBe("Etc/GMT+5");

    const listRes = await api("/api/households", user);
    const list = (await listRes.json()) as any;
    expect(list.households.some((h: any) => h.id === household.id && h.role === "owner")).toBe(true);
  });

  test("a created household is isolated from another user", async () => {
    const u1: TestUser = { sub: "hc-a" };
    const u2: TestUser = { sub: "hc-b" };
    const res = await api("/api/households", u1, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ORIGIN },
      body: JSON.stringify({ name: "A's house" }),
    });
    const { household } = (await res.json()) as any;
    const listRes = await api("/api/households", u2);
    const list = (await listRes.json()) as any;
    expect(list.households.some((h: any) => h.id === household.id)).toBe(false);
  });
});

describe("worker timezone-aware due filters", () => {
  const owner: TestUser = { sub: "tz-owner" };
  let hid: string;

  beforeEach(async () => {
    hid = await ensureDefaultHousehold(env.DB, owner.sub);
    // set a non-UTC timezone on the household
    await env.DB.prepare("UPDATE households SET timezone = ? WHERE id = ?").bind("Etc/GMT+5", hid).run();
    for (const t of ["tasks"]) await env.DB.prepare("DELETE FROM tasks").run();
  });

  // Wall-clock time in the household timezone (Etc/GMT+5 is UTC-5).
  function isoLocal(offsetMs = 0): string {
    return new Date(Date.now() - 5 * 3600000 + offsetMs).toISOString().slice(0, 19).replace("T", " ");
  }

  test("a task due now is included in due=today for a non-UTC household", async () => {
    await api(`/api/households/${hid}/tasks`, owner, jsonInit("POST", { title: "now-task", due_at: isoLocal() }));
    const res = await api(`/api/households/${hid}/tasks?due=today`, owner);
    expect(res.status).toBe(200);
    const { tasks } = (await res.json()) as any;
    expect(tasks.some((t: any) => t.title === "now-task")).toBe(true);
  });

  test("a task due 10 days out is excluded from due=week", async () => {
    await api(`/api/households/${hid}/tasks`, owner, jsonInit("POST", { title: "far-task", due_at: isoLocal(10 * 86400000) }));
    const res = await api(`/api/households/${hid}/tasks?due=week`, owner);
    expect(res.status).toBe(200);
    const { tasks } = (await res.json()) as any;
    expect(tasks.some((t: any) => t.title === "far-task")).toBe(false);
  });

  test("a task due 2 days ago (open) appears in due=overdue", async () => {
    await api(`/api/households/${hid}/tasks`, owner, jsonInit("POST", { title: "old-task", due_at: isoLocal(-2 * 86400000) }));
    const res = await api(`/api/households/${hid}/tasks?due=overdue`, owner);
    expect(res.status).toBe(200);
    const { tasks } = (await res.json()) as any;
    expect(tasks.some((t: any) => t.title === "old-task")).toBe(true);
  });
});

describe("worker receipts (FR-060)", () => {
  const owner: TestUser = { sub: "receipt-owner" };
  const member: TestUser = { sub: "receipt-member" };
  const guest: TestUser = { sub: "receipt-guest" };
  let hid: string;

  beforeEach(async () => {
    for (const t of ["receipts", "expense_splits", "expenses", "categories", "notifications"]) {
      await env.DB.prepare(`DELETE FROM ${t}`).run();
    }
    hid = await ensureDefaultHousehold(env.DB, owner.sub);
    await env.DB.prepare("INSERT INTO memberships (household_id, user_id, role) VALUES (?, ?, 'member')").bind(hid, member.sub).run();
    await env.DB.prepare("INSERT INTO memberships (household_id, user_id, role) VALUES (?, ?, 'guest')").bind(hid, guest.sub).run();
  });

  async function createExpense(user: TestUser = owner): Promise<number> {
    const cats = await api(`/api/households/${hid}/categories`, user);
    const catId = ((await cats.json()) as any).categories[0].id;
    const res = await api(`/api/households/${hid}/expenses`, user, jsonInit("POST", { amount_cents: 1000, date: "2026-12-02", category_id: catId }));
    return ((await res.json()) as any).expense.id;
  }

  function ctxFor(user: TestUser) {
    return { db, auth: { getUser: async () => user }, origin: ORIGIN };
  }

  test("upload validates input and enforces roles", async () => {
    const expenseId = await createExpense();

    const emptyForm = new FormData();
    const noFile = await handle(
      new Request(`${ORIGIN}/api/households/${hid}/expenses/${expenseId}/receipt`, { method: "POST", headers: { Origin: ORIGIN }, body: emptyForm }),
      ctxFor(owner),
    );
    expect(noFile.status).toBe(400);

    const badForm = new FormData();
    badForm.append("file", new File(["x"], "note.txt", { type: "text/plain" }));
    const badType = await handle(
      new Request(`${ORIGIN}/api/households/${hid}/expenses/${expenseId}/receipt`, { method: "POST", headers: { Origin: ORIGIN }, body: badForm }),
      ctxFor(owner),
    );
    expect(badType.status).toBe(400);

    const guestForm = new FormData();
    guestForm.append("file", new File([new Uint8Array([1, 2, 3])], "g.png", { type: "image/png" }));
    const guestUp = await handle(
      new Request(`${ORIGIN}/api/households/${hid}/expenses/${expenseId}/receipt`, { method: "POST", headers: { Origin: ORIGIN }, body: guestForm }),
      ctxFor(guest),
    );
    expect(guestUp.status).toBe(403);
  });

  test("upload, download, and delete a receipt (R2 binding)", async () => {
    const expenseId = await createExpense();
    const form = new FormData();
    form.append("file", new File([new Uint8Array([1, 2, 3, 4])], "r.png", { type: "image/png" }));
    const up = await handle(
      new Request(`${ORIGIN}/api/households/${hid}/expenses/${expenseId}/receipt`, { method: "POST", headers: { Origin: ORIGIN }, body: form }),
      ctxFor(owner),
    );
    expect(up.status).toBe(201);
    const receipt = ((await up.json()) as any).receipt;
    expect(receipt).toMatchObject({ filename: "r.png", content_type: "image/png", size_bytes: 4, expense_id: expenseId });

    const dl = await handle(new Request(`${ORIGIN}/api/households/${hid}/receipts/${receipt.id}`), ctxFor(owner));
    expect(dl.status).toBe(200);
    expect(dl.headers.get("content-type")).toBe("image/png");
    expect([...new Uint8Array(await dl.arrayBuffer())]).toEqual([1, 2, 3, 4]);

    const forbiddenDelete = await handle(
      new Request(`${ORIGIN}/api/households/${hid}/receipts/${receipt.id}`, { method: "DELETE", headers: { Origin: ORIGIN } }),
      ctxFor(member),
    );
    expect(forbiddenDelete.status).toBe(403);

    const del = await handle(
      new Request(`${ORIGIN}/api/households/${hid}/receipts/${receipt.id}`, { method: "DELETE", headers: { Origin: ORIGIN } }),
      ctxFor(owner),
    );
    expect(del.status).toBe(204);

    const after = await handle(new Request(`${ORIGIN}/api/households/${hid}/receipts/${receipt.id}`), ctxFor(owner));
    expect(after.status).toBe(404);
  });
});

describe("worker V2 two-account isolation (FR-020..FR-070, NFR-002)", () => {
  const userA: TestUser = { sub: "v2-iso-a" };
  const userB: TestUser = { sub: "v2-iso-b" };
  let hA: string;
  let hB: string;

  beforeEach(async () => {
    for (const t of ["receipts", "notifications", "calendar_events", "shopping_list_items", "inventory_items", "settlements", "budget_limits", "expense_splits", "expenses", "categories", "audit_log", "invitations", "tasks", "memberships", "households"]) {
      await env.DB.prepare(`DELETE FROM ${t}`).run();
    }
    hA = await ensureDefaultHousehold(env.DB, userA.sub);
    hB = await ensureDefaultHousehold(env.DB, userB.sub);
  });

  function ctx(u: TestUser) {
    return { db, auth: { getUser: async () => u }, origin: ORIGIN };
  }

  test("budget: B cannot read/modify A's household budget limits", async () => {
    const catsA = await api(`/api/households/${hA}/categories`, userA);
    const catId = ((await catsA.json()) as any).categories[0].id;
    const bRes = await api(`/api/households/${hA}/budgets`, userA, jsonInit("POST", { category_id: catId, month: "2026-12", limit_cents: 5000 }));
    expect(bRes.status).toBe(201);
    const bid = ((await bRes.json()) as any).budget.id;

    // B's own household list is empty
    const bList = await api(`/api/households/${hB}/budgets?month=2026-12`, userB);
    expect(bList.status).toBe(200);
    expect(((await bList.json()) as any).budgets).toEqual([]);

    // B cannot patch/delete A's budget via A's household path
    expect((await api(`/api/households/${hA}/budgets/${bid}`, userB, jsonInit("PATCH", { limit_cents: 9999 }))).status).toBe(403);
    expect((await api(`/api/households/${hA}/budgets/${bid}`, userB, { method: "DELETE", headers: { Origin: ORIGIN } })).status).toBe(403);

    // B cannot create a budget in A's household
    expect((await api(`/api/households/${hA}/budgets`, userB, jsonInit("POST", { category_id: catId, month: "2026-12", limit_cents: 1 }))).status).toBe(403);
  });

  test("inventory: B cannot read/modify A's items", async () => {
    const cRes = await api(`/api/households/${hA}/inventory`, userA, jsonInit("POST", { name: "Milk", quantity: 2, unit: "L" }));
    expect(cRes.status).toBe(201);
    const itemId = ((await cRes.json()) as any).item.id;

    const bList = await api(`/api/households/${hB}/inventory`, userB);
    expect(bList.status).toBe(200);
    expect(((await bList.json()) as any).items).toEqual([]);

    expect((await api(`/api/households/${hA}/inventory/${itemId}`, userB)).status).toBe(403);
    expect((await api(`/api/households/${hA}/inventory/${itemId}`, userB, jsonInit("PATCH", { quantity: 0 }))).status).toBe(403);
    expect((await api(`/api/households/${hA}/inventory/${itemId}`, userB, { method: "DELETE", headers: { Origin: ORIGIN } })).status).toBe(403);
    expect((await api(`/api/households/${hA}/inventory`, userB, jsonInit("POST", { name: "X", quantity: 1, unit: "u" }))).status).toBe(403);
  });

  test("calendar: B cannot read/modify A's events", async () => {
    const cRes = await api(`/api/households/${hA}/calendar`, userA, jsonInit("POST", { title: "E", start_at: "2026-12-10T10:00:00Z" }));
    expect(cRes.status).toBe(201);
    const eventId = ((await cRes.json()) as any).event.id;

    const bList = await api(`/api/households/${hB}/calendar`, userB);
    expect(bList.status).toBe(200);
    expect(((await bList.json()) as any).events).toEqual([]);

    expect((await api(`/api/households/${hA}/calendar/${eventId}`, userB)).status).toBe(403);
    expect((await api(`/api/households/${hA}/calendar/${eventId}`, userB, jsonInit("PATCH", { title: "X" }))).status).toBe(403);
    expect((await api(`/api/households/${hA}/calendar/${eventId}`, userB, { method: "DELETE", headers: { Origin: ORIGIN } })).status).toBe(403);
    expect((await api(`/api/households/${hA}/calendar/${eventId}/advance`, userB, { method: "POST", headers: { Origin: ORIGIN } })).status).toBe(403);
    expect((await api(`/api/households/${hA}/calendar`, userB, jsonInit("POST", { title: "X", start_at: "2026-12-10T10:00:00Z" }))).status).toBe(403);
  });

  test("receipts: B cannot download/delete A's receipt", async () => {
    const catsA = await api(`/api/households/${hA}/categories`, userA);
    const catId = ((await catsA.json()) as any).categories[0].id;
    const eRes = await api(`/api/households/${hA}/expenses`, userA, jsonInit("POST", { amount_cents: 1000, date: "2026-12-02", category_id: catId }));
    const expenseId = ((await eRes.json()) as any).expense.id;

    const form = new FormData();
    form.append("file", new File([new Uint8Array([1, 2, 3, 4])], "r.png", { type: "image/png" }));
    const up = await handle(
      new Request(`${ORIGIN}/api/households/${hA}/expenses/${expenseId}/receipt`, { method: "POST", headers: { Origin: ORIGIN }, body: form }),
      ctx(userA),
    );
    expect(up.status).toBe(201);
    const receiptId = ((await up.json()) as any).receipt.id;

    // B cannot download or delete A's receipt via A's household path
    expect((await api(`/api/households/${hA}/receipts/${receiptId}`, userB)).status).toBe(403);
    expect((await api(`/api/households/${hA}/receipts/${receiptId}`, userB, { method: "DELETE", headers: { Origin: ORIGIN } })).status).toBe(403);

    // B cannot upload a receipt to A's expense
    const form2 = new FormData();
    form2.append("file", new File([new Uint8Array([9])], "x.png", { type: "image/png" }));
    const up2 = await handle(
      new Request(`${ORIGIN}/api/households/${hA}/expenses/${expenseId}/receipt`, { method: "POST", headers: { Origin: ORIGIN }, body: form2 }),
      ctx(userB),
    );
    expect(up2.status).toBe(403);

    // B's own household has no receipts (expense list empty)
    const bExp = await api(`/api/households/${hB}/expenses`, userB);
    expect(((await bExp.json()) as any).expenses).toEqual([]);
  });

  test("notifications: B cannot read/mark A's notifications", async () => {
    // Insert a notification directly for userA
    await env.DB.prepare("INSERT INTO notifications (user_id, household_id, type, payload_json) VALUES (?, ?, ?, ?)").bind(userA.sub, hA, "test", "{}").run();
    const row = (await env.DB.prepare("SELECT id FROM notifications WHERE user_id = ?").bind(userA.sub).first()) as any;
    const notifId = row.id;

    // userB's list does not include userA's notification
    const bList = await api("/api/notifications", userB);
    expect(bList.status).toBe(200);
    expect(((await bList.json()) as any).notifications).toEqual([]);

    // userB cannot mark userA's notification read
    const markRes = await api(`/api/notifications/${notifId}`, userB, jsonInit("PATCH", { read: true }));
    expect(markRes.status).toBe(404);

    // userB's unread count is 0
    const uc = await api("/api/notifications/unread-count", userB);
    const ucBody = (await uc.json()) as any;
    expect(ucBody.count).toBe(0);
  });

  test("expenses/settlements/summary: B cannot access A's data", async () => {
    const catsA = await api(`/api/households/${hA}/categories`, userA);
    const catId = ((await catsA.json()) as any).categories[0].id;
    const eRes = await api(`/api/households/${hA}/expenses`, userA, jsonInit("POST", { amount_cents: 1000, date: "2026-12-02", category_id: catId }));
    const expenseId = ((await eRes.json()) as any).expense.id;

    // summary scoped to A
    const sumA = await api(`/api/households/${hA}/expenses/summary?month=2026-12`, userA);
    expect(((await sumA.json()) as any).count).toBe(1);
    const sumB = await api(`/api/households/${hB}/expenses/summary?month=2026-12`, userB);
    expect(((await sumB.json()) as any).count).toBe(0);

    // B cannot get/void A's expense via A's path
    expect((await api(`/api/households/${hA}/expenses/${expenseId}`, userB)).status).toBe(403);
    expect((await api(`/api/households/${hA}/expenses/${expenseId}`, userB, { method: "DELETE", headers: { Origin: ORIGIN } })).status).toBe(403);

    // B cannot settle in A's household
    expect((await api(`/api/households/${hA}/settlements`, userB, jsonInit("POST", { from_user_id: userA.sub, to_user_id: userA.sub, amount_cents: 100, date: "2026-12-02" }))).status).toBe(403);

    // balances scoped to B's own household (no A data)
    const balB = await api(`/api/households/${hB}/balances`, userB);
    expect(balB.status).toBe(200);
    const balBBody = (await balB.json()) as any;
    expect(balBBody.balances.map((b: any) => b.user_id)).not.toContain(userA.sub);
    expect(balBBody.balances.length).toBe(1);
  });
});


describe("worker notifications triggers (FR-070)", () => {
  const owner: TestUser = { sub: "wn-owner", email: "owner@example.com" };
  const member: TestUser = { sub: "wn-member", email: "m@example.com" };
  const guest: TestUser = { sub: "wn-guest", email: "g@example.com" };
  let hid: string;
  beforeEach(async () => {
    for (const t of ["receipts", "notifications", "calendar_events", "shopping_list_items", "inventory_items", "settlements", "budget_limits", "expense_splits", "expenses", "categories", "audit_log", "invitations", "tasks", "memberships", "households"]) {
      await env.DB.prepare(`DELETE FROM ${t}`).run();
    }
    hid = await ensureDefaultHousehold(env.DB, owner.sub);
    await env.DB.prepare("INSERT INTO memberships (household_id, user_id, role) VALUES (?, ?, ?)").bind(hid, member.sub, "member").run();
  });
  test("task assignment notifies assignee on create and reassign", async () => {
    const c = await api(`/api/households/${hid}/tasks`, owner, jsonInit("POST", { title: "T", assignee_id: member.sub }));
    expect(c.status).toBe(201);
    const cBody = await c.json() as any;
    const id = cBody.task.id;
    const n = await api("/api/notifications", member);
    const nBody = await n.json() as any;
    expect(n.status).toBe(200);
    expect(nBody.notifications).toHaveLength(1);
    expect(nBody.notifications[0].type).toBe("task.assigned");
    const p = await api(`/api/households/${hid}/tasks/${id}`, owner, jsonInit("PATCH", { assignee_id: member.sub }));
    expect(p.status).toBe(200);
    const n2 = await api("/api/notifications", member);
    const n2Body = await n2.json() as any;
    expect(n2Body.notifications).toHaveLength(2);
  });
  test("low-stock notifies on create", async () => {
    const c = await api(`/api/households/${hid}/inventory`, owner, jsonInit("POST", { name: "Milk", quantity: 1, unit: "L", low_stock_threshold: 2 }));
    expect(c.status).toBe(201);
    const n = await api("/api/notifications", owner);
    const nBody = await n.json() as any;
    expect(nBody.notifications).toHaveLength(1);
    expect(nBody.notifications[0].type).toBe("inventory.low_stock");
  });
  test("reminder-due notifies on reminders check and dedups", async () => {
    const c = await api(`/api/households/${hid}/calendar`, owner, jsonInit("POST", { title: "Standup", start_at: "2026-12-10T10:00:00Z", remind_at: "2020-01-01T00:00:00.000Z" }));
    expect(c.status).toBe(201);
    const r1 = await api(`/api/households/${hid}/calendar?reminders=true`, owner);
    expect(r1.status).toBe(200);
    const r1Body = await r1.json() as any;
    expect(r1Body.reminders).toHaveLength(1);
    const n1 = await api("/api/notifications", owner);
    const n1Body = await n1.json() as any;
    expect(n1Body.notifications).toHaveLength(1);
    expect(n1Body.notifications[0].type).toBe("reminder.due");
    const r2 = await api(`/api/households/${hid}/calendar?reminders=true`, owner);
    expect(r2.status).toBe(200);
    const n2 = await api("/api/notifications", owner);
    const n2Body = await n2.json() as any;
    expect(n2Body.notifications).toHaveLength(1);
  });
  test("invite acceptance notifies inviter", async () => {
    const inv = await api(`/api/households/${hid}/invites`, owner, jsonInit("POST", { role: "member" }));
    expect(inv.status).toBe(201);
    const invBody = await inv.json() as any;
    const token = invBody.invite.id;
    const acc = await api(`/api/invites/${token}/accept`, guest, { method: "POST", headers: { Origin: ORIGIN } });
    expect(acc.status).toBe(200);
    const n = await api("/api/notifications", owner);
    const nBody = await n.json() as any;
    expect(nBody.notifications).toHaveLength(1);
    expect(nBody.notifications[0].type).toBe("invite.accepted");
  });
  test("expense split notifies split members", async () => {
    const cats = await api(`/api/households/${hid}/categories`, owner);
    const catsBody = await cats.json() as any;
    const foodId = catsBody.categories[0].id;
    const e = await api(`/api/households/${hid}/expenses`, owner, jsonInit("POST", { amount_cents: 1000, date: "2026-12-02", category_id: foodId }));
    expect(e.status).toBe(201);
    const nm = await api("/api/notifications", member);
    const nmBody = await nm.json() as any;
    expect(nmBody.notifications).toHaveLength(1);
    expect(nmBody.notifications[0].type).toBe("expense.split");
    const no = await api("/api/notifications", owner);
    const noBody = await no.json() as any;
    expect(noBody.notifications).toHaveLength(0);
  });
});

describe("worker household-timezone due filters", () => {
  const owner: TestUser = { sub: "tz-due-owner" };
  let hid: string;

  beforeEach(async () => {
    await env.DB.prepare("DELETE FROM tasks").run();
    hid = await ensureDefaultHousehold(env.DB, owner.sub);
    // Etc/GMT+11 is UTC-11: the household-local date lags the UTC date.
    await env.DB.prepare("UPDATE households SET timezone = ? WHERE id = ?").bind("Etc/GMT+11", hid).run();
  });

  function localDate(offsetDays = 0): string {
    return new Date(Date.now() - 11 * 3600000 + offsetDays * 86400000).toISOString().slice(0, 10);
  }

  test("a date-only task due on the local date is today, not overdue", async () => {
    await api(`/api/households/${hid}/tasks`, owner, jsonInit("POST", { title: "local-today", due_at: localDate() }));
    await api(`/api/households/${hid}/tasks`, owner, jsonInit("POST", { title: "local-yesterday", due_at: localDate(-1) }));

    const today = (await (await api(`/api/households/${hid}/tasks?due=today`, owner)).json()) as any;
    expect(today.tasks.map((t: any) => t.title)).toEqual(["local-today"]);

    const overdue = (await (await api(`/api/households/${hid}/tasks?due=overdue`, owner)).json()) as any;
    expect(overdue.tasks.map((t: any) => t.title)).toEqual(["local-yesterday"]);

    // The derived badge flag matches the filter on D1 too.
    const all = (await (await api(`/api/households/${hid}/tasks`, owner)).json()) as any;
    const flags = new Map(all.tasks.map((t: any) => [t.title, t.overdue]));
    expect(flags.get("local-today")).toBe(false);
    expect(flags.get("local-yesterday")).toBe(true);
  });

  test("the week window ends after seven household-local days", async () => {
    await api(`/api/households/${hid}/tasks`, owner, jsonInit("POST", { title: "day-6", due_at: localDate(6) }));
    await api(`/api/households/${hid}/tasks`, owner, jsonInit("POST", { title: "day-7", due_at: localDate(7) }));

    const week = (await (await api(`/api/households/${hid}/tasks?due=week`, owner)).json()) as any;
    expect(week.tasks.map((t: any) => t.title)).toEqual(["day-6"]);
  });
});

describe("worker household-timezone bill reminders", () => {
  const owner: TestUser = { sub: "tz-bill-owner" };
  let hid: string;

  beforeEach(async () => {
    for (const t of ["notifications", "expense_splits", "expenses", "categories"]) {
      await env.DB.prepare(`DELETE FROM ${t}`).run();
    }
    hid = await ensureDefaultHousehold(env.DB, owner.sub);
    await env.DB.prepare("UPDATE households SET timezone = ? WHERE id = ?").bind("Etc/GMT+11", hid).run();
  });

  async function createBill(remindAt: string): Promise<number> {
    const cats = await api(`/api/households/${hid}/categories`, owner);
    const categoryId = ((await cats.json()) as any).categories[0].id;
    const res = await api(`/api/households/${hid}/expenses`, owner, jsonInit("POST", {
      amount_cents: 250,
      date: "2026-12-02",
      category_id: categoryId,
      remind_at: remindAt,
    }));
    expect(res.status).toBe(201);
    return ((await res.json()) as any).expense.id;
  }

  test("a date-only reminder is due on the household-local date", async () => {
    const localToday = new Date(Date.now() - 11 * 3600000).toISOString().slice(0, 10);
    const localTomorrow = new Date(Date.now() - 11 * 3600000 + 86400000).toISOString().slice(0, 10);
    const dueId = await createBill(localToday);
    const futureId = await createBill(localTomorrow);

    const listed = (await (await api(`/api/households/${hid}/expenses?reminders=true`, owner)).json()) as any;
    expect(listed.reminders.map((r: any) => r.id)).toEqual([dueId]);

    const expenses = (await (await api(`/api/households/${hid}/expenses`, owner)).json()) as any;
    const byId = new Map(expenses.expenses.map((e: any) => [e.id, e]));
    expect(byId.get(dueId).reminder_due).toBe(true);
    expect(byId.get(futureId).reminder_due).toBe(false);
  });

  test("an explicit UTC instant is compared as an instant", async () => {
    const id = await createBill(new Date(Date.now() - 1000).toISOString());
    const listed = (await (await api(`/api/households/${hid}/expenses?reminders=true`, owner)).json()) as any;
    expect(listed.reminders.map((r: any) => r.id)).toEqual([id]);
  });
});

describe("worker recurrence advance retirement (FR-023, FR-042)", () => {
  const owner: TestUser = { sub: "advance-owner" };
  let hid: string;

  beforeEach(async () => {
    for (const t of ["notifications", "expense_splits", "expenses", "categories", "calendar_events"]) {
      await env.DB.prepare(`DELETE FROM ${t}`).run();
    }
    hid = await ensureDefaultHousehold(env.DB, owner.sub);
  });

  test("advancing a recurring bill retires the source on D1", async () => {
    const cats = (await (await api(`/api/households/${hid}/categories`, owner)).json()) as any;
    const created = await api(`/api/households/${hid}/expenses`, owner, jsonInit("POST", {
      amount_cents: 640, date: "2027-02-01", category_id: cats.categories[0].id, recurrence: "monthly", remind_at: "2027-02-01",
    }));
    const billId = ((await created.json()) as any).expense.id;

    const first = await api(`/api/households/${hid}/expenses/${billId}/advance`, owner, { method: "POST", headers: { Origin: ORIGIN } });
    expect(first.status).toBe(201);
    expect(((await first.json()) as any).expense).toMatchObject({ date: "2027-03-01", remind_at: "2027-03-01" });

    const again = await api(`/api/households/${hid}/expenses/${billId}/advance`, owner, { method: "POST", headers: { Origin: ORIGIN } });
    expect(again.status).toBe(400);
    const list = (await (await api(`/api/households/${hid}/expenses`, owner)).json()) as any;
    expect(list.expenses.map((e: any) => e.date)).toEqual(["2027-03-01", "2027-02-01"]);
  });

  test("advancing an all-day event keeps date-only values on D1", async () => {
    const created = await api(`/api/households/${hid}/calendar`, owner, jsonInit("POST", {
      title: "Bin day", start_at: "2027-02-01", all_day: true, recurrence: "weekly", remind_at: "2027-02-01",
    }));
    expect(created.status).toBe(201);
    const evId = ((await created.json()) as any).event.id;

    const next = await api(`/api/households/${hid}/calendar/${evId}/advance`, owner, { method: "POST", headers: { Origin: ORIGIN } });
    expect(next.status).toBe(201);
    expect(((await next.json()) as any).event).toMatchObject({ start_at: "2027-02-08", remind_at: "2027-02-08", recurrence: "weekly" });

    const again = await api(`/api/households/${hid}/calendar/${evId}/advance`, owner, { method: "POST", headers: { Origin: ORIGIN } });
    expect(again.status).toBe(400);
  });
});

describe("worker backup endpoint (NFR-008)", () => {
  const TOKEN = "worker-backup-token-0123456789";

  test("serves a snapshot with the R2 inventory and stores it in R2", async () => {
    await env.FILES.put("receipts/probe.txt", new Uint8Array([1, 2, 3]), {
      httpMetadata: { contentType: "text/plain" },
    });
    const res = await worker.fetch(
      new Request(`${ORIGIN}/api/backup`, { headers: { Authorization: `Bearer ${TOKEN}` } }),
      { ...env, BACKUP_TOKEN: TOKEN },
      proxy.ctx,
    );
    expect(res.status).toBe(200);
    const snapshot = (await res.json()) as any;
    expect(Object.keys(snapshot.tables)).toHaveLength(15);
    // key + size are the restore invariants; contentType from a listing is best-effort
    // (miniflare returns an empty httpMetadata in list(), real get() still has it).
    expect(snapshot.r2.some((o: any) => o.key === "receipts/probe.txt" && o.size === 3)).toBe(true);
    const obj = await worker.fetch(
      new Request(`${ORIGIN}/api/backup/object?key=receipts%2Fprobe.txt`, { headers: { Authorization: `Bearer ${TOKEN}` } }),
      { ...env, BACKUP_TOKEN: TOKEN },
      proxy.ctx,
    );
    expect(obj.status).toBe(200);
    expect(obj.headers.get("content-type")).toBe("text/plain");
    expect([...new Uint8Array(await obj.arrayBuffer())]).toEqual([1, 2, 3]);

    const stored = await env.FILES.list({ prefix: "backups/" });
    expect(stored.objects.length).toBeGreaterThan(0);

    await env.FILES.delete("receipts/probe.txt");
    for (const obj of stored.objects) await env.FILES.delete(obj.key);
  });

  test("rejects a request without the token", async () => {
    const res = await worker.fetch(new Request(`${ORIGIN}/api/backup`), { ...env, BACKUP_TOKEN: TOKEN }, proxy.ctx);
    expect(res.status).toBe(401);
  });
});
