import { createFreebuffAuth, isSameOriginRequest } from "@freebuff/auth";
import type { FreebuffUser } from "@freebuff/auth";

import { db, ensureDefaultHousehold, TASK_COLUMNS } from "./db";

const origin = process.env.APP_ORIGIN ?? "http://127.0.0.1:3000";
const clientId = process.env.FREEBUFF_CLIENT_ID ?? "";

// When no client ID is configured (e.g. tests, first run), use a no-op auth
// that treats everyone as signed out. Real sign-in requires a provisioned
// development client ID (see README).
const auth = clientId
  ? createFreebuffAuth({
      clientId,
      baseUrl: origin,
      issuer: process.env.FREEBUFF_ISSUER,
      allowInsecureLocalhost: new URL(origin).protocol === "http:",
    })
  : ({
      issuer: "",
      clientId: "",
      async handle() {
        return null;
      },
      async authenticate() {
        return { user: null, cookies: [] };
      },
      async getUser() {
        return null;
      },
      wrap: <T extends (request: Request, ...rest: any[]) => any>(handler: T) => handler,
    } as any);

const port = Number(new URL(origin).port || 3000);

function json(data: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...extraHeaders },
  });
}

function notFound(): Response {
  return json({ error: { code: "not_found", message: "Not found" } }, 404);
}

function unauthorized(): Response {
  return json({ error: { code: "unauthorized", message: "Sign in required" } }, 401, {
    "Cache-Control": "private, no-store",
  });
}

function forbidden(): Response {
  return json({ error: { code: "forbidden", message: "Forbidden" } }, 403);
}

function parseBody(req: Request): Promise<Record<string, unknown>> {
  return req.json().catch(() => ({}));
}

const PRIVATE = { "Cache-Control": "private, no-store" };

export async function handle(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname;
  const method = req.method;

  // Serve UI
  if (path === "/" || path === "/index.html") {
    const file = Bun.file(new URL("../../web/index.html", import.meta.url));
    return new Response(file, { headers: { "Content-Type": "text/html; charset=utf-8" } });
  }

  // /api/me
  if (path === "/api/me") {
    const user = await auth.getUser(req);
    if (!user) return unauthorized();
    const memberships = db
      .query("SELECT household_id, role FROM memberships WHERE user_id = ? AND active = 1")
      .all(user.sub) as { household_id: string; role: string }[];
    // Auto-provision a personal household on first sign-in.
    if (memberships.length === 0) {
      const hid = ensureDefaultHousehold(user.sub);
      memberships.push({ household_id: hid, role: "owner" });
    }
    return json({ user, memberships }, 200, PRIVATE);
  }

  // /api/households
  if (path === "/api/households" && method === "GET") {
    const user = await auth.getUser(req);
    if (!user) return unauthorized();
    const rows = db
      .query(
        "SELECT h.id, h.name, h.currency, h.timezone, m.role FROM households h JOIN memberships m ON m.household_id = h.id WHERE m.user_id = ? AND m.active = 1",
      )
      .all(user.sub);
    return json({ households: rows }, 200, PRIVATE);
  }

  // /api/households/:hid/tasks
  const tasksMatch = path.match(/^\/api\/households\/([^/]+)\/tasks(?:\/(\d+))?$/);
  if (tasksMatch) {
    // CSRF check first for state-changing requests (origin-independent of auth).
    if (method === "POST" || method === "PATCH" || method === "DELETE") {
      if (!isSameOriginRequest(req, origin)) return forbidden();
    }
    const user = await auth.getUser(req);
    if (!user) return unauthorized();
    const hid = decodeURIComponent(tasksMatch[1]);
    const taskId = tasksMatch[2];

    const mem = db
      .query("SELECT role FROM memberships WHERE household_id = ? AND user_id = ? AND active = 1")
      .get(hid, user.sub) as { role: string } | null;
    if (!mem) return forbidden();

    if (method === "GET" && !taskId) {
      const rows = db
        .query(`SELECT ${TASK_COLUMNS} FROM tasks WHERE household_id = ? ORDER BY id DESC`)
        .all(hid);
      return json({ tasks: rows }, 200, PRIVATE);
    }

    if (method === "POST" && !taskId) {
      const body = await parseBody(req);
      if (typeof body.title !== "string") {
        return json({ error: { code: "validation", message: "title required" } }, 400);
      }
      const title = body.title.trim();
      if (!title) return json({ error: { code: "validation", message: "title required" } }, 400);
      const info = db.run(
        "INSERT INTO tasks (household_id, title, description, assignee_id, due_at, priority, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)",
        [hid, title, body.description ?? null, body.assignee_id ?? null, body.due_at ?? null, body.priority ?? "medium", user.sub],
      );
      const row = db.query(`SELECT ${TASK_COLUMNS} FROM tasks WHERE id = ?`).get(info.lastInsertRowid);
      return json({ task: row }, 201, PRIVATE);
    }

    if (method === "PATCH" && taskId) {
      const body = await parseBody(req);
      if (body.completed === true) {
        db.run(
          "UPDATE tasks SET status = 'done', completed_by = ?, completed_at = datetime('now') WHERE id = ? AND household_id = ?",
          [user.sub, taskId, hid],
        );
      } else if (body.completed === false) {
        db.run(
          "UPDATE tasks SET status = 'open', completed_by = NULL, completed_at = NULL WHERE id = ? AND household_id = ?",
          [taskId, hid],
        );
      }
      const row = db.query(`SELECT ${TASK_COLUMNS} FROM tasks WHERE id = ? AND household_id = ?`).get(taskId, hid);
      if (!row) return notFound();
      return json({ task: row }, 200, PRIVATE);
    }

    if (method === "DELETE" && taskId) {
      db.run("DELETE FROM tasks WHERE id = ? AND household_id = ?", [taskId, hid]);
      return new Response(null, { status: 204 });
    }
  }

  return notFound();
}

if (import.meta.main) {
  const server = Bun.serve({
    port,
    fetch: auth.wrap((req) => handle(req).catch((err) => {
      console.error(err);
      return json({ error: { code: "internal", message: "Internal error" } }, 500);
    })),
  });

  console.log(`HouseHolder dev server running at http://localhost:${server.port}`);
  console.log(`Auth: ${origin} (clientId ${process.env.FREEBUFF_CLIENT_ID ? "set" : "MISSING"})`);
}