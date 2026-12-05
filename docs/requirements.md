<!-- Mirror of Freebuff doc artifact "HouseHolder — Requirements Analysis (v0.1 draft)" (rev 6, synced 2026-12-02). -->
<!-- The artifact is the editable source of truth; this file is a version-controlled mirror. -->
<!-- Artifact link: /#artifact=01a231ab-e733-7f18-ad88-e2388a4f6eba -->

# HouseHolder — Requirements Analysis (v0.1 draft, finalized for V1.0)
<!-- doc-lint: owns FR-001..006, FR-010..015, FR-020..026, FR-030..034, FR-040..043, FR-050..052, FR-060..062, FR-070..072, NFR-001..010 -->

**Status:** **V1 closed (V1.0, 2026-12-05).** The 2026-12-01 draft is retained below for history; §0 is the authoritative V1 release record and supersedes the draft scope in §1.2.1 and §6 where they differ. Evaluation: §9.
**Source:** User request "I want to start requirements analysis for HouseHolder (working title)"; `README.md`; `TODO.md` (agile lifecycle, phase 1 = Requirements Analysis); `docs/post-assessment.md` and `TODO.md` post-work notes (evaluation evidence).
**Owner:** Joaquin (project lead). **Date:** 2026-12-01. **Finalized:** 2026-12-05.

---

## 0. V1 release record (authoritative, 2026-12-05)

### 0.1 Predecessor gate

V1 is the first iteration, so no predecessor evaluation exists to cite. Requirements came from the initial user request and `README.md`. The formal substeps in `AGENTS.md` §12.1 (stakeholder map, empathy map, personas, benchmarking, SWOT) were introduced on 2026-12-05, after V1; V1 has only the lightweight versions recorded in §2 (personas) and §7 (risks). That gap is recorded in §9.3 and was closed from V2 onward.

### 0.2 Scope shipped (V1.0, 2026-12-02)

- Household & members: FR-001…FR-006.
- Tasks & chores: FR-010…FR-013.
- Non-functional: NFR-001, NFR-002, NFR-007 and NFR-009 verified; NFR-005 and NFR-006 verified post-hoc by the V3 audits; NFR-003, NFR-004 and NFR-008 accepted with a deviation (see §9); NFR-010 deferred.
- Everything else in §3 is Won't for V1. Budget, inventory and calendar moved to V2 (2026-12-02, §5.1 decision 8); notifications likewise (decision 7). Release priorities are in §6.

### 0.3 Definition of Done (applies to every version)

1. Every Must requirement is implemented and traced to a passing test or a recorded manual-evidence note.
2. Every in-scope NFR is measured, or a deviation is accepted with rationale and a target version.
3. Requirements, design, traceability and `TODO.md` are consistent with shipped behavior.
4. The Evaluation verdict is recorded, and the next version's requirements cite it.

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

## 6. Prioritization summary (V1 release, authoritative)

Updated 2026-12-05 to the released scope (the 2026-12-01 draft listed the full vision and is retained in §3 for the ID registry only).

| Module | Must | Should | Won't (V1) |
|---|---|---|---|
| Household & members | FR-001, FR-002, FR-003, FR-004, FR-006 | FR-005 | — |
| Tasks & chores | FR-010, FR-011, FR-012 | FR-013 | FR-014, FR-015 |
| Budget & expenses | — | — | FR-020…FR-026 |
| Inventory & shopping | — | — | FR-030…FR-034 |
| Calendar & reminders | — | — | FR-040…FR-043 |
| Maintenance | — | — | FR-050…FR-052 |
| Documents & receipts | — | — | FR-060…FR-062 |
| Notifications | — | — | FR-070…FR-072 |
| Non-functional | NFR-001, NFR-002, NFR-005, NFR-006, NFR-007 | NFR-003, NFR-004, NFR-008, NFR-009 | NFR-010 |

---

## 7. Risks & open questions

Open questions: all resolved 2026-12-01 (see §5.1 Decisions log). Decisions: v1 = Tasks + households/members only (decision 8); Budget, Inventory, Calendar, receipts and in-app notifications deferred to V2; multi-household switching = yes; monetization = free; offline = no; English only; no compliance scope.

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

