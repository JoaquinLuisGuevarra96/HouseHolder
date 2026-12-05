<!-- Mirror of Freebuff doc artifact "HouseHolder — Design (v0.3, Tasks + V2)" (rev 4, synced 2026-12-02). -->
<!-- The artifact is the editable source of truth; this file is a version-controlled mirror. -->
<!-- Artifact link: /#artifact=01a231b7-3cfd-71b2-96a4-b9f485c261d2 -->

# HouseHolder — Design (v0.3, Tasks + V2)

**Source:** `docs/requirements-v3.md` (V3), `docs/requirements-v2.md` (V2, §9), `docs/requirements.md` (v0.1, §9), `docs/traceability.md`. **Phase:** Design (agile step 2). **Scope (2026-12-05):** V1 = Tasks + households/members (shipped, closed); V2 = Budget & expenses, Inventory & shopping, Shared calendar & reminders, receipts, in-app notifications (shipped, closed); V3 = consumer-grade UI (§12, in development, no backend changes). Maintenance, email/push, doc-vault extras remain deferred.

---

## 1. v1 scope decision (2026-12-02) and V2 scope (2026-12-02)

**v1 ships Tasks only** — tasks with assignment, due dates, priority, filtering, and completion, plus households, invites, roles, and the household switcher.

**V2 ships** the deferred modules: Budget & expenses (FR-020–026), Inventory & shopping (FR-030–032), Shared calendar & reminders (FR-040–042), receipts linked to expenses (FR-060), and in-app notifications (FR-070). Carried-forward foundation: households/members (FR-001–006) and Tasks (FR-010–013).

Rationale (v1): The Tasks slice is the only vertical slice that exists: schema, API, UI, and tests, verified end-to-end against live D1 with a real sign-in. Budget, Inventory, and Calendar are each a full module; keeping them in v1 would delay a usable release.

Rationale (V2): The original vision's core daily-life modules; deferred items (maintenance, email/push, barcode, ICS, price history, gamification, comments, doc vault) stay out to keep V2 shippable.

Rejected alternative (v1): full v1 (all four modules). Revisit once Tasks has real household use.

Consequence: Household creation (`POST /api/households`) and settings (`PATCH /api/households/:hid`) ship alongside the auto-provisioned personal household. Recurrence ships on Task. V2 adds new tables, endpoints, and an R2 binding for receipts.

---

## 2. Architecture overview (as implemented / extended for V2)

- **Pattern:** One HTML page + stateless JSON API. Same page and request handler serve the local Bun dev server and the deployed Cloudflare Worker.
- **Stack:** TypeScript. UI is a single static `public/index.html` (vanilla HTML/CSS/JS, no framework, no build step). API logic lives in `src/core/handler.ts`, mounted by:
  - `src/worker/index.ts` on Cloudflare Workers with D1 (`env.DB`), static assets (`env.ASSETS`), and (V2) R2 (`env.FILES`) for receipts;
  - `src/server/index.ts` on Bun with SQLite (`bun:sqlite`) for local dev and tests (filesystem-backed receipts in `./data/receipts`).
- **Persistence:** D1 (SQLite) via a small `Db` interface (`prepare`/`bind`/`first`/`all`/`run`) so both runtimes share every query. Receipts (binary) in R2/`FILES`; metadata (filename, content-type, size, expense link) in D1.
- **Auth:** `@freebuff/auth` OIDC (PKCE) with an httpOnly session cookie; `FREEBUFF_CLIENT_ID`, `FREEBUFF_ISSUER`, and `APP_ORIGIN` from the environment. Without a client ID all protected routes return 401.
- **Isolation:** every module query scoped by `household_id` plus a membership check on the signed-in `sub`; the client never supplies a user id for authorization.
- **Not used:** Hono, zod, Vite, React, React Query. Validation hand-written at the handler boundary; UI is static HTML with `fetch`.

---

## 3. Domain model

### v1 (shipped: 4 tables)
- `Household` (id TEXT — `personal-<sub>` for auto-provisioned, name, currency, timezone, week_start, created_by, created_at).
- `Membership` (household_id, user_id, role `owner|member|guest`, joined_at, active). PK `(household_id, user_id)`; removal sets `active = 0`.
- `Invitation` (id TEXT token, household_id, email nullable, role, invited_by, created_at, expires_at, accepted_by, accepted_at).
- `Task` (id INTEGER autoincrement, household_id, title, description, assignee_id, due_at, priority `low|medium|high`, recurrence `daily|weekly|monthly|null`, status `open|done`, completed_by, completed_at, created_by, created_at). Completing a recurring task generates the next instance.

