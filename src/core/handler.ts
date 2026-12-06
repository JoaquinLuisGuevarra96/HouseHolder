import { isSameOriginRequest } from "@freebuff/auth";
import type { FreebuffUser } from "@freebuff/auth";

import { TASK_COLUMNS, INVENTORY_COLUMNS, SHOPPING_COLUMNS, CALENDAR_COLUMNS, NOTIFICATION_COLUMNS, RECEIPT_COLUMNS, MAINTENANCE_COLUMNS, SERVICE_PROVIDER_COLUMNS, MAINTENANCE_ATTACHMENT_COLUMNS, NOTIFICATION_PREFERENCE_COLUMNS, ensureDefaultHousehold } from "./db";
import type { Db } from "./db";

export interface StoredObject {
  key: string;
  size: number;
  uploaded?: string;
  contentType?: string;
}

export interface FileStorage {
  put(key: string, data: Uint8Array, contentType: string): Promise<void>;
  get(key: string): Promise<{ body: Uint8Array; contentType?: string } | null>;
  delete(key: string): Promise<void>;
  list(prefix?: string): Promise<StoredObject[]>;
}

interface Ctx {
  db: Db;
  auth: any;
  origin: string;
  resendApiKey?: string;
  resendFrom?: string;
  files?: FileStorage;
  backupToken?: string;
  unsubscribeSecret?: string;
  fetchImpl?: typeof fetch;
}

type Role = "owner" | "member" | "guest";

const PRIVATE = { "Cache-Control": "private, no-store" };
const ROLES: readonly Role[] = ["owner", "member", "guest"];
const WRITE_METHODS = new Set(["POST", "PATCH", "DELETE"]);

// NFR-008: every table in the schema, in a stable order (memberships has no id).
export const BACKUP_TABLES = [
  "households",
  "memberships",
  "invitations",
  "tasks",
  "audit_log",
  "categories",
  "expenses",
  "expense_splits",
  "budget_limits",
  "settlements",
  "inventory_items",
  "shopping_list_items",
  "calendar_events",
  "notifications",
  "receipts",
  "maintenance_entries",
  "service_providers",
  "maintenance_attachments",
  "notification_preferences",
] as const;
const BACKUP_PREFIX = "backups/";
const BACKUP_RETAIN = 7;
const RECEIPT_PREFIX = "receipts/";

// Snapshot filenames sort chronologically: backups/2026-12-05T031500Z.json
function backupStamp(now: Date = new Date()): string {
  const iso = now.toISOString();
  return `${iso.slice(0, 10)}T${iso.slice(11, 19).replace(/:/g, "")}Z`;
}

// The token is the whole authorization for the backup endpoint, so compare it
// without an early exit.
function tokensMatch(given: string, expected: string): boolean {
  if (given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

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

// Shifts a stored date value by one recurrence step while keeping its
// representation: a date-only value stays date-only, a wall-clock value stays
// wall-clock, and a value with an explicit offset stays an absolute instant.
function shiftValue(value: string, recurrence: string): string | null {
  const v = String(value ?? "").trim();
  if (!isValidDate(v)) return null;
  const dateOnly = isIsoDate(v);
  const d = new Date(dateOnly || hasExplicitZone(v) ? v : `${v.replace(" ", "T")}Z`);
  if (recurrence === "daily") d.setUTCDate(d.getUTCDate() + 1);
  else if (recurrence === "weekly") d.setUTCDate(d.getUTCDate() + 7);
  else if (recurrence === "monthly") {
    // Clamp to the last day of the target month so Jan 31 advances to
    // Feb 28/29 instead of rolling over into March.
    const day = d.getUTCDate();
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() + 1);
    const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    d.setUTCDate(Math.min(day, lastDay));
  }
  else return null;
  if (dateOnly) return d.toISOString().slice(0, 10);
  return hasExplicitZone(v) ? d.toISOString() : d.toISOString().slice(0, 19).replace("T", " ");
}

function isPriority(value: unknown): value is Priority {
  return typeof value === "string" && (PRIORITIES as readonly string[]).includes(value);
}

function isValidDate(value: unknown): value is string {
  return typeof value === "string" && !Number.isNaN(Date.parse(value));
}

// Computed low-stock / expiry flags shared by the inventory endpoints and the
// shopping-list seeding path.
function inventoryStatus(row: any): { low_stock: boolean; expiring: boolean; days_until_expiry: number | null } {
  const threshold = row.low_stock_threshold;
  const low_stock =
    threshold !== null && threshold !== undefined && Number(row.quantity) <= Number(threshold);
  let expiring = false;
  let days_until_expiry: number | null = null;
  if (row.expiry) {
    const ms = Date.parse(row.expiry) - Date.now();
    days_until_expiry = Math.ceil(ms / 86400000);
    expiring = days_until_expiry <= 7 && days_until_expiry >= 0;
  }
  return { low_stock, expiring, days_until_expiry };
}

// Stored values without an explicit UTC offset are wall-clock values in the
// household timezone; date-only values mean the start of that local day.
// Values ending in `Z` or a numeric offset are absolute instants.
function hasExplicitZone(value: string): boolean {
  return /(?:z|[+-]\d{2}:?\d{2})$/i.test(value.trim());
}

export function wallClockToUtcMs(value: string, tz: string): number | null {
  const v = String(value ?? "").trim();
  if (!v || Number.isNaN(Date.parse(v))) return null;
  if (hasExplicitZone(v)) return Date.parse(v);
  const wall = isIsoDate(v) ? Date.parse(`${v}T00:00:00Z`) : Date.parse(`${v.replace(" ", "T")}Z`);
  if (Number.isNaN(wall)) return null;
  // Sample the offset twice so a DST change next to the boundary is respected.
  const offset = tzOffsetMs(tz, new Date(wall));
  return wall - tzOffsetMs(tz, new Date(wall - offset));
}

export function localDayStartMs(tz: string, dayOffset = 0, now: Date = new Date()): number {
  return Date.parse(`${tzDayStartUtc(tz, dayOffset, now).replace(" ", "T")}Z`);
}

export function localDateInTz(tz: string, now: Date = new Date(), dayOffset = 0): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(now.getTime() + dayOffset * 86400000));
}

async function householdTimezone(db: Db, hid: string): Promise<string> {
  const hh = (await db
    .prepare("SELECT timezone FROM households WHERE id = ?")
    .bind(hid)
    .first()) as { timezone?: string } | null;
  return hh?.timezone || "UTC";
}

export function isReminderDue(row: any, tz = "UTC", now: Date = new Date()): boolean {
  if (!row || !row.remind_at || row.reminded) return false;
  const ms = wallClockToUtcMs(String(row.remind_at), tz);
  return ms !== null && ms <= now.getTime();
}

// Due-date filters resolve due dates in the household timezone. A date-only
// value covers the whole local day; a wall-clock value is an instant. `overdue`
// keeps the "open tasks only" rule.
export function matchesDue(row: any, due: string, tz = "UTC", now: Date = new Date()): boolean {
  if (!row || !row.due_at) return false;
  const raw = String(row.due_at).trim();
  const dateOnly = isIsoDate(raw);
  const localToday = localDateInTz(tz, now);
  if (due === "overdue") {
    if (row.status !== "open") return false;
    if (dateOnly) return raw < localToday;
    const ms = wallClockToUtcMs(raw, tz);
    return ms !== null && ms < now.getTime();
  }
  const days = due === "week" ? 7 : 1;
  if (dateOnly) return raw >= localToday && raw < localDateInTz(tz, now, days);
  const ms = wallClockToUtcMs(raw, tz);
  return ms !== null && ms >= localDayStartMs(tz, 0, now) && ms < localDayStartMs(tz, days, now);
}

function enrichCalendar(row: any, tz = "UTC"): any {
  if (!row) return row;
  return { ...row, all_day: !!row.all_day, reminded: !!row.reminded, reminder_due: isReminderDue(row, tz) };
}

// Expenses keep `reminded` as the stored 0/1 flag for API compatibility; the
// derived `reminder_due` is what the UI uses to surface a due bill reminder.
function enrichExpense(row: any, tz = "UTC"): any {
  if (!row) return row;
  return { ...row, reminder_due: isReminderDue(row, tz) };
}

function storedValueMs(value: string): number {
  const v = String(value ?? "").trim();
  if (!v) return Number.NaN;
  return Date.parse(hasExplicitZone(v) || isIsoDate(v) ? v : `${v.replace(" ", "T")}Z`);
}

function advanceEvent(start: string, end: string | null, recurrence: string): { start: string; end: string | null } | null {
  const nextStart = shiftValue(start, recurrence);
  if (!nextStart) return null;
  if (!end) return { start: nextStart, end: null };
  const duration = storedValueMs(end) - storedValueMs(start);
  const nextStartMs = storedValueMs(nextStart);
  if (Number.isNaN(duration) || Number.isNaN(nextStartMs) || duration < 0) return { start: nextStart, end };
  const endMs = nextStartMs + duration;
  const rawEnd = String(end).trim();
  const nextEnd = isIsoDate(rawEnd)
    ? new Date(endMs).toISOString().slice(0, 10)
    : hasExplicitZone(rawEnd)
      ? new Date(endMs).toISOString()
      : new Date(endMs).toISOString().slice(0, 19).replace("T", " ");
  return { start: nextStart, end: nextEnd };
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

// --- V5 email send path (FR-071) ---

function b64urlEncode(str: string): string {
  return btoa(str).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function b64urlDecode(str: string): string {
  let s = str.replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  return atob(s);
}

async function hmacSha256(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data));
  return b64urlEncode(String.fromCharCode(...new Uint8Array(sig)));
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function makeUnsubscribeToken(secret: string, userId: string, type: string, expiryMs: number): Promise<string> {
  const payload = b64urlEncode(`v1:${userId}:${type}:${expiryMs}`);
  const sig = await hmacSha256(secret, payload);
  return `${payload}.${sig}`;
}

export interface UnsubscribeResult { userId: string; type: string; expired: boolean }

export async function verifyUnsubscribeToken(secret: string, token: string): Promise<UnsubscribeResult | null> {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payloadB64, sig] = parts;
  const expected = await hmacSha256(secret, payloadB64);
  if (!constantTimeEqual(sig, expected)) return null;
  let payload: string;
  try { payload = b64urlDecode(payloadB64); } catch { return null; }
  const segs = payload.split(":");
  // Explicit version prefix (T3-8): reject tokens without a recognized version.
  if (segs.length < 4 || segs[0] !== "v1") return null;
  const userId = segs[1];
  const type = segs[2];
  const expiry = Number(segs[3]);
  const expired = expiry > 0 && Date.now() > expiry;
  return { userId, type, expired };
}

interface NotificationTemplate { subject: string; text: string; html: string }

function renderNotificationTemplate(type: string, payload: any, origin: string): NotificationTemplate {
  const summary = (payload && (payload.item || payload.title || payload.type)) ? String(payload.item || payload.title || payload.type) : type;
  const subject = `[HouseHolder] ${summary}`;
  const link = origin;
  const text = `HouseHolder notification: ${summary}. Open the app: ${link}`;
  const html = `<p>${summary}</p><p><a href="${link}">Open HouseHolder</a></p>`;
  return { subject, text, html };
}

export async function sendNotification(
  db: Db,
  ctx: { origin: string; resendApiKey?: string; resendFrom?: string; unsubscribeSecret?: string; fetchImpl?: typeof fetch },
  user: { sub: string; email?: string },
  type: string,
  payload: unknown,
  householdId: string | null,
): Promise<void> {
  try {
    // Always record the in-app notification (FR-070) regardless of email opt-in.
    await createNotification(db, user.sub, householdId, type, payload);

    // Email opt-in check.
    const pref = await db
      .prepare("SELECT enabled FROM notification_preferences WHERE user_id = ? AND type = ? AND channel = 'email'")
      .bind(user.sub, type)
      .first();
    if (!pref || !(pref as any).enabled) return;
    if (!user.email) return;
    if (!ctx.resendApiKey) return; // fail closed: no email, in-app still works

    const secret = ctx.unsubscribeSecret || "dev-secret";
    const expiry = Date.now() + 90 * 24 * 60 * 60 * 1000;
    const token = await makeUnsubscribeToken(secret, user.sub, type, expiry);
    const unsubUrl = `${ctx.origin}/api/notifications/unsubscribe?token=${encodeURIComponent(token)}`;

    const tpl = renderNotificationTemplate(type, payload, ctx.origin);
    const subject = tpl.subject;
    const html = `${tpl.html}<p><a href="${unsubUrl}">Unsubscribe</a></p>`;
    const text = `${tpl.text}\nUnsubscribe: ${unsubUrl}`;

    const sender = ctx.resendFrom || "HouseHolder <onboarding@resend.dev>";
    const fetchFn = ctx.fetchImpl || fetch;
    try {
      const res = await fetchFn("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${ctx.resendApiKey}`,
        },
        body: JSON.stringify({
          from: sender,
          to: [user.email],
          subject,
          html,
          text,
          headers: {
            "List-Unsubscribe": `<${unsubUrl}>`,
            "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
          },
        }),
      });
      if (!res.ok) {
        console.error(JSON.stringify({ event: "notification_send_failed", type, outcome: "http_error", status: res.status }));
      }
    } catch (err) {
      // Swallow: log type + outcome only, no PII/address.
      console.error(JSON.stringify({ event: "notification_send_failed", type, outcome: "error", error: err instanceof Error ? err.name : "unknown" }));
    }
  } catch (err) {
    console.error(JSON.stringify({ event: "notification_send_failed", type, outcome: "error", error: err instanceof Error ? err.name : "unknown" }));
  }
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
  // Skip the seed insert when categories already exist (common case on the
  // hot expense path) to avoid redundant writes + index maintenance.
  const existing = await db
    .prepare("SELECT 1 FROM categories WHERE household_id = ? LIMIT 1")
    .bind(householdId)
    .first();
  if (existing) return;
  const values = DEFAULT_CATEGORIES.map(() => "(?, ?, 1)").join(", ");
  const params = DEFAULT_CATEGORIES.flatMap((name) => [householdId, name]);
  await db.prepare(`INSERT OR IGNORE INTO categories (household_id, name, is_default) VALUES ${values}`).bind(...params).run();
}

