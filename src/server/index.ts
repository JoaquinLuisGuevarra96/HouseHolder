import { db, DEV_USER, DEV_HOUSEHOLD_ID } from "./db";

const port = Number(process.env.PORT ?? 3000);

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function notFound(): Response {
  return json({ error: { code: "not_found", message: "Not found" } }, 404);
}

const TASK_COLUMNS =
  "id, household_id, title, description, assignee_id, due_at, priority, status, completed_by, completed_at, created_at";

function parseBody(req: Request): Promise<Record<string, unknown>> {
  return req.json().catch(() => ({}));
}

// --- routes ---
export async function handle(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname;
  const method = req.method;

  // Serve UI
  if (path === "/" || path === "/index.html") {
    const file = Bun.file(new URL("../../web/index.html", import.meta.url));
    return new Response(file, { headers: { "Content-Type": "text/html; charset=utf-8" } });
  }

  // API
  if (path === "/api/me") {
    const memberships = db
      .query("SELECT household_id, role FROM memberships WHERE user_id = ? AND active = 1")
      .all(DEV_USER.id) as { household_id: string; role: string }[];
    return json({ user: DEV_USER, memberships });
  }

  // /api/households/:hid/tasks
  const tasksMatch = path.match(/^\/api\/households\/([^/]+)\/tasks(?:\/(\d+))?$/);
  if (tasksMatch) {
    const hid = decodeURIComponent(tasksMatch[1]);
    const taskId = tasksMatch[2];
    // membership check (dev: always allow dev user)
    const mem = db
      .query("SELECT role FROM memberships WHERE household_id = ? AND user_id = ? AND active = 1")
      .get(hid, DEV_USER.id) as { role: string } | null;
    if (!mem) return json({ error: { code: "forbidden", message: "Not a member" } }, 403);

    if (method === "GET" && !taskId) {
      const rows = db
        .query(`SELECT ${TASK_COLUMNS} FROM tasks WHERE household_id = ? ORDER BY id DESC`)
        .all(hid);
      return json({ tasks: rows });
    }

    if (method === "POST" && !taskId) {
      const body = await parseBody(req);
      if (typeof body?.title !== "string") {
        return json({ error: { code: "validation", message: "title required" } }, 400);
      }
      const title = body.title.trim();
      if (!title) return json({ error: { code: "validation", message: "title required" } }, 400);
      const info = db.run(
        "INSERT INTO tasks (household_id, title, description, assignee_id, due_at, priority, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)",
        [hid, title, body?.description ?? null, body?.assignee_id ?? null, body?.due_at ?? null, body?.priority ?? "medium", DEV_USER.id],
      );
      const row = db
        .query(`SELECT ${TASK_COLUMNS} FROM tasks WHERE id = ?`)
        .get(info.lastInsertRowid);
      return json({ task: row }, 201);
    }

    if (method === "PATCH" && taskId) {
      const body = await parseBody(req);
      if (body?.completed === true) {
        db.run(
          "UPDATE tasks SET status = 'done', completed_by = ?, completed_at = datetime('now') WHERE id = ? AND household_id = ?",
          [DEV_USER.id, taskId, hid],
        );
      } else if (body?.completed === false) {
        db.run(
          "UPDATE tasks SET status = 'open', completed_by = NULL, completed_at = NULL WHERE id = ? AND household_id = ?",
          [taskId, hid],
        );
      }
      const row = db
        .query(`SELECT ${TASK_COLUMNS} FROM tasks WHERE id = ? AND household_id = ?`)
        .get(taskId, hid);
      if (!row) return notFound();
      return json({ task: row });
    }

    if (method === "DELETE" && taskId) {
      db.run("DELETE FROM tasks WHERE id = ? AND household_id = ?", [taskId, hid]);
      return new Response(null, { status: 204 });
    }
  }

  // /api/households list (minimal)
  if (path === "/api/households" && method === "GET") {
    const rows = db
      .query("SELECT h.id, h.name, h.currency, h.timezone, m.role FROM households h JOIN memberships m ON m.household_id = h.id WHERE m.user_id = ? AND m.active = 1")
      .all(DEV_USER.id);
    return json({ households: rows });
  }

  return notFound();
}

if (import.meta.main) {
  const server = Bun.serve({
    port,
    fetch: (req) => handle(req).catch((err) => {
      console.error(err);
      return json({ error: { code: "internal", message: "Internal error" } }, 500);
    }),
  });

  console.log(`HouseHolder dev server running at http://localhost:${server.port}`);
  console.log(`Dev user: ${DEV_USER.email} | household: ${DEV_HOUSEHOLD_ID}`);
}