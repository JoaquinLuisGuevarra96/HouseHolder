<!-- Mirror of Freebuff doc artifact "HouseHolder — Design (v0.1, v1 scope)" (rev 2, v1-minimal model). -->
<!-- The artifact is the editable source of truth; this file is a version-controlled mirror. -->
<!-- Artifact link: /#artifact=01a231b7-3cfd-71b2-96a4-b9f485c261d2 -->

# HouseHolder — Design (v0.1, v1 scope, v1-minimal model)

**Source:** `docs/requirements.md` (rev 4), `docs/traceability.md` (rev 2). **Phase:** Design (agile step 2). **Scope:** v1 = Tasks, Budget, Inventory, Calendar + household/members. Notifications deferred (see §8).

---

## 1. Architecture overview

- **Pattern:** Single-page web app (responsive) + stateless API on Freebuff Sites (Cloudflare Workers).
- **Stack:** TypeScript; frontend (Vite + React) served as static assets; backend Hono (Workers fetch handler); D1 (SQLite) for relational data; R2 for receipt files; @freebuff/auth for OIDC sign-in.
- **Isolation:** All data scoped by `household_id`; server-side enforcement of membership/role. Auth user id (`sub`) → membership lookup.
- **Realtime:** Not in v1 (polling/SWR). Deferred to v2.
- **Hosting-agnostic note:** API contract stays REST/JSON so a different host works; only bindings (D1/R2/auth) are platform-specific.

## 2. Domain model (entities — v1-minimal: 7)

Core:
- `Household` (id, name, currency, timezone, week_start, created_by, created_at).
- `Membership` (household_id, user_id, role: owner/member/guest, joined_at, active).

Modules:
- `Task` (id, household_id, title, description, assignee_id?, due_at?, priority, recurrence_rule?, remind_at?, status, completed_by?, completed_at, created_by, created_at).
- `Expense` (id, household_id, amount_cents, currency, category (enum), date, payer_id, split_method, splits_json (nullable), receipt_r2_key (nullable), created_by, created_at).
- `InventoryItem` (id, household_id, name, quantity, unit, location, expiry_date?, created_at).
- `ShoppingListItem` (id, household_id, name, quantity?, unit?, checked, added_by, created_at).
- `CalendarEvent` (id, household_id, title, description, start_at, end_at, all_day, remind_at?, created_by, created_at).

`User` is derived from auth (`sub`); not stored. Recurring task instances generated eagerly on create (bounded horizon, e.g. 12) rather than lazily.

Dropped from v1 (deferred): `TaskComment`, `Budget`, `Settlement`, `Category` (table), `Reminder`, `Document`, `Notification`. Receipts are a field on `Expense`; reminders are `remind_at` columns; balances are computed, not stored.

## 3. Data store (D1 schema sketch)

- Tables above as SQLite tables; integer autoincrement primary keys (UUIDs deferred).
- Indexes: `(household_id, ...)` on all module tables; `(user_id)` on membership.
- No soft deletes in v1; hard delete with cascading where safe. Audit (NFR-009) deferred.
- Migrations run via controlled server code on deploy.

## 4. API design (REST, JSON)

Base: `/api`. Auth required except `/api/health`. Household context via path `/api/households/:hid/...`.

- Auth: `GET /api/me` (user + memberships).
- Households: `POST /api/households`, `GET /api/households`, `PATCH /api/households/:hid`, `POST /api/households/:hid/invites`, `POST /api/households/:hid/members/:uid/role`.
- Tasks: `GET/POST /api/households/:hid/tasks`, `PATCH/DELETE .../tasks/:id`, `POST .../tasks/:id/complete`.
- Expenses: `GET/POST .../expenses`, `PATCH/DELETE .../expenses/:id`, `GET .../balances`, `GET/POST .../budgets` (deferred → removed), categories are an enum.
- Inventory: `GET/POST .../inventory`, `PATCH/DELETE .../inventory/:id`, `GET/POST .../shopping-list`, `PATCH .../shopping-list/:id`.
- Calendar: `GET/POST .../events`, `PATCH/DELETE .../events/:id`.

Errors: standard `{error: {code, message}}` with HTTP status. Validation at boundary (zod).

Removed endpoints (deferred): task comments, budgets/goals, settlements, categories CRUD, documents/receipts CRUD (receipt is a field), reminders, notifications.

## 5. Frontend structure (pages)

- `/` landing (if unauth) / redirect to app.
- `/app` shell with household switcher.
- Routes: `/app/tasks`, `/app/budget`, `/app/inventory`, `/app/calendar`, `/app/settings`.
- Shared components: HouseholdSwitcher, MemberAvatar, Modal, EmptyState, Toast.
- State: React Query (server state) + small local state; no global store beyond auth context.
- Mobile-first responsive; bottom nav on small screens.

## 6. Key flows

- Sign-in: @freebuff/auth OIDC → callback → session cookie → `/api/me`.
- Create household → becomes owner → redirect to tasks.
- Invite: owner generates link → invitee accepts → membership created.
- Expense with split: form → validate → create expense with `splits_json` in one transaction → update balances (computed).
- Recurring task: rule stored; bounded instances generated on create.

## 7. Security & privacy (NFR)

- All `/api/*` require valid session; household membership checked per request (not just auth).
- Role enforcement server-side; UI hides but does not gate.
- Household isolation: every query filters by `household_id` AND membership check.
- Receipts: R2 keys namespaced `households/:hid/...`; proxied through Worker in v1 (presigned deferred).
- PII minimized in logs; no secrets in client.

## 8. Open design decisions

1. Recurring instance horizon (default 12) — confirm.
2. Receipt upload: proxied through Worker in v1 (presigned deferred).
3. Notifications: deferred to v2; v1 has no notification center (FR-070 deferred). If a badge is needed, derive from recent activity.
4. Offline: none in v1; graceful error states only.

## 9. Traceability

Each design element maps to FR/NFR IDs in `docs/requirements.md` and test cases in `docs/traceability.md`. Module names above correspond to the (trimmed) module list in the traceability matrix. Deferred items excluded from v1 test plan.