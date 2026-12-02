<!-- Mirror of Freebuff doc artifact "HouseHolder — Design (v0.2, v1 = Tasks)" (rev 3, synced 2026-12-02). -->
<!-- The artifact is the editable source of truth; this file is a version-controlled mirror. -->
<!-- Artifact link: /#artifact=01a231b7-3cfd-71b2-96a4-b9f485c261d2 -->

# HouseHolder — Design (v0.2, v1 = Tasks)

**Source:** `docs/requirements.md` (rev 6), `docs/traceability.md` (rev 5). **Phase:** Design (agile step 2). **Scope:** v1 = Tasks + households/members. Budget, Inventory, and Calendar are deferred to v1.1 (§9); notifications stay deferred (§10).

---

## 1. v1 scope decision (2026-12-02)

**v1 ships Tasks only** — tasks with assignment, due dates, priority, filtering, and completion, plus households, invites, roles, and the household switcher.

Rationale:
- The Tasks slice is the only vertical slice that exists: schema, API, UI, and tests, verified end-to-end against live D1 with a real sign-in.
- Budget, Inventory, and Calendar are each a full module (schema, endpoints, UI, tests) of roughly the same size as Tasks. Keeping them in v1 would delay a usable release and multiply unverified surface area.
- A coherent, tested v1 is worth more than a broad, untested one; the deferred modules are already specified, so they can ship in v1.1 without further requirements work.

Rejected alternative: full v1 (all four modules). Revisit once Tasks has real household use and the FR-020+/FR-030+/FR-040+ designs have been exercised.

Consequence: household settings are now editable (PATCH /api/households/:hid for name/currency/timezone/week_start), recurring tasks are supported (daily/weekly/monthly, next instance generated on completion), data export (JSON/CSV) and an audit log (membership/role/invite/settings changes) are available. FR-015 (comments) remains deferred. Household creation (POST /api/households) ships alongside the auto-provisioned personal household.

---

## 2. Architecture overview (as implemented)

- **Pattern:** One HTML page + stateless JSON API. The same page and the same request handler serve the local Bun development server and the deployed Cloudflare Worker.
- **Stack:** TypeScript. UI is a single static `public/index.html` (vanilla HTML/CSS/JS, no framework, no build step). API logic lives in `src/core/handler.ts`, mounted by:
  - `src/worker/index.ts` on Cloudflare Workers with D1 (`env.DB`) and static assets (`env.ASSETS`);
  - `src/server/index.ts` on Bun with SQLite (`bun:sqlite`) for local development and tests.
- **Persistence:** D1 (SQLite) via a small `Db` interface (`prepare`/`bind`/`first`/`all`/`run`) so both runtimes share every query.
- **Auth:** `@freebuff/auth` OIDC (PKCE) with an httpOnly session cookie; `FREEBUFF_CLIENT_ID`, `FREEBUFF_ISSUER`, and `APP_ORIGIN` come from the environment. Without a client ID all protected routes return 401.
- **Isolation:** every module query is scoped by `household_id` plus a membership check on the signed-in `sub`; the client never supplies a user id for authorization.
- **Not used in v1:** Hono, zod, Vite, React, React Query, R2. Validation is hand-written at the handler boundary; the UI is server-rendered-free static HTML with `fetch`.

## 3. Domain model (implemented: 4 tables)

- `Household` (id TEXT — `personal-<sub>` for auto-provisioned households, name, currency, timezone, week_start, created_by, created_at).
- `Membership` (household_id, user_id, role `owner|member|guest`, joined_at, active). Primary key `(household_id, user_id)`; removal sets `active = 0` so the row and its history are retained.
- `Invitation` (id TEXT globally unique token, household_id, email nullable, role, invited_by, created_at, expires_at, accepted_by, accepted_at).
- `Task` (id INTEGER autoincrement, household_id, title, description, assignee_id, due_at, priority `low|medium|high`, recurrence `daily|weekly|monthly|null`, status `open|done`, completed_by, completed_at, created_by, created_at). Completing a recurring task generates the next instance with an advanced due date.
- `AuditLog` (id INTEGER autoincrement, household_id, actor_id, action, target, created_at) recording membership/role/invite/settings changes.

