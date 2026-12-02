import { isSameOriginRequest } from "@freebuff/auth";
import type { FreebuffUser } from "@freebuff/auth";

import { TASK_COLUMNS, ensureDefaultHousehold } from "./db";
import type { Db } from "./db";

interface Ctx {
  db: Db;
  auth: any;
  origin: string;
  resendApiKey?: string;
  resendFrom?: string;
}

type Role = "owner" | "member" | "guest";

const PRIVATE = { "Cache-Control": "private, no-store" };
const ROLES: readonly Role[] = ["owner", "member", "guest"];
const WRITE_METHODS = new Set(["POST", "PATCH", "DELETE"]);

function isRole(value: unknown): value is Role {
  return typeof value === "string" && (ROLES as readonly string[]).includes(value);
}

const PRIORITIES = ["low", "medium", "high"] as const;
type Priority = (typeof PRIORITIES)[number];

function isPriority(value: unknown): value is Priority {
  return typeof value === "string" && (PRIORITIES as readonly string[]).includes(value);
}

function isValidDate(value: unknown): value is string {
  return typeof value === "string" && !Number.isNaN(Date.parse(value));
}

function tzOffsetMs(tz: string, at: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "0";
  const wall = Date.UTC(
    +get("year"),
    +get("month") - 1,
    +get("day"),
    +get("hour"),
    +get("minute"),
    +get("second"),
  );
  return wall - at.getTime();
}

function tzDayStartUtc(tz: string, dayOffset = 0, now: Date = new Date()): string {
  const offset = tzOffsetMs(tz, now);
  const todayIndex = Math.floor((now.getTime() + offset) / 86400000);
  const startMs = (todayIndex + dayOffset) * 86400000 - offset;
  return new Date(startMs).toISOString().slice(0, 19).replace("T", " ");
}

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

function validation(message: string): Response {
  return json({ error: { code: "validation", message } }, 400);
}

function conflict(code: string, message: string): Response {
  return json({ error: { code, message } }, 409);
}

async function parseBody(req: Request): Promise<Record<string, unknown>> {
  try {
    return (await req.json()) as Record<string, unknown>;
  } catch {
    return {};
  }
}

async function getMembership(db: Db, householdId: string, userId: string): Promise<{ role: Role } | null> {
  const row = await db
    .prepare("SELECT role FROM memberships WHERE household_id = ? AND user_id = ? AND active = 1")
    .bind(householdId, userId)
    .first();
  return (row as { role: Role } | null) ?? null;
}

async function resolveAssignee(
  db: Db,
  householdId: string,
  value: unknown,
): Promise<{ ok: true; value: string | null } | { ok: false }> {
  if (value === null || value === undefined) return { ok: true, value: null };
  if (typeof value !== "string" || !value.trim()) return { ok: false };
  const id = value.trim();
  if (!(await getMembership(db, householdId, id))) return { ok: false };
  return { ok: true, value: id };
}

