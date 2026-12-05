<!-- Mirror of Freebuff doc artifact "HouseHolder — Requirements Traceability Matrix (v0.2, V2)" (rev 12, synced 2026-12-03). -->
<!-- The artifact is the editable source of truth; this file is a version-controlled mirror. -->
<!-- Artifact link: /#artifact=01a231b1-8746-78b6-8498-b9683cd679a8 -->

# HouseHolder — Requirements Traceability Matrix (v0.2, V2)

**Source:** `docs/requirements-v2.md` (V2, §9), `docs/requirements-v3.md` (V3), `docs/requirements.md` (v0.1, §9). **Status (2026-12-05):** V1 closed (complete with accepted deviations); V2 closed (same verdict); V3 closed 2026-12-05 (complete with accepted deviations, `docs/requirements-v3.md` §5). V3 NFRs are NFR-011–014 after the 2026-12-05 renumbering (they were drafted as NFR-007–010, which collided with the data-export/backup/audit/i18n IDs).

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

## V2 — Budget & expenses
| Req | Module | Planned tests |
|---|---|---|
| FR-020 | expenses.crud | [unit] amount/date/payer validation; [int] create returns 201; [e2e] record expense |
| FR-021 | categories | [unit] default+custom; [int] uniqueness per household |
| FR-022 | expenses.split | [unit] equal/%/amount/shares; rounding to 1 cent; percentages sum 100 |
| FR-023 | bills.recur | [int] next instance on due date; duplicate guard |
| FR-024 | reports.monthly | [int] aggregation by category; excludes voided |
| FR-025 | balances.settle | [unit] net balance; [e2e] settle flow; balances adjusted |
| FR-026 | budgets.limit | [int] threshold alert when exceeded |
| FR-060 | receipts.upload | [int] R2 store + metadata; [e2e] upload/download; membership check |

## V2 — Inventory & shopping
| Req | Module | Planned tests |
|---|---|---|
| FR-030 | inventory.item | [unit] validation (qty≥0); [e2e] add item |
| FR-031 | inventory.alerts | [int] low-stock/expiry triggers; notification created |
| FR-032 | shopping.list | [e2e] add/check-off/from-low-stock |

## V2 — Calendar & reminders
| Req | Module | Planned tests |
|---|---|---|
| FR-040 | calendar.events | [e2e] create/view shared event; visibility to members |
| FR-041 | reminders | [int] in-app delivery at remind_at; [e2e] opt-in (email deferred) |
| FR-042 | calendar.recur | [unit] recurrence; [int] instance generation |

## V2 — Notifications
| Req | Module | Planned tests |
|---|---|---|
| FR-070 | notif.center | [int] create on events; unread count; mark read; read-all |

