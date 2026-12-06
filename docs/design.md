<!-- Mirror of Freebuff doc artifact "HouseHolder — Design (v0.3, Tasks + V2)" (rev 4, synced 2026-12-02). -->
<!-- The artifact is the editable source of truth; this file is a version-controlled mirror. -->
<!-- Artifact link: /#artifact=01a231b7-3cfd-71b2-96a4-b9f485c261d2 -->

# HouseHolder — Design (v0.4, Tasks + V2 + V3 UI + V4 ops)

**Source:** `docs/requirements-v3.md` (V3), `docs/requirements-v2.md` (V2, §9), `docs/requirements.md` (v0.1, §9), `docs/traceability.md`. **Phase:** Design (agile step 2). **Scope (2026-12-05):** V1 = Tasks + households/members (shipped, closed); V2 = Budget & expenses, Inventory & shopping, Shared calendar & reminders, receipts, in-app notifications (shipped, closed); V3 = consumer-grade UI (§12, closed); V4 = operational hardening (§13: monitoring, backup/restore, measured latency; no product features). Maintenance, email/push, doc-vault extras remain deferred.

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
---

## 13. V4 operational design (locked 2026-12-05)

**Scope:** NFR-004 (availability), NFR-008 (backup/restore), NFR-003 (performance) and the manual NVDA record carried from V3. This section adds no product feature and no new endpoint (`GET /api/health` already exists in `src/core/handler.ts`). It designs how a single-owner deployment is observed, recoverable and measurable.

### 13.1 Settled decisions

Resolves V4 requirement decisions D2, D5 and assumptions A1–A3 (`docs/requirements-v4.md` §9), plus the mechanism choices they left open.

| # | Decision | Rationale | Rejected alternative |
|---|---|---|---|
| D2 | **UptimeRobot Free** as the uptime monitor; alerts by **email + mobile app push** to the owner | Free plan: 50 monitors, 5-minute checks, HTTP + keyword monitors, email/push alerts, 1 status page, 3-month history, no card. Anything larger is unused capacity for one site | Better Stack (more capable, more surface than a single check needs); self-hosted monitoring (needs a second always-on host); Cronitor (built for cron heartbeats, not a site) |
| D5 | Check **every 5 minutes**; alert after **2 consecutive failed checks**; recovery alert on | 5 minutes is the free-plan floor; the second data-centre re-check plus a second failed cycle gives ~10–15 minutes to detection, which is inside the 99.5% target's tolerance | 1-minute polling (not on free, noisier); single-failure alerting (paging on one transient blip) |
| D6 | Health check reuses **`GET /api/health`** (`SELECT 1`, `{"ok":true}`); no new endpoint | It proves Worker + D1 + routing in one request, and touches no household data | New `/api/ping` or `/healthz` (duplicate endpoint); monitoring only `/` (static shell keeps serving while D1 is failing) |
| D7 | Backup transport is a **token-guarded `GET /api/backup`** that both returns and stores the snapshot | A Worker can read every table and the R2 listing in-platform, with no Cloudflare API token in the loop | `wrangler d1 export` (needs a Cloudflare API token, which this project does not have, and a host to run it); dashboard-only manual export (not a schedule) |
| D8 | Daily trigger is an **OS scheduler task** running `scripts/backup.ts`; an external cron may replace it | The Sites deploy manifest has no cron/scheduled-handler support and this repository has no git remote, so neither a Worker Cron Trigger nor a GitHub Actions schedule is available | Worker Cron Trigger (not deployable through Sites); GitHub Actions (no remote) |
| D9 | **7 daily snapshots** retained in R2 (pruned by the endpoint) and 7 locally (pruned by the script) | Matches the "at least 7 days" acceptance criterion with a week of recovery slack | 30 days (more storage, no additional protection); single overwriting snapshot (one bad export destroys the history) |
| D10 | Latency alerting is **not** configured in the monitor; latency is measured by `scripts/measure.ts` per version | Slow-response alerts and keyword-threshold timing are paid-plan features on UptimeRobot Free | Paid tier for latency alerts (buys an alert, not a number); pretending the free monitor covers NFR-003 |
| D11 | Restore drill targets a **scratch SQLite file**, never a live environment | A drill that can damage production is not a drill | Restoring over preview (still destroys preview data and proves less) |

### 13.2 Monitoring (NFR-004)

Three monitors on the production origin, all free-tier types:

| Monitor | Target | Type | Pass condition | Why |
|---|---|---|---|---|
| M1 `api-health` | `GET /api/health` | Keyword | Body contains `"ok":true` | Worker, D1 and routing alive |
| M2 `shell` | `GET /` | Keyword | Body contains `HouseHolder` | Static shell and asset routing alive (catches a broken deploy) |
| M3 `styles` | `GET /styles.css` | HTTP | 200 | The one asset whose loss breaks every page visually |