export async function handle(request: Request, ctx: Ctx): Promise<Response> {
  const { db, auth, origin, resendApiKey, resendFrom } = ctx;
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;
  const getUser = () => auth.getUser(request) as Promise<FreebuffUser | null>;

  if (WRITE_METHODS.has(method) && !isSameOriginRequest(request, origin)) return forbidden();

  // /api/health
  if (path === "/api/health" && method === "GET") {
    await db.prepare("SELECT 1").first();
    return json({ ok: true }, 200);
  }

  // /api/me
  if (path === "/api/me") {
    const user = await getUser();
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

  // Create a household (any signed-in user becomes owner).
  if (path === "/api/households" && method === "POST") {
    const user = await getUser();
    if (!user) return unauthorized();
    const body = await parseBody(request);
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name) return validation("name required");
    const currency =
      typeof body.currency === "string" && body.currency.trim()
        ? body.currency.trim().toUpperCase()
        : "USD";
    const timezone =
      typeof body.timezone === "string" && body.timezone.trim()
        ? body.timezone.trim()
        : "UTC";
    const weekStart =
      typeof body.week_start === "string" && body.week_start.trim()
        ? body.week_start.trim()
        : "monday";
    const id = `household-${crypto.randomUUID()}`;
    await db
      .prepare(
        "INSERT INTO households (id, name, currency, timezone, week_start, created_by) VALUES (?, ?, ?, ?, ?, ?)",
      )
      .bind(id, name, currency, timezone, weekStart, user.sub)
      .run();
    await db
      .prepare("INSERT INTO memberships (household_id, user_id, role) VALUES (?, ?, 'owner')")
      .bind(id, user.sub)
      .run();
    const row = await db
      .prepare("SELECT id, name, currency, timezone, week_start FROM households WHERE id = ?")
      .bind(id)
      .first();
    return json({ household: row }, 201, PRIVATE);
  }

  // /api/households
  if (path === "/api/households" && method === "GET") {
    const user = await getUser();
    if (!user) return unauthorized();
    const res = await db
      .prepare(
        "SELECT h.id, h.name, h.currency, h.timezone, m.role FROM households h JOIN memberships m ON m.household_id = h.id WHERE m.user_id = ? AND m.active = 1",
      )
      .bind(user.sub)
      .all();
    return json({ households: res.results || [] }, 200, PRIVATE);
  }

  // Accept an invite: the caller does not need to be a member yet.
  const acceptMatch = path.match(/^\/api\/invites\/([^/]+)\/accept$/);
  if (acceptMatch && method === "POST") {
    const user = await getUser();
    if (!user) return unauthorized();
    const token = decodeURIComponent(acceptMatch[1]);
    const invite = (await db
      .prepare(
        "SELECT id, household_id, email, role, accepted_at, expires_at <= datetime('now') AS expired FROM invitations WHERE id = ?",
      )
      .bind(token)
      .first()) as any;
    if (!invite) return notFound();
    if (invite.accepted_at) return conflict("invite_used", "Invite already used");
    if (invite.expired) return json({ error: { code: "invite_expired", message: "Invite expired" } }, 410);
    if (invite.email && (!user.email || invite.email.toLowerCase() !== user.email.toLowerCase())) {
      return forbidden();
    }
    if (await getMembership(db, invite.household_id, user.sub)) {
      return conflict("already_member", "Already a member");
    }
    const role: Role = isRole(invite.role) ? invite.role : "member";
    await db
      .prepare(
        "INSERT INTO memberships (household_id, user_id, role, active) VALUES (?, ?, ?, 1) ON CONFLICT(household_id, user_id) DO UPDATE SET role = excluded.role, active = 1",
      )
      .bind(invite.household_id, user.sub, role)
      .run();
    await db
      .prepare("UPDATE invitations SET accepted_by = ?, accepted_at = datetime('now') WHERE id = ?")
      .bind(user.sub, token)
      .run();
    return json({ membership: { household_id: invite.household_id, role } }, 200, PRIVATE);
  }

  // Members: list, change role, remove.
  const membersMatch = path.match(/^\/api\/households\/([^/]+)\/members(?:\/([^/]+))?$/);
  if (membersMatch) {
    const user = await getUser();
    if (!user) return unauthorized();
    const hid = decodeURIComponent(membersMatch[1]);
    const targetId = membersMatch[2] ? decodeURIComponent(membersMatch[2]) : undefined;
    const me = await getMembership(db, hid, user.sub);
    if (!me) return forbidden();

    if (method === "GET" && !targetId) {
      const res = await db
        .prepare("SELECT user_id, role, joined_at FROM memberships WHERE household_id = ? AND active = 1 ORDER BY joined_at, user_id")
        .bind(hid)
        .all();
      return json({ members: res.results || [] }, 200, PRIVATE);
    }

    if (me.role !== "owner") return forbidden();

    if (method === "PATCH" && targetId) {
      const body = await parseBody(request);
      if (!isRole(body.role)) return validation("role must be owner, member, or guest");
      const target = await getMembership(db, hid, targetId);
      if (!target) return notFound();
      if (target.role === "owner" && body.role !== "owner") {
        const owners = (await db
          .prepare("SELECT COUNT(*) AS n FROM memberships WHERE household_id = ? AND role = 'owner' AND active = 1")
          .bind(hid)
          .first()) as { n: number } | null;
        if ((owners?.n ?? 0) <= 1) return conflict("last_owner", "Household must keep an owner");
      }
      await db
        .prepare("UPDATE memberships SET role = ? WHERE household_id = ? AND user_id = ? AND active = 1")
        .bind(body.role, hid, targetId)
        .run();
      return json({ member: { user_id: targetId, role: body.role } }, 200, PRIVATE);
    }

    if (method === "DELETE" && targetId) {
      if (targetId === user.sub) return conflict("cannot_remove_self", "Owners cannot remove themselves");
      if (!(await getMembership(db, hid, targetId))) return notFound();
      await db
        .prepare("UPDATE memberships SET active = 0 WHERE household_id = ? AND user_id = ?")
        .bind(hid, targetId)
        .run();
      return new Response(null, { status: 204 });
    }

    return notFound();
  }

  // Invites (owner-only).
  const invitesMatch = path.match(/^\/api\/households\/([^/]+)\/invites$/);
  if (invitesMatch && method === "POST") {
    const user = await getUser();
    if (!user) return unauthorized();
    const hid = decodeURIComponent(invitesMatch[1]);
    const me = await getMembership(db, hid, user.sub);
    if (!me || me.role !== "owner") return forbidden();
    const body = await parseBody(request);
    const role = body.role === undefined ? "member" : body.role;
    if (!isRole(role)) return validation("role must be owner, member, or guest");
    const email = typeof body.email === "string" && body.email.trim() ? body.email.trim().toLowerCase() : null;
    const token = crypto.randomUUID();
    await db
      .prepare(
        "INSERT INTO invitations (id, household_id, email, role, invited_by, expires_at) VALUES (?, ?, ?, ?, ?, datetime('now', '+7 days'))",
      )
      .bind(token, hid, email, role, user.sub)
      .run();
    const invite = await db
      .prepare("SELECT id, household_id, email, role, expires_at FROM invitations WHERE id = ?")
      .bind(token)
      .first();
    // Best-effort email delivery; the token link remains the fallback.
    if (resendApiKey && email) {
      const inviteUrl = `${origin}/?invite=${encodeURIComponent(token)}`;
      const from = resendFrom || "HouseHolder <onboarding@resend.dev>";
      try {
        await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${resendApiKey}`,
          },
          body: JSON.stringify({
            from,
            to: [email],
            subject: "You're invited to a HouseHolder household",
            html: `<p>You've been invited to join a household on HouseHolder.</p><p><a href="${inviteUrl}">Accept the invite</a></p><p>Or paste this link: ${inviteUrl}</p>`,
          }),
        });
      } catch {
        // Email failure must not fail invite creation; token link is the fallback.
      }
    }
    return json({ invite }, 201, PRIVATE);
  }

  // /api/households/:hid/tasks(/:id)
  const tasksMatch = path.match(/^\/api\/households\/([^/]+)\/tasks(?:\/(\d+))?$/);
  if (tasksMatch) {
    const user = await getUser();
    if (!user) return unauthorized();
    const hid = decodeURIComponent(tasksMatch[1]);
    const taskId = tasksMatch[2];

    const mem = await getMembership(db, hid, user.sub);
    if (!mem) return forbidden();
    if (WRITE_METHODS.has(method) && mem.role === "guest") return forbidden();

    if (method === "GET" && !taskId) {
      const where = ["household_id = ?"];
      const params: any[] = [hid];

      const assignee = url.searchParams.get("assignee");
      if (assignee === "unassigned") {
        where.push("assignee_id IS NULL");
      } else if (assignee) {
        where.push("assignee_id = ?");
        params.push(assignee);
      }

      const status = url.searchParams.get("status");
      if (status) {
        if (status !== "open" && status !== "done") return validation("status must be open or done");
        where.push("status = ?");
        params.push(status);
      }

      const priority = url.searchParams.get("priority");
      if (priority) {
        if (!isPriority(priority)) return validation("priority must be low, medium, or high");
        where.push("priority = ?");
        params.push(priority);
      }

      const due = url.searchParams.get("due");
      if (due === "overdue") {
        where.push("due_at IS NOT NULL AND datetime(due_at) < datetime('now') AND status = 'open'");
      } else if (due === "today" || due === "week") {
        const hh = (await db
          .prepare("SELECT timezone FROM households WHERE id = ?")
          .bind(hid)
          .first()) as { timezone?: string } | null;
        const tz = hh?.timezone || "UTC";
        const days = due === "week" ? 7 : 1;
        const start = tzDayStartUtc(tz, 0);
        const end = tzDayStartUtc(tz, days);
        where.push("due_at IS NOT NULL AND datetime(due_at) >= ? AND datetime(due_at) < ?");
        params.push(start, end);
      } else if (due) {
        return validation("due must be overdue, today, or week");
      }

      const res = await db
        .prepare(`SELECT ${TASK_COLUMNS} FROM tasks WHERE ${where.join(" AND ")} ORDER BY id DESC`)
        .bind(...params)
        .all();
      return json({ tasks: res.results || [] }, 200, PRIVATE);
    }

    if (method === "POST" && !taskId) {
      const body = await parseBody(request);
      if (typeof body.title !== "string" || !body.title.trim()) return validation("title required");

      if (body.description !== undefined && body.description !== null && typeof body.description !== "string") {
        return validation("description must be a string");
      }
      const description = typeof body.description === "string" ? body.description : null;

      let priority: Priority = "medium";
      if (body.priority !== undefined) {
        if (!isPriority(body.priority)) return validation("priority must be low, medium, or high");
        priority = body.priority;
      }

      let due: string | null = null;
      if (body.due_at !== undefined && body.due_at !== null) {
        if (!isValidDate(body.due_at)) return validation("due_at must be a valid date");
        due = body.due_at.trim();
      }

      const assignee = await resolveAssignee(db, hid, body.assignee_id);
      if (!assignee.ok) return validation("assignee_id must be a household member");

      const info = await db
        .prepare(
          "INSERT INTO tasks (household_id, title, description, assignee_id, due_at, priority, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(hid, body.title.trim(), description, assignee.value, due, priority, user.sub)
        .run();
      const row = await db.prepare(`SELECT ${TASK_COLUMNS} FROM tasks WHERE id = ?`).bind(info.meta.last_row_id).first();
      return json({ task: row }, 201, PRIVATE);
    }

    if (method === "PATCH" && taskId) {
      const body = await parseBody(request);
      const sets: string[] = [];
      const params: any[] = [];

      if (body.title !== undefined) {
        if (typeof body.title !== "string" || !body.title.trim()) return validation("title required");
        sets.push("title = ?");
        params.push(body.title.trim());
      }

      if (body.description !== undefined) {
        if (body.description !== null && typeof body.description !== "string") {
          return validation("description must be a string");
        }
        sets.push("description = ?");
        params.push(body.description ?? null);
      }

      if (body.assignee_id !== undefined) {
        const assignee = await resolveAssignee(db, hid, body.assignee_id);
        if (!assignee.ok) return validation("assignee_id must be a household member");
        sets.push("assignee_id = ?");
        params.push(assignee.value);
      }

      if (body.due_at !== undefined) {
        if (body.due_at === null) {
          sets.push("due_at = ?");
          params.push(null);
        } else if (isValidDate(body.due_at)) {
          sets.push("due_at = ?");
          params.push(body.due_at.trim());
        } else {
          return validation("due_at must be a valid date");
        }
      }

      if (body.priority !== undefined) {
        if (!isPriority(body.priority)) return validation("priority must be low, medium, or high");
        sets.push("priority = ?");
        params.push(body.priority);
      }

      if (body.completed === true) {
        sets.push("status = 'done'", "completed_by = ?", "completed_at = datetime('now')");
        params.push(user.sub);
      } else if (body.completed === false) {
        sets.push("status = 'open'", "completed_by = NULL", "completed_at = NULL");
      }

      if (sets.length === 0) return validation("no supported fields to update");

      params.push(taskId, hid);
      await db.prepare(`UPDATE tasks SET ${sets.join(", ")} WHERE id = ? AND household_id = ?`).bind(...params).run();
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