## Deferred beyond V2 (not in V2 test plan)
| Req | Module | Planned tests |
|---|---|---|
| FR-014 | tasks.gamify | cut (Won't) |
| FR-015 | tasks.comments | deferred (comments/attachments) |
| FR-033 | inventory.scan | deferred (barcode; needs mobile camera/PWA) |
| FR-034 | inventory.history | deferred (price tracking) |
| FR-043 | calendar.export | deferred (ICS export) |
| FR-050 | maintenance.log | deferred (maintenance) |
| FR-051 | maintenance.remind | deferred |
| FR-052 | maintenance.contacts | deferred |
| FR-061 | docs.search | deferred (tag & search) |
| FR-062 | docs.link | deferred (linking) |
| FR-071 | notif.email | deferred (email) |
| FR-072 | notif.push | deferred (push; needs PWA/push infra) |

## Non-functional
| Req | Module | Planned tests |
|---|---|---|
| NFR-001 | auth | [int] unauth → 401; [e2e] login flow |
| NFR-002 | auth/isolation | [int] cross-household 403; [e2e] two accounts |
| NFR-003 | perf | [perf] p95 <500ms; LCP <2s |
| NFR-004 | infra | [ops] uptime monitoring |
| NFR-005 | a11y | [a11y] axe/WCAG 2.1 AA |
| NFR-006 | ui/responsive | [e2e] mobile viewport smoke |
| NFR-007 | data.export | [e2e] export JSON/CSV (incl. expenses) |
| NFR-008 | backup | [ops] restore drill |
| NFR-009 | audit | [int] membership/role/expense changes logged |
| NFR-010 | i18n | deferred (English only V2) |
| NFR-011 | ui.theme | [manual] toggle switches + persists; `prefers-color-scheme` fallback; no FOUC |
| NFR-012 | ui/responsive | [manual] no horizontal overflow 320–1440px; mobile section nav reachable |
| NFR-013 | a11y | [manual] impeccable/axe 0 findings; contrast ≥4.5:1 in both themes; keyboard order; live regions |
| NFR-014 | perf | [manual] CSS-only theming, no framework or build step; initial render unchanged |

## Coverage by existing tests

Tests: `src/core/parity.test.ts` (Bun↔D1 parity), `src/worker/worker.test.ts` (Worker/D1), `src/core/handler.test.ts` (in-memory handler), `src/server/tasks.test.ts` (Bun dev server).

| Req | Covering tests | Notes |
|---|---|---|
| FR-001 | handler.test.ts; worker | create household endpoint + UI; personal household provisioning |
| FR-002 | parity (inviteScenario); worker (invites & roles) | invite expiry, accept, email binding, single-use, reactivation |
| FR-003 | parity (roleScenario); worker (guest/member/owner) | role matrix, server-side enforcement, guest read-only |
| FR-004 | worker (owner can change role and remove) | deactivation (active=0), row retained, access revoked |
| FR-005 | worker (household switching) | personal + shared listed, separate tasks, no leakage |
| FR-006 | handler.test.ts | settings PATCH + week_start reflected in list query |
| FR-010 | parity (taskScenario, filterScenario); worker (task fields) | create/assign/due/priority, validation, delete |
| FR-011 | handler.test.ts | recurrence generation; duplicate guarded on re-complete; a date-only due date stays date-only in the next instance |
| FR-012 | parity (taskScenario); worker (task fields) | complete → status=done with completed_by/when; reopen |
| FR-013 | parity (filterScenario); worker (task fields and filters); handler/worker (household-timezone boundaries) | assignee/status/priority/due filters; due filters resolve date-only and wall-clock due dates in the household timezone; the list's derived `overdue` flag (UI badge) uses the same rule |
| NFR-001 | tasks.test.ts; worker; parity | unauth → 401, foreign-origin writes → 403, health |
| NFR-002 | tasks.test.ts; worker; parity | cross-household 403, separate households, no task leakage |
| NFR-007 | handler.test.ts | JSON/CSV export endpoint |
| NFR-009 | handler.test.ts | audit_log writes on role/remove/invite/settings, plus `expense.create`/`expense.update`/`expense.void` and `settlement.create`/`settlement.delete` |
| FR-020 | `handler.test.ts` (budget suite, expense filters); parity (budgetScenario) | create → 201 with splits summing to the amount; PATCH edit recomputes splits; delete voids (row and splits kept) → 204 then 404; list filters `category`, `payer`, `from`, `to`; audit `expense.create`/`expense.update`/`expense.void` |
| FR-021 | parity (budgetScenario); `handler.test.ts` | default categories seeded once (parity asserts the six names); custom category create 201 with `is_default: 0`; duplicate (case-insensitive) → 409 `category_exists`; custom category delete 204 (owner only); default or in-use category → 409 `category_in_use` |
| FR-022 | `handler.test.ts` (budget suite) | equal (default), percent and shares splits; percent ≠ 100 and amount splits that miss the total → 400; odd cent goes to the payer (334/333/333 of 1000) |
| FR-023 | `handler.test.ts` (recurring bill test, bill reminders test, advance-retirement test); parity (n/a) | advance generates next monthly instance (date and reminder advanced, splits copied) and retires the source (recurrence cleared, reminder acknowledged), so a second advance → 400 and no duplicate is created; non-recurring advance → 400; `remind_at` is due at the household-local date (date-only) or the stored instant (explicit offset), surfaced in `GET .../expenses?reminders=true`, creating one `bill.reminder` notification per user/bill (deduped); `PATCH {reminded:true}` clears it. |
| FR-024 | `handler.test.ts`; parity (budgetScenario) | monthly total; by-category totals (parity: Food 1000, Rent 301); voided expenses excluded from list, summary and balances |
| FR-025 | `handler.test.ts`; parity (budgetScenario) | net = paid − owed per member; parity asserts owner +400 / member −400, recomputed after delete |
| FR-026 | `handler.test.ts` ("budget limits raise an over-limit alert (FR-026)"); parity (budgetScenario) | limit POST 201, duplicate 409, member write 403, PATCH 200, DELETE 204/404, over-limit alert in GET /budgets |
| FR-060 | `handler.test.ts` ("receipts: upload, download, delete (FR-060)"); `worker.test.ts` ("worker receipts (FR-060)"); parity (receiptScenario) | upload 201 with metadata; invalid/missing file 400; guest 403; download streams bytes/content-type; non-owner/non-uploader delete 403; owner/uploader delete 204 then 404 |
| FR-030 | `handler.test.ts` (inventory test); parity (inventoryScenario) | add item 201, quantity >= 0 validation, guest read-only, delete 204 |
| FR-031 | `handler.test.ts` (inventory test); parity (inventoryScenario) | low_stock flag when quantity <= threshold; expiring within 7 days; low_stock filter |
| FR-032 | `handler.test.ts` (inventory test); parity (inventoryScenario) | shopping list create/check-off; from_low_stock seed skips duplicates; checked filter |
| FR-040 | `handler.test.ts` (calendar test); parity (calendarScenario) | create event 201; range filter; guest read-only; delete 204 |
| FR-041 | `handler.test.ts` (calendar test, timezone boundaries); parity (calendarScenario) | remind_at; reminders list due now in the household timezone; mark reminded; reminder_due flag |
| FR-042 | `handler.test.ts` (calendar test, advance-retirement test); parity (calendarScenario) | recurrence weekly; advance generates next instance and retires the source (second advance → 400); date-only start/end/reminder stay date-only; non-recurring advance → 400 |
| FR-070 | `handler.test.ts` (notifications tests, split-edit test); parity/worker (notification triggers) | create via task assignment, expense split (on create, and for members newly added by an expense edit without re-notifying existing participants), low-stock, reminder-due, invite acceptance and `bill.reminder`; unread count; mark read; read-all; foreign user 404 |

### Partial / not yet covered (v1)
| Req | Status | Reason |
|---|---|---|
| FR-001 | Covered | create household endpoint + UI (2026-12-02); settings now also editable |
| FR-006 | Covered | PATCH /api/households/:hid + settings UI (2026-12-02) |
| FR-011 | Covered | recurrence daily/weekly/monthly; next instance on completion (2026-12-02) |
| NFR-003 | Not met (accepted) | measured warm ≈0.6 s / cold ≈6.7 s vs <500 ms p95; deviation accepted (`docs/requirements.md` §9.2) |
| NFR-004 | Unverified (accepted) | no uptime monitor configured |
| NFR-005 | Covered (post-hoc) | V3 a11y audit: impeccable 0 findings, contrast measured, keyboard order |
| NFR-006 | Covered (post-hoc) | V3: no horizontal overflow at 375 px; mobile section nav |
| NFR-007 | Covered | JSON/CSV export incl. expenses, inventory and calendar |
| NFR-008 | Unverified (accepted) | no restore drill performed |
| NFR-009 | Covered | audit_log writes on membership/role/invite/settings plus expense and settlement changes |
| NFR-010 | Deferred (Won't) | i18n not externalized |
| NFR-011…014 | Covered | V3 theming/responsive/a11y/perf evidence in "V3 coverage" below; verdict and deviations in `docs/requirements-v3.md` §5 |

---

**Tier scope (mission "Do tier 1 and 2"):** Tier 1 = FR-070 (in-app notifications); Tier 2 = FR-023 (recurring bills). Both implemented and tested 2026-12-03.

**Coverage note (2026-12-05):** 51 FR/NFR IDs mapped (37 FR + 14 NFR). V1 in scope and closed: household & members + tasks (10 FR: FR-001–FR-006, FR-010–FR-013) + NFR-001/NFR-002/NFR-007/NFR-009. V2 in scope and closed: FR-020–FR-026, FR-030–FR-032, FR-040–FR-042, FR-060, FR-070 (15 FR) + NFR-003–NFR-006, NFR-008–NFR-009 extensions. V3 closed 2026-12-05: NFR-011–NFR-014 (verdict and deviations in `docs/requirements-v3.md` §5). Deferred: FR-014, FR-015, FR-033, FR-034, FR-043, FR-050–052, FR-061, FR-062, FR-071, FR-072 and NFR-010. Automated evidence: `DB_PATH=:memory: bun test` → 152 pass / 0 fail / 797 expect across 6 files (2026-12-05).

## V3 coverage

| Req | Evidence | Status |
|---|---|---|
| NFR-011 | persisted `hh-theme` toggle and `data-theme`; head script prevents FOUC; manual light/dark check; automated token parity and persistence checks in `src/server/ui.test.ts` | Verified |
| NFR-012 | 375 px no-overflow check, re-run 2026-12-05 after the nav/validation increment; mobile section nav + scroll-spy; automated viewport, overflow-guard and nav-target checks in `src/server/ui.test.ts` | Verified — 375 px recheck 2026-12-05, plus 320 px and 1440 px (`requirements-v3.md` §5.2) |
| NFR-013 | impeccable 0 findings (desktop + 390×844, signed-out and unhidden authenticated); contrast muted 5.57/7.49, error 4.58/6.67, links 8.99/7.75; labels/aria-live/aria-describedby; keyboard order; `main` landmark, 44 px target token, human notification copy and `aria-required` on the Start `datetime-local` (post-close fixes 2026-12-05); automated contrast (13 token pairs per theme), role/live-region, accessible-name, landmark, notification-copy, target-size and required-date checks in `src/server/ui.test.ts` | Verified — authenticated real-data pass 2026-12-05; manual NVDA production session pending a human run (`requirements-v3.md` §5.2) |
| NFR-014 | CSS-only theming; no framework or build step; `app.js` stays vanilla; automated check that the page loads no external script in `src/server/ui.test.ts` | Verified |