### V2 (new tables)
- `Expense` (id INTEGER autoincrement, household_id, amount_cents INTEGER, currency TEXT, category_id INTEGER FK→Category, date TEXT ISO, payer_id TEXT, split_method `equal|percent|amount|shares`, notes TEXT nullable, created_by, created_at, voided INTEGER default 0).
- `ExpenseSplit` (expense_id FK, user_id, share_value REAL/INTEGER (percent/amount/shares), amount_cents INTEGER computed). PK (expense_id, user_id).
- `Category` (id INTEGER autoincrement, household_id nullable for defaults, name TEXT, is_default INTEGER). Default categories seeded per household on first access; custom unique per household (case-insensitive).
- `Settlement` (id INTEGER autoincrement, household_id, from_user, to_user, amount_cents, created_by, created_at, note nullable) — records a settlement (no money movement).
- `BudgetLimit` (id INTEGER autoincrement, household_id, category_id FK, month TEXT YYYY-MM, limit_cents INTEGER). Optional per category/month.
- `InventoryItem` (id INTEGER autoincrement, household_id, name, quantity REAL, unit TEXT, location TEXT nullable, expiry TEXT nullable ISO, low_stock_threshold REAL nullable, created_by, created_at, updated_at).
- `ShoppingListItem` (id INTEGER autoincrement, household_id, name, quantity REAL nullable, unit TEXT nullable, checked INTEGER default 0, source_item_id INTEGER nullable FK→InventoryItem, created_by, created_at, checked_at nullable, checked_by nullable).
- `CalendarEvent` (id INTEGER autoincrement, household_id, title, description TEXT nullable, start_at TEXT ISO, end_at TEXT ISO, all_day INTEGER default 0, recurrence `daily|weekly|monthly|null`, created_by, created_at).
- `Reminder` (id INTEGER autoincrement, household_id, target_type TEXT, target_id INTEGER, remind_at TEXT ISO, delivered INTEGER default 0, created_by) — in-app only.
- `Notification` (id INTEGER autoincrement, user_id, household_id nullable, type TEXT, payload_json TEXT, read INTEGER default 0, created_at). Per-user; badge count = unread.
- `Receipt` (id INTEGER autoincrement, household_id, expense_id INTEGER FK→Expense, r2_key TEXT, filename TEXT, content_type TEXT, size_bytes INTEGER, uploaded_by, created_at).

`User` is derived from auth (`sub`, `email`); not stored. Household creation ships: `POST /api/households` (any signed-in user becomes owner) plus auto-provisioned `personal-<sub>`.

Not modelled (deferred): maintenance (FR-050–052), email/push (FR-071/072), barcode (FR-033), price history (FR-034), ICS export (FR-043), gamification (FR-014), task comments (FR-015), doc tag/search/link (FR-061/062).

---

## 4. Data store

- SQLite (D1/Bun) in both environments. `ensureSchema` runs `CREATE TABLE IF NOT EXISTS` for all tables, split on `;`, at startup (Bun) or first request per isolate (Worker, memoised). V2 adds tables via the same mechanism plus `ALTER TABLE ADD COLUMN` where needed.
- Migrations applied opportunistically in `ensureSchema`. Removals soft where noted (`active = 0`); tasks/expenses hard-deleted scoped by `household_id`.
- Receipts stored in R2 (`env.FILES`); metadata in `Receipt` table. Local dev stores receipt bytes under `./data/receipts/<r2_key>` to mirror R2.
- Audit log (`AuditLog`: id, household_id, actor_id, action, target, created_at) records membership/role/invite/settings/expense changes.
- Date handling: `due_at`/`date`/`start_at`/`remind_at` are ISO strings validated with `Date.parse`. Values without an explicit UTC offset, including date-only values, are wall-clock in the household timezone; values ending in `Z` or a numeric offset are absolute instants. Task `due` filters, the task list's derived `overdue` flag and bill/calendar reminder checks use the household timezone. Advancing a recurring value preserves its representation (a date-only value stays date-only), and the UI parses stored values without re-localizing date-only days.
- `Cache-Control: private, no-store` on personalized responses.
- V2 requires an R2 binding named `FILES` (provision via `sites_add_storage` r2) in preview/production; local dev uses the filesystem shim.

---

## 5. API design

Base `/api`. JSON in/out. Auth required except `/api/health`. Household context in the path. Write methods (`POST`, `PATCH`, `DELETE`) require a same-origin `Origin`.

