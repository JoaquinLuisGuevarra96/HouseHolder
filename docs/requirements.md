<!-- Mirror of Freebuff doc artifact "HouseHolder — Requirements Analysis (v0.1 draft)" (rev 6, synced 2026-12-02). -->
<!-- The artifact is the editable source of truth; this file is a version-controlled mirror. -->
<!-- Artifact link: /#artifact=01a231ab-e733-7f18-ad88-e2388a4f6eba -->

# HouseHolder — Requirements Analysis (v0.1 draft)

**Status:** Draft for review. Assumptions are tagged `assumed — confirm`.
**Source:** User request "I want to start requirements analysis for HouseHolder (working title)"; `README.md`; `TODO.md` (agile lifecycle, phase 1 = Requirements Analysis).
**Owner:** Joaquin (project lead). **Date:** 2026-12-01.

---

## 1. Purpose & scope

### 1.1 Purpose
HouseHolder is a general household management application: a shared, multi-user space where the members of a household coordinate everyday life — tasks, money, inventory, calendar, maintenance, and documents — in one place instead of scattered apps.

### 1.2 In scope (v1 — locked 2026-12-01; module scope revised 2026-12-02)
- Household membership, roles, and invites (foundational). An auto-provisioned personal household replaces household creation in v1.
- Tasks & chores with assignment, due dates, priority, filtering, and completion tracking. (M)

### 1.2.1 Deferred to later phases
- Budget & expenses: categories, splitting, recurring bills, basic reports (FR-020…026) — deferred to v1.1 (2026-12-02).
- Inventory & shopping: pantry items, expiry, shopping list, low-stock alerts (FR-030…034) — deferred to v1.1 (2026-12-02).
- Shared calendar & reminders (FR-040…043) — deferred to v1.1 (2026-12-02).
- Receipt/document storage linked to expenses (FR-060…062) — follows expenses; deferred.
- Home maintenance log & reminders (Could).
- Email/push notifications (Should/Could).
- Points/rewards gamification (Could, may be cut).
- Barcode scan, ICS export, push (Could).
- In-app notifications (FR-070–072) — deferred to v2.

### 1.3 Out of scope (v1)
- Native mobile apps (responsive web only).
- Cross-household sharing or federation.
- Accounting-grade bookkeeping / tax filing.
- Smart-home / IoT integration.
- Marketplace, service-provider booking, or payments between users.
- Offline-first sync (basic graceful degradation only).

---

## 2. Stakeholders & personas

| Persona | Role | Key needs |
|---|---|---|
| Owner | Creates household, manages members & settings | Full control, billing, data export |
| Member | Adult household member | View/edit shared data, own tasks |
| Guest/child | Limited access | View assigned tasks, limited edits |
| (Optional) Service provider | Read-only or scoped access | View maintenance/docs — **assumed — confirm** |

---

## 3. Functional requirements

Priority uses MoSCoW: **M** Must, **S** Should, **C** Could, **W** Won't (this release).

### 3.1 Household & members

- **FR-001** Create a household with name, timezone, and currency. (M) — AC: owner can create in < 3 steps; defaults suggested.
- **FR-002** Invite members via email/link with role assignment. (M) — AC: invite expires; role enforced on accept.
- **FR-003** Roles: Owner, Member, Guest with distinct permissions. (M) — AC: permission matrix documented and enforced server-side.
- **FR-004** Remove / deactivate a member; data retained but access revoked. (M)
- **FR-005** Switch between multiple households per user account. (S) — AC: context switch < 1s; no data leakage. (confirmed 2026-12-01)
- **FR-006** Household settings: name, currency, timezone, week start. (M)

### 3.2 Tasks & chores

- **FR-010** Create task with title, description, assignee(s), due date, priority. (M)
- **FR-011** Recurring tasks (daily/weekly/monthly/custom). (M)
- **FR-012** Mark complete; track who/when. (M)
- **FR-013** Task list filters (by assignee, status, due). (S)
- **FR-014** Points/rewards gamification for chores. (C) — *(assumed — confirm; may be cut)*
- **FR-015** Task comments/attachments. (C)

### 3.3 Budget & expenses

- **FR-020** Record expense with amount, category, date, payer, split method. (M)
- **FR-021** Categories: default set + custom. (M)
- **FR-022** Split methods: equal, by percentage, by amount, by shares. (M)
- **FR-023** Recurring bills with reminders. (S)
- **FR-024** Monthly summary & category breakdown. (M)
- **FR-025** Settle balances between members (record, not pay). (M)
- **FR-026** Budget goals/limits per category. (C)

### 3.4 Inventory & shopping

- **FR-030** Add pantry item (name, quantity, unit, location, expiry). (M)
- **FR-031** Low-stock and expiry alerts. (S)
- **FR-032** Shopping list with add/check-off and "add from pantry low-stock". (M)
- **FR-033** Barcode scan to add item. (C) — *(assumed — confirm; mobile camera)*
- **FR-034** Item history / price tracking. (W)

### 3.5 Shared calendar & reminders

- **FR-040** Shared household calendar with events. (M)
- **FR-041** Reminders (in-app; email/push optional). (S)
- **FR-042** Recurring events. (S)
- **FR-043** Export/sync to external calendars (ICS). (C)

