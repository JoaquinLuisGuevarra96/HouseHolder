import { isSameOriginRequest } from "@freebuff/auth";
import type { FreebuffUser } from "@freebuff/auth";

import { TASK_COLUMNS, ensureDefaultHousehold } from "./db";
import type { Db } from "./db";

interface Ctx {
  db: Db;
  auth: any;
  origin: string;
}

const PRIVATE = { "Cache-Control": "private, no-store" };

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
  return json({ error: { code: "unauthorized", message: "Sign in required" } }, 401, PRIVATE);
}

function forbidden(): Response {
  return json({ error: { code: "forbidden", message: "Forbidden" } }, 403);
}

async function parseBody(req: Request): Promise<Record<string, unknown>> {
  try {
    return (await req.json()) as Record<string, unknown>;
  } catch {
    return {};
  }
}

export async function handle(request: Request, ctx: Ctx): Promise<Response> {
  const { db, auth, origin } = ctx;
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;

  // /api/me
  if (path === "/api/me") {
    const user = (await auth.getUser(request)) as FreebuffUser | null;
    if (!user) return unauthorized();
    const res = await db
      .prepare("SELECT household_id, role FROM memberships WHERE user_id = ? AND active = 1")
      .bind(user.sub)
      .all();
    const memberships = (res.results || []) as { household_id: string; role: string }[];
    if (memberships.length === 0) {
      const hid = await ensureDefaultHousehold(db, user.sub);
      memberships.push({ household_id: hid, role: "owner" });
    }
    return json({ user, memberships }, 200, PRIVATE);
  }

  // /api/households
  if (path === "/api/households" && method === "GET") {
    const user = (await auth.getUser(request)) as FreebuffUser | null;
    if (!user) return unauthorized();
    const res = await db
      .prepare(
        "SELECT h.id, h.name, h.currency, h.timezone, m.role FROM households h JOIN memberships m ON m.household_id = h.id WHERE m.user_id = ? AND m.active = 1",
      )
      .bind(user.sub)
      .all();
    return json({ households: res.results || [] }, 200, PRIVATE);
  }

  // /api/households/:hid/tasks
  const tasksMatch = path.match(/^\/api\/households\/([^/]+)\/tasks(?:\/(\d+))?$/);
  if (tasksMatch) {
    if (method === "POST" || method === "PATCH" || method === "DELETE") {
      if (!isSameOriginRequest(request, origin)) return forbidden();
    }
    const user = (await auth.getUser(request)) as FreebuffUser | null;
    if (!user) return unauthorized();
    const hid = decodeURIComponent(tasksMatch[1]);
    const taskId = tasksMatch[2];

    const mem = await db
      .prepare("SELECT role FROM memberships WHERE household_id = ? AND user_id = ? AND active = 1")
      .bind(hid, user.sub)
      .first();
    if (!mem) return forbidden();

    if (method === "GET" && !taskId) {
      const res = await db
        .prepare(`SELECT ${TASK_COLUMNS} FROM tasks WHERE household_id = ? ORDER BY id DESC`)
        .bind(hid)
        .all();
      return json({ tasks: res.results || [] }, 200, PRIVATE);
    }

    if (method === "POST" && !taskId) {
      const body = await parseBody(request);
      if (typeof body.title !== "string") {
        return json({ error: { code: "validation", message: "title required" } }, 400);
      }
      const title = body.title.trim();
      if (!title) return json({ error: { code: "validation", message: "title required" } }, 400);
      const info = await db
        .prepare(
          "INSERT INTO tasks (household_id, title, description, assignee_id, due_at, priority, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(hid, title, body.description ?? null, body.assignee_id ?? null, body.due_at ?? null, body.priority ?? "medium", user.sub)
        .run();
      const row = await db.prepare(`SELECT ${TASK_COLUMNS} FROM tasks WHERE id = ?`).bind(info.meta.last_row_id).first();
      return json({ task: row }, 201, PRIVATE);
    }

    if (method === "PATCH" && taskId) {
      const body = await parseBody(request);
      if (body.completed === true) {
        await db
          .prepare("UPDATE tasks SET status = 'done', completed_by = ?, completed_at = datetime('now') WHERE id = ? AND household_id = ?")
          .bind(user.sub, taskId, hid)
          .run();
      } else if (body.completed === false) {
        await db
          .prepare("UPDATE tasks SET status = 'open', completed_by = NULL, completed_at = NULL WHERE id = ? AND household_id = ?")
          .bind(taskId, hid)
          .run();
      }
      const row = await db
        .prepare(`SELECT ${TASK_COLUMNS} FROM tasks WHERE id = ? AND household_id = ?`)
        .bind(taskId, hid)
        .first();
      if (!row) return notFound();
      return json({ task: row }, 200, PRIVATE);
    }

    if (method === "DELETE" && taskId) {
      await db.prepare("DELETE FROM tasks WHERE id = ? AND household_id = ?").bind(taskId, hid).run();
      return new Response(null, { status: 204 });
    }
  }

  return notFound();
}