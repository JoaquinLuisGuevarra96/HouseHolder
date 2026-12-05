<!-- Mirror of Freebuff doc artifact "HouseHolder — Requirements Analysis (v2.0)" (rev 1, synced 2026-12-02). -->
<!-- The artifact is the editable source of truth; this file is a version-controlled mirror. -->
<!-- Artifact link: /#artifact=01a237dc-23a6-74a4-ac1d-7d61ee256b46 -->

# HouseHolder — Requirements Analysis (v2.0)
<!-- doc-lint: owns none — V2 adds no new IDs and restates the V1 IDs it carries forward -->

**Status:** **V2 closed (V2.0, 2026-12-05).** Evaluation: §9.
**Source:** `docs/requirements.md` (v0.1, rev 6; V1 evaluation §9); `docs/design.md` (v0.2); `docs/traceability.md` (rev 5); `docs/lifecycle.md` (agile lifecycle); user scope decisions recorded in §5.1 (this doc).
**Owner:** Joaquin (project lead). **Date:** 2026-12-02. **Finalized:** 2026-12-05.

---

## 0. Predecessor gate (V1 → V2)

**Predecessor:** V1.0, verdict "Complete with accepted deviations" (`docs/requirements.md` §9).

| V1 evaluation finding | Handling in V2 |
|---|---|
| Deferred modules (budget, inventory, calendar, receipts, notifications) | Became V2 in-scope requirements (§1.2) |
| FR-005 multi-household switching confirmed | Carried forward, unchanged |
| Timezone/date correctness risk | Acceptance criteria added to FR-023, FR-041 and FR-042 |
| NFR-003 performance deviation | Carried as an accepted deviation and re-measured in §9 |
| NFR-010 i18n deferred | Kept Won't |
| Consumer-grade UI gap | Not V2 scope → deferred to V3 (§9.4) |

**Gate note:** V2 requirements were drafted on 2026-12-02, before V1's Evaluation record existed (written 2026-12-05); the gate above is recorded retroactively from V1's closeout evidence. The same retroactive record was made for V2→V3 (`docs/requirements-v3.md` §0); gates are explicit from here on.

---

## 1. Purpose & scope

### 1.1 Purpose
HouseHolder is a general household management application: a shared, multi-user space where the members of a household coordinate everyday life — tasks, money, inventory, calendar, maintenance, and documents — in one place instead of scattered apps. V1 shipped Tasks + households/members. **V2 completes the original vision** by adding budget & expenses, inventory & shopping, shared calendar & reminders, receipts linked to expenses, and an in-app notification center, while retaining the v1 foundation.

### 1.2 In scope (V2)
- Household membership, roles, and invites (foundational; shipped in v1, carried forward).
- Tasks & chores (shipped in v1, carried forward): FR-010, FR-011, FR-012, FR-013.
- Budget & expenses: FR-020, FR-021, FR-022, FR-023, FR-024, FR-025, FR-026.
- Inventory & shopping: FR-030, FR-031, FR-032.
- Shared calendar & reminders: FR-040, FR-041, FR-042.
- Documents & receipts: FR-060 (receipts linked to expenses only).
- In-app notifications: FR-070.

### 1.2.1 Deferred beyond V2 (V2.1 or later)
- Home maintenance log & reminders (FR-050, FR-051, FR-052).
- Email notifications (FR-071) and push notifications (FR-072).
- Document tag/search (FR-061) and document-to-expense/maintenance linking (FR-062).
- Barcode scan (FR-033), item price history (FR-034).
- ICS export/sync (FR-043).
- Task gamification (FR-014) — cut (see §5.1 decision 9).
- Task comments/attachments (FR-015).

### 1.3 Out of scope (V2)
- Native mobile apps (responsive web only).
- Cross-household sharing or federation.
- Accounting-grade bookkeeping / tax filing.
- Smart-home / IoT integration.
- Marketplace, service-provider booking, or payments between users.
- Offline-first sync (basic graceful degradation only).
- Multi-currency (single currency per household).
- Service-provider persona (dropped; see §5.1 decision 10).

---

## 2. Stakeholders & personas

| Persona | Role | Key needs |
|---|---|---|
| Owner | Creates household, manages members & settings | Full control, data export, billing none |
| Member | Adult household member | View/edit shared data, own tasks, expenses |
| Guest/child | Limited access | View assigned tasks, limited edits |
| *(Service provider persona dropped in V2 — no service-provider booking in scope.)* | | |

