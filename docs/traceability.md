<!-- Mirror of Freebuff doc artifact "HouseHolder — Requirements Traceability Matrix (v0.1)" (rev 5, synced 2026-12-02). -->
<!-- The artifact is the editable source of truth; this file is a version-controlled mirror. -->
<!-- Artifact link: /#artifact=01a231b1-8746-78b6-8498-b9683cd679a8 -->

# HouseHolder — Requirements Traceability Matrix (v0.1)

**Source:** `docs/requirements.md` (artifact rev 6). **Status:** v1 = Tasks + households/members; Budget, Inventory, and Calendar deferred to v1.1 (2026-12-02).

Columns: **Req ID** | **Module** | **Planned test cases** (unit/integration/e2e tags in brackets).

---

## Household & members
| Req | Module | Planned tests |
|---|---|---|
| FR-001 | household.create | [unit] validates name/timezone/currency; [e2e] create in <3 steps |
| FR-002 | household.invite | [int] invite token expiry; [e2e] accept + role enforced |
| FR-003 | auth.permissions | [unit] role matrix; [int] server-side enforcement; [e2e] guest blocked |
| FR-004 | household.member | [int] deactivate revokes access; data retained |
| FR-005 | household.switch | [e2e] context switch <1s; no data leakage |
| FR-006 | household.settings | [unit] defaults; [e2e] update persists |

## Tasks & chores
| Req | Module | Planned tests |
|---|---|---|
| FR-010 | tasks.crud | [unit] validation; [e2e] create/assign/due |
| FR-011 | tasks.recur | [unit] recurrence calc; [int] instance generation |
| FR-012 | tasks.complete | [int] audit who/when; [e2e] mark complete |
| FR-013 | tasks.filter | [e2e] filter by assignee/status/due |
| FR-014 | tasks.gamify | [unit] points calc (if kept) |
| FR-015 | tasks.comments | [int] attach/comment CRUD |

## Deferred to v1.1

### Budget & expenses
| Req | Module | Planned tests |
|---|---|---|
| FR-020 | expenses.crud | [unit] split calc; [e2e] record expense |
| FR-021 | categories | [unit] default+custom; [int] uniqueness |
| FR-022 | expenses.split | [unit] equal/%/amount/shares; rounding |
| FR-023 | bills.recur | [int] reminder scheduling |
| FR-024 | reports.monthly | [int] aggregation; [e2e] chart renders |
| FR-025 | balances.settle | [unit] net balance; [e2e] settle flow |
| FR-026 | budgets.limit | [int] threshold alerts |
| FR-060 | expenses.crud | [int] receipt upload (proxied) + link to expense |

### Inventory & shopping
| Req | Module | Planned tests |
|---|---|---|
| FR-030 | inventory.item | [unit] validation; [e2e] add item |
| FR-031 | inventory.alerts | [int] low-stock/expiry triggers |
| FR-032 | shopping.list | [e2e] add/check-off/from-low-stock |

### Calendar & reminders
| Req | Module | Planned tests |
|---|---|---|
| FR-040 | calendar.events | [e2e] create/view shared event |
| FR-041 | reminders | [int] in-app delivery; [e2e] opt-in email |
| FR-042 | calendar.recur | [unit] recurrence |

## Deferred to v2 (not in v1 test plan)
| Req | Module | Planned tests |
|---|---|---|
| FR-014 | tasks.gamify | deferred (gamification) |
| FR-015 | tasks.comments | deferred (comments) |
| FR-033 | inventory.scan | deferred (barcode) |
| FR-034 | inventory.history | deferred (price history) |
| FR-043 | calendar.export | deferred (ICS export) |
| FR-050 | maintenance.log | deferred (maintenance) |
| FR-051 | maintenance.remind | deferred |
| FR-052 | maintenance.contacts | deferred |
| FR-061 | docs.search | deferred (tag & search) |
| FR-062 | docs.link | deferred (linking) |
| FR-070 | notif.center | deferred (notifications) |
| FR-071 | notif.email | deferred |
| FR-072 | notif.push | deferred |