**Alert path.** Primary: email to the owner's account address (free, already the account identity). Secondary: UptimeRobot mobile app push (free). Optional third: a Discord/Google Chat/Pushover webhook (free integration slot) if a channel with sound is wanted. Slack is *not* in the free integration list — do not plan on it without a paid tier.

**Self-hosted fallback (no account, no cost).** `scripts/monitor.ts` runs the same three probes (`/api/health` keyword `"ok":true`, `/` containing `HouseHolder`, `/styles.css` returning 200) and appends a timestamped line to `data/monitor.log` (gitignored). It exits 0 on success and 2 on any failure, so the OS scheduler can act on the result:

- Windows Task Scheduler: a task running every 5 minutes, `bun run scripts/monitor.ts --url https://householder-kjkgic.freebuff.site`, with an action "Send an e-mail" on non-zero exit, or a follow-up script that emails the owner (SMTP credentials required; not stored in the repo).
- Linux/macOS cron: `*/5 * * * * cd /path/to/HouseHolder && APP_ORIGIN=https://householder-kjkgic.freebuff.site bun run scripts/monitor.ts || mail -s 'HouseHolder down' owner@example.com`.

The hosted UptimeRobot setup remains the recommended primary because it provides external vantage point and 3-month history; the self-hosted probe is a zero-cost fallback and a way to keep monitoring working before an account is created. Alert delivery in the self-hosted case is the scheduler's responsibility; the script itself only records and signals.

**Availability.** Computed from UptimeRobot's own check history (3-month retention on free), which is the evidence NFR-004 needs; the 99.5% monthly target tolerates roughly 3.6 hours of downtime per month, i.e. ~21 consecutive failed 5-minute checks.

**Known free-tier limits (accepted for V4, recorded rather than worked around):**

- SSL certificate errors/expiry are **paid-plan features**. The production certificate is Cloudflare-managed and auto-renewed; a TLS failure still shows up as M1/M2 failing. Recorded as an accepted gap, not as coverage.
- Checks originate from North America with one same-region re-check; a region-specific routing fault can be missed.
- Data retention is 3 months, so availability windows older than that are not computable.

**Setup is a user action** (account sign-up and monitor creation are outside what an agent can do): create the account with the owner's email, add M1–M3 against `https://householder-kjkgic.freebuff.site`, set interval 5 minutes, alert contacts email + mobile push, enable recovery notifications. The account's API key goes to the owner's secret store, not the repo.

### 13.3 Health endpoint contract (existing, clarified)

`GET /api/health` is already implemented in `src/core/handler.ts`:

- **200** `{"ok":true}` after `SELECT 1` succeeds.
- **503** `{"ok":false}` when the database call throws — implemented 2026-12-05, so a failure is attributable to D1 instead of surfacing as a generic 500.
- Unauthenticated by design, returns no household data, and must stay side-effect free. Cache headers: `no-store`, so a monitor never sees a cached success.
- It must remain reachable while signed out. Verified 2026-12-05: the production measurement run (no session) received HTTP 200 from `/api/health`.

### 13.4 Backup snapshot and retention (NFR-008)

**Transport.** `GET /api/backup` with `Authorization: Bearer <BACKUP_TOKEN>`.

- **Fail closed:** if `BACKUP_TOKEN` is unset, return 503 and never serve a snapshot.
- **Authorization:** compare the bearer value in constant time; reject everything else with 401. This is an owner credential, not a user session, so `getUser()` is not consulted.
- **Snapshot body:** `{ meta: { generated_at, counts }, tables: { <table>: [rows…] } }` for all 15 tables — `households`, `memberships`, `invitations`, `tasks`, `audit_log`, `categories`, `expenses`, `expense_splits`, `budget_limits`, `settlements`, `inventory_items`, `shopping_list_items`, `calendar_events`, `notifications`, `receipts` — selected `ORDER BY rowid` (memberships has a composite key, so no `id` column), plus `r2: [{ key, size, uploaded, contentType }]` from `FILES.list("receipts/")` following the cursor. `contentType` is best-effort: R2 exposes it from a listing, but miniflare returns an empty `httpMetadata` there, so the restore invariants are key and size; object bytes are always read through `get()`. There is deliberately no `app_version` field — versions live in `docs/lifecycle.md`, and a hard-coded copy would drift.
- **R2 write-through:** the same JSON is stored at `backups/<YYYY-MM-DDTHHMMSSZ>.json` (content type `application/json`) and snapshots older than the newest 7 are deleted. This makes the snapshot survive loss of the owner's machine.
- **Object retrieval:** `GET /api/backup/object?key=<receipts/…>` with the same token streams one R2 object, restricted to the `receipts/` prefix so the endpoint cannot be used to download backups. This is how a receipt is restored or copied off-platform.
- **Interface change required:** the `FileStorage` shim in `src/worker/index.ts` exposes only `put`/`get`/`delete`. V4 adds `list(prefix)` backed by `env.FILES.list()` (cursor-paged), plus the equivalent in `src/server/storage.ts` (directory read), so the Bun↔Worker parity suite keeps exercising the same surface.
- **Size ceiling:** a Worker response is memory-bound; if a snapshot exceeds ~20 MB, serve per-table pages via `?table=<name>` and have the script concatenate them. Not expected at this household's size, so it is designed but not built until measured.

