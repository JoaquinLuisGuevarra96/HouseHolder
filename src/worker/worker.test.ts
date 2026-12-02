import { describe, test, expect, beforeAll, afterAll, beforeEach } from "bun:test";
import { getPlatformProxy } from "wrangler";
import { ensureSchema, ensureDefaultHousehold } from "../core/db.ts";
import { handle } from "../core/handler.ts";

import worker from "./index.ts";

const ORIGIN = "http://127.0.0.1:8787";

let proxy: any;
let env: any;

beforeAll(async () => {
  // envFiles: [] keeps the suite hermetic: bindings come from wrangler.toml only,
  // never from a developer's local .env.
  proxy = await getPlatformProxy({ configPath: "./wrangler.toml", persist: false, envFiles: [] });
  env = proxy.env;
  await ensureSchema(env.DB);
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
    db: env.DB,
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

  function isoNow(offsetMs = 0): string {
    return new Date(Date.now() + offsetMs).toISOString().slice(0, 19).replace("T", " ");
  }

  test("a task due now is included in due=today for a non-UTC household", async () => {
    await api(`/api/households/${hid}/tasks`, owner, jsonInit("POST", { title: "now-task", due_at: isoNow() }));
    const res = await api(`/api/households/${hid}/tasks?due=today`, owner);
    expect(res.status).toBe(200);
    const { tasks } = (await res.json()) as any;
    expect(tasks.some((t: any) => t.title === "now-task")).toBe(true);
  });

  test("a task due 10 days out is excluded from due=week", async () => {
    await api(`/api/households/${hid}/tasks`, owner, jsonInit("POST", { title: "far-task", due_at: isoNow(10 * 86400000) }));
    const res = await api(`/api/households/${hid}/tasks?due=week`, owner);
    expect(res.status).toBe(200);
    const { tasks } = (await res.json()) as any;
    expect(tasks.some((t: any) => t.title === "far-task")).toBe(false);
  });

  test("a task due 2 days ago (open) appears in due=overdue", async () => {
    await api(`/api/households/${hid}/tasks`, owner, jsonInit("POST", { title: "old-task", due_at: isoNow(-2 * 86400000) }));
    const res = await api(`/api/households/${hid}/tasks?due=overdue`, owner);
    expect(res.status).toBe(200);
    const { tasks } = (await res.json()) as any;
    expect(tasks.some((t: any) => t.title === "old-task")).toBe(true);
  });
});