## Non-functional
| Req | Module | Planned tests |
|---|---|---|
| NFR-001 | auth | [int] unauth → 401; [e2e] login flow |
| NFR-002 | auth/isolation | [int] cross-household 403; [e2e] two accounts |
| NFR-003 | perf | [perf] p95 <500ms; LCP <2s |
| NFR-004 | infra | [ops] uptime monitoring |
| NFR-005 | a11y | [a11y] axe/WCAG 2.1 AA |
| NFR-006 | ui/responsive | [e2e] mobile viewport smoke |
| NFR-007 | data.export | [e2e] export JSON/CSV |
| NFR-008 | backup | [ops] restore drill |
| NFR-009 | audit | [int] membership/role change logged |
| NFR-010 | i18n | [unit] no hardcoded strings (if kept) |

## Coverage by existing tests (v1)

Tests: `src/core/parity.test.ts` (Bun↔D1 parity), `src/worker/worker.test.ts` (Worker/D1), `src/server/tasks.test.ts` (Bun dev server).

| Req | Covering tests | Notes |
|---|---|---|
| FR-001 | handler.test.ts; worker | create household endpoint + UI; personal household provisioning |
| FR-002 | parity (inviteScenario); worker (invites & roles) | invite expiry, accept, email binding, single-use, reactivation |
| FR-003 | parity (roleScenario); worker (guest/member/owner) | role matrix, server-side enforcement, guest read-only |
| FR-004 | worker (owner can change role and remove) | deactivation (active=0), row retained, access revoked |
| FR-005 | worker (household switching) | personal + shared listed, separate tasks, no leakage |
| FR-006 | handler.test.ts | settings PATCH + week_start reflected in list query |
| FR-010 | parity (taskScenario, filterScenario); worker (task fields) | create/assign/due/priority, validation, delete |
| FR-011 | handler.test.ts | recurrence generation; duplicate guarded on re-complete |
| FR-012 | parity (taskScenario); worker (task fields) | complete → status=done with completed_by/when; reopen |
| FR-012 | parity (taskScenario); worker (task fields) | complete → status=done with completed_by/when; reopen |
| FR-013 | parity (filterScenario); worker (task fields and filters) | assignee/status/priority/due filters |
| NFR-001 | tasks.test.ts; worker; parity | unauth → 401, foreign-origin writes → 403, health |
| NFR-002 | tasks.test.ts; worker; parity | cross-household 403, separate households, no task leakage |
| NFR-007 | handler.test.ts | JSON/CSV export endpoint |
| NFR-009 | handler.test.ts | audit_log writes on role/remove/invite/settings |

### Partial / not yet covered (v1)
| Req | Status | Reason |
|---|---|---|
| FR-001 | Covered | create household endpoint + UI (2026-12-02); settings now also editable |
| FR-006 | Covered | PATCH /api/households/:hid + settings UI (2026-12-02) |
| FR-011 | Covered | recurrence daily/weekly/monthly; next instance on completion (2026-12-02) |
| NFR-003 | Not covered | not measured (perf) |
| NFR-004 | Not covered | ops (uptime) |
| NFR-005 | Not covered | a11y audit pending |
| NFR-006 | Not covered | mobile smoke pending |
| NFR-007 | Covered | JSON/CSV export endpoint + UI (2026-12-02) |
| NFR-008 | Not covered | ops (restore drill) |
| NFR-009 | Covered | audit_log table + writes on role/remove/invite/settings (2026-12-02) |
| NFR-010 | Not covered | i18n not externalized |

---

**Coverage note:** 47 FR/NFR IDs mapped (37 FR + 10 NFR). v1 in scope: household & members + tasks (12 FR) + NFR-001/NFR-002/NFR-007/NFR-009, exercised by the suite above. Implemented in v1: FR-001, FR-002, FR-003, FR-004, FR-005, FR-006, FR-010, FR-011, FR-012, FR-013; NFR-001, NFR-002, NFR-007, NFR-009. Budget, Inventory, and Calendar (FR-020–026, FR-030–032, FR-040–042, FR-060) deferred to v1.1. FR-014, FR-015, FR-033, FR-034, FR-043, FR-050–052, FR-061, FR-062, FR-070–072 deferred (v1.1 or v2). NFR-003–NFR-006, NFR-008, NFR-010 not yet covered.