**Trigger.** `scripts/backup.ts` (Bun): calls the endpoint, writes `backups/householder-<YYYY-MM-DD>.json`, prunes to the newest 7, appends a line to `backups/backup.log`, exits non-zero on any failure. `backups/` is gitignored and holds household data, so it must never be committed.

- **Schedule:** a Windows Task Scheduler daily task at 03:00 local, running the script with `BACKUP_TOKEN` from the user environment (never in the repo). A cron entry is the equivalent on any other host.
- **Fallback when the machine is off:** an external cron service (for example cron-job.org) calling the same endpoint daily with the bearer header. The endpoint's own write-through still lands a snapshot in R2; only the local copy is missed. Missed days are recorded as gaps, not silently ignored.

**Why this is not a backup on its own:** the R2 snapshot lives in the same Cloudflare account as D1. It protects against bad writes, a corrupted table or a mistaken deletion; it does not protect against account loss. The local 7-day copy is the off-account copy, and it is the copy the restore drill must use.

### 13.5 Restore drill

`scripts/restore-drill.ts`, run manually and recorded:

1. Pick the newest file in `backups/` (not the R2 copy).
2. Create a scratch `bun:sqlite` database, apply the schema with the existing `ensureSchema` logic against a compatibility shim, then insert rows in foreign-key order inside one transaction.
3. Compare per-table row counts against `meta.counts`; any difference is reported per table with the reason.
4. Fetch one receipt object through `GET /api/backup/object` and compare its byte length with the snapshot's `r2` inventory entry.
5. Record date, backup file, per-table counts, differences and the object result in `docs/lifecycle.md` §3 and the session log.

The drill must never point at a live D1 database or a deployed environment (D11).

### 13.6 Latency measurement (NFR-003)

`scripts/measure.ts`, run per version against one environment:

- Targets: `/`, `/api/health`, `/styles.css`. No authenticated endpoint is used, so the result does not depend on a session.
- Method: 5 warm-up requests, then 50 sequential requests per target; report p50, p95, max and error count. Sequential on purpose — concurrency measures the platform's queueing, not the app.
- Cold start: a single request after at least 10 minutes with no traffic, reported separately from the warm numbers.
- Output: a table on stdout plus JSON in the session log, so numbers are comparable between versions.
- Verdict rule: warm p95 < 500 ms for `/api/health` and < 2 s for `/`; otherwise the measured floor is recorded as an accepted deviation with the platform cause. Optimizing without this baseline does not count.
- **Baseline (2026-12-05, production, 50 samples):** cold start 8 990 ms; `/` p95 50.4 ms; `/api/health` p95 290.7 ms; `/styles.css` p95 30.6 ms. Recorded in `docs/lifecycle.md` §3 with the caveat that `/api/health` is a `SELECT 1` probe, not an authenticated query.

Autocannon/k6 are rejected: a new dependency for three unauthenticated GETs is not justified.

### 13.7 Secrets and security

- `BACKUP_TOKEN` is set per environment through Sites → Secrets (preview and production are separate) and exists only in the Worker runtime and the owner's task definition. It is never written to the repo, `.env`, logs, or a snapshot.
- A snapshot contains household data: it lives in the private R2 bucket under `backups/`, and locally only in the gitignored `backups/` directory. No snapshot, count table or log line is committed.
- Rotation: set a new secret, then update the scheduled task's argument; old snapshots stay readable with the old token only until the secret is replaced.
- The endpoint is a GET, so the existing same-origin write guard does not apply; the bearer token is the whole authorization, which is why it fails closed when unset.

### 13.8 Limits and accepted design gaps

| Limit | Consequence | Handling |
|---|---|---|
| Sites manifest has no cron support | No in-Worker daily job | OS scheduler + external-cron fallback (§13.4) |
| Repository has no remote | No CI-scheduled job | Same as above |
| No Cloudflare API token in this project | No `wrangler d1 export` automation | In-Worker snapshot endpoint |
| 5-minute check floor (free) | Up to ~10–15 min to detection | Accepted; inside the 99.5% tolerance (§13.2) |
| No SSL monitoring on free | Certificate failures are noticed only as a down site | Accepted gap; Cloudflare-managed renewal mitigates |
| Snapshot shares the Cloudflare account | Account loss would take both | Local off-account copy retained 7 days |
| No exception tracking | Errors that keep the site up are invisible to the monitor | Out of V4: `/api/health` covers availability, not correctness; revisit in V5 |