function isIsoDate(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
}

function isValidDateOrDateTime(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && !Number.isNaN(Date.parse(value));
}

function isIsoMonth(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

function isPositiveCents(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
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
  if (method !== "equal" && !inputs.length) return { ok: false, message: "splits required for this split_method" };
  const participants = inputs.length ? inputs : memberIds.map((user_id) => ({ user_id, value: 1 }));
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

type ExpenseDraft = {
  amount_cents: number;
  category_id: number;
  date: string;
  payer_id: string;
  split_method: SplitMethod;
  notes: string | null;
  splits: SplitRow[];
};

// A stored expense: the same fields as a draft, but read back from SQLite before validation.
type ExpenseExisting = Omit<ExpenseDraft, "category_id" | "split_method" | "splits"> & {
  category_id: number | null;
  split_method: string;
  splits: SplitRow[];
};

// Shared by create and update so an edited expense is validated exactly like a new one.
async function resolveExpense(
  db: Db,
  householdId: string,
  actorId: string,
  body: any,
  existing?: ExpenseExisting,
): Promise<{ ok: true; draft: ExpenseDraft } | { ok: false; message: string }> {
  const amount = body.amount_cents ?? existing?.amount_cents;
  if (!isPositiveCents(amount)) return { ok: false, message: "amount_cents must be a positive integer" };
  const date = body.date ?? existing?.date;
  if (!isIsoDate(date)) return { ok: false, message: "date must be YYYY-MM-DD" };

  let categoryId = existing?.category_id ?? null;
  if (body.category_id !== undefined && body.category_id !== null) {
    const category = (await db
      .prepare("SELECT id FROM categories WHERE id = ? AND household_id = ?")
      .bind(body.category_id, householdId)
      .first()) as any;
    if (!category) return { ok: false, message: "unknown category_id" };
    categoryId = category.id;
  }

  const payerId =
    typeof body.payer_id === "string" && body.payer_id.trim() ? body.payer_id.trim() : existing?.payer_id ?? actorId;

  const splitMethod = typeof body.split_method === "string" ? body.split_method : existing?.split_method ?? "equal";
  if (!(SPLIT_METHODS as readonly string[]).includes(splitMethod)) {
    return { ok: false, message: "split_method must be equal, percent, amount, or shares" };
  }
  const inputs: SplitInput[] = Array.isArray(body.splits)
    ? (body.splits as any[]).map((s) => ({
        user_id: typeof s?.user_id === "string" ? s.user_id : "",
        value: typeof s?.value === "number" ? s.value : 0,
      }))
    : (existing?.splits || []).map((s) => ({ user_id: s.user_id, value: s.share_value }));

  // Parallelize independent lookups (combined queries).
  const [firstCat, payerMem, memberRes] = await Promise.all([
    categoryId === null
      ? db.prepare("SELECT id FROM categories WHERE household_id = ? ORDER BY is_default DESC, id LIMIT 1").bind(householdId).first()
      : Promise.resolve(null),
    getMembership(db, householdId, payerId),
    db.prepare("SELECT user_id FROM memberships WHERE household_id = ? AND active = 1").bind(householdId).all(),
  ]);
  if (categoryId === null) {
    let fc = firstCat;
    if (!fc) {
      // Seed defaults on first use (replaces the separate ensureCategories SELECT).
      const values = DEFAULT_CATEGORIES.map(() => "(?, ?, 1)").join(", ");
      const params = DEFAULT_CATEGORIES.flatMap((name) => [householdId, name]);
      await db.prepare(`INSERT OR IGNORE INTO categories (household_id, name, is_default) VALUES ${values}`).bind(...params).run();
      fc = await db.prepare("SELECT id FROM categories WHERE household_id = ? ORDER BY is_default DESC, id LIMIT 1").bind(householdId).first();
    }
    if (!fc) return { ok: false, message: "unknown category" };
    categoryId = (fc as any).id;
  }
  if (!payerMem) return { ok: false, message: "payer_id must be a household member" };
  const memberIds = ((memberRes.results || []) as any[]).map((m) => m.user_id);
  const computed = computeSplits(amount, splitMethod as SplitMethod, inputs, memberIds, payerId);
  if (!computed.ok) return { ok: false, message: computed.message };

  const notes = typeof body.notes === "string" ? body.notes.trim() || null : existing?.notes ?? null;
  return {
    ok: true,
    draft: {
      amount_cents: amount,
      category_id: categoryId,
      date,
      payer_id: payerId,
      split_method: splitMethod as SplitMethod,
      notes,
      splits: computed.splits,
    },
  };
}

const BUDGET_SELECT =
  "SELECT b.id, b.category_id, c.name AS category, b.month, b.limit_cents, COALESCE((SELECT SUM(e.amount_cents) FROM expenses e WHERE e.household_id = b.household_id AND e.category_id = b.category_id AND e.voided = 0 AND substr(e.date, 1, 7) = b.month), 0) AS spent_cents FROM budget_limits b JOIN categories c ON c.id = b.category_id";

function enrichBudget(row: any): any {
  return { ...row, remaining_cents: row.limit_cents - row.spent_cents, over: row.spent_cents > row.limit_cents };
}

async function budgetById(db: Db, householdId: string, id: number): Promise<any | null> {
  const row = await db.prepare(`${BUDGET_SELECT} WHERE b.id = ? AND b.household_id = ?`).bind(id, householdId).first();
  return row ? enrichBudget(row) : null;
}

const EXPENSE_COLUMNS =
  "id, amount_cents, currency, category_id, date, payer_id, split_method, notes, recurrence, remind_at, reminded, created_by, created_at";
const SETTLEMENT_COLUMNS = "id, from_user_id, to_user_id, amount_cents, date, created_by, created_at";

function logAudit(db: Db, householdId: string, actorId: string, action: string, target: string) {
  return db
    .prepare("INSERT INTO audit_log (household_id, actor_id, action, target) VALUES (?, ?, ?, ?)")
    .bind(householdId, actorId, action, target)
    .run();
}

// Create an in-app notification for a user (FR-070). Best-effort: never throws.
async function createNotification(
  db: Db,
  userId: string,
  householdId: string | null,
  type: string,
  payload: unknown = {},
): Promise<void> {
  try {
    await db
      .prepare("INSERT INTO notifications (user_id, household_id, type, payload_json) VALUES (?, ?, ?, ?)")
      .bind(userId, householdId, type, JSON.stringify(payload ?? {}))
      .run();
  } catch {
    // Notifications are best-effort; never fail the primary operation.
  }
}

// Persist a member's email so cross-user sends (task assignment, invites, etc.)
// can resolve a recipient address from a user id alone (FR-071 / design §14.6).
export async function persistUserEmail(db: Db, userId: string, email: string | null | undefined): Promise<void> {
  if (!email) return;
  try {
    await db.prepare("UPDATE memberships SET email = COALESCE(?, email) WHERE user_id = ?").bind(email, userId).run();
  } catch {
    // Best-effort; never fail the primary operation.
  }
}

export async function getUserEmail(db: Db, userId: string): Promise<string | null> {
  try {
    const row = await db
      .prepare("SELECT email FROM memberships WHERE user_id = ? AND email IS NOT NULL LIMIT 1")
      .bind(userId)
      .first();
    if ((row as any)?.email) return (row as any).email as string;
    // Fall back to an accepted invitation's recorded email for members who
    // have never triggered a persistUserEmail path (FR-071 cross-user sends).
    const inv = await db
      .prepare("SELECT email FROM invitations WHERE accepted_by = ? AND email IS NOT NULL LIMIT 1")
      .bind(userId)
      .first();
    return (inv as any)?.email ?? null;
  } catch {
    return null;
  }
}

const IN_MEMORY_FILES = new Map<string, { body: Uint8Array; contentType: string }>();

function getFileStorage(ctx: Ctx): FileStorage {
  if (ctx.files) return ctx.files;
  return {
    async put(key, data, contentType) {
      IN_MEMORY_FILES.set(key, { body: data, contentType });
    },
    async get(key) {
      return IN_MEMORY_FILES.get(key) ?? null;
    },
    async delete(key) {
      IN_MEMORY_FILES.delete(key);
    },
    async list(prefix = "") {
      return [...IN_MEMORY_FILES.entries()]
        .filter(([key]) => key.startsWith(prefix))
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, entry]) => ({ key, size: entry.body.byteLength, contentType: entry.contentType }));
    },
  };
}