---

## 3. Functional requirements

Priority uses MoSCoW: **M** Must, **S** Should, **C** Could, **W** Won't (this release).

### 3.1 Household & members (carried from v1; shipped)
- **FR-001** Create a household with name, timezone, and currency. (M) — AC: owner can create in < 3 steps; defaults suggested.
- **FR-002** Invite members via email/link with role assignment. (M) — AC: invite expires; role enforced on accept.
- **FR-003** Roles: Owner, Member, Guest with distinct permissions. (M) — AC: permission matrix documented and enforced server-side.
- **FR-004** Remove / deactivate a member; data retained but access revoked. (M)
- **FR-005** Switch between multiple households per user account. (S) — AC: context switch < 1s; no data leakage.
- **FR-006** Household settings: name, currency, timezone, week start. (M)

### 3.2 Tasks & chores (carried from v1; shipped)
- **FR-010** Create task with title, description, assignee(s), due date, priority. (M)
- **FR-011** Recurring tasks (daily/weekly/monthly/custom). (M)
- **FR-012** Mark complete; track who/when. (M)
- **FR-013** Task list filters (by assignee, status, due). (S)
- **FR-014** Points/rewards gamification for chores. (W) — cut in V2 (see §5.1 decision 9).
- **FR-015** Task comments/attachments. (W) — deferred to V2.1.

### 3.3 Budget & expenses
- **FR-020** Record expense with amount, category, date, payer, split method. (M) — AC: amount > 0; date valid ISO; payer must be an active member; returns 201 with expense.
- **FR-021** Categories: default set + custom. (M) — AC: default categories seeded per household; custom category unique per household (case-insensitive).
- **FR-022** Split methods: equal, by percentage, by amount, by shares. (M) — AC: splits sum to total within 1 cent; percentages sum to 100.
- **FR-023** Recurring bills with reminders. (S) — AC: a bill with `remind_at` becomes due at the start of that date in the household timezone (or at the stored instant when `remind_at` carries a UTC offset) and appears in the in-app reminder list, creating one in-app notification per user who checks; the next instance is generated when a member advances the bill (`POST .../expenses/:id/advance`).
- **FR-024** Monthly summary & category breakdown. (M) — AC: totals by category for a given month; excludes voided expenses.
- **FR-025** Settle balances between members (record, not pay). (M) — AC: records a settlement entry; updates net balances; no money movement.
- **FR-026** Budget goals/limits per category. (C) — AC: alert when spending exceeds limit (in-app).

### 3.4 Inventory & shopping
- **FR-030** Add pantry item (name, quantity, unit, location, expiry). (M) — AC: quantity ≥ 0; expiry optional ISO date.
- **FR-031** Low-stock and expiry alerts. (S) — AC: in-app alert when quantity ≤ threshold or expiry within N days.
- **FR-032** Shopping list with add/check-off and "add from pantry low-stock". (M) — AC: check-off marks purchased; can push low-stock items to list.
- **FR-033** Barcode scan to add item. (W) — deferred (needs mobile camera/PWA).
- **FR-034** Item history / price tracking. (W) — deferred to V2.1.

### 3.5 Shared calendar & reminders
- **FR-040** Shared household calendar with events. (M) — AC: event has title, start, end, all-day flag; visible to all active members.
- **FR-041** Reminders (in-app; email/push optional). (S) — AC: in-app reminder at configured time; email/push out of scope V2.
- **FR-042** Recurring events. (S) — AC: daily/weekly/monthly recurrence; next instance generated.
- **FR-043** Export/sync to external calendars (ICS). (W) — deferred to V2.1.

### 3.6 Documents & receipts
- **FR-060** Upload/store receipts linked to expenses. (S) — AC: receipt (image/PDF) stored in R2; linked to expense; downloadable by household members.
- **FR-061** Tag & search documents. (W) — deferred to V2.1.
- **FR-062** Link document to expense/maintenance item. (W) — deferred to V2.1 (receipts linked to expenses only in V2).

### 3.7 Notifications
- **FR-070** In-app notification center. (C) — AC: list of notifications per user; mark read; badge count. Covers task assignments, expense splits, low-stock, reminders, invites.
- **FR-071** Email notifications (opt-in). (W) — deferred to V2.1.
- **FR-072** Push notifications. (W) — deferred to V2.1 (needs PWA/push infra).

