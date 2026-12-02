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

const RECURRENCES = ["daily", "weekly", "monthly"] as const;
type Recurrence = (typeof RECURRENCES)[number];

function isRecurrence(value: unknown): value is Recurrence | null {
  return value === null || value === undefined || value === "none" || (typeof value === "string" && (RECURRENCES as readonly string[]).includes(value));
}

function advanceDue(due: string, recurrence: Recurrence): string | null {
  const d = new Date(due);
  if (Number.isNaN(d.getTime())) return null;
  if (recurrence === "daily") d.setUTCDate(d.getUTCDate() + 1);
  else if (recurrence === "weekly") d.setUTCDate(d.getUTCDate() + 7);
  else if (recurrence === "monthly") d.setUTCMonth(d.getUTCMonth() + 1);
  return d.toISOString();
}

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

async function sendInviteEmail(apiKey: string, from: string | undefined, email: string, inviteUrl: string): Promise<void> {
  const sender = from || "HouseHolder <onboarding@resend.dev>";
  await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      from: sender,
      to: [email],
      subject: "You're invited to a HouseHolder household",
      html: `<p>You've been invited to join a household on HouseHolder.</p><p><a href="${inviteUrl}">Accept the invite</a></p><p>Or paste this link: ${inviteUrl}</p>`,
    }),
  });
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

const DEFAULT_CATEGORIES = ["Food", "Rent", "Utilities", "Transport", "Entertainment", "Other"];
const SPLIT_METHODS = ["equal", "percent", "amount", "shares"] as const;
type SplitMethod = (typeof SPLIT_METHODS)[number];

type SplitInput = { user_id: string; value: number };
type SplitRow = { user_id: string; share_value: number; amount_cents: number };

async function ensureCategories(db: Db, householdId: string): Promise<void> {
  for (const name of DEFAULT_CATEGORIES) {
    await db
      .prepare("INSERT OR IGNORE INTO categories (household_id, name, is_default) VALUES (?, ?, 1)")
      .bind(householdId, name)
      .run();
  }
}

function isIsoDate(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
}

function isIsoMonth(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}$/.test(value)) return false;
  const month = Number(value.slice(5, 7));
  return month >= 1 && month <= 12;
}

// Split `amount` cents by non-negative weights, handing the rounding remainder to one participant.
function allocateCents(amount: number, weights: number[], remainderIndex: number): number[] {
  const total = weights.reduce((a, b) => a + b, 0);
  const cents = weights.map((w) => Math.floor((amount * w) / total));
  cents[remainderIndex] += amount - cents.reduce((a, b) => a + b, 0);
  return cents;
}

function computeSplits(
  amount: number,
  method: SplitMethod,
  inputs: SplitInput[],
  memberIds: string[],
  payerId: string,
): { ok: true; splits: SplitRow[] } | { ok: false; message: string } {
  const participants = inputs.length ? inputs : memberIds.map((user_id) => ({ user_id, value: 1 }));
  if (method !== "equal" && !inputs.length) return { ok: false, message: "splits required for this split_method" };
  if (participants.some((p) => !memberIds.includes(p.user_id))) {
    return { ok: false, message: "split user must be a household member" };
  }
  if (new Set(participants.map((p) => p.user_id)).size !== participants.length) {
    return { ok: false, message: "splits must not repeat a member" };
  }

  if (method === "amount") {
    const cents = participants.map((p) => p.value);
    if (cents.some((c) => !Number.isInteger(c) || c < 0)) {
      return { ok: false, message: "split amounts must be non-negative integer cents" };
    }
    if (cents.reduce((a, b) => a + b, 0) !== amount) {
      return { ok: false, message: "split amounts must sum to amount_cents" };
    }
    return {
      ok: true,
      splits: participants.map((p, i) => ({ user_id: p.user_id, share_value: p.value, amount_cents: cents[i] })),
    };
  }

  const weights = participants.map((p) => (method === "equal" ? 1 : p.value));
  if (weights.some((w) => !Number.isFinite(w) || w <= 0)) {
    return { ok: false, message: "split values must be positive" };
  }
  if (method === "percent" && Math.round(weights.reduce((a, b) => a + b, 0)) !== 100) {
    return { ok: false, message: "percent splits must sum to 100" };
  }
  const payerIndex = participants.findIndex((p) => p.user_id === payerId);
  const cents = allocateCents(amount, weights, payerIndex >= 0 ? payerIndex : 0);
  return {
    ok: true,
    splits: participants.map((p, i) => ({ user_id: p.user_id, share_value: p.value, amount_cents: cents[i] })),
  };
}