`User` is derived from auth (`sub`, `email`); not stored. The first `/api/me` for a user with no memberships provisions `personal-<sub>` and an owner membership via `ensureDefaultHousehold`; additional households can be created via `POST /api/households`.

Not modelled in v1: reminders (`remind_at`), comments, balances, expenses, inventory, shopping list, calendar events.

## 4. Data store

- SQLite in both environments. `ensureSchema` runs `CREATE TABLE IF NOT EXISTS` for the four tables, split on `;`, at startup (Bun) or on the first request per isolate (Worker, memoised).
- Migrations are applied opportunistically in `ensureSchema` (CREATE TABLE IF NOT EXISTS plus ALTER TABLE ADD COLUMN for `tasks.recurrence`); removal of memberships is soft (`active = 0`), tasks are hard-deleted scoped by `household_id`. An `audit_log` table records membership/role/invite/settings changes.
- Date handling: `due_at` is an ISO-ish string validated with `Date.parse`; relative filters use SQLite `date('now')`/`datetime('now')`, i.e. **UTC**. Household timezone is stored but not applied.
- `Cache-Control: private, no-store` on personalized responses.

## 5. API design (as implemented)

Base `/api`. JSON in/out. Auth required except `/api/health`. Household context in the path. Write methods (`POST`, `PATCH`, `DELETE`) also require a same-origin `Origin`.

**System and session**
- `GET /api/health` — no auth; runs `SELECT 1` against the database, returns `{ok: true}`.
- `GET /api/me` — user (`sub`, `email`, …) plus `memberships`; provisions the personal household on first call.

**Households and membership**
- `GET /api/households` — households the caller is an active member of, with the caller's `role` (including `currency`, `timezone`, `week_start`).
- `POST /api/households` — any signed-in user creates a household (becomes owner). Body `{name, currency?, timezone?, week_start?}`. Returns `201 {household}`.
- `PATCH /api/households/:hid` — owner only. Partial update of `name`, `currency`, `timezone`, `week_start`; returns `{household}`. Audited.
- `GET /api/households/:hid?export&format=json|csv` — any active member; exports household, members, and tasks (JSON) or tasks (CSV).
- `POST /api/households/:hid/invites` — owner only. Body `{email?, role?}` (default `member`, 7-day expiry). Returns `201 {invite}` including the token `id` and `expires_at`. If `RESEND_API_KEY` is configured and an email is given, an invite email with the accept link is sent (best-effort; the token link remains the fallback).
- `POST /api/invites/:token/accept` — signed in, no membership needed. Single-use, email-bound when `email` is set (case-insensitive), `410 invite_expired` after expiry, `409 invite_used` / `409 already_member` where applicable. Creates or reactivates the membership and returns `{membership}`.
- `GET /api/households/:hid/members` — any active member; lists `user_id, role, joined_at`.
- `PATCH /api/households/:hid/members/:uid` — owner only. Body `{role}`; `owner` cannot be removed from the last owner (`409 last_owner`).
- `DELETE /api/households/:hid/members/:uid` — owner only; `204`; deactivates the membership (`active = 0`). Owners cannot remove themselves (`409 cannot_remove_self`).

**Tasks**
- `GET /api/households/:hid/tasks` — any active member. Query filters, combinable: `assignee=<user id>|unassigned`, `status=open|done`, `priority=low|medium|high`, `due=overdue|today|week` (week = today through day 6, UTC).
- `POST /api/households/:hid/tasks` — any member except guest. Body `{title, description?, assignee_id?, due_at?, priority?, recurrence?}` (`recurrence` is `daily|weekly|monthly|none`, default none). `title` required; `priority` defaults `medium`; `assignee_id` must be an active member of the household (`400` otherwise); `due_at` must parse (`400` otherwise). Returns `201 {task}`.
- `PATCH /api/households/:hid/tasks/:id` — any member except guest. Partial update over `title`, `description`, `assignee_id`, `due_at`, `priority`, `recurrence`, `completed`. `null`/`none` clears recurrence; `completed: true` sets `status = 'done'` with `completed_by`/`completed_at` and, for recurring tasks, generates the next instance (guarded against duplicate generation if re-completed). Returns `{task}`.
- `DELETE /api/households/:hid/tasks/:id` — any member except guest; hard delete; `204`.