### 3.6 Home maintenance

- **FR-050** Maintenance log: item, date, cost, notes, attachments. (C) — deferred to later phase.
- **FR-051** Scheduled maintenance reminders. (C) — deferred to later phase.
- **FR-052** Service-provider contact book. (C)

### 3.7 Documents & receipts

- **FR-060** Upload/store receipts linked to expenses. (S) — full document vault deferred.
- **FR-061** Tag & search documents. (S)
- **FR-062** Link document to expense/maintenance item. (S)

### 3.8 Notifications

- **FR-070** In-app notification center. (C) — deferred to v2 (no notification entity in v1).
- **FR-071** Email notifications (opt-in). (C) — deferred to v2.
- **FR-072** Push notifications. (C) — deferred to v2; *(assumed — confirm; needs PWA/push infra)*

---

## 4. Non-functional requirements

- **NFR-001** Security: auth required for all private data; household isolation enforced server-side. (M)
- **NFR-002** Privacy: no cross-household data exposure; PII minimized in logs. (M)
- **NFR-003** Performance: core pages load < 2s on 3G-ish; API p95 < 500ms. (S)
- **NFR-004** Availability: 99.5% monthly (hosting-dependent). (S)
- **NFR-005** Accessibility: WCAG 2.1 AA. (M)
- **NFR-006** Usability: mobile-first responsive; usable on phone browsers. (M)
- **NFR-007** Data export: user can export household data (JSON/CSV) on demand. (M)
- **NFR-008** Backup/restore: daily automated backups; point-in-time not required v1. (S)
- **NFR-009** Auditability: log membership/role/permission changes. (S)
- **NFR-010** i18n readiness: strings externalized; English only in v1. (S) — *(assumed — confirm)*

---

## 5. Constraints & assumptions

- Hosting target when deployed: Freebuff Sites (Cloudflare Workers + D1/R2 + @freebuff/auth) — hosting-agnostic in requirements except auth/storage implications noted.
- No native apps v1; PWA possible later.
- Single currency per household v1; multi-currency out of scope.
- English only v1.
- Online only v1 (no offline-first sync).
- Monetization: free (personal/hobby project); no billing in v1.
- Multi-household switching per user: yes (FR-005 stays Should).
- Compliance: none identified; standard privacy practices.
- Assumptions tagged `assumed — confirm` throughout; resolved 2026-12-01 (see Decisions log).

### 5.1 Decisions log

| # | Question | Decision |
|---|---|---|
| 1 | v1 modules (2026-12-01) | Tasks, Budget, Inventory, Calendar (+ household/members, in-app notifications) |
| 2 | Multi-household switching | Yes |
| 3 | Monetization | Free |
| 4 | Offline support | No |
| 5 | Languages | English only |
| 6 | Compliance | None |
| 7 | In-app notifications (FR-070) | Deferred to v2 |
| 8 | v1 module scope (2026-12-02) | Tasks only (+ household/members); Budget, Inventory, Calendar deferred to v1.1 — see `docs/design.md` §1 |

---

## 6. Prioritization summary (MoSCoW)

| Module | Must | Should | Could | Won't |
|---|---|---|---|---|
| Household & members | FR-001..004,006 | FR-005 | — | — |
| Tasks & chores | FR-010..012 | FR-013 | FR-014,015 | — |
| Budget & expenses | FR-020..022,024,025 | FR-023 | FR-026 | — |
| Inventory & shopping | FR-030,032 | FR-031 | FR-033 | FR-034 |
| Calendar & reminders | FR-040 | FR-041,042 | FR-043 | — |
| Maintenance | — | — | FR-050,051,052 | — (deferred) |
| Documents | FR-060 | FR-061,062 | — | — |
| Notifications | — | — | — | FR-070–072 (deferred to v2) |

---

## 7. Risks & open questions

Open questions: all resolved 2026-12-01 (see §5.1 Decisions log). Decisions: v1 = Tasks, Budget, Inventory, Calendar (+ household/members, in-app notifications); multi-household switching = yes; monetization = free; offline = no; English only; no compliance scope.

Remaining unknowns: none for v1. Re-open only if scope changes.

Risks:
- Scope creep across 8 modules; mitigate by locking v1 to 3–4 modules.
- Multi-tenant household isolation is a security-critical boundary; needs tests early.
- Hosting (Workers/D1) constraints (no long-running jobs) affect reminders/notifications design.

---

## 8. Traceability

| Req ID | Source |
|---|---|
| All FR/NFR | User request "general household management application" + README.md (one-line description) + TODO.md (phase 1) |
| FR-005, FR-014, FR-033, FR-072, NFR-010 | `assumed — confirm` (see open questions) |
| Out-of-scope items | Assumed based on "general" scope; confirm |

No issue tracker IDs exist yet (repo has none). Future commits should reference requirement IDs (e.g., `Refs: FR-020`).

---

## Proposals (optional, for later)

- Add `docs/requirements.md` mirror for git traceability. *(done)*
- Requirements-traceability matrix linking FR/NFR IDs to future test cases.
- Define a v1 "walking skeleton" (one module end-to-end) to de-risk architecture.