### System and session
- `GET /api/health` — no auth; `SELECT 1`; returns `{ok: true}`.
- `GET /api/me` — user (`sub`, `email`, …) plus `memberships`; provisions personal household on first call.

### Households and membership (carried + V2 additions)
- `GET /api/households` — caller's active households with role (incl. currency, timezone, week_start).
- `POST /api/households` — any signed-in user creates a household (becomes owner). Body `{name, currency?, timezone?, week_start?}`. Returns `201 {household}`.
- `PATCH /api/households/:hid` — owner only. Partial update of name/currency/timezone/week_start. Audited.
- `GET /api/households/:hid?export&format=json|csv` — any active member; exports household, members, tasks (and V2: expenses).
- `POST /api/households/:hid/invites` — owner only. Body `{email?, role?}` (default member, 7-day expiry). Returns `201 {invite}`.
- `POST /api/invites/:token/accept` — signed in. Single-use, email-bound, expiry handling. Returns `{membership}`.
- `GET /api/households/:hid/members` — any active member.
- `PATCH /api/households/:hid/members/:uid` — owner only. Body `{role}`; last-owner guard.
- `DELETE /api/households/:hid/members/:uid` — owner only; deactivates.

### Tasks (carried)
- `GET /api/households/:hid/tasks` — filters: assignee, status, priority, due (overdue/today/week). Each task carries a derived `overdue` flag computed with the household timezone, so the UI badge agrees with `due=overdue`.
- `POST /api/households/:hid/tasks` — body `{title, description?, assignee_id?, due_at?, priority?, recurrence?}`.
- `PATCH /api/households/:hid/tasks/:id` — partial update incl. `completed` and `recurrence`.
- `DELETE /api/households/:hid/tasks/:id` — hard delete.

### Budget & expenses (V2, FR-020–026)
- `GET /api/households/:hid/categories` — default + custom categories.
- `POST /api/households/:hid/categories` — owner/member creates custom category (unique per household).
- `DELETE /api/households/:hid/categories/:id` — owner only; cannot delete default or in-use.
- `GET /api/households/:hid/expenses` — list; filters `category`, `payer`, `from`, `to` (ISO dates). Returns expenses with splits and a derived `reminder_due` flag.
- `GET /api/households/:hid/expenses?reminders=true` — due bill reminders (FR-023): bills with `remind_at` in the past and `reminded = 0`; creates one `bill.reminder` notification per checking user/bill (deduped).
- `POST /api/households/:hid/expenses` — body `{amount_cents, currency?, category_id, date, payer_id, split_method, splits: [{user_id, value}], notes?}`. Validates amount > 0, date, payer active member, split sums. Returns `201 {expense}`. Audited.
- `PATCH /api/households/:hid/expenses/:id` — partial update (amount, category, date, notes, splits); void via `voided: true`.
- `DELETE /api/households/:hid/expenses/:id` — owner only or creator; hard delete if no receipt, else void.
- `GET /api/households/:hid/expenses/summary?month=YYYY-MM` — monthly totals by category (FR-024).
- `POST /api/households/:hid/expenses/:id/advance` — recurring bills: copies the next instance (advanced `date`/`remind_at`, same splits) and retires the source (recurrence cleared, reminder acknowledged), so a second advance returns 400 (FR-023).
- `GET /api/households/:hid/balances` — net balances per member (FR-025).
- `POST /api/households/:hid/settlements` — body `{from_user, to_user, amount_cents, note?}`. Records settlement; updates balances.
- `GET /api/households/:hid/budgets` / `POST .../budgets` / `PATCH .../budgets/:id` — per-category monthly limits (FR-026) with in-app alert on exceed.
- `POST /api/households/:hid/expenses/:id/receipt` — multipart upload; stores in R2; creates Receipt row linked to expense (FR-060).
- `GET /api/households/:hid/receipts/:rid` — streams receipt bytes (auth + membership).
- `DELETE /api/households/:hid/receipts/:rid` — owner or uploader.

### Inventory & shopping (V2, FR-030–032)
- `GET /api/households/:hid/inventory` — list items; filters `location`, `low_stock`, `expiring` (days).
- `POST /api/households/:hid/inventory` — body `{name, quantity, unit, location?, expiry?, low_stock_threshold?}`.
- `PATCH /api/households/:hid/inventory/:id` — partial update.
- `DELETE /api/households/:hid/inventory/:id` — hard delete.
- `GET /api/households/:hid/shopping-list` — list; filter `checked`.
- `POST /api/households/:hid/shopping-list` — body `{name, quantity?, unit?}` or `{from_low_stock: true}` to seed from low-stock items.
- `PATCH /api/households/:hid/shopping-list/:id` — `{checked, quantity?}`.
- `DELETE /api/households/:hid/shopping-list/:id` — hard delete.