There is **no** `POST .../tasks/:id/complete`; completion is `PATCH` with `completed`.

**Errors:** `{error: {code, message}}` with HTTP status. Codes in use: `unauthorized` (401), `forbidden` (403), `not_found` (404), `validation` (400), `conflict` plus `invite_used` / `already_member` / `last_owner` / `cannot_remove_self` (409), `invite_expired` (410).

## 6. Frontend

- One route, `/`, served from `public/index.html` by both the Bun server and the Worker's `ASSETS` binding. No client-side router, no build step.
- Signed out: "Sign in with Freebuff". Signed in: household switcher (persisted in `localStorage`), create form (title, assignee, due date, priority), filter bar (assignee, status, priority, due), task list with checkbox completion, and per-row inline editing of assignee, due date, and priority.
- Members and invites have a UI (Members & invites panel: list, invite by email/role, change role, remove) plus a "New household" button and invite-by-link accept (`?invite=TOKEN`).
- Household settings have a UI (settings panel: name, currency, timezone, week start) with Save and JSON/CSV export buttons.
- Task create/edit forms include a recurrence selector (none/daily/weekly/monthly).
- All requests use `fetch` with same-origin credentials; the UI is not a security boundary — the server enforces roles.

## 7. Key flows

- **Sign-in:** `/auth/freebuff/signin` → Freebuff OIDC → `/auth/freebuff/callback` → session cookie → page loads `/api/me`.
- **First use:** `/api/me` with no memberships provisions `personal-<sub>` (household + owner membership) and returns it.
- **Invite:** owner `POST .../invites` → shares the returned token → invitee (signed in, matching email if set) `POST /api/invites/:token/accept` → household appears in their switcher.
- **Task completion:** checkbox → `PATCH .../tasks/:id {completed: true}`.
- **Household switch:** `/api/households` populates the switcher; changing it reloads members and tasks for the selected `hid`.

## 8. Security and privacy (NFR-001, NFR-002)

- Auth on every `/api/*` except `/api/health`; membership checked per request, not just at sign-in.
- Role enforcement server-side: guests are read-only on tasks; owners alone invite, change roles, and remove members; the last owner cannot be demoted or removed.
- Writes require a same-origin `Origin`; foreign-origin writes return 403.
- Every query is scoped by `household_id`; the client cannot read another household by supplying its id.
- Personalized responses are `private, no-store`; no secrets in the client; no PII in logs.

## 9. Deferred modules (v1.1)

Designs retained from v0.1; none of this is implemented. Entity sketches: `Expense` (amount_cents, currency, category enum, date, payer_id, split_method, splits_json, receipt_r2_key), `InventoryItem`, `ShoppingListItem`, `CalendarEvent`. Sketched endpoints: `/expenses`, `/balances`, `/inventory`, `/shopping-list`, `/events`, and receipt upload via R2. Each needs its own schema addition, validation, UI, and tests. (Recurrence is now implemented on `Task`.)

## 10. Open design decisions

1. **Timezone:** due filters are now timezone-aware via `tzDayStartUtc` (Etc/GMT fixed-offset, `Intl`-based); household `timezone` is editable in settings.
2. **Recurrence:** implemented as `daily|weekly|monthly`; next instance generated on completion (guarded against duplicates).
3. **Members/invites UI:** shipped (panel + invite-by-link).
4. **Notifications:** deferred to v2 (FR-070–072).
5. **Offline:** none; graceful error states only.

## 11. Traceability

Design elements map to FR/NFR IDs in `docs/requirements.md` and to tests in `docs/traceability.md` and the suite (`src/core/parity.test.ts`, `src/worker/worker.test.ts`, `src/server/tasks.test.ts`). Deferred modules (§9) are outside the v1 test plan.