---

## 4. Non-functional requirements

- **NFR-001** Security: auth required for all private data; household isolation enforced server-side. (M)
- **NFR-002** Privacy: no cross-household data exposure; PII minimized in logs. (M)
- **NFR-003** Performance: core pages load < 2s; API p95 < 500ms. (S)
- **NFR-004** Availability: 99.5% monthly (hosting-dependent). (S)
- **NFR-005** Accessibility: WCAG 2.1 AA. (M)
- **NFR-006** Usability: mobile-first responsive. (M)
- **NFR-007** Data export: user can export household data (JSON/CSV) on demand. (M) — extend to expenses/inventory/calendar.
- **NFR-008** Backup/restore: daily automated backups. (S)
- **NFR-009** Auditability: log membership/role/permission changes; extend to expense edits. (S)
- **NFR-010** i18n readiness: English only in V2; externalization deferred. (W)

---

## 5. Constraints & assumptions

- Hosting target: Freebuff Sites (Cloudflare Workers + D1/R2 + @freebuff/auth) — hosting-agnostic in requirements.
- No native apps; responsive web only.
- Single currency per household.
- English only.
- Online only (no offline-first sync).
- Monetization: free.
- Multi-household switching per user: yes.
- Compliance: none identified; standard privacy practices.

### 5.1 Decisions log (V2)