## 9. V1 evaluation (2026-12-05)

**Verdict: Complete with accepted deviations.** V1 delivered the locked scope (households/members + tasks) and is closed; the deviations below are recorded, owned, and carried into the backlog rather than dropped.

### 9.1 Exit criteria

| Criterion | Result | Evidence |
|---|---|---|
| All Must FRs implemented | Met | FR-001–004, FR-006, FR-010–012 traced to `handler.test.ts`, `parity.test.ts`, `worker.test.ts` (`docs/traceability.md`) |
| Should FRs delivered | Met | FR-005 (multi-household switch) and FR-013 (filters) implemented and tested |
| Security/isolation NFRs | Met | NFR-001/NFR-002: 401/403, foreign-origin 403 and cross-household tests in all suites; live two-account isolation on the preview 2026-12-04 (403 on sub-resources, 404 on the household, both directions) |
| Data export and audit NFRs | Met | NFR-007 JSON/CSV export; NFR-009 audit rows (handler tests) |
| Accessibility and responsive NFRs | Met (post-hoc) | NFR-005/NFR-006 evidence came from the V3 audits (impeccable 0 findings, contrast measurements, 375 px no horizontal overflow, keyboard order) rather than at V1 exit |
| Performance NFR-003 | **Not met** | Warm p95 ≈ 0.6 s and cold start ≈ 6.7 s on the preview vs the <500 ms p95 target; D1/network floor (`TODO.md`, 2026-12-03/04) |
| Availability/backup NFR-004/NFR-008 | **Unverified** | Ops/hosting responsibility; no uptime monitor and no restore drill performed |
| i18n NFR-010 | **Deferred** | English only; strings not externalized |
| Docs consistent | Met | This record; requirements/design/traceability/TODO reconciled 2026-12-05 |

### 9.2 Accepted deviations

| ID | Deviation | Rationale | Target |
|---|---|---|---|
| NFR-003 | p95 <500 ms not met (warm ≈0.6 s, cold ≈6.7 s) | D1 round-trip floor plus cold start; batched-read optimization measured and reverted (regressed local p95) | Measure before/after a V4+ optimization |
| NFR-004 | No uptime monitoring | Hosting-dependent; no monitor configured | Monitoring phase, next version |
| NFR-008 | No backup/restore drill | Host-managed D1; no drill performed | Ops task, next version |
| NFR-010 | i18n not externalized | English-only product decision; no localization demand | V4+ backlog |
| FR-001 AC "create in <3 steps", FR-005 AC "switch <1 s" | Verified functionally, not measured | No timing harness; the flows exist | V3 UX review / V4 instrumentation |

### 9.3 Process findings (V1 lifecycle compliance)

- Requirements → Design → Development → Testing → Deployment ran in order with artifacts, but **Evaluation was written only on 2026-12-05**, after V2 requirements (2026-12-02) and V2 development had started. The V1→V2 transition therefore ran from Testing/Deployment activity instead of a recorded Evaluation; this record closes the gap retroactively and V2's requirements now cite it.
- Requirements engineering lacked the formal substeps (stakeholder map, empathy map, benchmarking, SWOT); only personas (§2) and risks (§7) exist. Applied from V2 onward.
- Deployment and Monitoring: the preview was verified 2026-12-02; no monitoring was configured.

### 9.4 Findings handed to V2

- Deferred modules became V2 scope: budget/expenses, inventory/shopping, calendar/reminders, receipts, in-app notifications (FR-020–026, FR-030–032, FR-040–042, FR-060, FR-070).
- Multi-household switching (FR-005) confirmed in use → kept unchanged.
- Timezone/date correctness identified as a risk → became acceptance criteria for FR-023, FR-041 and FR-042.
- Consumer-grade UI/UX gap observed → later became V3 scope.

---

## Proposals (optional, for later)

- Add `docs/requirements.md` mirror for git traceability. *(done)*
- Requirements-traceability matrix linking FR/NFR IDs to future test cases. *(done — `docs/traceability.md`)*
- Define a v1 "walking skeleton" (one module end-to-end) to de-risk architecture. *(done)*