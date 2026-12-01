import { describe, test, expect, beforeAll, afterAll, beforeEach } from "bun:test";
import { getPlatformProxy } from "wrangler";
import { ensureSchema, ensureDefaultHousehold } from "../core/db.ts";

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
  for (const t of ["tasks", "memberships", "households"]) {
    await env.DB.prepare(`DELETE FROM ${t}`).run();
  }
});

async function wfetch(path: string, init?: RequestInit): Promise<Response> {
  const req = new Request(`${ORIGIN}${path}`, init);
  return worker.fetch(req, env, proxy.ctx);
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
  test("ensureSchema creates household tables", async () => {
    const res = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all();
    const names = (res.results || []).map((r: any) => r.name);
    expect(names).toEqual(expect.arrayContaining(["households", "memberships", "tasks"]));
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