| # | Question | Decision |
|---|---|---|
| 1 | V2 module scope | Budget, Inventory, Calendar, Documents (receipts), in-app Notifications. Maintenance, email/push, doc vault extras deferred. |
| 2 | Notifications | In-app only (FR-070). Email/push deferred. |
| 3 | Documents | Receipts linked to expenses only (FR-060). Tag/search/link deferred. |
| 4 | Home maintenance | Deferred to V2.1. |
| 5 | Multi-household switching | Yes (carried from v1). |
| 6 | Monetization | Free (carried from v1). |
| 7 | Offline support | No (carried from v1). |
| 8 | Languages | English only; i18n externalization deferred (NFR-010 → W). |
| 9 | Gamification (FR-014) | Cut from V2 (Won't). Revisit only if user demand. |
| 10 | Service-provider persona | Dropped from V2 scope (no service-provider booking). |
| 11 | Barcode scan (FR-033) | Deferred (Won't V2; needs mobile camera/PWA). |
| 12 | ICS export (FR-043) | Deferred (Won't V2). |
| 13 | Push (FR-072) | Deferred (needs PWA/push infra). |

---

## 6. Prioritization summary (MoSCoW) — V2

| Module | Must | Should | Could | Won't |
|---|---|---|---|---|
| Household & members | FR-001..004,006 | FR-005 | — | — |
| Tasks & chores | FR-010..012 | FR-013 | — | FR-014, FR-015 |
| Budget & expenses | FR-020..022,024,025 | FR-023 | FR-026 | — |
| Inventory & shopping | FR-030,032 | FR-031 | — | FR-033, FR-034 |
| Calendar & reminders | FR-040 | FR-041,042 | — | FR-043 |
| Maintenance | — | — | — | FR-050,051,052 |
| Documents & receipts | — | FR-060 | — | FR-061, FR-062 |
| Notifications | — | — | FR-070 | FR-071, FR-072 |

---

## 7. Risks & open questions

- Hosting (Workers/D1) constraints: no long-running jobs — affects recurring bills/events reminders and notification delivery; mitigate with request-time checks + in-app polling, and manual advance for the next recurrence instance.
- R2 needed for receipts (FR-060) — new binding; requires `sites_add_storage` (r2) in preview/production.
- Scope creep across 5 new modules; mitigate by shipping Must first, Should/Could as capacity allows.
- Multi-tenant household isolation remains security-critical; extend tests to new modules.
- Remaining unknowns: none for V2 scope (all assumptions resolved in §5.1). Re-open only if scope changes.

---

## 8. Traceability

| Req ID | Source |
|---|---|
| All FR/NFR | `docs/requirements.md` v0.1 (rev 6) + user scope decisions 2026-12-02 (§5.1) |
| V2 module inclusion | User scope decision: "All deferred modules" (2026-12-02 chat) |
| Notifications/Documents/Maintenance decisions | User scope decisions (2026-12-02 chat) |
| Assumption resolutions | User decision: "Yes, decide them" (2026-12-02 chat) |

No issue tracker IDs exist yet. Future commits should reference requirement IDs (e.g., `Refs: FR-020`).

---

## 9. V2 evaluation (2026-12-05)

**Verdict: Complete with accepted deviations.** All V2 Must requirements are implemented and traced; the deviations are the same hosting/i18n items carried from V1.

### 9.1 Exit criteria

| Criterion | Result | Evidence |
|---|---|---|
| Budget & expenses FR-020–026 | Met | handler/parity suites: CRUD, categories, four split methods, monthly summary, balances/settlements, budget limits, bill advance retirement |
| Inventory & shopping FR-030–032 | Met | handler/parity: item validation, low-stock/expiry flags, shopping list, from-low-stock seed |
| Calendar & reminders FR-040–042 | Met | handler/parity: events, range filter, reminder due in the household timezone, advance retirement |
| Receipts FR-060 | Met | handler/worker/parity plus filesystem shim: upload 201, byte download, delete permissions |
| Notifications FR-070 | Met | create on task assignment, expense split (including added participants), low-stock, reminder and invite; unread count, mark read, read-all |
| Carried V1 scope | Met (regression) | household and task suites still green |
| NFR-001/NFR-002 | Met | 401/403, foreign-origin 403 and cross-household isolation in all suites; live two-account smoke on the preview 2026-12-04 (403/404 both directions) |
| NFR-005/NFR-006 | Met (post-hoc) | evidence came from the V3 audits: impeccable 0 findings (3 passes), contrast measured in both themes, 375 px no horizontal overflow, keyboard order verified |
| NFR-007 | Met | export extended to expenses, inventory and calendar (handler test) |
| NFR-009 | Met | audit rows for expense create/update/void and settlement create/delete |
| NFR-003 | **Not met** | warm ≈0.6 s / cold ≈6.7 s vs <500 ms p95; documented D1 floor |
| NFR-004/NFR-008 | **Unverified** | no uptime monitor, no restore drill |
| NFR-010 | **Deferred** | English only |
| Suite | Met | `DB_PATH=:memory: bun test` → 134 pass / 0 fail / 722 expect across 5 files (2026-12-05) |

### 9.2 Accepted deviations

NFR-003, NFR-004, NFR-008 and NFR-010, with the same rationale, owners and target versions as `docs/requirements.md` §9.2. Nothing new was accepted for V2.

### 9.3 Defects found and fixed during V2

| Defect | Fix |
|---|---|
| Advancing a recurring bill/event left the source recurring → duplicate instance and a reminder that kept reappearing | Source is retired; the copy owns the recurrence (`646b1ad`, FR-023/FR-042) |
| Members added to an expense by an edit were never notified | Split-diff notification (FR-070) |
| `/api/households` GET did not ensure the default household → "No household available" on a cold first load | `ensureDefaultHousehold` on GET (`0bc541f`, FR-001) |

### 9.4 Findings handed to V3

- The functional UI met the API but not a consumer-grade standard → V3 scope: design system, theming, responsive layouts, accessibility (NFR-011–014 after renumbering).
- Remaining verification gaps: 375 px visual check of new UI components; real-data screen-reader pass.
- NFR-003 remains an accepted deviation; V3 was constrained to no backend surface (NFR-014).

### 9.5 Process findings

- V2 modules were delivered as topic branches, each reviewed against `perf/v2` — the intended pattern.
- V2 requirements engineering skipped the formal substeps introduced later in `AGENTS.md` §12.1 (no benchmarking, SWOT or empathy-map artifact); V2's §9.4 evaluation findings are the input V3's requirements actually used.
- The V2→V3 transition also ran before a written V2 Evaluation; V3's §0 now records the gate. V3 development commits landed on `release/v2` instead of a V3 branch — branch isolation should resume for the remainder of V3.

---

## Proposals (optional, for later)

- Requirements-traceability matrix update for V2 (extend `docs/traceability.md`). *(done)*
- Design doc update for V2 (new entities: Expense, InventoryItem, ShoppingListItem, CalendarEvent, Notification, Receipt). *(done — `docs/design.md` §3)*
- Walking skeleton for V2: one module end-to-end (Budget recommended first, since receipts depend on it). *(done — Budget first, receipts after)*