const BUDGET_SELECT =
  "SELECT b.id, b.category_id, c.name AS category, b.month, b.limit_cents, COALESCE((SELECT SUM(e.amount_cents) FROM expenses e WHERE e.household_id = b.household_id AND e.category_id = b.category_id AND e.voided = 0 AND substr(e.date, 1, 7) = b.month), 0) AS spent_cents FROM budget_limits b JOIN categories c ON c.id = b.category_id";

function enrichBudget(row: any): any {
  const spent = row.spent_cents ?? 0;
  return { ...row, spent_cents: spent, remaining_cents: row.limit_cents - spent, over: spent > row.limit_cents };
}

async function budgetById(db: Db, householdId: string, id: number): Promise<any | null> {
  const row = await db.prepare(`${BUDGET_SELECT} WHERE b.id = ? AND b.household_id = ?`).bind(id, householdId).first();
  return row ? enrichBudget(row) : null;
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
        "SELECT h.id, h.name, h.currency, h.timezone, h.week_start, m.role FROM households h JOIN memberships m ON m.household_id = h.id WHERE m.user_id = ? AND m.active = 1",
      )
      .bind(user.sub)
      .all();
    return json({ households: res.results || [] }, 200, PRIVATE);
  }

  // Household settings (owner only) + data export.
  const householdMatch = path.match(/^\/api\/households\/([^/]+)$/);
  if (householdMatch) {
    const user = await getUser();
    if (!user) return unauthorized();
    const hid = decodeURIComponent(householdMatch[1]);
    const me = await getMembership(db, hid, user.sub);
    if (!me) return forbidden();

    if (method === "PATCH") {
      if (me.role !== "owner") return forbidden();
      const body = await parseBody(request);
      const sets: string[] = [];
      const params: any[] = [];
      if (body.name !== undefined) {
        if (typeof body.name !== "string" || !body.name.trim()) return validation("name required");
        sets.push("name = ?");
        params.push(body.name.trim());
      }
      if (body.currency !== undefined) {
        if (typeof body.currency !== "string" || !body.currency.trim()) return validation("currency required");
        sets.push("currency = ?");
        params.push(body.currency.trim().toUpperCase());
      }
      if (body.timezone !== undefined) {
        if (typeof body.timezone !== "string" || !body.timezone.trim()) return validation("timezone required");
        sets.push("timezone = ?");
        params.push(body.timezone.trim());
      }
      if (body.week_start !== undefined) {
        if (typeof body.week_start !== "string" || !body.week_start.trim()) return validation("week_start required");
        sets.push("week_start = ?");
        params.push(body.week_start.trim());
      }
      if (sets.length === 0) return validation("no supported fields to update");
      params.push(hid);
      await db.prepare(`UPDATE households SET ${sets.join(", ")} WHERE id = ?`).bind(...params).run();
      await db
        .prepare("INSERT INTO audit_log (household_id, actor_id, action, target) VALUES (?, ?, 'settings.update', ?)")
        .bind(hid, user.sub, sets.join(","))
        .run();
      const row = await db
        .prepare("SELECT id, name, currency, timezone, week_start FROM households WHERE id = ?")
        .bind(hid)
        .first();
      return json({ household: row }, 200, PRIVATE);
    }

    if (method === "GET" && url.searchParams.get("export") !== null) {
      const fmt = url.searchParams.get("format") || "json";
      const hrow = await db.prepare("SELECT id, name, currency, timezone, week_start FROM households WHERE id = ?").bind(hid).first();
      const members = (await db.prepare("SELECT user_id, role, joined_at, active FROM memberships WHERE household_id = ?").bind(hid).all()).results || [];
      const tasks = (await db.prepare(`SELECT ${TASK_COLUMNS} FROM tasks WHERE household_id = ? ORDER BY id`).bind(hid).all()).results || [];
      if (fmt === "csv") {
        const cols = TASK_COLUMNS.split(", ");
        const lines = [cols.join(",")];
        for (const t of tasks) {
          lines.push(cols.map((c) => JSON.stringify((t as any)[c] ?? "")).join(","));
        }
        return new Response(lines.join("\n"), {
          status: 200,
          headers: { "Content-Type": "text/csv", ...PRIVATE },
        });
      }
      return json({ household: hrow, members, tasks }, 200, PRIVATE);
    }

    return notFound();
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
      await db
        .prepare("INSERT INTO audit_log (household_id, actor_id, action, target) VALUES (?, ?, 'role.change', ?)")
        .bind(hid, user.sub, `${targetId}:${body.role}`)
        .run();
      return json({ member: { user_id: targetId, role: body.role } }, 200, PRIVATE);
    }

    if (method === "DELETE" && targetId) {
      if (targetId === user.sub) return conflict("cannot_remove_self", "Owners cannot remove themselves");
      const target = await getMembership(db, hid, targetId);
      if (!target) return notFound();
      if (target.role === "owner") {
        const owners = (await db
          .prepare("SELECT COUNT(*) AS n FROM memberships WHERE household_id = ? AND role = 'owner' AND active = 1")
          .bind(hid)
          .first()) as { n: number } | null;
        if ((owners?.n ?? 0) <= 1) return conflict("last_owner", "Household must keep an owner");
      }
      await db
        .prepare("UPDATE memberships SET active = 0 WHERE household_id = ? AND user_id = ?")
        .bind(hid, targetId)
        .run();
      await db
        .prepare("INSERT INTO audit_log (household_id, actor_id, action, target) VALUES (?, ?, 'member.remove', ?)")
        .bind(hid, user.sub, targetId)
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
    await db
      .prepare("INSERT INTO audit_log (household_id, actor_id, action, target) VALUES (?, ?, 'invite.create', ?)")
      .bind(hid, user.sub, `${role}:${email ?? ""}`)
      .run();
    // Best-effort email delivery; the token link remains the fallback.
    if (resendApiKey && email) {
      const inviteUrl = `${origin}/?invite=${encodeURIComponent(token)}`;
      try {
        await sendInviteEmail(resendApiKey, resendFrom, email, inviteUrl);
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

      let recurrence: Recurrence | null = null;
      if (body.recurrence !== undefined && body.recurrence !== null && body.recurrence !== "none") {
        if (!isRecurrence(body.recurrence)) return validation("recurrence must be daily, weekly, or monthly");
        recurrence = body.recurrence as Recurrence;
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
          "INSERT INTO tasks (household_id, title, description, assignee_id, due_at, priority, recurrence, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(hid, body.title.trim(), description, assignee.value, due, priority, recurrence, user.sub)
        .run();
      const row = await db.prepare(`SELECT ${TASK_COLUMNS} FROM tasks WHERE id = ?`).bind(info.meta.last_row_id).first();
      return json({ task: row }, 201, PRIVATE);
    }

    if (method === "PATCH" && taskId) {
      const existing = await db
        .prepare(`SELECT ${TASK_COLUMNS} FROM tasks WHERE id = ? AND household_id = ?`)
        .bind(taskId, hid)
        .first();
      if (!existing) return notFound();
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

      if (body.recurrence !== undefined) {
        if (body.recurrence === null || body.recurrence === "none") {
          sets.push("recurrence = ?");
          params.push(null);
        } else if (isRecurrence(body.recurrence)) {
          sets.push("recurrence = ?");
          params.push(body.recurrence);
        } else {
          return validation("recurrence must be daily, weekly, monthly, or none");
        }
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
      if (body.completed === true && (existing as any).status !== "done" && (existing as any).recurrence && (existing as any).due_at) {
        const nextDue = advanceDue((existing as any).due_at, (existing as any).recurrence);
        if (nextDue) {
          await db
            .prepare(
              "INSERT INTO tasks (household_id, title, description, assignee_id, due_at, priority, recurrence, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            )
            .bind(hid, (existing as any).title, (existing as any).description, (existing as any).assignee_id, nextDue, (existing as any).priority, (existing as any).recurrence, user.sub)
            .run();
        }
      }
      const row = await db
        .prepare(`SELECT ${TASK_COLUMNS} FROM tasks WHERE id = ? AND household_id = ?`)
        .bind(taskId, hid)
        .first();
      return json({ task: row }, 200, PRIVATE);
    }

    if (method === "DELETE" && taskId) {
      await db.prepare("DELETE FROM tasks WHERE id = ? AND household_id = ?").bind(taskId, hid).run();
      return new Response(null, { status: 204 });
    }
  }

  // /api/households/:hid/categories
  const categoriesMatch = path.match(/^\/api\/households\/([^/]+)\/categories$/);
  if (categoriesMatch) {
    const user = await getUser();
    if (!user) return unauthorized();
    const hid = decodeURIComponent(categoriesMatch[1]);
    const mem = await getMembership(db, hid, user.sub);
    if (!mem) return forbidden();
    await ensureCategories(db, hid);

    if (method === "GET") {
      const res = await db
        .prepare("SELECT id, name, is_default FROM categories WHERE household_id = ? ORDER BY is_default DESC, name")
        .bind(hid)
        .all();
      return json({ categories: res.results || [] }, 200, PRIVATE);
    }

    if (method === "POST") {
      if (mem.role === "guest") return forbidden();
      const body = await parseBody(request);
      const name = typeof body.name === "string" ? body.name.trim() : "";
      if (!name) return validation("name required");
      const duplicate = await db
        .prepare("SELECT id FROM categories WHERE household_id = ? AND name = ? COLLATE NOCASE")
        .bind(hid, name)
        .first();
      if (duplicate) return conflict("category_exists", "Category already exists");
      const info = await db.prepare("INSERT INTO categories (household_id, name) VALUES (?, ?)").bind(hid, name).run();
      const row = await db.prepare("SELECT id, name, is_default FROM categories WHERE id = ?").bind(info.meta.last_row_id).first();
      return json({ category: row }, 201, PRIVATE);
    }

    return notFound();
  }

  // /api/households/:hid/budgets(/:id) — per-category monthly limits (FR-026)
  const budgetsMatch = path.match(/^\/api\/households\/([^/]+)\/budgets(?:\/(\d+))?$/);
  if (budgetsMatch) {
    const user = await getUser();
    if (!user) return unauthorized();
    const hid = decodeURIComponent(budgetsMatch[1]);
    const budgetId = budgetsMatch[2];
    const mem = await getMembership(db, hid, user.sub);
    if (!mem) return forbidden();

    if (method === "GET" && !budgetId) {
      const month = url.searchParams.get("month") || new Date().toISOString().slice(0, 7);
      if (!isIsoMonth(month)) return validation("month must be YYYY-MM");
      const res = await db
        .prepare(`${BUDGET_SELECT} WHERE b.household_id = ? AND b.month = ? ORDER BY c.name`)
        .bind(hid, month)
        .all();
      const budgets = ((res.results || []) as any[]).map(enrichBudget);
      return json({ month, budgets, alerts: budgets.filter((b) => b.over) }, 200, PRIVATE);
    }

    // Owners manage limits (design §8); members may read them.
    if (mem.role !== "owner") return forbidden();

    if (method === "POST" && !budgetId) {
      const body = await parseBody(request);
      const month = typeof body.month === "string" ? body.month : "";
      if (!isIsoMonth(month)) return validation("month must be YYYY-MM");
      const limit = body.limit_cents;
      if (typeof limit !== "number" || !Number.isInteger(limit) || limit <= 0) {
        return validation("limit_cents must be a positive integer");
      }
      const category = (await db
        .prepare("SELECT id FROM categories WHERE id = ? AND household_id = ?")
        .bind(body.category_id, hid)
        .first()) as any;
      if (!category) return validation("unknown category_id");
      const duplicate = await db
        .prepare("SELECT id FROM budget_limits WHERE household_id = ? AND category_id = ? AND month = ?")
        .bind(hid, category.id, month)
        .first();
      if (duplicate) return conflict("budget_exists", "A limit already exists for that category and month");
      const info = await db
        .prepare("INSERT INTO budget_limits (household_id, category_id, month, limit_cents) VALUES (?, ?, ?, ?)")
        .bind(hid, category.id, month, limit)
        .run();
      return json({ budget: await budgetById(db, hid, info.meta.last_row_id) }, 201, PRIVATE);
    }

    if (method === "PATCH" && budgetId) {
      const existing = await db
        .prepare("SELECT id FROM budget_limits WHERE id = ? AND household_id = ?")
        .bind(budgetId, hid)
        .first();
      if (!existing) return notFound();
      const body = await parseBody(request);
      const limit = body.limit_cents;
      if (typeof limit !== "number" || !Number.isInteger(limit) || limit <= 0) {
        return validation("limit_cents must be a positive integer");
      }
      await db.prepare("UPDATE budget_limits SET limit_cents = ? WHERE id = ?").bind(limit, budgetId).run();
      return json({ budget: await budgetById(db, hid, Number(budgetId)) }, 200, PRIVATE);
    }

    if (method === "DELETE" && budgetId) {
      const existing = await db
        .prepare("SELECT id FROM budget_limits WHERE id = ? AND household_id = ?")
        .bind(budgetId, hid)
        .first();
      if (!existing) return notFound();
      await db.prepare("DELETE FROM budget_limits WHERE id = ?").bind(budgetId).run();
      return new Response(null, { status: 204 });
    }

    return notFound();
  }

  // /api/households/:hid/expenses/summary?month=YYYY-MM
  const summaryMatch = path.match(/^\/api\/households\/([^/]+)\/expenses\/summary$/);
  if (summaryMatch && method === "GET") {
    const user = await getUser();
    if (!user) return unauthorized();
    const hid = decodeURIComponent(summaryMatch[1]);
    if (!(await getMembership(db, hid, user.sub))) return forbidden();

    const month = url.searchParams.get("month") || new Date().toISOString().slice(0, 7);
    if (!isIsoMonth(month)) return validation("month must be YYYY-MM");
    const res = await db
      .prepare(
        "SELECT c.name AS category, SUM(e.amount_cents) AS total_cents, COUNT(*) AS count FROM expenses e LEFT JOIN categories c ON c.id = e.category_id WHERE e.household_id = ? AND e.voided = 0 AND substr(e.date, 1, 7) = ? GROUP BY e.category_id ORDER BY total_cents DESC",
      )
      .bind(hid, month)
      .all();
    const byCategory = (res.results || []) as any[];
    return json(
      {
        month,
        total_cents: byCategory.reduce((a, r) => a + r.total_cents, 0),
        count: byCategory.reduce((a, r) => a + r.count, 0),
        by_category: byCategory,
      },
      200,
      PRIVATE,
    );
  }

  // /api/households/:hid/balances
  const balancesMatch = path.match(/^\/api\/households\/([^/]+)\/balances$/);
  if (balancesMatch && method === "GET") {
    const user = await getUser();
    if (!user) return unauthorized();
    const hid = decodeURIComponent(balancesMatch[1]);
    if (!(await getMembership(db, hid, user.sub))) return forbidden();

    const res = await db
      .prepare(
        "SELECT m.user_id, COALESCE((SELECT SUM(e.amount_cents) FROM expenses e WHERE e.household_id = m.household_id AND e.payer_id = m.user_id AND e.voided = 0), 0) AS paid_cents, COALESCE((SELECT SUM(s.amount_cents) FROM expense_splits s JOIN expenses e ON e.id = s.expense_id WHERE e.household_id = m.household_id AND e.voided = 0 AND s.user_id = m.user_id), 0) AS owed_cents FROM memberships m WHERE m.household_id = ? AND m.active = 1 ORDER BY m.joined_at, m.user_id",
      )
      .bind(hid)
      .all();
    const balances = ((res.results || []) as any[]).map((r) => ({ ...r, net_cents: r.paid_cents - r.owed_cents }));
    return json({ balances }, 200, PRIVATE);
  }

  // /api/households/:hid/expenses(/:id)
  const expensesMatch = path.match(/^\/api\/households\/([^/]+)\/expenses(?:\/(\d+))?$/);
  if (expensesMatch) {
    const user = await getUser();
    if (!user) return unauthorized();
    const hid = decodeURIComponent(expensesMatch[1]);
    const expenseId = expensesMatch[2];
    const mem = await getMembership(db, hid, user.sub);
    if (!mem) return forbidden();

    if (method === "GET" && !expenseId) {
      const res = await db
        .prepare(
          "SELECT id, amount_cents, currency, category_id, date, payer_id, split_method, notes, created_by, created_at FROM expenses WHERE household_id = ? AND voided = 0 ORDER BY date DESC, id DESC",
        )
        .bind(hid)
        .all();
      const expenses = (res.results || []) as any[];
      const splitRes = await db
        .prepare(
          "SELECT s.expense_id, s.user_id, s.share_value, s.amount_cents FROM expense_splits s JOIN expenses e ON e.id = s.expense_id WHERE e.household_id = ? AND e.voided = 0 ORDER BY s.expense_id, s.user_id",
        )
        .bind(hid)
        .all();
      const splitsByExpense = new Map<number, SplitRow[]>();
      for (const s of (splitRes.results || []) as any[]) {
        const list = splitsByExpense.get(s.expense_id) || [];
        list.push({ user_id: s.user_id, share_value: s.share_value, amount_cents: s.amount_cents });
        splitsByExpense.set(s.expense_id, list);
      }
      for (const e of expenses) e.splits = splitsByExpense.get(e.id) || [];
      return json({ expenses }, 200, PRIVATE);
    }

    if (method === "POST" && !expenseId) {
      if (mem.role === "guest") return forbidden();
      const body = await parseBody(request);
      const amount = body.amount_cents;
      if (typeof amount !== "number" || !Number.isInteger(amount) || amount <= 0) {
        return validation("amount_cents must be a positive integer");
      }
      if (!isIsoDate(body.date)) return validation("date must be YYYY-MM-DD");

      await ensureCategories(db, hid);
      let categoryId: number;
      if (body.category_id !== undefined && body.category_id !== null) {
        const category = (await db
          .prepare("SELECT id FROM categories WHERE id = ? AND household_id = ?")
          .bind(body.category_id, hid)
          .first()) as any;
        if (!category) return validation("unknown category_id");
        categoryId = category.id;
      } else {
        const first = (await db
          .prepare("SELECT id FROM categories WHERE household_id = ? ORDER BY is_default DESC, id LIMIT 1")
          .bind(hid)
          .first()) as any;
        categoryId = first.id;
      }

      const payerId = typeof body.payer_id === "string" && body.payer_id.trim() ? body.payer_id.trim() : user.sub;
      if (!(await getMembership(db, hid, payerId))) return validation("payer_id must be a household member");

      const splitMethod = typeof body.split_method === "string" ? body.split_method : "equal";
      if (!(SPLIT_METHODS as readonly string[]).includes(splitMethod)) {
        return validation("split_method must be equal, percent, amount, or shares");
      }
      const inputs: SplitInput[] = Array.isArray(body.splits)
        ? (body.splits as any[]).map((s) => ({
            user_id: typeof s?.user_id === "string" ? s.user_id : "",
            value: typeof s?.value === "number" ? s.value : 0,
          }))
        : [];
      const memberRes = await db
        .prepare("SELECT user_id FROM memberships WHERE household_id = ? AND active = 1")
        .bind(hid)
        .all();
      const memberIds = ((memberRes.results || []) as any[]).map((m) => m.user_id);
      const computed = computeSplits(amount, splitMethod as SplitMethod, inputs, memberIds, payerId);
      if (!computed.ok) return validation(computed.message);

      const household = (await db.prepare("SELECT currency FROM households WHERE id = ?").bind(hid).first()) as any;
      const notes = typeof body.notes === "string" && body.notes.trim() ? body.notes.trim() : null;
      const info = await db
        .prepare(
          "INSERT INTO expenses (household_id, amount_cents, currency, category_id, date, payer_id, split_method, notes, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(hid, amount, household?.currency || "USD", categoryId, body.date, payerId, splitMethod, notes, user.sub)
        .run();
      const id = info.meta.last_row_id;
      for (const split of computed.splits) {
        await db
          .prepare("INSERT INTO expense_splits (expense_id, user_id, share_value, amount_cents) VALUES (?, ?, ?, ?)")
          .bind(id, split.user_id, split.share_value, split.amount_cents)
          .run();
      }
      await db
        .prepare("INSERT INTO audit_log (household_id, actor_id, action, target) VALUES (?, ?, 'expense.create', ?)")
        .bind(hid, user.sub, String(id))
        .run();
      const row = (await db
        .prepare(
          "SELECT id, amount_cents, currency, category_id, date, payer_id, split_method, notes, created_by, created_at FROM expenses WHERE id = ?",
        )
        .bind(id)
        .first()) as any;
      return json({ expense: { ...row, splits: computed.splits } }, 201, PRIVATE);
    }

    if (method === "DELETE" && expenseId) {
      const existing = (await db
        .prepare("SELECT id, created_by FROM expenses WHERE id = ? AND household_id = ?")
        .bind(expenseId, hid)
        .first()) as any;
      if (!existing) return notFound();
      if (mem.role !== "owner" && existing.created_by !== user.sub) return forbidden();
      await db.prepare("DELETE FROM expense_splits WHERE expense_id = ?").bind(expenseId).run();
      await db.prepare("DELETE FROM expenses WHERE id = ? AND household_id = ?").bind(expenseId, hid).run();
      await db
        .prepare("INSERT INTO audit_log (household_id, actor_id, action, target) VALUES (?, ?, 'expense.delete', ?)")
        .bind(hid, user.sub, String(expenseId))
        .run();
      return new Response(null, { status: 204 });
    }

    return notFound();
  }

  return notFound();
}