### 13.9 Out of scope for V4 design

Product features and endpoints; email/push notification delivery for product events (Resend stays as-is); dashboards or on-call rotation; multi-region checks; backup of the Worker code or secrets (both are reproducible from the repo and the owner's store).

---

## 14. V5 design — email, maintenance, and notification preferences (in progress, 2026-12-05)

**Scope:** FR-050–FR-052 (maintenance log), FR-071 (email notifications, opt-in), and the reliability items carried from V4 (NFR-003 cold start, NFR-004 SSL-expiry, NFR-008 missed-backup retry, NVDA record). This section starts the Design phase for V5: provider research, data model, and competitive benchmarking. It adds no code. Implementation decisions that are still open are listed as such rather than resolved.

### 14.1 Email provider research (FR-071)

**Research method.** `gravity_index` search for "transactional email API with a free tier for a Cloudflare Workers app, single sender, opt-in notifications" (search id `b9692801-67df-4057-9070-399a97fd42f6`). A second search for a direct single-provider sender (`941fc73f-0ed9-40c7-a0a2-238bc9c7c262`) returned the same result.

**What the index returned.** Both searches recommended **Knock** (`knock.app`) — free Developer plan, 10 000 messages/month, HTTP REST API, built-in preference management and unsubscribe handling. Knock is a notification *orchestration* layer, not a sender: email is delivered through a connected provider (SendGrid, Postmark or Twilio) that the owner must also create and configure inside Knock.

#### Challenge to the Knock-over-direct-sender decision

The original §14.1 picked Knock. Challenging it on the project's own lean principles (AGENTS.md §2) and on the V4 lesson that an un-drilled dependency is not evidence:

1. **Two accounts, two failure surfaces.** Knock needs a connected sender, so V5 carries Knock *and* SendGrid/Postmark/Twilio — two sign-ups, two credential sets, two dashboards, and a failure mode where either side can be the cause of a missed email. For a single household that will never approach 10 000 messages/month, that is operational weight with no proportional benefit.
2. **The "hard part" is smaller than it looks.** FR-071 needs opt-in per notification type and a working unsubscribe. That is one boolean column per `(user, type)` (already modelled in `NotificationPreference`, §14.2) plus one signed-token unsubscribe endpoint. That is a day of work, not a project, and it is the kind of logic that is safer to own (and test in the parity suite) than to outsource to a vendor workflow.
3. **Vendor workflow lock-in.** Knock's value is its hosted preference centre and workflow editor. Using them means notification copy and routing live in a dashboard outside the repo, which breaks the project's "docs and code agree" discipline and makes the behaviour un-testable in `bun test`.
4. **Unverified dependency.** Per V4, a configured provider is not evidence until its path is drilled. Knock + a connected sender is two paths to drill; a single direct sender is one.

**Counter-argument considered (why Knock could still be right):** unsubscribe compliance (CAN-SPAM) and preference granularity are easy to get wrong, and Knock provides them out of the box. This is real, but it is outweighed here because (a) the volume and type count are tiny (~8 types, one household), (b) the logic is fully unit-testable in-house, and (c) the index did not surface any direct sender, so the comparison was never like-for-like — Knock won by default, not on merit.

**Settled decision (D-V5-1, revised).** Use a **single direct transactional email sender** (one account, one credential set, one send path), with preference management and unsubscribe handled in application code against `NotificationPreference` and a signed-token unsubscribe endpoint. Knock is retained as the fallback if in-house preference/unsubscribe work proves larger than estimated during Development; in that case the owner must create the Knock account plus a connected sender, and that path is recorded as a deviation.

- **Specific provider: Resend (selected).** A targeted `gravity_index` search (`d8a5e32b-d212-4724-8a4c-612f4f6366c8`) again returned only Knock (sponsored, connected-provider orchestrator), so the catalog was browsed directly (`browse` Email, `q=resend`) and full details fetched via `get_service` (slug `resend`). Resend fits the settled decision: single account, single credential (`RESEND_API_KEY`), simple authenticated HTTP send endpoint (`POST https://api.resend.com/emails`), free tier, Workers-compatible (fetch-based). Env vars: `RESEND_API_KEY` (and optional `RESEND_FROM`). The codebase already calls Resend for invite emails (`sendInviteEmail`), so no new dependency. Knock remains the fallback.
- **Env var to provision (preview + production, separate):** a single `EMAIL_API_KEY` (plus, if the chosen provider requires it, a verified sender address/domain config). No `KNOCK_*` variables. Credential goes through `sites_set_secret` after the first deploy; never in the repo.
- **In-app obligations this decision creates (now V5 Musts, not nice-to-haves):** opt-in per type in the HouseHolder UI, a signed-token unsubscribe link in every email that works without login, and a documented sender-verification step. These are added to §8/§10 traceability.

**Open items for Design→Development:**
- Run the `gravity_index` search for a direct sender at the start of Development and record the chosen slug + search id.
- Decide the unsubscribe token scheme (HMAC over `user_id + type + expiry` with a secret in the Workers runtime) and its expiry (suggest 90 days, renewable on each send).
- Confirm the owner is willing to verify a sender domain (DKIM/SPF) on the chosen provider.

### 14.2 Maintenance and notification-preference data model

New tables, added through the existing `ensureSchema` `CREATE TABLE IF NOT EXISTS` mechanism (D1 on Workers, `bun:sqlite` locally), so no migration tooling is required and the parity suite keeps exercising both runtimes. All tables are household-scoped except `notification_preferences`, which is user-scoped.

**MaintenanceEntry** (FR-050, FR-051)
- `id INTEGER PRIMARY KEY AUTOINCREMENT`
- `household_id TEXT NOT NULL` (FK → household, indexed)
- `item TEXT NOT NULL` — free-text item name (e.g. "AC filter", "smoke detector battery")
- `performed_at TEXT NOT NULL` — ISO date the service was done
- `cost_cents INTEGER` nullable — amount in the household currency
- `notes TEXT` nullable
- `next_due_at TEXT` nullable — ISO date; drives FR-051 reminders
- `provider_id INTEGER` nullable (FK → ServiceProvider)
- `created_by TEXT NOT NULL` (auth `sub`)
- `created_at TEXT NOT NULL`, `updated_at TEXT NOT NULL`
- Index `(household_id, performed_at DESC)` for the list view; index `(household_id, next_due_at)` for due checks.

**ServiceProvider** (FR-052, Should — cuttable)
- `id INTEGER PRIMARY KEY AUTOINCREMENT`
- `household_id TEXT NOT NULL`
- `name TEXT NOT NULL`, `contact TEXT` nullable (phone/email), `notes TEXT` nullable
- `created_by`, `created_at`, `updated_at`
- Unique `(household_id, name)` (case-insensitive) to avoid duplicate providers.

**MaintenanceAttachment** (FR-050, reusing the R2 path)
- Mirrors `Receipt`: `id`, `household_id`, `entry_id` (FK → MaintenanceEntry), `r2_key`, `filename`, `content_type`, `size_bytes`, `uploaded_by`, `created_at`.
- R2 key prefix `maintenance/` (distinct from `receipts/`) so the backup endpoint's `list()` can enumerate them and the object-retrieval guard can allow both prefixes. The `GET /api/backup/object` prefix allow-list must be extended from `receipts/` to `receipts/` + `maintenance/`.
- Deletion of an entry cascades to its attachments (hard delete of rows + R2 objects) within the same handler, consistent with expense/receipt handling.

**NotificationPreference** (FR-071)
- `user_id TEXT NOT NULL`, `type TEXT NOT NULL`, `channel TEXT NOT NULL` (initially only `email`), `enabled INTEGER NOT NULL DEFAULT 0`, `updated_at TEXT NOT NULL`
- PK `(user_id, type, channel)`.
- In-app (FR-070) is always on and is not represented here; this table governs out-of-band channels only.
- Notification types subject to opt-in (exactly the types the send path emits): `task.assigned`, `expense.split`, `inventory.low_stock`, `reminder.due`, `bill.reminder`, `maintenance.due`, `invite.accepted`. New types added later default to opt-in off (safe default).

**AuditLog** already exists and records membership/role/permission/settings changes; maintenance create/edit/delete and preference changes are audited through it (action strings `maintenance.create`, `maintenance.update`, `maintenance.delete`, `notificationpref.update`).

**Household isolation.** Every maintenance query is scoped by `household_id` plus a membership check on the signed-in `sub`; the client never supplies a user id for authorization, consistent with §8. Attachments are additionally scoped by `entry_id` belonging to the same household.

**Open items:**
- Whether `MaintenanceEntry.item` stays free text or becomes a FK to an `Asset`/`MaintenanceItem` catalogue. Free text matches FR-050 ("item, date, cost, notes, attachments") and Loopkeep's "track anything, your way" pattern; a catalogue adds value but is out of V5 scope. Decision deferred to Development; default is free text.
- Whether `next_due_at` on an entry is enough or whether a separate recurring schedule is needed. Default: `next_due_at` only; recurrence is created by advancing an entry (mirroring bills/events advance), which keeps the model small.

### 14.3 Competitive benchmarking

Sources: web search (2026-12-05) across family-organizer and home-maintenance round-ups. Comparable products and what HouseHolder can learn:

| Product | Strength | Weakness / gap | Lesson for V5 |
|---|---|---|---|
| **Cozi** (family organizer) | Shared color-coded calendar, grocery lists, agenda emails, ICS-style calendar sync; free tier | No maintenance log, no appliance awareness, no structured service history; "blunt instrument" for upkeep | Reminders by email are table stakes and expected; HouseHolder's maintenance log is a genuine gap Cozi doesn't fill. ICS export (FR-043, deferred) is Cozi's strong suit — keep deferred until calendar work lands |
| **OurHome** | Chores + points/rewards, family calendar, shopping list | Notifications capped on free tier (up to 5 per task paid); no maintenance | Gamification (FR-014) is a separate, later decision; notification caps are a UX risk — HouseHolder's opt-in is per type, not capped |
| **Loopkeep** | Maintenance reminders + service log, "who did what", per-item cadence (days or miles), household sharing | Standalone app; no budget/inventory/calendar context | Validates the FR-050 log shape (item, date, cost, who) and the "Needs attention / Coming up" grouping; HouseHolder's advantage is keeping this next to tasks and budget |
| **HomeZada** | Climate-aware maintenance schedules, home inventory, budgeting, insurance docs | Heavy, power-user oriented, paid premium | Climate-aware scheduling is out of V5 scope; keep cadence manual (user-set `next_due_at`) |
| **OneHaus** | Maintenance as shared tasks with natural-language entry; recurring tasks rotate assignees | Newer, subscription | Treating maintenance as tasks is a plausible alternative to a dedicated log, but HouseHolder's dedicated log (FR-050) preserves cost and provider history that tasks don't carry |
| **Homer / HomeBinder** | Appliance manuals, receipts, service-provider contacts, recall alerts | Manual entry, partner-gated (HomeBinder) | Service-provider contact book (FR-052) is validated by these; keep it as a Should, cuttable |
| **DwellPulse / Dwellin** | Free tier, AI assistant, full home record | Subscription upsell | Not a direct competitor; confirms a free tier is expected in this space |

**Positioning conclusion.** No mainstream family organizer (Cozi, OurHome) combines maintenance logging with budget, inventory and calendar in one household-scoped app with email reminders. The maintenance-only apps (Loopkeep, HomeZada) do the upkeep well but lack the household context. HouseHolder's V5 increment occupies the intersection: a maintenance log with cost and provider history, surfaced as reminders (in-app + opt-in email), next to the tasks and money the household already tracks. The differentiator is integration, not feature depth — so V5 should prefer a small, well-integrated log over a deep appliance catalogue.

### 14.4 Open design decisions (V5)

1. **Direct sender vs. Knock** — settled in favour of a single direct sender (§14.1, D-V5-1 revised). Knock retained as fallback only. Remaining: which direct provider, chosen via `gravity_index` at the start of Development.
2. **Hosted preference centre vs. in-app opt-in UI** — hosted is faster to ship and keeps unsubscribe compliant by default; in-app keeps the user inside the product. Decision deferred to Development; default to in-app for consistency with the V3 UI, with Knock's hosted page as the fallback.
3. **`MaintenanceEntry.item` free text vs. catalogue** — default free text (§14.2 open item).
4. **Recurrence model** — `next_due_at` only; advance-by-copy (mirroring bills/events) rather than a scheduler. Consistent with the Workers no-cron constraint (§13.8).
5. **Attachment prefix** — `maintenance/` added to the `GET /api/backup/object` allow-list alongside `receipts/`. Backup snapshot enumeration must list both prefixes.

### 14.5 API contract (maintenance and email preferences)

Base `/api`, JSON in/out, auth required, household context in path, writes require same-origin `Origin` (existing rules, §5/§8).

**Maintenance entries (FR-050)**
- `GET /api/households/:hid/maintenance` — list; filters `item` (substring), `from`, `to` (ISO dates), `due` (`overdue` = `next_due_at <= today`). Returns entries with `provider_name` and `attachment_count`, newest `performed_at` first; `Needs attention` and `Coming up` grouping is computed client-side from `next_due_at`.
- `POST /api/households/:hid/maintenance` — body `{item, performed_at, cost_cents?, notes?, next_due_at?, provider_id?}`. Validates item + performed_at required; cost_cents ≥ 0; provider belongs to the household. Returns `201 {entry}`. Audited (`maintenance.create`).
- `PATCH /api/households/:hid/maintenance/:id` — partial update of any field above. Audited (`maintenance.update`).
- `DELETE /api/households/:hid/maintenance/:id` — hard delete; cascades to `MaintenanceAttachment` rows and their R2 objects. Audited (`maintenance.delete`).
- `GET /api/households/:hid/maintenance/:id/attachments` — list.
- `POST /api/households/:hid/maintenance/:id/attachments` — multipart upload; reuses the receipt upload path with R2 prefix `maintenance/`; creates a `MaintenanceAttachment` row. Max size and content-type allow-list identical to receipts.
- `DELETE /api/households/:hid/maintenance/:id/attachments/:aid` — owner or uploader.

**Service providers (FR-052, Should)**
- `GET /api/households/:hid/maintenance/providers` — list.
- `POST /api/households/:hid/maintenance/providers` — body `{name, contact?, notes?}`; unique per household (case-insensitive).
- `PATCH /api/households/:hid/maintenance/providers/:id` — partial update.
- `DELETE /api/households/:hid/maintenance/providers/:id` — blocked if any entry references it (409 `provider_in_use`); otherwise hard delete.

**Notification preferences (FR-071)**
- `GET /api/notification-preferences` — caller's preferences across all types, with defaults (all opted out) filled in for any type without a row.
- `PATCH /api/notification-preferences` — body `{type, channel, enabled}`. Validates type is known and channel is `email`. Audited (`notificationpref.update`).
- `GET /api/notifications/unsubscribe?token=...` — no auth; validates the HMAC token, sets `enabled = 0` for that `(user, type, email)`, returns a small confirmation page (HTML). Idempotent: an already-opted-out preference stays opted out.

**Send path (internal only).** No public endpoint triggers an email. Existing flows (task assignment, expense split, low stock, reminder due, bill reminder, maintenance due, invite acceptance) call a single server-side `sendNotification(user, type, payload)` that (1) checks `NotificationPreference` for `(user, type, email)` and returns early if opted out, (2) renders subject/body from a template, (3) calls the chosen provider's send endpoint, (4) records an in-app notification (FR-070) regardless of email opt-in, (5) never throws to the caller — failures are logged without PII and surfaced only as a metric. Maintenance due is detected request-time (like reminders): when a member loads the app, entries with `next_due_at <= today` without a `maintenance.due` notification for that occurrence raise an in-app notification and, if opted in, an email; deduped by an existing notification row referencing the entry id and due date.

### 14.6 UX flows

- **Maintenance list.** Single section `Maintenance` in the existing section nav. Two groups at top: `Needs attention` (next_due_at ≤ today, ascending) and `Coming up` (future, ascending), then `History` (performed_at desc, paginated). Each row: item, performed_at, cost (household currency), provider, attachment count, next_due_at. Empty state announced via `role="status"` (V3 pattern).
- **Add entry.** Inline form (V3 component styling): item (required), performed_at (date, required, default today), cost (optional), notes (optional, textarea), provider (select + "add provider" quick action), next_due_at (optional date), attachments (multi-file, optional, reusing the receipt uploader). Submit → optimistic append → server confirm; validation errors inline with focus move (V3 pattern).
- **Edit/delete.** Inline edit on the row (reuse task edit pattern); delete with confirm; attachment delete per item.
- **Provider management.** Small modal/panel listing providers with add/edit/delete and a linked-entry count; delete blocked with a message if in use.
- **Notification preferences.** New `Notifications` subsection in the existing Settings panel: one toggle per opt-in type (task assignments, expense splits, low stock, reminders, bill reminders, maintenance due, invite acceptances) for email, default off, with a one-line description each. Saved on change (PATCH). A link to the unsubscribe confirmation is not needed in-app (the email carries it).
- **Email.** Plain text + minimal HTML, subject `[HouseHolder] <short summary>`, body: one sentence, a link to the relevant section of the app, and a signed unsubscribe link. No household content beyond what the subject needs.
- **Unsubscribe confirmation page.** Standalone HTML page (served by the Worker, no auth) showing "You've been unsubscribed from <type> emails for <app>" with a link back to settings. Works even if the user is signed out.

### 14.7 Security and threat model

- **Auth & isolation.** All maintenance and preference endpoints require auth + active membership; every query scoped by `household_id`; writes require same-origin `Origin` (existing, §8). Foreign-origin writes return 403. Attachments additionally scoped by `entry_id` belonging to the same household.
- **Attachment upload.** Reuse receipt validation: content-type allow-list, size cap, R2 key generated server-side with prefix `maintenance/` (never trust a client-supplied key); metadata in D1. Delete cascades rows + objects.
- **Email send path is internal only.** No public endpoint triggers a send; triggers are server-side calls from existing flows. All sends go through one function that checks opt-in first.
- **Unsubscribe token.** HMAC-signed over `(user_id, type, expiry)` with a secret held in the Workers runtime (env), compared in constant time. Validated server-side; on success sets `enabled = 0`. Idempotent (re-running is safe). Expiry 90 days; an expired/invalid token renders "link expired — manage preferences in the app" rather than an error. Secret rotation invalidates outstanding tokens (acceptable).
- **PII.** Recipient addresses come from auth (`user.email`) and are held only in memory during a send; never written to D1 or logs. `NotificationPreference` stores no email column. Logs record type and outcome, never address or household content.
- **Provider credentials.** `EMAIL_API_KEY` (and any sender-domain config) live in the Sites secret store only; never in the repo, `.env`, logs, or snapshots.
- **Injection.** Subject and body are built from structured fields via the provider's JSON API, never by string-concatenating into SMTP headers.
- **IDOR.** Maintenance entries and attachments are looked up by id only after a household-membership check and a `household_id` match; no client-supplied household id is trusted.
- **Threat: unsubscribe token forgery.** Mitigated by HMAC + constant-time compare + expiry.
- **Threat: email flooding / abuse.** Mitigated by opt-in default off, server-side triggers only, and per-user/per-type dedup for reminders. No client-triggered send exists.
- **Threat: attachment path traversal.** Mitigated by server-generated keys and prefix validation on retrieval.

### 14.8 Test strategy

- **Handler tests** (Bun, in-memory SQLite): maintenance CRUD; household isolation (member of household A cannot read/write B's entries); foreign-origin 403 on writes; validation errors; cascade delete of entries + attachments; provider CRUD and `provider_in_use` block; opt-in persistence and defaults; unsubscribe token validation (valid, expired, tampered, replay/idempotent).
- **Parity tests** (Bun vs. Worker): `ensureSchema` creates the new tables on both runtimes; list/create and attachment upload produce identical results; backup snapshot includes the new tables.
- **Email send tests** (mock the provider's `fetch`): send occurs only when opted in; no send when opted out; in-app notification always created; correct recipient/type; unsubscribe link present and valid; failures are swallowed (no throw to caller) and logged without PII.
- **Backup/restore:** `scripts/restore-drill.ts` extended to include `maintenance_entries`, `service_providers`, `maintenance_attachments`, `notification_preferences` in the count comparison; an old snapshot without them restores with zero rows (tolerated).
- **UI smoke** (structural, `src/server/ui.test.ts` pattern): new section renders; empty/error states announced; toggle persistence; attachment uploader present.
- **Manual:** a real inbox delivery check in preview (send to the owner's address) and an unsubscribe click-through; recorded in Testing evidence.

### 14.9 Migration and rollback

- **Additive only.** New tables via `ensureSchema` (`CREATE TABLE IF NOT EXISTS`); no data migration, no column changes to existing tables. Rollback = revert code; orphaned tables are harmless.
- **Attachments.** New R2 prefix `maintenance/`; `GET /api/backup/object` allow-list extended to `receipts/` + `maintenance/`. Older snapshots that predate maintenance restore with zero rows for the new tables (restore inserts 0).
- **Provider credential.** `EMAIL_API_KEY` is provisioned only at deploy time via `sites_set_secret`. If unset, the send path fails closed (no email, in-app still works) — a natural kill switch and a safe rollback (remove the secret → in-app only).
- **Feature gating.** Maintenance is additive (new section, no change to existing flows). Email is gated by opt-in default off, so even a buggy send path cannot email anyone until a user opts in.
- **No rollback of user data** is required; all changes are append-only.

### 14.4 Open design decisions (V5) — updated

1. **Direct sender vs. Knock** — settled in favour of a single direct sender (§14.1, D-V5-1 revised). Knock retained as fallback. **Provider selected: Resend** (via `gravity_index` browse/get_service; search returned only Knock).
2. **Hosted preference centre vs. in-app opt-in UI** — default to in-app (§14.6), Knock's hosted page as fallback.
3. **`MaintenanceEntry.item` free text vs. catalogue** — default free text (§14.2).
4. **Recurrence model** — `next_due_at` only; advance-by-copy, no scheduler (§14.2, consistent with §13.8).
5. **Attachment prefix** — `maintenance/` added to the backup object allow-list (§14.2, §14.9).
6. **Unsubscribe token scheme** — HMAC over `(user_id, type, expiry)` with a 90-day expiry, renewable on each send (§14.7).
7. **Maintenance due detection** — request-time, deduped via notification rows (§14.5).

### 14.10 Out of scope for V5 design (unchanged)

Framework migration; native/PWA apps; offline-first sync; multi-currency; i18n (NFR-010); ICS export (FR-043); push notifications (FR-072); gamification (FR-014); task comments/attachments (FR-015); barcode (FR-033); price history (FR-034); doc tag/search/link (FR-061/062); climate-aware scheduling; appliance catalogue; contractor marketplace. Marketing, onboarding, billing remain out.