export async function handle(request: Request, ctx: Ctx): Promise<Response> {
  const { db, auth, origin, resendApiKey, resendFrom, unsubscribeSecret, fetchImpl } = ctx;
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;
  const getUser = () => auth.getUser(request) as Promise<FreebuffUser | null>;

  if (WRITE_METHODS.has(method) && !isSameOriginRequest(request, origin)) return forbidden();

  // /api/health — availability probe (NFR-004). No auth, no household data.
  if (path === "/api/health" && method === "GET") {
    try {
      await db.prepare("SELECT 1").first();
      return json({ ok: true }, 200, { "Cache-Control": "no-store" });
    } catch {
      return json({ ok: false, db: "unavailable" }, 503, { "Cache-Control": "no-store" });
    }
  }

  // /api/backup — owner-only snapshot for NFR-008 (§13.4). Disabled without a token.
  if (path === "/api/backup" || path === "/api/backup/object") {
    if (method !== "GET") return notFound();
    if (!ctx.backupToken) {
      return json(
        { error: { code: "backup_disabled", message: "Backup token is not configured" } },
        503,
        { "Cache-Control": "no-store" },
      );
    }
    const authHeader = request.headers.get("authorization") || "";
    const given = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    if (!given || !tokensMatch(given, ctx.backupToken)) {
      return json(
        { error: { code: "unauthorized", message: "Valid backup token required" } },
        401,
        { "Cache-Control": "no-store", "WWW-Authenticate": "Bearer" },
      );
    }

    if (path === "/api/backup/object") {
      const key = url.searchParams.get("key") || "";
      if (key.includes("..")) return validation("key must be a receipt object");
      // New uploads live under receipts/; legacy rows may still use a bare UUID
      // key, so also accept any key recorded in the receipts table.
      const known = key.startsWith(RECEIPT_PREFIX)
        ? true
        : !!(await db.prepare("SELECT 1 FROM receipts WHERE r2_key = ?").bind(key).first());
      if (!known) return validation("key must be a receipt object");
      if (!ctx.files) return notFound();
      const obj = await ctx.files.get(key);
      if (!obj) return notFound();
      return new Response(obj.body, {
        status: 200,
        headers: {
          "Content-Type": obj.contentType || "application/octet-stream",
          "Content-Disposition": `attachment; filename="${key.slice(key.lastIndexOf("/") + 1)}"`,
          "Cache-Control": "no-store",
        },
      });
    }

    if (!ctx.files) return json({ error: { code: "storage_unavailable", message: "File storage is not configured" } }, 503);

    const tables: Record<string, any[]> = {};
    const counts: Record<string, number> = {};
    for (const table of BACKUP_TABLES) {
      const res = await db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all();
      const rows = (res.results || []) as any[];
      tables[table] = rows;
      counts[table] = rows.length;
    }
    const r2 = await ctx.files.list(RECEIPT_PREFIX);
    // Compatibility: receipts uploaded before the receipts/ prefix change may
    // still be keyed by a bare UUID. Surface them in the inventory too, using
    // the stored metadata, so they are not silently omitted from backups.
    const legacyRows = (await db.prepare("SELECT r2_key, size_bytes, content_type, created_at FROM receipts").all()).results || [];
    const seen = new Set(r2.map((o) => o.key));
    for (const row of legacyRows as any[]) {
      if (typeof row.r2_key === "string" && !row.r2_key.startsWith(RECEIPT_PREFIX) && !seen.has(row.r2_key)) {
        r2.push({
          key: row.r2_key,
          size: Number(row.size_bytes ?? 0),
          uploaded: row.created_at
            ? new Date(
                String(row.created_at).includes("T")
                  ? String(row.created_at)
                  : String(row.created_at).replace(" ", "T") + "Z",
              ).toISOString()
            : undefined,
          contentType: row.content_type || undefined,
        });
        seen.add(row.r2_key);
      }
    }
    const snapshot = { meta: { generated_at: new Date().toISOString(), counts }, tables, r2 };
    const body = JSON.stringify(snapshot);
    const bytes = new TextEncoder().encode(body);

    const stamp = backupStamp();
    const key = `${BACKUP_PREFIX}${stamp}.json`;
    await ctx.files.put(key, bytes, "application/json");
    const existing = (await ctx.files.list(BACKUP_PREFIX))
      .map((o) => o.key)
      .sort()
      .reverse();
    for (const stale of existing.slice(BACKUP_RETAIN)) {
      await ctx.files.delete(stale);
    }

    return new Response(body, {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "Content-Disposition": `attachment; filename="householder-${stamp}.json"`,
        "Cache-Control": "no-store",
      },
    });
  }

  // /api/me
  if (path === "/api/me") {
    const user = await getUser();
    if (!user) return unauthorized();
    await persistUserEmail(db, user.sub, user.email);
    const res = await db
      .prepare("SELECT household_id, role FROM memberships WHERE user_id = ? AND active = 1")
      .bind(user.sub)
      .all();
    const memberships = (res.results || []) as { household_id: string; role: string }[];
    if (memberships.length === 0) {
      const hid = await ensureDefaultHousehold(db, user.sub, user.email);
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
      .prepare("INSERT INTO memberships (household_id, user_id, role, email) VALUES (?, ?, 'owner', ?)")
      .bind(id, user.sub, user.email ?? null)
      .run();
    const row = await db
      .prepare("SELECT id, name, currency, timezone, week_start FROM households WHERE id = ?")
      .bind(id)
      .first();
    return json({ household: row }, 201, PRIVATE);
  }

  // /api/households
  if (path === "/api/households" && method === "GET") {
    const requestStart = performance.now();
    const authStart = requestStart;
    const user = await getUser();
    const authMs = performance.now() - authStart;
    if (!user) return unauthorized();
    await persistUserEmail(db, user.sub, user.email);
    // Ensure a personal household exists so a first-time user never sees an
    // empty list (mirrors /api/me; avoids a client-side race on fresh DBs).
    const householdQuery = db.prepare(
      "SELECT h.id, h.name, h.currency, h.timezone, h.week_start, m.role FROM households h JOIN memberships m ON m.household_id = h.id WHERE m.user_id = ? AND m.active = 1",
    );
    let dbMs = 0;
    let ensureMs = 0;
    const firstStart = performance.now();
    const first = await householdQuery.bind(user.sub).all();
    dbMs += performance.now() - firstStart;
    let households = first.results || [];
    if (households.length === 0) {
      const ensureStart = performance.now();
      await ensureDefaultHousehold(db, user.sub, user.email);
      ensureMs = performance.now() - ensureStart;
      const secondStart = performance.now();
      const second = await householdQuery.bind(user.sub).all();
      dbMs += performance.now() - secondStart;
      households = second.results || [];
    }
    const totalMs = performance.now() - requestStart;
    const serverTiming = [
      `auth;dur=${authMs.toFixed(1)}`,
      `db;dur=${dbMs.toFixed(1)}`,
      `ensure;dur=${ensureMs.toFixed(1)}`,
      `total;dur=${totalMs.toFixed(1)}`,
    ].join(", ");
    return json({ households }, 200, { ...PRIVATE, "Server-Timing": serverTiming });
  }

  // Household settings (owner only) + data export.
  const householdMatch = path.match(/^\/api\/households\/([^/]+)$/);
  if (householdMatch) {
    const user = await getUser();
    if (!user) return unauthorized();
    const hid = decodeURIComponent(householdMatch[1]);

    if (method === "PATCH") {
      const me = await getMembership(db, hid, user.sub);
      if (!me || me.role !== "owner") return forbidden();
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
      await logAudit(db, hid, user.sub, "settings.update", sets.join(","));
      const row = await db
        .prepare("SELECT id, name, currency, timezone, week_start FROM households WHERE id = ?")
        .bind(hid)
        .first();
      return json({ household: row }, 200, PRIVATE);
    }

    if (method === "GET" && url.searchParams.get("export") !== null) {
      const fmt = url.searchParams.get("format") || "json";
      const [hrow, membersRes, tasksRes, expensesRes, inventoryRes, calendarRes] = await Promise.all([
        db.prepare("SELECT id, name, currency, timezone, week_start FROM households WHERE id = ?").bind(hid).first(),
        db.prepare("SELECT user_id, role, joined_at, active FROM memberships WHERE household_id = ?").bind(hid).all(),
        db.prepare(`SELECT ${TASK_COLUMNS} FROM tasks WHERE household_id = ? ORDER BY id`).bind(hid).all(),
        db.prepare(`SELECT ${EXPENSE_COLUMNS} FROM expenses WHERE household_id = ? ORDER BY id`).bind(hid).all(),
        db.prepare(`SELECT ${INVENTORY_COLUMNS} FROM inventory_items WHERE household_id = ? ORDER BY id`).bind(hid).all(),
        db.prepare(`SELECT ${CALENDAR_COLUMNS} FROM calendar_events WHERE household_id = ? ORDER BY id`).bind(hid).all(),
      ]);
      const members = (membersRes.results || []) as any[];
      if (!members.some((m) => m.user_id === user.sub && m.active)) return forbidden();
      const tasks = (tasksRes.results || []) as any[];
      const expenses = (expensesRes.results || []) as any[];
      const inventory = (inventoryRes.results || []) as any[];
      const calendar = (calendarRes.results || []) as any[];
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
      return json({ household: hrow, members, tasks, expenses, inventory, calendar }, 200, PRIVATE);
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
        "SELECT id, household_id, email, role, invited_by, accepted_at, expires_at <= datetime('now') AS expired FROM invitations WHERE id = ?",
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
        "INSERT INTO memberships (household_id, user_id, role, active, email) VALUES (?, ?, ?, 1, ?) ON CONFLICT(household_id, user_id) DO UPDATE SET role = excluded.role, active = 1, email = COALESCE(excluded.email, memberships.email)",
      )
      .bind(invite.household_id, user.sub, role, user.email ?? null)
      .run();
    await db
      .prepare("UPDATE invitations SET accepted_by = ?, accepted_at = datetime('now') WHERE id = ?")
      .bind(user.sub, token)
      .run();
    if (invite.invited_by && invite.invited_by !== user.sub) {
      const recipientEmail = await getUserEmail(db, invite.invited_by);
      await sendNotification(db, { origin, resendApiKey, resendFrom, unsubscribeSecret, fetchImpl }, { sub: invite.invited_by, email: recipientEmail ?? undefined }, "invite.accepted", { user_id: user.sub, role }, invite.household_id);
    }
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
      await logAudit(db, hid, user.sub, "role.change", `${targetId}:${body.role}`);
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
      await logAudit(db, hid, user.sub, "member.remove", targetId);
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
    await logAudit(db, hid, user.sub, "invite.create", `${role}:${email ?? ""}`);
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

    const isReadList = method === "GET" && !taskId;
    let mem: { role: string } | null = null;
    if (!isReadList) {
      mem = await getMembership(db, hid, user.sub);
      if (!mem) return forbidden();
      if (mem.role === "guest") return forbidden();
    }

    if (method === "GET" && !taskId) {
      const where = ["household_id = ?"];
      const params: any[] = [hid];

      const membership = await db
        .prepare("SELECT role FROM memberships WHERE household_id = ? AND user_id = ? AND active = 1")
        .bind(hid, user.sub)
        .first();
      if (!membership) return forbidden();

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
      if (due && due !== "overdue" && due !== "today" && due !== "week") {
        return validation("due must be overdue, today, or week");
      }
      const timezone = await householdTimezone(db, hid);
      const now = new Date();

      const res = await db
        .prepare(`SELECT ${TASK_COLUMNS} FROM tasks WHERE ${where.join(" AND ")} ORDER BY id DESC`)
        .bind(...params)
        .all();
      const rows = ((res.results || []) as any[]).filter((t) => !due || matchesDue(t, due, timezone, now));
      // The UI badge uses the same rule as `due=overdue`: a date-only due date is
      // overdue only after the household-local day ends.
      const tasks = rows.map((t) => ({ ...t, overdue: matchesDue(t, "overdue", timezone, now) }));
      return json({ tasks }, 200, PRIVATE);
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
      if (assignee.value && assignee.value !== user.sub) {
        const recipientEmail = await getUserEmail(db, assignee.value);
        await sendNotification(db, ctx, { sub: assignee.value, email: recipientEmail ?? undefined }, "task.assigned", { task_id: info.meta.last_row_id, title: body.title.trim() }, hid);
      }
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
        if (assignee.value && assignee.value !== user.sub) {
          const recipientEmail = await getUserEmail(db, assignee.value);
          await sendNotification(db, ctx, { sub: assignee.value, email: recipientEmail ?? undefined }, "task.assigned", { task_id: Number(taskId), title: (existing as any).title }, hid);
        }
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
        const nextDue = shiftValue((existing as any).due_at, (existing as any).recurrence);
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
  const categoriesMatch = path.match(/^\/api\/households\/([^/]+)\/categories(?:\/(\d+))?$/);
  if (categoriesMatch) {
    const user = await getUser();
    if (!user) return unauthorized();
    const hid = decodeURIComponent(categoriesMatch[1]);
    const categoryId = categoriesMatch[2];
    const mem = await getMembership(db, hid, user.sub);
    if (!mem) return forbidden();
    await ensureCategories(db, hid);

    if (method === "GET" && !categoryId) {
      const limit = Math.min(Number(url.searchParams.get("limit") || 50), 200);
      const offset = Math.max(Number(url.searchParams.get("offset") || 0), 0);
      const res = await db
        .prepare("SELECT id, name, is_default FROM categories WHERE household_id = ? ORDER BY is_default DESC, name LIMIT ? OFFSET ?")
        .bind(hid, limit, offset)
        .all();
      return json({ categories: res.results || [] }, 200, PRIVATE);
    }

    if (method === "POST" && !categoryId) {
      if (!mem || mem.role === "guest") return forbidden();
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

    if (method === "DELETE" && categoryId) {
      // Owners alone manage categories; defaults and in-use categories are protected.
      if (mem.role !== "owner") return forbidden();
      const category = (await db
        .prepare(
          `SELECT c.is_default,
                  EXISTS(SELECT 1 FROM expenses e WHERE e.household_id = c.household_id AND e.category_id = c.id) AS in_use,
                  EXISTS(SELECT 1 FROM budget_limits b WHERE b.household_id = c.household_id AND b.category_id = c.id) AS budgeted
           FROM categories c WHERE c.id = ? AND c.household_id = ?`,
        )
        .bind(categoryId, hid)
        .first()) as any;
      if (!category) return notFound();
      if (category.is_default) return conflict("category_in_use", "Default categories cannot be deleted");
      if (category.in_use || category.budgeted) return conflict("category_in_use", "Category is in use");
      await db.prepare("DELETE FROM categories WHERE id = ? AND household_id = ?").bind(categoryId, hid).run();
      await logAudit(db, hid, user.sub, "category.delete", String(categoryId));
      return new Response(null, { status: 204 });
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
      const limit = Math.min(Number(url.searchParams.get("limit") || 50), 200);
      const offset = Math.max(Number(url.searchParams.get("offset") || 0), 0);
      const res = await db
        .prepare(`${BUDGET_SELECT} WHERE b.household_id = ? AND b.month = ? ORDER BY c.name LIMIT ? OFFSET ?`)
        .bind(hid, month, limit, offset)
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
      if (!isPositiveCents(limit)) return validation("limit_cents must be a positive integer");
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
      if (!isPositiveCents(limit)) return validation("limit_cents must be a positive integer");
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
        "SELECT m.user_id, COALESCE((SELECT SUM(e.amount_cents) FROM expenses e WHERE e.household_id = m.household_id AND e.payer_id = m.user_id AND e.voided = 0), 0) + COALESCE((SELECT SUM(p.amount_cents) FROM settlements p WHERE p.household_id = m.household_id AND p.from_user_id = m.user_id), 0) AS paid_cents, COALESCE((SELECT SUM(s.amount_cents) FROM expense_splits s JOIN expenses e ON e.id = s.expense_id WHERE e.household_id = m.household_id AND e.voided = 0 AND s.user_id = m.user_id), 0) + COALESCE((SELECT SUM(p.amount_cents) FROM settlements p WHERE p.household_id = m.household_id AND p.to_user_id = m.user_id), 0) AS owed_cents FROM memberships m WHERE m.household_id = ? AND m.active = 1 ORDER BY m.joined_at, m.user_id",
      )
      .bind(hid)
      .all();
    const balances = ((res.results || []) as any[]).map((r) => ({ ...r, net_cents: r.paid_cents - r.owed_cents }));
    return json({ balances }, 200, PRIVATE);
  }

  // /api/households/:hid/settlements(/:id) — a recorded payment between members (FR-025)
  const settlementsMatch = path.match(/^\/api\/households\/([^/]+)\/settlements(?:\/(\d+))?$/);
  if (settlementsMatch) {
    const user = await getUser();
    if (!user) return unauthorized();
    const hid = decodeURIComponent(settlementsMatch[1]);
    const settlementId = settlementsMatch[2];
    const mem = await getMembership(db, hid, user.sub);
    if (!mem) return forbidden();

    if (method === "GET" && !settlementId) {
      const limit = Math.min(Number(url.searchParams.get("limit") || 50), 200);
      const offset = Math.max(Number(url.searchParams.get("offset") || 0), 0);
      const res = await db
        .prepare(`SELECT ${SETTLEMENT_COLUMNS} FROM settlements WHERE household_id = ? ORDER BY date DESC, id DESC LIMIT ? OFFSET ?`)
        .bind(hid, limit, offset)
        .all();
      return json({ settlements: res.results || [] }, 200, PRIVATE);
    }

    if (method === "POST" && !settlementId) {
      if (mem.role === "guest") return forbidden();
      const body = await parseBody(request);
      const amount = body.amount_cents;
      if (!isPositiveCents(amount)) return validation("amount_cents must be a positive integer");
      if (!isIsoDate(body.date)) return validation("date must be YYYY-MM-DD");
      const fromId = typeof body.from_user_id === "string" ? body.from_user_id.trim() : "";
      const toId = typeof body.to_user_id === "string" ? body.to_user_id.trim() : "";
      if (!fromId || !toId) return validation("from_user_id and to_user_id are required");
      if (fromId === toId) return validation("a settlement needs two different members");
      if (!(await getMembership(db, hid, fromId))) return validation("from_user_id must be a household member");
      if (!(await getMembership(db, hid, toId))) return validation("to_user_id must be a household member");
      const info = await db
        .prepare("INSERT INTO settlements (household_id, from_user_id, to_user_id, amount_cents, date, created_by) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(hid, fromId, toId, amount, body.date, user.sub)
        .run();
      await logAudit(db, hid, user.sub, "settlement.create", String(info.meta.last_row_id));
      const row = await db.prepare(`SELECT ${SETTLEMENT_COLUMNS} FROM settlements WHERE id = ?`).bind(info.meta.last_row_id).first();
      return json({ settlement: row }, 201, PRIVATE);
    }

    if (method === "DELETE" && settlementId) {
      const existing = (await db
        .prepare("SELECT id, created_by FROM settlements WHERE id = ? AND household_id = ?")
        .bind(settlementId, hid)
        .first()) as any;
      if (!existing) return notFound();
      if (mem.role !== "owner" && existing.created_by !== user.sub) return forbidden();
      await db.prepare("DELETE FROM settlements WHERE id = ? AND household_id = ?").bind(settlementId, hid).run();
      await logAudit(db, hid, user.sub, "settlement.delete", String(settlementId));
      return new Response(null, { status: 204 });
    }

    return notFound();
  }

  // /api/households/:hid/expenses/:id/advance (recurring bills, FR-023)
  const expenseAdvanceMatch = path.match(/^\/api\/households\/([^/]+)\/expenses\/(\d+)\/advance$/);
  if (expenseAdvanceMatch && method === "POST") {
    const user = await getUser();
    if (!user) return unauthorized();
    const hid = decodeURIComponent(expenseAdvanceMatch[1]);
    const expenseId = expenseAdvanceMatch[2];
    const mem = await getMembership(db, hid, user.sub);
    if (!mem) return forbidden();
    if (mem.role === "guest") return forbidden();
    const existing = (await db
      .prepare(`SELECT ${EXPENSE_COLUMNS} FROM expenses WHERE id = ? AND household_id = ?`)
      .bind(expenseId, hid)
      .first()) as any;
    if (!existing) return notFound();
    const recurrence = existing.recurrence as Recurrence;
    if (!existing.recurrence || recurrence === "none") return validation("expense is not recurring");
    const next = shiftValue(existing.date, recurrence);
    if (!next) return validation("invalid recurrence");
    const nextRemind = existing.remind_at ? shiftValue(existing.remind_at, recurrence) : null;
    const info = await db
      .prepare(
        "INSERT INTO expenses (household_id, amount_cents, currency, category_id, date, payer_id, split_method, notes, recurrence, remind_at, reminded, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)",
      )
      .bind(
        hid,
        existing.amount_cents,
        existing.currency,
        existing.category_id,
        next,
        existing.payer_id,
        existing.split_method,
        existing.notes,
        recurrence,
        nextRemind,
        user.sub,
      )
      .run();
    // copy splits
    const splitRes = await db.prepare("SELECT user_id, share_value, amount_cents FROM expense_splits WHERE expense_id = ?").bind(expenseId).all();
    for (const s of (splitRes.results || []) as any[]) {
      await db.prepare("INSERT INTO expense_splits (expense_id, user_id, share_value, amount_cents) VALUES (?, ?, ?, ?)").bind(info.meta.last_row_id, s.user_id, s.share_value, s.amount_cents).run();
    }
    // The copy carries the recurrence and its reminder, so retiring the source
    // keeps one instance per period: a second advance is rejected instead of
    // creating a duplicate.
    await db
      .prepare("UPDATE expenses SET recurrence = NULL, reminded = 1 WHERE id = ? AND household_id = ?")
      .bind(expenseId, hid)
      .run();
    const row = (await db.prepare(`SELECT ${EXPENSE_COLUMNS} FROM expenses WHERE id = ?`).bind(info.meta.last_row_id).first()) as any;
    const splits = (await db.prepare("SELECT user_id, share_value, amount_cents FROM expense_splits WHERE expense_id = ?").bind(info.meta.last_row_id).all()).results || [];
    return json({ expense: { ...row, splits } }, 201, PRIVATE);
  }

  // /api/households/:hid/expenses(/:id)
  const expensesMatch = path.match(/^\/api\/households\/([^/]+)\/expenses(?:\/(\d+))?$/);
  if (expensesMatch) {
    const user = await getUser();
    if (!user) return unauthorized();
    const hid = decodeURIComponent(expensesMatch[1]);
    const expenseId = expensesMatch[2];
    const isReadList = method === "GET" && !expenseId;
    let mem: { role: string } | null = null;
    if (!isReadList) {
      mem = await getMembership(db, hid, user.sub);
      if (!mem) return forbidden();
    }

    if (method === "GET" && !expenseId && url.searchParams.get("reminders") === "true") {
      // Due bill reminders (FR-023): list bills whose remind_at has passed in the
      // household timezone and that have not been acknowledged, and create one
      // in-app notification per user/bill (deduped by notification existence).
      const [membership, timezone] = await Promise.all([getMembership(db, hid, user.sub), householdTimezone(db, hid)]);
      if (!membership) return forbidden();
      const res = await db
        .prepare(
          `SELECT ${EXPENSE_COLUMNS} FROM expenses WHERE household_id = ? AND voided = 0 AND remind_at IS NOT NULL AND reminded = 0 ORDER BY remind_at, id`,
        )
        .bind(hid)
        .all();
      const now = new Date();
      const dueRows = ((res.results || []) as any[]).filter((r) => isReminderDue(r, timezone, now));
      for (const r of dueRows) {
        const alreadyNotified = await db
          .prepare(
            "SELECT 1 FROM notifications WHERE user_id = ? AND type = ? AND json_extract(payload_json, '$.expense_id') = ?",
          )
          .bind(user.sub, "bill.reminder", r.id)
          .first();
        if (!alreadyNotified) {
          await sendNotification(db, { origin, resendApiKey, resendFrom, unsubscribeSecret, fetchImpl }, user, "bill.reminder", { expense_id: r.id }, hid);
        }
      }
      return json({ reminders: dueRows }, 200, PRIVATE);
    }

    if (method === "GET" && !expenseId) {
      const limit = Math.min(Number(url.searchParams.get("limit") || 50), 200);
      const offset = Math.max(Number(url.searchParams.get("offset") || 0), 0);
      const filters: string[] = ["household_id = ?", "voided = 0"];
      const filterParams: any[] = [hid];
      const categoryFilter = url.searchParams.get("category");
      if (categoryFilter !== null) {
        if (!/^\d+$/.test(categoryFilter)) return validation("category must be a category id");
        filters.push("category_id = ?");
        filterParams.push(Number(categoryFilter));
      }
      const payerFilter = url.searchParams.get("payer");
      if (payerFilter !== null) {
        if (!payerFilter) return validation("payer must be a user id");
        filters.push("payer_id = ?");
        filterParams.push(payerFilter);
      }
      const fromFilter = url.searchParams.get("from");
      if (fromFilter !== null) {
        if (!isIsoDate(fromFilter)) return validation("from must be YYYY-MM-DD");
        filters.push("date >= ?");
        filterParams.push(fromFilter);
      }
      const toFilter = url.searchParams.get("to");
      if (toFilter !== null) {
        if (!isIsoDate(toFilter)) return validation("to must be YYYY-MM-DD");
        filters.push("date <= ?");
        filterParams.push(toFilter);
      }
      const [membership, timezone, expenseRes, splitRes, receiptRes] = await Promise.all([
        db.prepare("SELECT role FROM memberships WHERE household_id = ? AND user_id = ? AND active = 1").bind(hid, user.sub).first(),
        householdTimezone(db, hid),
        db
          .prepare(
            `SELECT ${EXPENSE_COLUMNS} FROM expenses WHERE ${filters.join(" AND ")} ORDER BY date DESC, id DESC LIMIT ? OFFSET ?`,
          )
          .bind(...filterParams, limit, offset)
          .all(),
        db
          .prepare(
            "SELECT s.expense_id, s.user_id, s.share_value, s.amount_cents FROM expense_splits s JOIN expenses e ON e.id = s.expense_id WHERE e.household_id = ? AND e.voided = 0 ORDER BY s.expense_id, s.user_id",
          )
          .bind(hid)
          .all(),
        db.prepare(`SELECT ${RECEIPT_COLUMNS} FROM receipts WHERE household_id = ? ORDER BY id`).bind(hid).all(),
      ]);
      if (!membership) return forbidden();
      const expenses = ((expenseRes.results || []) as any[]).map((e) => enrichExpense(e, timezone));
      const splitsByExpense = new Map<number, SplitRow[]>();
      for (const s of (splitRes.results || []) as any[]) {
        const list = splitsByExpense.get(s.expense_id) || [];
        list.push({ user_id: s.user_id, share_value: s.share_value, amount_cents: s.amount_cents });
        splitsByExpense.set(s.expense_id, list);
      }
      for (const e of expenses) e.splits = splitsByExpense.get(e.id) || [];
      const receiptsByExpense = new Map<number, any[]>();
      for (const r of (receiptRes.results || []) as any[]) {
        const list = receiptsByExpense.get(r.expense_id) || [];
        list.push(r);
        receiptsByExpense.set(r.expense_id, list);
      }
      for (const e of expenses) e.receipts = receiptsByExpense.get(e.id) || [];
      return json({ expenses }, 200, PRIVATE);
    }

    if (method === "POST" && !expenseId) {
      if (!mem || mem.role === "guest") return forbidden();
      const body = await parseBody(request);
      // Recurrence (FR-023): optional daily/weekly/monthly.
      let recurrence: string | null = null;
      if (body.recurrence !== undefined && body.recurrence !== null && body.recurrence !== "none") {
        if (!isRecurrence(body.recurrence)) return validation("recurrence must be daily, weekly, monthly, or none");
        recurrence = body.recurrence as string;
      }
      let remindAt: string | null = null;
      if (body.remind_at !== undefined && body.remind_at !== null) {
        if (!isValidDateOrDateTime(body.remind_at)) return validation("remind_at must be a valid date/time");
        remindAt = String(body.remind_at).trim();
      }
      // Parallelize resolveExpense with the household currency lookup.
      const [built, household] = await Promise.all([
        resolveExpense(db, hid, user.sub, body),
        db.prepare("SELECT currency FROM households WHERE id = ?").bind(hid).first(),
      ]);
      if (!built.ok) return validation(built.message);
      const draft = built.draft;
      // RETURNING avoids a second round trip to fetch the inserted row.
      const row = (await db
        .prepare(
          `INSERT INTO expenses (household_id, amount_cents, currency, category_id, date, payer_id, split_method, notes, recurrence, remind_at, reminded, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?) RETURNING ${EXPENSE_COLUMNS}`,
        )
        .bind(
          hid,
          draft.amount_cents,
          (household as any)?.currency || "USD",
          draft.category_id,
          draft.date,
          draft.payer_id,
          draft.split_method,
          draft.notes,
          recurrence,
          remindAt,
          user.sub,
        )
        .first()) as any;
      const id = row.id;
      // Batch the dependent writes (splits + audit) into a single round trip.
      const batchStmts: { sql: string; params?: any[] }[] = [];
      for (const split of draft.splits) {
        batchStmts.push({
          sql: "INSERT INTO expense_splits (expense_id, user_id, share_value, amount_cents) VALUES (?, ?, ?, ?)",
          params: [id, split.user_id, split.share_value, split.amount_cents],
        });
      }
      batchStmts.push({
        sql: "INSERT INTO audit_log (household_id, actor_id, action, target) VALUES (?, ?, ?, ?)",
        params: [hid, user.sub, "expense.create", String(id)],
      });
      await db.batch(batchStmts);
      // Best-effort notifications: batch the per-member inserts into one round trip.
      const notifStmts: { sql: string; params?: any[] }[] = [];
      for (const split of draft.splits) {
        if (split.user_id !== user.sub) {
          notifStmts.push({
            sql: "INSERT INTO notifications (user_id, household_id, type, payload_json) VALUES (?, ?, ?, ?)",
            params: [split.user_id, hid, "expense.split", JSON.stringify({ expense_id: id, amount_cents: draft.amount_cents })],
          });
        }
      }
      if (notifStmts.length) {
        try {
          await db.batch(notifStmts);
        } catch {
          // Notifications are best-effort; never fail the primary operation.
        }
      }
      return json({ expense: { ...row, splits: draft.splits } }, 201, PRIVATE);
    }

    if (method === "PATCH" && expenseId) {
      if (!mem || mem.role === "guest") return forbidden();
      const body = await parseBody(request);
      const [existing, splitRes] = await Promise.all([
        db
          .prepare(
            "SELECT id, amount_cents, category_id, date, payer_id, split_method, notes, recurrence, remind_at, reminded, created_by FROM expenses WHERE id = ? AND household_id = ? AND voided = 0",
          )
          .bind(expenseId, hid)
          .first(),
        db.prepare("SELECT user_id, share_value, amount_cents FROM expense_splits WHERE expense_id = ?").bind(expenseId).all(),
      ]) as [any, any];
      if (!existing) return notFound();
      if (mem.role !== "owner" && existing.created_by !== user.sub) return forbidden();
      const built = await resolveExpense(db, hid, user.sub, body, {
        ...existing,
        splits: (splitRes.results || []) as SplitRow[],
      });
      if (!built.ok) return validation(built.message);
      const draft = built.draft;
      // Validate recurrence / reminder fields up front (FR-023).
      let recurrenceVal: string | null | undefined = undefined; // undefined => leave unchanged
      if (body.recurrence !== undefined) {
        if (body.recurrence === null || body.recurrence === "none") {
          recurrenceVal = null;
        } else {
          if (!isRecurrence(body.recurrence)) return validation("recurrence must be daily, weekly, monthly, or none");
          recurrenceVal = body.recurrence as string;
        }
      }
      let remindAtVal: string | null | undefined = undefined;
      if (body.remind_at !== undefined) {
        if (body.remind_at === null) {
          remindAtVal = null;
        } else if (isValidDateOrDateTime(body.remind_at)) {
          remindAtVal = String(body.remind_at).trim();
        } else {
          return validation("remind_at must be a valid date/time");
        }
      }
      const remindedVal: number | undefined = body.reminded !== undefined ? (body.reminded === true ? 1 : 0) : undefined;

      // Fold conditional fields into the main UPDATE and use RETURNING to avoid
      // a second round trip.
      const sets: string[] = [
        "amount_cents = ?",
        "category_id = ?",
        "date = ?",
        "payer_id = ?",
        "split_method = ?",
        "notes = ?",
      ];
      const params: any[] = [
        draft.amount_cents,
        draft.category_id,
        draft.date,
        draft.payer_id,
        draft.split_method,
        draft.notes,
      ];
      if (recurrenceVal !== undefined) {
        sets.push("recurrence = ?");
        params.push(recurrenceVal);
      }
      if (remindAtVal !== undefined) {
        sets.push("remind_at = ?");
        params.push(remindAtVal);
      }
      if (remindedVal !== undefined) {
        sets.push("reminded = ?");
        params.push(remindedVal);
      }
      params.push(expenseId, hid);
      const row = (await db
        .prepare(
          `UPDATE expenses SET ${sets.join(", ")} WHERE id = ? AND household_id = ? RETURNING ${EXPENSE_COLUMNS}`,
        )
        .bind(...params)
        .first()) as any;
      if (!row) return notFound();
      // Batch the splits rewrite + audit into one round trip.
      const patchStmts: { sql: string; params?: any[] }[] = [
        { sql: "DELETE FROM expense_splits WHERE expense_id = ?", params: [expenseId] },
      ];
      for (const split of draft.splits) {
        patchStmts.push({
          sql: "INSERT INTO expense_splits (expense_id, user_id, share_value, amount_cents) VALUES (?, ?, ?, ?)",
          params: [expenseId, split.user_id, split.share_value, split.amount_cents],
        });
      }
      patchStmts.push({
        sql: "INSERT INTO audit_log (household_id, actor_id, action, target) VALUES (?, ?, ?, ?)",
        params: [hid, user.sub, "expense.update", String(expenseId)],
      });
      await db.batch(patchStmts);
      // Members newly added to the splits get the same in-app notice as on create
      // (FR-020, FR-070); participants already on the expense are not re-notified.
      const previousMembers = new Set(((splitRes.results || []) as SplitRow[]).map((s) => s.user_id));
      const addedMembers = draft.splits.filter((s) => !previousMembers.has(s.user_id) && s.user_id !== user.sub);
      if (addedMembers.length) {
        try {
          await db.batch(
            addedMembers.map((split) => ({
              sql: "INSERT INTO notifications (user_id, household_id, type, payload_json) VALUES (?, ?, ?, ?)",
              params: [
                split.user_id,
                hid,
                "expense.split",
                JSON.stringify({ expense_id: Number(expenseId), amount_cents: draft.amount_cents }),
              ],
            })),
          );
        } catch {
          // Notifications are best-effort; never fail the primary operation.
        }
      }
      return json({ expense: { ...row, splits: draft.splits } }, 200, PRIVATE);
    }

    if (method === "DELETE" && expenseId) {
      const mem = await getMembership(db, hid, user.sub);
      if (!mem) return forbidden();
      const existing = (await db
        .prepare("SELECT id, created_by FROM expenses WHERE id = ? AND household_id = ? AND voided = 0")
        .bind(expenseId, hid)
        .first()) as any;
      if (!existing) return notFound();
      if (mem.role !== "owner" && existing.created_by !== user.sub) return forbidden();
      // Soft void: the row and its splits stay for reports and audit (FR-024, NFR-009).
      await db.prepare("UPDATE expenses SET voided = 1 WHERE id = ? AND household_id = ?").bind(expenseId, hid).run();
      await logAudit(db, hid, user.sub, "expense.void", String(expenseId));
      return new Response(null, { status: 204 });
    }

    return notFound();
  }

  // /api/households/:hid/inventory(/:id)
  const inventoryMatch = path.match(/^\/api\/households\/([^/]+)\/inventory(?:\/(\d+))?$/);
  if (inventoryMatch) {
    const user = await getUser();
    if (!user) return unauthorized();
    const hid = decodeURIComponent(inventoryMatch[1]);
    const itemId = inventoryMatch[2];
    const isReadList = method === "GET" && !itemId;
    let mem: { role: string } | null = null;
    if (!isReadList) {
      mem = await getMembership(db, hid, user.sub);
      if (!mem) return forbidden();
    }

    const enrichItem = (row: any): any => {
      const { low_stock, expiring, days_until_expiry } = inventoryStatus(row);
      return { ...row, low_stock, expiring, days_until_expiry };
    };

    if (method === "GET" && !itemId) {
      const location = url.searchParams.get("location");
      const lowStockOnly = url.searchParams.get("low_stock") === "true";
      const expiringDaysRaw = url.searchParams.get("expiring");
      const expiringDays = expiringDaysRaw === null ? null : Number(expiringDaysRaw);
      const limit = Math.min(Number(url.searchParams.get("limit") || 50), 200);
      const offset = Math.max(Number(url.searchParams.get("offset") || 0), 0);
      const [membership, itemRes] = await Promise.all([
        db.prepare("SELECT role FROM memberships WHERE household_id = ? AND user_id = ? AND active = 1").bind(hid, user.sub).first(),
        db.prepare(`SELECT ${INVENTORY_COLUMNS} FROM inventory_items WHERE household_id = ? ORDER BY name, id`).bind(hid).all(),
      ]);
      if (!membership) return forbidden();
      const res = itemRes;
      let items = ((res.results || []) as any[]).map(enrichItem);
      if (location) items = items.filter((i) => i.location === location);
      if (lowStockOnly) items = items.filter((i) => i.low_stock);
      if (expiringDays !== null && !Number.isNaN(expiringDays)) {
        items = items.filter((i) => i.days_until_expiry !== null && i.days_until_expiry >= 0 && i.days_until_expiry <= expiringDays);
      }
      items = items.slice(offset, offset + limit);
      return json({ items }, 200, PRIVATE);
    }

    if (method === "POST" && !itemId) {
      if (mem.role === "guest") return forbidden();
      const body = await parseBody(request);
      const name = typeof body.name === "string" ? body.name.trim() : "";
      if (!name) return validation("name required");
      const quantity = body.quantity === undefined ? 0 : body.quantity;
      if (typeof quantity !== "number" || !Number.isFinite(quantity) || quantity < 0) return validation("quantity must be >= 0");
      const unit = typeof body.unit === "string" ? body.unit.trim() : "";
      if (!unit) return validation("unit required");
      const location = typeof body.location === "string" && body.location.trim() ? body.location.trim() : null;
      let expiry: string | null = null;
      if (body.expiry !== undefined && body.expiry !== null) {
        if (!isIsoDate(body.expiry)) return validation("expiry must be YYYY-MM-DD");
        expiry = body.expiry;
      }
      let threshold: number | null = null;
      if (body.low_stock_threshold !== undefined && body.low_stock_threshold !== null) {
        if (typeof body.low_stock_threshold !== "number" || !Number.isFinite(body.low_stock_threshold) || body.low_stock_threshold < 0) {
          return validation("low_stock_threshold must be >= 0");
        }
        threshold = body.low_stock_threshold;
      }
      const info = await db
        .prepare(
          "INSERT INTO inventory_items (household_id, name, quantity, unit, location, expiry, low_stock_threshold, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(hid, name, quantity, unit, location, expiry, threshold, user.sub)
        .run();
      const row = await db
        .prepare(`SELECT ${INVENTORY_COLUMNS} FROM inventory_items WHERE id = ?`)
        .bind(info.meta.last_row_id)
        .first();
      const item = enrichItem(row);
      if (item.low_stock) await sendNotification(db, { origin, resendApiKey, resendFrom, unsubscribeSecret, fetchImpl }, user, "inventory.low_stock", { item_id: item.id, name: item.name }, hid);
      return json({ item }, 201, PRIVATE);
    }

    if (method === "PATCH" && itemId) {
      if (!mem || mem.role === "guest") return forbidden();
      const existing = await db
        .prepare("SELECT id FROM inventory_items WHERE id = ? AND household_id = ?")
        .bind(itemId, hid)
        .first();
      if (!existing) return notFound();
      const body = await parseBody(request);
      const sets: string[] = [];
      const params: any[] = [];
      if (body.name !== undefined) {
        if (typeof body.name !== "string" || !body.name.trim()) return validation("name required");
        sets.push("name = ?");
        params.push(body.name.trim());
      }
      if (body.quantity !== undefined) {
        if (typeof body.quantity !== "number" || !Number.isFinite(body.quantity) || body.quantity < 0) return validation("quantity must be >= 0");
        sets.push("quantity = ?");
        params.push(body.quantity);
      }
      if (body.unit !== undefined) {
        if (typeof body.unit !== "string" || !body.unit.trim()) return validation("unit required");
        sets.push("unit = ?");
        params.push(body.unit.trim());
      }
      if (body.location !== undefined) {
        sets.push("location = ?");
        params.push(typeof body.location === "string" && body.location.trim() ? body.location.trim() : null);
      }
      if (body.expiry !== undefined) {
        if (body.expiry === null) {
          sets.push("expiry = ?");
          params.push(null);
        } else if (isIsoDate(body.expiry)) {
          sets.push("expiry = ?");
          params.push(body.expiry);
        } else {
          return validation("expiry must be YYYY-MM-DD");
        }
      }
      if (body.low_stock_threshold !== undefined) {
        if (body.low_stock_threshold === null) {
          sets.push("low_stock_threshold = ?");
          params.push(null);
        } else if (typeof body.low_stock_threshold === "number" && Number.isFinite(body.low_stock_threshold) && body.low_stock_threshold >= 0) {
          sets.push("low_stock_threshold = ?");
          params.push(body.low_stock_threshold);
        } else {
          return validation("low_stock_threshold must be >= 0");
        }
      }
      if (sets.length === 0) return validation("no supported fields to update");
      sets.push("updated_at = datetime('now')");
      params.push(itemId, hid);
      await db.prepare(`UPDATE inventory_items SET ${sets.join(", ")} WHERE id = ? AND household_id = ?`).bind(...params).run();
      const row = await db
        .prepare(`SELECT ${INVENTORY_COLUMNS} FROM inventory_items WHERE id = ?`)
        .bind(itemId)
        .first();
      const item = enrichItem(row);
      if (item.low_stock) await sendNotification(db, { origin, resendApiKey, resendFrom, unsubscribeSecret, fetchImpl }, user, "inventory.low_stock", { item_id: item.id, name: item.name }, hid);
      return json({ item }, 200, PRIVATE);
    }

    if (method === "DELETE" && itemId) {
      if (!mem || mem.role === "guest") return forbidden();
      const existing = await db
        .prepare("SELECT id FROM inventory_items WHERE id = ? AND household_id = ?")
        .bind(itemId, hid)
        .first();
      if (!existing) return notFound();
      await db.prepare("DELETE FROM inventory_items WHERE id = ? AND household_id = ?").bind(itemId, hid).run();
      return new Response(null, { status: 204 });
    }

    return notFound();
  }

  // /api/households/:hid/shopping-list(/:id)
  const shoppingMatch = path.match(/^\/api\/households\/([^/]+)\/shopping-list(?:\/(\d+))?$/);
  if (shoppingMatch) {
    const user = await getUser();
    if (!user) return unauthorized();
    const hid = decodeURIComponent(shoppingMatch[1]);
    const listId = shoppingMatch[2];
    const mem = await getMembership(db, hid, user.sub);
    if (!mem) return forbidden();

    if (method === "GET" && !listId) {
      const checkedParam = url.searchParams.get("checked");
      const where = ["household_id = ?"];
      const params: any[] = [hid];
      if (checkedParam === "true") { where.push("checked = 1"); }
      else if (checkedParam === "false") { where.push("checked = 0"); }
      const limit = Math.min(Number(url.searchParams.get("limit") || 50), 200);
      const offset = Math.max(Number(url.searchParams.get("offset") || 0), 0);
      const res = await db
        .prepare(`SELECT ${SHOPPING_COLUMNS} FROM shopping_list_items WHERE ${where.join(" AND ")} ORDER BY checked, id LIMIT ? OFFSET ?`)
        .bind(...params, limit, offset)
        .all();
      return json({ items: res.results || [] }, 200, PRIVATE);
    }

    if (method === "POST" && !listId) {
      if (mem.role === "guest") return forbidden();
      const body = await parseBody(request);
      if (body.from_low_stock === true) {
        // Seed unchecked entries from low-stock / expiring inventory items.
        const invRes = await db
          .prepare("SELECT id, name, quantity, unit, low_stock_threshold, expiry FROM inventory_items WHERE household_id = ?")
          .bind(hid)
          .all();
        const candidates = ((invRes.results || []) as any[]).filter((row) => {
          const status = inventoryStatus(row);
          return status.low_stock || status.expiring;
        });
        const existingRes = await db
          .prepare("SELECT source_item_id FROM shopping_list_items WHERE household_id = ? AND checked = 0")
          .bind(hid)
          .all();
        const existingSources = new Set(((existingRes.results || []) as any[]).map((r) => r.source_item_id));
        const created: any[] = [];
        for (const c of candidates) {
          if (existingSources.has(c.id)) continue;
          const info = await db
            .prepare("INSERT INTO shopping_list_items (household_id, name, quantity, unit, source_item_id, created_by) VALUES (?, ?, ?, ?, ?, ?)")
            .bind(hid, c.name, c.quantity, c.unit, c.id, user.sub)
            .run();
          const row = await db
            .prepare(`SELECT ${SHOPPING_COLUMNS} FROM shopping_list_items WHERE id = ?`)
            .bind(info.meta.last_row_id)
            .first();
          created.push(row);
        }
        return json({ items: created }, 201, PRIVATE);
      }
      const name = typeof body.name === "string" ? body.name.trim() : "";
      if (!name) return validation("name required");
      let quantity: number | null = null;
      if (body.quantity !== undefined && body.quantity !== null) {
        if (typeof body.quantity !== "number" || !Number.isFinite(body.quantity) || body.quantity < 0) return validation("quantity must be >= 0");
        quantity = body.quantity;
      }
      const unit = typeof body.unit === "string" && body.unit.trim() ? body.unit.trim() : null;
      const info = await db
        .prepare("INSERT INTO shopping_list_items (household_id, name, quantity, unit, created_by) VALUES (?, ?, ?, ?, ?)")
        .bind(hid, name, quantity, unit, user.sub)
        .run();
      const row = await db
        .prepare(`SELECT ${SHOPPING_COLUMNS} FROM shopping_list_items WHERE id = ?`)
        .bind(info.meta.last_row_id)
        .first();
      return json({ item: row }, 201, PRIVATE);
    }

    if (method === "PATCH" && listId) {
      if (mem.role === "guest") return forbidden();
      const existing = await db
        .prepare("SELECT id FROM shopping_list_items WHERE id = ? AND household_id = ?")
        .bind(listId, hid)
        .first();
      if (!existing) return notFound();
      const body = await parseBody(request);
      const sets: string[] = [];
      const params: any[] = [];
      if (body.name !== undefined) {
        if (typeof body.name !== "string" || !body.name.trim()) return validation("name required");
        sets.push("name = ?");
        params.push(body.name.trim());
      }
      if (body.quantity !== undefined) {
        if (body.quantity === null) {
          sets.push("quantity = ?");
          params.push(null);
        } else if (typeof body.quantity === "number" && Number.isFinite(body.quantity) && body.quantity >= 0) {
          sets.push("quantity = ?");
          params.push(body.quantity);
        } else {
          return validation("quantity must be >= 0");
        }
      }
      if (body.unit !== undefined) {
        sets.push("unit = ?");
        params.push(typeof body.unit === "string" && body.unit.trim() ? body.unit.trim() : null);
      }
      if (body.checked !== undefined) {
        if (typeof body.checked !== "boolean") return validation("checked must be boolean");
        sets.push("checked = ?");
        params.push(body.checked ? 1 : 0);
        if (body.checked) {
          sets.push("checked_at = datetime('now')", "checked_by = ?");
          params.push(user.sub);
        } else {
          sets.push("checked_at = NULL", "checked_by = NULL");
        }
      }
      if (sets.length === 0) return validation("no supported fields to update");
      params.push(listId, hid);
      await db.prepare(`UPDATE shopping_list_items SET ${sets.join(", ")} WHERE id = ? AND household_id = ?`).bind(...params).run();
      const row = await db
        .prepare(`SELECT ${SHOPPING_COLUMNS} FROM shopping_list_items WHERE id = ?`)
        .bind(listId)
        .first();
      return json({ item: row }, 200, PRIVATE);
    }

    if (method === "DELETE" && listId) {
      if (mem.role === "guest") return forbidden();
      const existing = await db
        .prepare("SELECT id FROM shopping_list_items WHERE id = ? AND household_id = ?")
        .bind(listId, hid)
        .first();
      if (!existing) return notFound();
      await db.prepare("DELETE FROM shopping_list_items WHERE id = ? AND household_id = ?").bind(listId, hid).run();
      return new Response(null, { status: 204 });
    }

    return notFound();
  }

  // /api/households/:hid/calendar(/:id) and /.../calendar/:id/advance
  const calendarAdvanceMatch = path.match(/^\/api\/households\/([^/]+)\/calendar\/(\d+)\/advance$/);
  if (calendarAdvanceMatch && method === "POST") {
    const user = await getUser();
    if (!user) return unauthorized();
    const hid = decodeURIComponent(calendarAdvanceMatch[1]);
    const eventId = calendarAdvanceMatch[2];
    const mem = await getMembership(db, hid, user.sub);
    if (!mem) return forbidden();
    if (mem.role === "guest") return forbidden();
    const existing = (await db
      .prepare(`SELECT ${CALENDAR_COLUMNS} FROM calendar_events WHERE id = ? AND household_id = ?`)
      .bind(eventId, hid)
      .first()) as any;
    if (!existing) return notFound();
    if (!existing.recurrence || existing.recurrence === "none") return validation("event is not recurring");
    const next = advanceEvent(existing.start_at, existing.end_at, existing.recurrence);
    if (!next) return validation("invalid recurrence");
    const info = await db
      .prepare(
        "INSERT INTO calendar_events (household_id, title, description, start_at, end_at, all_day, recurrence, remind_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .bind(
        hid,
        existing.title,
        existing.description,
        next.start,
        next.end,
        existing.all_day,
        existing.recurrence,
        existing.remind_at ? shiftValue(existing.remind_at, existing.recurrence) ?? existing.remind_at : null,
        user.sub,
      )
      .run();
    // As with bills, the copy owns the recurrence and reminder; the source is
    // retired so advancing it twice cannot duplicate the next instance.
    await db
      .prepare("UPDATE calendar_events SET recurrence = NULL, reminded = 1 WHERE id = ? AND household_id = ?")
      .bind(eventId, hid)
      .run();
    const row = await db
      .prepare(`SELECT ${CALENDAR_COLUMNS} FROM calendar_events WHERE id = ?`)
      .bind(info.meta.last_row_id)
      .first();
    const timezone = await householdTimezone(db, hid);
    return json({ event: enrichCalendar(row, timezone) }, 201, PRIVATE);
  }

  const calendarMatch = path.match(/^\/api\/households\/([^/]+)\/calendar(?:\/(\d+))?$/);
  if (calendarMatch) {
    const user = await getUser();
    if (!user) return unauthorized();
    const hid = decodeURIComponent(calendarMatch[1]);
    const eventId = calendarMatch[2];
    const mem = await getMembership(db, hid, user.sub);
    if (!mem) return forbidden();

    // Reminders due now (in-app) — must be checked before the generic list.
    if (method === "GET" && url.searchParams.get("reminders") === "true") {
      const timezone = await householdTimezone(db, hid);
      const res = await db
        .prepare(`SELECT ${CALENDAR_COLUMNS} FROM calendar_events WHERE household_id = ? AND remind_at IS NOT NULL AND reminded = 0 ORDER BY remind_at, id`)
        .bind(hid)
        .all();
      const now = new Date();
      const dueRows = ((res.results || []) as any[]).filter((r) => isReminderDue(r, timezone, now));
      const due = dueRows.map((r) => enrichCalendar(r, timezone));
      for (const r of dueRows) {
        // Dedup by notification existence, not by the user-acknowledged `reminded` flag,
        // so a reminder stays listed until acknowledged but notifies only once.
        const alreadyNotified = await db
          .prepare(
            "SELECT 1 FROM notifications WHERE user_id = ? AND type = ? AND json_extract(payload_json, '$.event_id') = ?",
          )
          .bind(user.sub, "reminder.due", r.id)
          .first();
        if (!alreadyNotified) {
          await sendNotification(db, { origin, resendApiKey, resendFrom, unsubscribeSecret, fetchImpl }, user, "reminder.due", { event_id: r.id, title: r.title, remind_at: r.remind_at }, hid);
        }
      }
      return json({ reminders: due }, 200, PRIVATE);
    }

    if (method === "GET" && !eventId) {
      const fromRaw = url.searchParams.get("from");
      const toRaw = url.searchParams.get("to");
      const timezone = await householdTimezone(db, hid);
      const limit = Math.min(Number(url.searchParams.get("limit") || 50), 200);
      const offset = Math.max(Number(url.searchParams.get("offset") || 0), 0);
      const lowerMs = fromRaw !== null ? wallClockToUtcMs(String(fromRaw).trim(), timezone) : null;
      if (fromRaw !== null && lowerMs === null) return validation("from must be a valid date or date-time");
      let upperExclusiveMs: number | null = null;
      if (toRaw !== null) {
        const v = String(toRaw).trim();
        if (isIsoDate(v)) {
          const d = new Date(Date.parse(`${v}T00:00:00Z`));
          d.setUTCDate(d.getUTCDate() + 1);
          const next = d.toISOString().slice(0, 10);
          const ms = wallClockToUtcMs(next, timezone);
          if (ms === null) return validation("to must be a valid date or date-time");
          upperExclusiveMs = ms;
        } else {
          const ms = wallClockToUtcMs(v, timezone);
          if (ms === null) return validation("to must be a valid date or date-time");
          // Inclusive upper bound expressed as an exclusive one (+1 ms).
          upperExclusiveMs = ms + 1;
        }
      }
      const res = await db
        .prepare(`SELECT ${CALENDAR_COLUMNS} FROM calendar_events WHERE household_id = ? ORDER BY id`)
        .bind(hid)
        .all();
      const events = ((res.results || []) as any[]).map((row) => ({
        row,
        ms: wallClockToUtcMs(String(row.start_at), timezone),
      }));
      const inRange =
        lowerMs === null && upperExclusiveMs === null
          ? events
          : events.filter(
              ({ ms }) =>
                ms !== null &&
                (lowerMs === null || ms >= lowerMs) &&
                (upperExclusiveMs === null || ms < upperExclusiveMs),
            );
      inRange.sort((a, b) => (a.ms ?? 0) - (b.ms ?? 0) || Number(a.row.id) - Number(b.row.id));
      const page = inRange.slice(offset, offset + limit).map(({ row }) => enrichCalendar(row, timezone));
      return json({ events: page }, 200, PRIVATE);
    }

    if (method === "POST" && !eventId) {
      if (mem.role === "guest") return forbidden();
      const body = await parseBody(request);
      const title = typeof body.title === "string" ? body.title.trim() : "";
      if (!title) return validation("title required");
      if (!isValidDateOrDateTime(body.start_at)) return validation("start_at must be a valid date/time");
      const startAt = String(body.start_at).trim();
      let endAt: string | null = null;
      if (body.end_at !== undefined && body.end_at !== null) {
        if (!isValidDateOrDateTime(body.end_at)) return validation("end_at must be a valid date/time");
        endAt = String(body.end_at).trim();
      }
      const allDay = body.all_day === true ? 1 : 0;
      let recurrence: string | null = null;
      if (body.recurrence !== undefined && body.recurrence !== null && body.recurrence !== "none") {
        if (!isRecurrence(body.recurrence)) return validation("recurrence must be daily, weekly, or monthly");
        recurrence = body.recurrence as string;
      }
      let remindAt: string | null = null;
      if (body.remind_at !== undefined && body.remind_at !== null) {
        if (!isValidDateOrDateTime(body.remind_at)) return validation("remind_at must be a valid date/time");
        remindAt = String(body.remind_at).trim();
      }
      const description = typeof body.description === "string" ? body.description.trim() || null : null;
      const info = await db
        .prepare(
          "INSERT INTO calendar_events (household_id, title, description, start_at, end_at, all_day, recurrence, remind_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(hid, title, description, startAt, endAt, allDay, recurrence, remindAt, user.sub)
        .run();
      const row = await db
        .prepare(`SELECT ${CALENDAR_COLUMNS} FROM calendar_events WHERE id = ?`)
        .bind(info.meta.last_row_id)
        .first();
      const timezone = await householdTimezone(db, hid);
      return json({ event: enrichCalendar(row, timezone) }, 201, PRIVATE);
    }

    if (method === "PATCH" && eventId) {
      if (mem.role === "guest") return forbidden();
      const existing = await db
        .prepare(`SELECT id FROM calendar_events WHERE id = ? AND household_id = ?`)
        .bind(eventId, hid)
        .first();
      if (!existing) return notFound();
      const body = await parseBody(request);
      const sets: string[] = [];
      const params: any[] = [];
      if (body.title !== undefined) {
        if (typeof body.title !== "string" || !body.title.trim()) return validation("title required");
        sets.push("title = ?"); params.push(body.title.trim());
      }
      if (body.description !== undefined) {
        sets.push("description = ?");
        params.push(typeof body.description === "string" && body.description.trim() ? body.description.trim() : null);
      }
      if (body.start_at !== undefined) {
        if (!isValidDateOrDateTime(body.start_at)) return validation("start_at must be a valid date/time");
        sets.push("start_at = ?"); params.push(String(body.start_at).trim());
      }
      if (body.end_at !== undefined) {
        if (body.end_at === null) { sets.push("end_at = ?"); params.push(null); }
        else if (isValidDateOrDateTime(body.end_at)) { sets.push("end_at = ?"); params.push(String(body.end_at).trim()); }
        else return validation("end_at must be a valid date/time");
      }
      if (body.all_day !== undefined) {
        sets.push("all_day = ?"); params.push(body.all_day === true ? 1 : 0);
      }
      if (body.recurrence !== undefined) {
        if (body.recurrence === null || body.recurrence === "none") { sets.push("recurrence = ?"); params.push(null); }
        else if (isRecurrence(body.recurrence)) { sets.push("recurrence = ?"); params.push(body.recurrence); }
        else return validation("recurrence must be daily, weekly, monthly, or none");
      }
      if (body.remind_at !== undefined) {
        if (body.remind_at === null) { sets.push("remind_at = ?"); params.push(null); }
        else if (isValidDateOrDateTime(body.remind_at)) { sets.push("remind_at = ?"); params.push(String(body.remind_at).trim()); }
        else return validation("remind_at must be a valid date/time");
      }
      if (body.reminded !== undefined) {
        sets.push("reminded = ?"); params.push(body.reminded === true ? 1 : 0);
      }
      if (sets.length === 0) return validation("no supported fields to update");
      sets.push("updated_at = datetime('now')");
      params.push(eventId, hid);
      await db.prepare(`UPDATE calendar_events SET ${sets.join(", ")} WHERE id = ? AND household_id = ?`).bind(...params).run();
      const row = await db
        .prepare(`SELECT ${CALENDAR_COLUMNS} FROM calendar_events WHERE id = ?`)
        .bind(eventId)
        .first();
      const timezone = await householdTimezone(db, hid);
      return json({ event: enrichCalendar(row, timezone) }, 200, PRIVATE);
    }

    if (method === "DELETE" && eventId) {
      if (mem.role === "guest") return forbidden();
      const existing = await db
        .prepare("SELECT id FROM calendar_events WHERE id = ? AND household_id = ?")
        .bind(eventId, hid)
        .first();
      if (!existing) return notFound();
      await db.prepare("DELETE FROM calendar_events WHERE id = ? AND household_id = ?").bind(eventId, hid).run();
      return new Response(null, { status: 204 });
    }

    return notFound();
  }

  // /api/notifications(/:id) and /api/notifications/unread-count and /read-all (FR-070)
  if (path === "/api/notifications" && method === "GET") {
    const user = await getUser();
    if (!user) return unauthorized();
    const limit = Math.min(Number(url.searchParams.get("limit") || 50), 200);
    const offset = Math.max(Number(url.searchParams.get("offset") || 0), 0);
    const res = await db
      .prepare(`SELECT ${NOTIFICATION_COLUMNS} FROM notifications WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`)
      .bind(user.sub, limit, offset)
      .all();
    return json({ notifications: res.results || [] }, 200, PRIVATE);
  }

  if (path === "/api/notifications/unread-count" && method === "GET") {
    const user = await getUser();
    if (!user) return unauthorized();
    const row = (await db
      .prepare("SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read = 0")
      .bind(user.sub)
      .first()) as { n: number } | null;
    return json({ count: row?.n ?? 0 }, 200, PRIVATE);
  }

  if (path === "/api/notifications/read-all" && method === "POST") {
    const user = await getUser();
    if (!user) return unauthorized();
    if (!isSameOriginRequest(request, origin)) return forbidden();
    await db.prepare("UPDATE notifications SET read = 1 WHERE user_id = ?").bind(user.sub).run();
    return json({ ok: true }, 200, PRIVATE);
  }

  const notificationMatch = path.match(/^\/api\/notifications\/(\d+)$/);
  if (notificationMatch) {
    const user = await getUser();
    if (!user) return unauthorized();
    const notifId = notificationMatch[1];
    const existing = (await db
      .prepare("SELECT id, user_id FROM notifications WHERE id = ?")
      .bind(notifId)
      .first()) as any;
    if (!existing || existing.user_id !== user.sub) return notFound();
    if (method === "PATCH") {
      const body = await parseBody(request);
      if (body.read === true) {
        await db.prepare("UPDATE notifications SET read = 1 WHERE id = ? AND user_id = ?").bind(notifId, user.sub).run();
      }
      const row = await db.prepare(`SELECT ${NOTIFICATION_COLUMNS} FROM notifications WHERE id = ?`).bind(notifId).first();
      return json({ notification: row }, 200, PRIVATE);
    }
    return notFound();
  }

  // /api/households/:hid/expenses/:id/receipt (FR-060) — multipart upload.
  const expenseReceiptMatch = path.match(/^\/api\/households\/([^/]+)\/expenses\/(\d+)\/receipt$/);
  if (expenseReceiptMatch && method === "POST") {
    const user = await getUser();
    if (!user) return unauthorized();
    const hid = decodeURIComponent(expenseReceiptMatch[1]);
    const expenseId = expenseReceiptMatch[2];
    const mem = await getMembership(db, hid, user.sub);
    if (!mem) return forbidden();
    if (mem.role === "guest") return forbidden();
    const expense = (await db
      .prepare("SELECT id FROM expenses WHERE id = ? AND household_id = ?")
      .bind(expenseId, hid)
      .first()) as any;
    if (!expense) return notFound();

    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      return validation("multipart form data required");
    }
    let file: File | null = null;
    for (const [name, value] of formData.entries()) {
      if (value instanceof File && (name === "file" || name === "receipt" || file === null)) {
        file = value;
        if (name === "file" || name === "receipt") break;
      }
    }
    if (!file) return validation("file required");
    const contentType = file.type || "application/octet-stream";
    if (!/^image\//.test(contentType) && contentType !== "application/pdf") {
      return validation("file must be an image or PDF");
    }
    const buf = new Uint8Array(await file.arrayBuffer());
    // Store under receipts/ so the backup inventory (FILES.list("receipts/"))
    // and GET /api/backup/object can find it. The UUID keeps the key unique.
    const key = `receipts/${crypto.randomUUID()}`;
    const storage = getFileStorage(ctx);
    await storage.put(key, buf, contentType);
    const info = await db
      .prepare(
        "INSERT INTO receipts (household_id, expense_id, r2_key, filename, content_type, size_bytes, uploaded_by) VALUES (?, ?, ?, ?, ?, ?, ?)",
      )
      .bind(hid, expenseId, key, file.name || "receipt", contentType, buf.byteLength, user.sub)
      .run();
    const row = await db
      .prepare(`SELECT ${RECEIPT_COLUMNS} FROM receipts WHERE id = ?`)
      .bind(info.meta.last_row_id)
      .first();
    return json({ receipt: row }, 201, PRIVATE);
  }

  // /api/households/:hid/receipts/:rid
  const receiptMatch = path.match(/^\/api\/households\/([^/]+)\/receipts\/(\d+)$/);
  if (receiptMatch) {
    const user = await getUser();
    if (!user) return unauthorized();
    const hid = decodeURIComponent(receiptMatch[1]);
    const rid = receiptMatch[2];
    const mem = await getMembership(db, hid, user.sub);
    if (!mem) return forbidden();
    const receipt = (await db
      .prepare(`SELECT ${RECEIPT_COLUMNS} FROM receipts WHERE id = ? AND household_id = ?`)
      .bind(rid, hid)
      .first()) as any;
    if (!receipt) return notFound();

    if (method === "GET") {
      const storage = getFileStorage(ctx);
      const file = await storage.get(receipt.r2_key);
      if (!file) return notFound();
      return new Response(file.body, {
        status: 200,
        headers: {
          "Content-Type": file.contentType || receipt.content_type,
          "Content-Disposition": `inline; filename="${String(receipt.filename).replace(/"/g, "")}"`,
          "Cache-Control": "private, no-store",
        },
      });
    }

    if (method === "DELETE") {
      if (mem.role !== "owner" && receipt.uploaded_by !== user.sub) return forbidden();
      const storage = getFileStorage(ctx);
      try { await storage.delete(receipt.r2_key); } catch { /* ignore */ }
      await db.prepare("DELETE FROM receipts WHERE id = ? AND household_id = ?").bind(rid, hid).run();
      return new Response(null, { status: 204 });
    }

    return notFound();
  }

  // /api/households/:hid/maintenance(/:id) and attachments
  const maintenanceMatch = path.match(/^\/api\/households\/([^/]+)\/maintenance(?:\/(\d+)(?:\/attachments(?:\/(\d+))?)?)?$/);
  if (maintenanceMatch) {
    const user = await getUser();
    if (!user) return unauthorized();
    const hid = decodeURIComponent(maintenanceMatch[1]);
    const entryId = maintenanceMatch[2];
    const attachmentId = maintenanceMatch[3];
    const mem = await getMembership(db, hid, user.sub);
    if (!mem) return forbidden();
    const isGuest = mem.role === "guest";

    // GET list
    if (method === "GET" && !entryId) {
      const item = url.searchParams.get("item");
      const from = url.searchParams.get("from");
      const to = url.searchParams.get("to");
      const due = url.searchParams.get("due");
      const where = ["m.household_id = ?"];
      const params: any[] = [hid];
      if (item) { where.push("m.item LIKE ?"); params.push(`%${item}%`); }
      if (from) { where.push("m.performed_at >= ?"); params.push(from); }
      if (to) { where.push("m.performed_at <= ?"); params.push(to); }
      let q = `SELECT ${MAINTENANCE_COLUMNS.replace(/^id/, "m.id").replace(/, household_id/, ", m.household_id").replace(/, item/, ", m.item").replace(/, performed_at/, ", m.performed_at").replace(/, cost_cents/, ", m.cost_cents").replace(/, notes/, ", m.notes").replace(/, provider_id/, ", m.provider_id").replace(/, next_due_at/, ", m.next_due_at").replace(/, completed_at/, ", m.completed_at").replace(/, created_by/, ", m.created_by").replace(/, created_at/, ", m.created_at")}, sp.name AS provider_name, (SELECT COUNT(*) FROM maintenance_attachments a WHERE a.entry_id = m.id) AS attachment_count FROM maintenance_entries m LEFT JOIN service_providers sp ON sp.id = m.provider_id WHERE ${where.join(" AND ")} ORDER BY m.performed_at DESC, m.id DESC`;
      const res = await db.prepare(q).bind(...params).all();
      let rows = (res.results || []) as any[];
      if (due === "overdue") {
        const tz = await householdTimezone(db, hid);
        const today = localDateInTz(tz);
        rows = rows.filter((r) => !r.completed_at && r.next_due_at && r.next_due_at <= today);
      }

      // Maintenance-due detection (request-time, FR-051): entries with next_due_at
      // in the past (or today) raise an in-app notification (and an email when opted
      // in) once per (entry, due date). Deduped by an existing notification row.
      if (method === "GET" && !entryId) {
        const tz = await householdTimezone(db, hid);
        const todayStr = localDateInTz(tz);
        for (const r of rows) {
          if (r.completed_at) continue;
          if (!r.next_due_at || r.next_due_at > todayStr) continue;
          const already = await db
            .prepare(
              "SELECT 1 FROM notifications WHERE user_id = ? AND type = 'maintenance.due' AND json_extract(payload_json, '$.entry_id') = ? AND json_extract(payload_json, '$.due') = ?",
            )
            .bind(user.sub, r.id, r.next_due_at)
            .first();
          if (already) continue;
          await sendNotification(db, { origin, resendApiKey, resendFrom, unsubscribeSecret, fetchImpl }, user, "maintenance.due", { entry_id: r.id, item: r.item, due: r.next_due_at }, hid);
        }
      }

      return json({ entries: rows }, 200, PRIVATE);
    }

    // POST create
    if (method === "POST" && !entryId) {
      if (isGuest) return forbidden();
      const body = await parseBody(request);
      if (typeof body.item !== "string" || !body.item.trim()) return validation("item required");
      if (!isValidDateOrDateTime(body.performed_at)) return validation("performed_at must be a valid date");
      const cost = body.cost_cents;
      if (cost !== undefined && cost !== null && (!Number.isInteger(cost) || (cost as number) < 0)) return validation("cost_cents must be a non-negative integer");
      let providerId: number | null = null;
      if (body.provider_id !== undefined && body.provider_id !== null) {
        const p = await db.prepare("SELECT id FROM service_providers WHERE id = ? AND household_id = ?").bind(body.provider_id, hid).first();
        if (!p) return validation("unknown provider_id");
        providerId = (p as any).id;
      }
      let nextDue: string | null = null;
      if (body.next_due_at !== undefined && body.next_due_at !== null) {
        if (!isValidDateOrDateTime(body.next_due_at)) return validation("next_due_at must be a valid date");
        nextDue = String(body.next_due_at).trim();
      }
      const notes = typeof body.notes === "string" ? body.notes.trim() || null : null;
      const info = await db.prepare("INSERT INTO maintenance_entries (household_id, item, performed_at, cost_cents, notes, provider_id, next_due_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").bind(hid, body.item.trim(), String(body.performed_at).trim(), cost ?? null, notes, providerId, nextDue, user.sub).run();
      const row = await db.prepare(`SELECT ${MAINTENANCE_COLUMNS} FROM maintenance_entries WHERE id = ?`).bind(info.meta.last_row_id).first();
      await logAudit(db, hid, user.sub, "maintenance.create", String(info.meta.last_row_id));
      return json({ entry: row }, 201, PRIVATE);
    }

    // Single entry operations
    if (entryId) {
      const eid = Number(entryId);
      const existing = await db.prepare(`SELECT ${MAINTENANCE_COLUMNS} FROM maintenance_entries WHERE id = ? AND household_id = ?`).bind(eid, hid).first();
      if (!existing) return notFound();

      // attachments list
      if (path.endsWith(`/attachments`) && method === "GET") {
        const res = await db.prepare(`SELECT ${MAINTENANCE_ATTACHMENT_COLUMNS} FROM maintenance_attachments WHERE entry_id = ? AND household_id = ? ORDER BY id`).bind(eid, hid).all();
        return json({ attachments: res.results || [] }, 200, PRIVATE);
      }

      // attachment upload
      if (path.endsWith(`/attachments`) && method === "POST") {
        if (isGuest) return forbidden();
        const storage = getFileStorage(ctx);
        let fd: FormData;
        try { fd = await request.formData(); } catch { return validation("multipart body required"); }
        const file = fd.get("file");
        if (!(file instanceof File)) return validation("file required");
        const allowed = ["image/png", "image/jpeg", "image/webp", "application/pdf"];
        if (!allowed.includes(file.type)) return validation("unsupported content type");
        const buf = new Uint8Array(await file.arrayBuffer());
        if (buf.byteLength === 0) return validation("empty file");
        const key = `maintenance/${crypto.randomUUID()}`;
        await storage.put(key, buf, file.type);
        const info = await db.prepare("INSERT INTO maintenance_attachments (household_id, entry_id, r2_key, filename, content_type, size_bytes, uploaded_by) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(hid, eid, key, file.name, file.type, buf.byteLength, user.sub).run();
        const row = await db.prepare(`SELECT ${MAINTENANCE_ATTACHMENT_COLUMNS} FROM maintenance_attachments WHERE id = ?`).bind(info.meta.last_row_id).first();
        return json({ attachment: row }, 201, PRIVATE);
      }

      // attachment delete
      const attachMatch = path.match(/\/attachments\/(\d+)$/);
      if (attachMatch && method === "DELETE") {
        const aid = Number(attachMatch[1]);
        const att = await db.prepare("SELECT * FROM maintenance_attachments WHERE id = ? AND entry_id = ? AND household_id = ?").bind(aid, eid, hid).first();
        if (!att) return notFound();
        if (mem.role !== "owner" && (att as any).uploaded_by !== user.sub) return forbidden();
        const storage = getFileStorage(ctx);
        try { await storage.delete((att as any).r2_key); } catch { /* ignore */ }
        await db.prepare("DELETE FROM maintenance_attachments WHERE id = ? AND household_id = ?").bind(aid, hid).run();
        return new Response(null, { status: 204 });
      }

      // PATCH entry
      if (method === "PATCH") {
        if (isGuest) return forbidden();
        const body = await parseBody(request);
        const sets: string[] = [];
        const params: any[] = [];
        if (body.item !== undefined) {
          if (typeof body.item !== "string" || !body.item.trim()) return validation("item required");
          sets.push("item = ?"); params.push(body.item.trim());
        }
        if (body.performed_at !== undefined) {
          if (!isValidDateOrDateTime(body.performed_at)) return validation("performed_at must be a valid date");
          sets.push("performed_at = ?"); params.push(String(body.performed_at).trim());
        }
        if (body.cost_cents !== undefined) {
          const c = body.cost_cents;
          if (c !== null && (!Number.isInteger(c) || (c as number) < 0)) return validation("cost_cents must be a non-negative integer");
          sets.push("cost_cents = ?"); params.push(c);
        }
        if (body.notes !== undefined) {
          sets.push("notes = ?");
          params.push(typeof body.notes === "string" ? body.notes.trim() || null : null);
        }
        if (body.provider_id !== undefined) {
          if (body.provider_id === null) {
            sets.push("provider_id = ?"); params.push(null);
          } else {
            const p = await db.prepare("SELECT id FROM service_providers WHERE id = ? AND household_id = ?").bind(body.provider_id, hid).first();
            if (!p) return validation("unknown provider_id");
            sets.push("provider_id = ?"); params.push((p as any).id);
          }
        }
        if (body.next_due_at !== undefined) {
          if (body.next_due_at === null) {
            sets.push("next_due_at = ?"); params.push(null);
          } else if (isValidDateOrDateTime(body.next_due_at)) {
            sets.push("next_due_at = ?"); params.push(String(body.next_due_at).trim());
          } else {
            return validation("next_due_at must be a valid date");
          }
        }
        if (body.completed !== undefined) {
          if (body.completed === true || body.completed === 1) {
            sets.push("completed_at = COALESCE(completed_at, datetime('now'))");
          } else if (body.completed === false || body.completed === 0 || body.completed === null) {
            sets.push("completed_at = ?"); params.push(null);
          } else {
            return validation("completed must be boolean");
          }
        }
        if (sets.length === 0) return validation("no supported fields to update");
        params.push(eid, hid);
        await db.prepare(`UPDATE maintenance_entries SET ${sets.join(", ")} WHERE id = ? AND household_id = ?`).bind(...params).run();
        const row = await db.prepare(`SELECT ${MAINTENANCE_COLUMNS} FROM maintenance_entries WHERE id = ?`).bind(eid).first();
        await logAudit(db, hid, user.sub, "maintenance.update", String(eid));
        return json({ entry: row }, 200, PRIVATE);
      }

      // DELETE entry (cascades attachments rows; delete R2 objects best-effort)
      if (method === "DELETE") {
        if (isGuest) return forbidden();
        const atts = await db.prepare("SELECT r2_key FROM maintenance_attachments WHERE entry_id = ?").bind(eid).all();
        const storage = getFileStorage(ctx);
        for (const a of (atts.results || []) as any[]) {
          try { await storage.delete(a.r2_key); } catch { /* ignore */ }
        }
        await db.prepare("DELETE FROM maintenance_entries WHERE id = ? AND household_id = ?").bind(eid, hid).run();
        await logAudit(db, hid, user.sub, "maintenance.delete", String(eid));
        return new Response(null, { status: 204 });
      }

      return notFound();
    }

    return notFound();
  }

  // /api/households/:hid/maintenance/providers
  const providersMatch = path.match(/^\/api\/households\/([^/]+)\/maintenance\/providers(?:\/(\d+))?$/);
  if (providersMatch) {
    const user = await getUser();
    if (!user) return unauthorized();
    const hid = decodeURIComponent(providersMatch[1]);
    const pid = providersMatch[2];
    const mem = await getMembership(db, hid, user.sub);
    if (!mem) return forbidden();
    const isGuest = mem.role === "guest";

    if (method === "GET" && !pid) {
      const res = await db.prepare(`SELECT ${SERVICE_PROVIDER_COLUMNS} FROM service_providers WHERE household_id = ? ORDER BY name`).bind(hid).all();
      return json({ providers: res.results || [] }, 200, PRIVATE);
    }
          if (method === "POST" && !pid) {
      if (isGuest) return forbidden();
      const body = await parseBody(request);
      if (typeof body.name !== "string" || !body.name.trim()) return validation("name required");
      const existingName = await db.prepare("SELECT id FROM service_providers WHERE household_id = ? AND LOWER(name) = LOWER(?)").bind(hid, body.name.trim()).first();
      if (existingName) return conflict("provider_exists", "provider name already exists");
      try {
        const info = await db.prepare("INSERT INTO service_providers (household_id, name, contact, notes, created_by) VALUES (?, ?, ?, ?, ?)").bind(hid, body.name.trim(), typeof body.contact === "string" ? body.contact.trim() || null : null, typeof body.notes === "string" ? body.notes.trim() || null : null, user.sub).run();
        const row = await db.prepare(`SELECT ${SERVICE_PROVIDER_COLUMNS} FROM service_providers WHERE id = ?`).bind(info.meta.last_row_id).first();
        await logAudit(db, hid, user.sub, "maintenance.provider.create", String(info.meta.last_row_id));
        return json({ provider: row }, 201, PRIVATE);
      } catch {
        return conflict("provider_exists", "provider name already exists");
      }
    }
    if (pid) {
      const pId = Number(pid);
      const existing = await db.prepare("SELECT id FROM service_providers WHERE id = ? AND household_id = ?").bind(pId, hid).first();
      if (!existing) return notFound();
      if (method === "PATCH") {
        if (isGuest) return forbidden();
        const body = await parseBody(request);
        const sets: string[] = [];
        const params: any[] = [];
        if (body.name !== undefined) {
          if (typeof body.name !== "string" || !body.name.trim()) return validation("name required");
          const dupName = await db.prepare("SELECT id FROM service_providers WHERE household_id = ? AND LOWER(name) = LOWER(?) AND id <> ?").bind(hid, body.name.trim(), pId).first();
          if (dupName) return conflict("provider_exists", "provider name already exists");
          sets.push("name = ?"); params.push(body.name.trim());
        }
        if (body.contact !== undefined) { sets.push("contact = ?"); params.push(typeof body.contact === "string" ? body.contact.trim() || null : null); }
        if (body.notes !== undefined) { sets.push("notes = ?"); params.push(typeof body.notes === "string" ? body.notes.trim() || null : null); }
        if (sets.length === 0) return validation("no supported fields to update");
        params.push(pId, hid);
        try {
          await db.prepare(`UPDATE service_providers SET ${sets.join(", ")} WHERE id = ? AND household_id = ?`).bind(...params).run();
        } catch {
          return conflict("provider_exists", "provider name already exists");
        }
        const row = await db.prepare(`SELECT ${SERVICE_PROVIDER_COLUMNS} FROM service_providers WHERE id = ?`).bind(pId).first();
        await logAudit(db, hid, user.sub, "maintenance.provider.update", String(pId));
        return json({ provider: row }, 200, PRIVATE);
      }
      if (method === "DELETE") {
        if (isGuest) return forbidden();
        const inUse = await db.prepare("SELECT 1 FROM maintenance_entries WHERE provider_id = ? AND household_id = ? LIMIT 1").bind(pId, hid).first();
        if (inUse) return conflict("provider_in_use", "provider is in use by maintenance entries");
        await db.prepare("DELETE FROM service_providers WHERE id = ? AND household_id = ?").bind(pId, hid).run();
        await logAudit(db, hid, user.sub, "maintenance.provider.delete", String(pId));
        return new Response(null, { status: 204 });
      }
    }
    return notFound();
  }

  // /api/notification-preferences
  if (path === "/api/notification-preferences") {
    const user = await getUser();
    if (!user) return unauthorized();
    const KNOWN_TYPES = ["bill.due", "inventory.low_stock", "inventory.expiry", "task.assigned", "expense.split", "reminder.due", "maintenance.due", "invite", "invite.accepted", "bill.reminder"];
    if (method === "GET") {
      const res = await db.prepare(`SELECT ${NOTIFICATION_PREFERENCE_COLUMNS} FROM notification_preferences WHERE user_id = ?`).bind(user.sub).all();
      const rows = (res.results || []) as any[];
      const byKey = new Map(rows.map((r) => [`${r.type}:${r.channel}`, r]));
      const prefs = KNOWN_TYPES.map((t) => ({
        type: t,
        channel: "email",
        enabled: !!(byKey.get(`${t}:email`)?.enabled),
      }));
      return json({ preferences: prefs }, 200, PRIVATE);
    }
    if (method === "PATCH") {
      if (!isSameOriginRequest(request, origin)) return forbidden();
      const body = await parseBody(request);
      const type = body.type;
      const channel = body.channel ?? "email";
      if (typeof type !== "string" || !KNOWN_TYPES.includes(type)) return validation("unknown notification type");
      if (channel !== "email") return validation("channel must be email");
      const enabled = !!body.enabled;
      await db.prepare("INSERT INTO notification_preferences (user_id, household_id, type, channel, enabled, updated_at) VALUES (?, (SELECT household_id FROM memberships WHERE user_id = ? AND active = 1 LIMIT 1), ?, ?, ?, datetime('now')) ON CONFLICT(user_id, type, channel) DO UPDATE SET enabled = excluded.enabled, updated_at = datetime('now')").bind(user.sub, user.sub, type, channel, enabled ? 1 : 0).run();
      await logAudit(db, (await db.prepare("SELECT household_id FROM memberships WHERE user_id = ? AND active = 1 LIMIT 1").bind(user.sub).first())?.household_id ?? "", user.sub, "notificationpref.update", `${type}:${channel}:${enabled}`);
      return json({ preference: { type, channel, enabled } }, 200, PRIVATE);
    }
    return notFound();
  }

  // /api/notifications/unsubscribe (token-based, no auth)
  if (path === "/api/notifications/unsubscribe") {
    const token = url.searchParams.get("token") || "";
    if (!token) return validation("token required");
    const secret = unsubscribeSecret || "dev-secret";

    let userId: string | null = null;
    let type: string | null = null;

    const verified = await verifyUnsubscribeToken(secret, token);
    if (!verified) {
      // Invalid/forged token: render a message instead of an error (design §14.6).
      return new Response("<html><body><p>This unsubscribe link is invalid or has expired. Manage your preferences in the app.</p></body></html>", { status: 200, headers: { "Content-Type": "text/html" } });
    }
    if (verified.expired) {
      return new Response("<html><body><p>This unsubscribe link has expired. Manage your preferences in the app.</p></body></html>", { status: 200, headers: { "Content-Type": "text/html" } });
    }
    userId = verified.userId;
    type = verified.type;

    await db.prepare("INSERT INTO notification_preferences (user_id, type, channel, enabled, updated_at) VALUES (?, ?, 'email', 0, datetime('now')) ON CONFLICT(user_id, type, channel) DO UPDATE SET enabled = 0, updated_at = datetime('now')").bind(userId, type).run();
    return new Response("<html><body><p>You have been unsubscribed.</p></body></html>", { status: 200, headers: { "Content-Type": "text/html" } });
  }

  return notFound();
}