### Calendar & reminders (V2, FR-040–042)
- `GET /api/households/:hid/events` — list; filters `from`, `to` (ISO). Returns events.
- `POST /api/households/:hid/events` — body `{title, description?, start_at, end_at, all_day?, recurrence?}`.
- `PATCH /api/households/:hid/events/:id` — partial update.
- `DELETE /api/households/:hid/events/:id` — hard delete.
- `POST /api/households/:hid/calendar/:id/advance` — copies the next instance (advanced start/end/reminder) and retires the source, mirroring bills (FR-042).
- `GET /api/households/:hid/reminders` — list pending reminders for caller.
- Recurring bills (FR-023) and recurring events advance only through that explicit endpoint; the source is retired so instances cannot be duplicated.

### Notifications (V2, FR-070)
- `GET /api/notifications` — caller's notifications (paginated), newest first.
- `GET /api/notifications/unread-count` — `{count}` for badge.
- `PATCH /api/notifications/:id` — `{read: true}`.
- `POST /api/notifications/read-all` — mark all read.
- Notifications are created server-side on: task assignment, expense split (on create and for members newly added by an expense edit), low-stock/expiry, reminder due, invite. In-app only in V2; the client refreshes the badge on focus and once a minute while visible.

### Errors
`{error: {code, message}}`. Codes: `unauthorized` (401), `forbidden` (403), `not_found` (404), `validation` (400), `conflict` (409) plus `invite_used`/`already_member`/`last_owner`/`cannot_remove_self`/`category_in_use`, `invite_expired` (410).

---

## 6. Frontend

- One route, `/`, served from `public/index.html` by Bun and Worker `ASSETS`. No router, no build step.
- Signed out: "Sign in with Freebuff". Signed in:
  - Household switcher (persisted in `localStorage`), create household, settings panel.
  - Tasks: create form, filter bar, list with checkbox + inline edit, recurrence selector.
  - Members & invites panel (list, invite by email/role, change role, remove).
  - Budget: expense create form (amount, category, date, payer, split method + splits), expense list with filters, monthly summary/category breakdown, balances, settle form, budget limits, receipt upload.
  - Inventory: item list with low-stock/expiry badges, add/edit, shopping list with check-off and "add from low-stock".
  - Calendar: month/week view, create/edit event, recurrence, reminders.
  - Notifications: bell with unread badge, dropdown list, mark read.
- All requests use `fetch` with same-origin credentials; server enforces roles.

---

## 7. Key flows

- **Sign-in / first use / invite / task completion / household switch:** as in v1.
- **Expense:** create → splits computed → balances updated → notification to split members; optional receipt upload to R2.
- **Settlement:** record → balances adjusted.
- **Low-stock/expiry:** on inventory view or scheduled check (request-time) → notification.
- **Reminders:** request-time checks list due calendar events (`reminder.due`) and due bills (`bill.reminder`, acknowledged with `PATCH .../expenses/:id {reminded:true}`) and notify each checking member once.
- **Recurrence:** an explicit advance (`POST .../expenses/:id/advance`, `POST .../calendar/:id/advance`) copies the next instance and retires the source: the copy owns the recurrence and its advanced reminder, while the source's recurrence is cleared and its reminder acknowledged, so advancing twice cannot duplicate an instance. Task completion generates the next task instance and is guarded by the task's status; V2 has no Workers cron.
- **Calendar event creation** → visible to all active members.

---

## 8. Security and privacy (NFR-001, NFR-002)

- Auth on every `/api/*` except `/api/health`; membership checked per request.
- Role enforcement server-side: guests read-only on tasks; owners alone manage members/invites/settings/categories/budgets; expenses editable by creator or owner.
- Writes require same-origin `Origin`; foreign-origin writes return 403.
- Every query scoped by `household_id`; client cannot read another household by id.
- Receipts (R2) accessed only via authenticated, membership-checked endpoint; no public bucket URLs.
- Personalized responses `private, no-store`; no secrets in client; no PII in logs.

---

## 9. V2 modules (in scope) and deferred beyond V2

### V2 (in scope, being designed)
Budget & expenses, Inventory & shopping, Calendar & reminders, receipts, in-app notifications (see §3/§5).

### Deferred beyond V2 (V2.1+)
Maintenance (FR-050–052), email/push (FR-071/072), doc tag/search/link (FR-061/062), barcode (FR-033), price history (FR-034), ICS export (FR-043), gamification (FR-014), task comments (FR-015).

---

## 10. Open design decisions

1. **Timezone:** task `due` filters (`overdue`/`today`/`week`) and bill/calendar reminder due checks use the household `timezone`. Date-only values mean the start of that local day; wall-clock values without an offset are read as local. The offset is sampled at request time (`tzDayStartUtc`), so a DST transition can move a boundary by up to an hour.
2. **Recurrence:** daily/weekly/monthly; the next instance is generated by an explicit advance action (task completion, bill advance, event advance). Bill and event advance move the recurrence to the new instance and retire the source. Manual advance is intended in V2 because Workers have no background scheduler; request-time checks only surface reminders.
3. **Reminders delivery:** in-app only in V2; no background jobs (Workers constraint) — request-time generation + polling.
4. **Receipts storage:** R2 `FILES` binding; metadata in D1; local dev uses filesystem shim.
5. **Categories:** default set seeded per household on first access; custom unique (case-insensitive).
6. **Split rounding:** splits sum to total within 1 cent; remainder assigned to payer.
7. **Notifications polling:** client polls unread count on focus/interval; no WebSocket in V2.
8. **Offline:** none; graceful error states only.

---

## 11. Traceability

Design elements map to FR/NFR IDs in `docs/requirements-v3.md` (V3: NFR-011–014), `docs/requirements-v2.md` (V2) and `docs/requirements.md` (V1), and to tests in `docs/traceability.md` and the suite (`src/core/handler.test.ts`, `src/core/parity.test.ts`, `src/worker/worker.test.ts`, `src/server/tasks.test.ts`). V1 and V2 modules are implemented and covered; V3 has no backend surface, so its traceability is the NFR-011–014 evidence rows.

---

## 12. V3 visual design (locked 2026-12-04)

V3 raises the single-page UI (`public/index.html`) to a consumer-grade standard without backend changes (see `docs/requirements-v3.md`). The following visual decisions are locked and are the source of truth for the V3 implementation. They supersede the ad-hoc tokens currently in `public/index.html`.

### 12.1 Personality
- **Warm & friendly**: clean, approachable, family-oriented. Spacious layout, rounded-but-not-bubbly shapes, warm neutrals. Not dense/utility, not playful-colorful.

### 12.2 Color tokens (light / dark)
- **Primary:** teal `#0f766e` (light) / `#14b8a6` (dark) — calm, homey, trustworthy (Cozi-like family-organizer direction).
- **Accent (CTAs / highlights):** coral `#ea580c` (light) / `#fb923c` (dark) — warmth and energy; used sparingly.
- **Surfaces:** warm off-white `#fafaf7` (light bg) / `#ffffff` (surface); dark `#0f1419` (bg) / `#1a2029` (surface).
- **Text:** `#1f2933` (light) / `#e6ecf3` (dark); muted `#5b6675` / `#9aa6b5`.
- **Borders:** `#e6e2da` (light) / `#2a3442` (dark).
- **Semantic:** danger `#d63333`/`#ff6b6b` (unchanged role).
- **Default theme:** light. Toggle persists in `localStorage` (`hh-theme`); `prefers-color-scheme` used only when no stored choice.

### 12.3 Typography
- **Display (headings):** Bitter (slab serif, warm, homey) — Google Fonts, weights 400/600/700.
- **Body / UI:** Mulish (clean, minimalist sans) — Google Fonts, weights 400/500/600.
- Rationale: distinctive, warm, and uncommon in AI-generated projects (avoids Inter/Poppins/Space Grotesk/Fraunces/DM Sans defaults).
- Base size 16px; scale 1.125 (major second) for headings.

### 12.4 Shape & spacing
- **Corner radius:** medium — `--radius: 10px`, `--radius-sm: 6px` (cards 10px, inputs/buttons 6px).
- **Max content width:** 960px (spacious).
- **Spacing scale:** 4/8/12/16/24/32px.
- **Elevation:** single soft shadow token; no heavy drop shadows.

### 12.5 Motion & accessibility
- Respect `prefers-reduced-motion` (already in place).
- Visible `:focus-visible` outline (teal, 2px, 2px offset).
- Skip link to main content; semantic landmarks; `aria-pressed` on theme toggle.
- WCAG 2.1 AA contrast targets for all text on surfaces.

### 12.6 Out of scope for V3 (unchanged)
- No framework migration, no new endpoints, no PWA/native apps.