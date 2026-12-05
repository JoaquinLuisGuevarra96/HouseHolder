# HouseHolder — Requirements Analysis (v5.0)

<!-- doc-lint: owns none — V5 adds no new IDs; it scopes existing FR/NFR IDs carried from V1/V2/V4 -->

**Status:** **In progress — Requirements complete (2026-12-05), Design not started.**
**Source:** `docs/requirements-v4.md` §12 (V4 verdict and hand-off), `docs/requirements.md` §3.6/§3.8 and §4 (FR-050–FR-052, FR-071, NFR-003/004/008), `docs/lifecycle.md` (ledger, open deficits, V4→V5 gate), `AGENTS.md` §12.1 (Phase 1 substeps).
**Owner:** Joaquin (project lead). **Date:** 2026-12-05.

Tracked ledger: `docs/lifecycle.md`.

---

## 0. Predecessor gate (V4 → V5)

**Predecessor:** V4.0, verdict "Complete with accepted deviations" (`docs/requirements-v4.md` §12, recorded 2026-12-05).

| V4 evaluation finding | Handling in V5 |
|---|---|
| NFR-003 performance: unauthenticated cold start 8 990 ms → 336 ms; authenticated p95 1 345 ms → 321 ms (inside the 500 ms target) | Carried as a Must, but now scoped as *characterise, then reduce, then record*: load harness for multi-account/concurrent behaviour (§8, §10), plus a cold-start reduction attempt (§8). The V4 numbers are the baseline; V5 adds concurrency and cold-isolate evidence. |
| NFR-004 availability: three UptimeRobot monitors + verified alert path | Unchanged: keep monitoring. Add SSL-expiry coverage (carried deviation §12.3 #1 of V4) as a Should. |
| NFR-008 backup/restore: restore drill passed (all 15 per-table counts + receipt byte length) | Unchanged: keep the schedule and drill. Add missed-backup retry (carried deviation §12.3 #5 of V4) as a Should. |
| NVDA production session not run (V4 §12.3 #2, carried from V3 §5.2) | In scope as a manual evidence item with no new ID; closes the last V3 accessibility record. |
| V4 §12.3 #3 cold-isolate floor ≈9.8 s | In scope as a Must: cold-start bundle/import reduction; D1 read replication evaluated. |
| V4 §12.3 #4 single-account, warmed, sequential measurement | In scope: load harness (§8, §10) to characterise multi-household and concurrent behaviour. |
| V4 §12.3 #1 SSL-expiry monitoring paid-only | In scope as a Should: a free certificate-expiry check or a documented manual reminder. |
| V4 §12.3 #5 host-dependent backup (missed days as gaps) | In scope as a Should: external cron or a retry path. |
| Deferred product scope (FR-014, FR-015, FR-033, FR-034, FR-043, FR-050–FR-052, FR-061, FR-062, FR-071, FR-072) | **Partially in scope:** FR-071 (email notifications) and FR-050–FR-052 (maintenance log) become the first product increment. The remainder (FR-014, FR-015, FR-033, FR-034, FR-043, FR-061, FR-062, FR-072) stay deferred to V6 or later, with rationale in §7. |
| V4 skipped no Phase 1 substep (full set produced in `requirements-v4.md`) | V5 reproduces the full substep set in this document. |

**Gate note:** recorded before any V5 design or development work, as `AGENTS.md` §12.1 requires. V4 is closed as of 2026-12-05 with the deviations in `requirements-v4.md` §12.3.

---

## 1. Purpose & scope

### 1.1 Intake & problem framing

**Problem.** V4 made HouseHolder observable, recoverable and measurably fast, but it deliberately shipped no product change: the household still has no maintenance tracking and no way to be told about anything except by opening the app. No new product module has shipped since V2 — V3 raised the UI and V4 raised reliability — so the deferred backlog (maintenance, email, ICS, receipts search) has accumulated without an owner. At the same time, the V4 reliability numbers are single-account and warmed, so the foundation is not yet trustworthy under the multi-household, cold-start conditions a real user hits.

- **No maintenance tracking.** Recurring household upkeep (filter changes, smoke-detector batteries, appliance service, garden care) lives in memory or a spreadsheet; nothing in the app records what was done, when, or by whom, and nothing reminds anyone (FR-050–FR-052, all Could, never scheduled).
- **No out-of-band notification.** The in-app notification centre (FR-070) only reaches members who have the app open. Bills due, low stock, task assignments and maintenance reminders are missed until someone opens the page (FR-071, Could, never scheduled).
- **Uncharacterised foundation.** NFR-003 evidence is single-account, warmed and sequential; the cold-isolate floor (≈9.8 s) and multi-household behaviour are recorded but not reduced or measured (V4 §12.3 #3, #4).
- **Two small operational gaps.** SSL-expiry monitoring is paid-only on the free tier (V4 §12.3 #1) and backups are not retried when the trigger host is offline (V4 §12.3 #5).

**Framing statement.** *V4 made the system trustworthy to operate; V5 makes it useful to live in — the first product increment since V2, built on a foundation that is finally measured, with the remaining reliability gaps closed in the same release rather than deferred again.*

### 1.2 In scope (V5)

- Maintenance log module: item, date, cost, notes, attachments, scheduled reminders, service-provider contacts (FR-050–FR-052).
- Email notifications, opt-in, with an unsubscribe path (FR-071).
- The manual NVDA production session carried from V3 (V4 §12.3 #2).
- A cold-start reduction attempt against the V4 baseline, measured with the same harness.
- A load harness characterising concurrent and multi-household behaviour (NFR-003).
- A free certificate-expiry check or documented reminder (V4 §12.3 #1).
- A backup retry path for missed days (V4 §12.3 #5).

### 1.3 Out of scope (V5)

- Points/rewards gamification (FR-014), task comments/attachments (FR-015), barcode scan (FR-033), item history/price tracking (FR-034), ICS export (FR-043), document tagging/search (FR-061), document-to-expense/maintenance linking (FR-062), push notifications (FR-072) — still deferred; V5 spends its product capacity on maintenance + email, and these need their own increment.
- Framework migration (React/Vite) — still deferred.
- Native/PWA apps, offline-first sync, multi-currency, i18n externalization (NFR-010 stays Won't).
- Redesign of the V3 UI (V5 adds views but reuses the V3 design system).
- Marketing, onboarding, billing.

---

## 2. Stakeholder map

| Stakeholder | Interest in V5 | Influence | What they need from it |
|---|---|---|---|
| Household members (the actual users) | Direct: maintenance and email are user-visible | Medium | A maintenance log they will actually fill in; notifications that arrive without opening the app |
| Project owner / operator (Joaquin) | Direct: owns deployment, data, and the email sender | High | A characterised NFR-003 under load; closed NVDA record; no new unmeasured risk |
| Agent contributors | Medium: they change and deploy the system | Medium | A repeatable load harness and a clear module boundary for maintenance |
| Hosting provider (Freebuff Sites / Cloudflare) | Medium: D1/R2/Workers limits | High | Bounded queries, no runaway email jobs, no cron surprises |
| Email provider (new in V5) | Medium: supplies delivery | Medium | A single, well-behaved sender with a documented opt-out path |
| Future household (V6 user) | Low now | Low | That maintenance + email compose into the existing household model without a rewrite |

---

## 3. Personas & jobs-to-be-done

The V1 personas (`docs/requirements.md` §2) and the Operator persona (V4 §3) still hold. V5 adds the persona the maintenance module exists for.

| Persona | Role | Job to be done | Success looks like |
|---|---|---|---|
| Owner | Creates and configures the household | "When I set up my household, I want it to just work." | Unchanged by V5 |
| Member | Adult household member | "When I open the app, my tasks and money are there." | Plus: maintenance items and their reminders are there |
| Guest / child | Limited access | "When I'm assigned a chore, I can see it." | Unchanged |
| Operator | Maintains the deployment | "When something breaks, I want to know before my household does." | Plus: a load number and a closed NVDA record |
| **Maintainer** (new in V5) | Tracks household upkeep | "When something needs servicing, I want to log it once and be reminded before it's overdue — without a spreadsheet." | A maintenance entry in < 3 steps; a reminder that arrives by email or in-app before the due date |

---

## 4. Empathy map

**Member, receiving an email reminder.**

- *Sees:* an email with a clear subject ("Milk is running low" / "Smoke-detector battery due") and a link back to the app.
- *Thinks:* "Good, I don't have to remember this."
- *Feels:* relieved; the app is doing the remembering.
- *Says:* nothing — the absence of a missed reminder is the signal.
- *Does:* clicks through to act, or ignores if already handled.
- *Pain to remove:* reminders that arrive too late, or that require opening the app to read.
- *Gain to create:* trust that the app will nudge at the right time and stop nudging once done.

**Maintainer, logging a service.**

- *Sees:* a short form: item, date, cost, notes, optional receipt.
- *Thinks:* "I'll do this now while I remember."
- *Feels:* a small sense of order; the household history accumulates.
- *Says:* "When did we last change that filter?"
- *Does:* searches the log instead of a spreadsheet.
- *Pain to remove:* a form long enough that it isn't filled in; a log that can't be filtered.
- *Gain to create:* a single, searchable household maintenance history.

**Operator, reading the load number.**

- *Sees:* a p95 under concurrent load, side by side with the V4 single-account number.
- *Thinks:* "Now I know whether the foundation holds for two households, not just one."
- *Feels:* confidence before inviting another household or sharing the app.
- *Pain to remove:* guessing whether a second household would break the p95.
- *Gain to create:* a number that says "safe to grow" or "fix first".

---

## 5. Benchmarking

**Internal baseline (measured, from this project's own records).** These are the comparables that matter for V5, because V5 adds product scope on top of the V4 reliability baseline and must not regress it:

| Baseline | Value | Source |
|---|---|---|
| Warm API request (single account, sequential) | p50 274 ms / p95 321 ms (authenticated `/api/households`) | `docs/requirements-v4.md` §12.1, `docs/lifecycle.md` §3 |
| Cold start (unauthenticated) | 336 ms after batching schema DDL | `docs/requirements-v4.md` §12.1 |
| Cold-isolate floor (authenticated) | ≈9.8 s | `docs/requirements-v4.md` §12.3 #3 |
| Uptime monitoring | Three UptimeRobot monitors, alert path verified | `docs/requirements-v4.md` §12.1 |
| Restore drill | Passed (15 tables + receipt byte length) | `docs/requirements-v4.md` §12.1 |
| Automated suite | 170 pass / 0 fail / 874 expect (8 files) | `docs/requirements-v4.md` §12.2 |
| In-app notification centre | FR-070 (V2) | `docs/requirements.md` §3.8 |
| Maintenance module | None exists | `docs/requirements.md` §3.6 (FR-050–052, Could, deferred) |

**Competitive benchmarking: in scope for V5 (deliberately deferred from V4).** V4 skipped external benchmarking because its scope was operational. V5's product scope warrants it; the axes to compare against comparable household apps (Cozi, OurHome, shared Notion templates, a plain shared spreadsheet) are: maintenance entry steps, reminder delivery channels, notification opt-in granularity, and export. The comparison is run during Design and recorded there; no numbers are invented here. If it cannot be run, that is recorded as an accepted deviation rather than skipped silently.

**Platform constraints (documented).** Cloudflare Workers cold starts and the D1 request floor dominate remote latency; D1 has no point-in-time restore; there is no built-in cron in the Sites deploy manifest. Email delivery requires a third-party provider (researched via `gravity_index` during Design, not fixed here).

---

## 6. SWOT (of the V5 increment as scoped)

- **Strengths:** V4 left a measured, recoverable, monitored foundation; maintenance + email reuse existing entities (tasks, notifications, receipts/R2) rather than new infrastructure; the design system (V3) covers new views without a redesign; email is an additive channel behind an opt-in flag.
- **Weaknesses:** V5 mixes product and reliability work in one increment, so a slip in one risks the other; email introduces a third-party dependency and a new failure mode (delivery); maintenance is a Could-level feature being promoted to Must, so its value is unproven; the load harness is new tooling that could itself be unreliable.
- **Opportunities:** the first product increment since V2 re-establishes momentum; maintenance + email together close the "household memory" gap that tasks and budget don't cover; a load number makes the foundation shareable; the NVDA record closes the last V3 accessibility item.
- **Threats:** scope creep across two product features plus four reliability items; email deliverability problems (spam, bounces) are hard to test in preview; promoting Could items to Must without user validation; the cold-start floor may not move, leaving another accepted deviation.

---

## 7. Scope & MoSCoW

| Requirement | Priority | V5 intent |
|---|---|---|
| FR-050 Maintenance log (item, date, cost, notes, attachments) | **M** | New module; reuses task/notification/receipt patterns; household-scoped, auditable |
| FR-051 Scheduled maintenance reminders | **M** | In-app via FR-070; email via FR-071 when opted in |
| FR-052 Service-provider contact book | **S** | Store and link providers to maintenance entries; not a full CRM |
| FR-071 Email notifications (opt-in) | **M** | Delivery channel for bills, low stock, task assignments, maintenance reminders; unsubscribe path |
| NFR-003 Performance (API p95 <500 ms) | **M** (carried) | Baseline carried; cold-start reduction attempt + load harness |
| NFR-004 Availability (99.5% monthly) | **M** (carried) | Unchanged monitoring; add SSL-expiry check as Should |
| NFR-008 Backup/restore (daily automated) | **M** (carried) | Unchanged; add missed-backup retry as Should |
| Manual NVDA production session (V3 §5.2) | **M** (manual evidence, no new ID) | Human runs the 10-step script and records the result |
| Cold-start reduction (V4 §12.3 #3) | **M** | At least one attempt, measured with the same harness |
| Load harness (V4 §12.3 #4) | **S** | Concurrent/multi-household characterisation |
| SSL-expiry check (V4 §12.3 #1) | **S** | Free cert-expiry check or documented manual reminder |
| Missed-backup retry (V4 §12.3 #5) | **S** | External cron or retry path |
| FR-014, FR-015, FR-033, FR-034, FR-043, FR-061, FR-062, FR-072 | **W** | Deferred to V6+ (see §1.3); V5 spends its product capacity on maintenance + email |
| NFR-010 i18n | **W** | Unchanged: English only |
| Framework migration, PWA/offline, multi-currency, marketing/onboarding/billing | **W** | Unchanged |

No Could items are in V5 beyond the S items above. If capacity remains after the Musts, it goes to the S items or to V6 requirements, not to unplanned polish.

---

## 8. Restated requirements & acceptance criteria (V5)

IDs are owned by `docs/requirements.md` (FR-050–FR-052, FR-071, NFR-003/004/008); V5 narrows their acceptance criteria rather than changing their meaning. New IDs are not introduced.

- **FR-050** Maintenance log: item, date, cost, notes, attachments. **V5 AC:** a member can create, edit and delete a maintenance entry scoped to the household; required fields item (text) and date; optional cost (amount in the household currency), notes (text), and attachments (reusing the existing receipt/R2 upload path, FR-060). List view sorted by date descending with filtering by item and by date range; every read and write is household-scoped and foreign-origin rejected; entries are auditable (who created, when). Empty and error states are announced (V3 pattern).
- **FR-051** Scheduled maintenance reminders. **V5 AC:** an entry can carry a next-due date; when it becomes due, an in-app notification (FR-070) is raised for household members; when the member has opted into email (FR-071), an email is sent; reminders stop once the entry is marked done or rescheduled. No duplicate reminders for the same due date.
- **FR-052** Service-provider contact book. **V5 AC:** store a provider with name, contact (phone/email), and notes; link a provider to one or more maintenance entries; list and search providers within the household. Scoped and isolated like other household data. (Should; may be cut if capacity is short, recorded as a deviation rather than silently dropped.)
- **FR-071** Email notifications (opt-in). **V5 AC:** a member can opt in per notification type (bills due, low stock, task assignments, maintenance reminders); email is sent only when opted in; every email carries a working unsubscribe link that opts the member out without a login; emails are sent only from a verified sender address; no household content beyond what is needed for the subject/body is sent to the provider; credentials live in the secret store, never in the repository; foreign-origin and unauthenticated requests cannot trigger sends.
- **NFR-003** Performance: core pages load <2 s; API p95 <500 ms. **V5 AC:** the V4 measurement method is reused unchanged (warmed sequential requests, one environment, p50/p95 over ≥50 samples, cold start separate); the V4 numbers are the baseline; at least one cold-start reduction is attempted and measured; a load harness characterises concurrent and multi-household behaviour and its numbers are recorded; either warm p95 <500 ms under load, or the residual is recorded as an accepted deviation with its measured floor and cause.
- **NFR-004** Availability: 99.5% monthly. **V5 AC:** the three V4 monitors and verified alert path remain; a certificate-expiry check (free) or a documented manual reminder is added, or the gap is re-accepted with rationale.
- **NFR-008** Backup/restore: daily automated backups. **V5 AC:** the V4 schedule and restore drill remain; a retry path for days missed because the trigger host was offline is added (external cron or a retry queue), or the gap is re-accepted with rationale.
- **NFR-001 / NFR-002** Security and privacy: unchanged; household isolation enforced on every new endpoint; email provider scoped to delivery only; no credentials in the repository.

---

## 9. Risks, assumptions & decisions log

### 9.1 Risks

| # | Risk | Impact | Mitigation |
|---|---|---|---|
| R1 | Email deliverability (spam, bounces) is hard to verify in preview | Medium | Send from a verified domain; test with a real inbox in preview; record delivery evidence in Testing |
| R2 | Maintenance form is long enough that nobody fills it in | Medium | Keep required fields to item + date; everything else optional; empty states guide the first entry |
| R3 | Mixing product and reliability work in one increment risks a slip in both | Medium | Must items are listed in priority order; S items can be cut and recorded as deviations |
| R4 | Cold-start floor does not move despite effort | Medium (likely) | Approved path: record a measured deviation with numbers rather than weakening the target silently |
| R5 | Load harness is unreliable or measures the wrong thing | Medium | Reuse the V4 harness method; document the concurrency model; compare against the single-account baseline |
| R6 | Promoting Could items (FR-050–052, FR-071) to Must without user validation | Medium | V5 is the first product increment since V2; value is assumed from the deferred backlog; if adoption is low, record it in Evaluation |
| R7 | Email provider becomes an unmaintained dependency | Low | One provider, one sender, documented opt-out; provider choice made during Design via `gravity_index` |

### 9.2 Assumptions

- A1 The V4 measurement harness (`scripts/measure.ts`) and Server-Timing instrumentation are reusable for the load harness. **Assumed — confirm during Design.**
- A2 A free email provider with an adequate free tier exists for a single-household volume. **Assumed — confirm via `gravity_index` during Design; if none, email notifications are re-scoped.**
- A3 The V3 design system covers maintenance and email-preference views without new tokens. **Assumed — confirm during Design.**
- A4 The owner accepts the additional operational burden (email sender verification, DNS) for email delivery. **Assumed — confirm.**
- A5 A free certificate-expiry check is available or a manual reminder is acceptable. **Assumed — confirm; if neither, re-accept the gap.**

### 9.3 Decisions log

| # | Question | Decision | Alternative rejected |
|---|---|---|---|
| D1 | Should V5 be product-only or mixed? | Mixed: maintenance + email product increment plus the carried reliability deviations | Product-only would leave the NVDA session, cold-isolate floor and load characterisation deferred for a third version |
| D2 | Which product features first? | Maintenance log (FR-050–052) + email (FR-071) | ICS export (FR-043) and receipts search (FR-061/062) — lower household value for V5's scope; ICS export is a standalone calendar feature better paired with calendar work in a later increment, and receipts search builds on maintenance attachments landing first |
| D3 | Should FR-052 (provider contact book) be a Must? | No — Should, cuttable | Making it a Must would risk the increment for a feature of unproven value |
| D4 | Does i18n (NFR-010) enter V5? | No, remains Won't | Externalizing strings now touches every UI file for no user-visible gain |
| D5 | Is competitive benchmarking in scope? | Yes, run during Design (V4 deferred it) | Skipping it again would leave the product scope ungrounded |

D6+ settle mechanisms (email provider, sender verification, load-harness concurrency model, cold-start reduction lever, SSL-check mechanism, backup retry mechanism) in `docs/design.md` §14 (to be written).

---

## 10. Traceability seeds (ID → planned evidence)

| ID | Planned evidence | Phase |
|---|---|---|
| FR-050 | Handler + worker tests for create/edit/delete/list/filter; household-isolation and foreign-origin suites; empty/error state UI smoke | Development → Testing |
| FR-051 | Reminder trigger test (in-app + email path); dedup test; done/reschedule stops reminders | Development → Testing |
| FR-052 | Provider CRUD + link tests; household isolation | Development → Testing |
| FR-071 | Opt-in persistence; send path; unsubscribe without login; foreign-origin/unauth rejection; delivery evidence from a real inbox | Development → Testing |
| NFR-003 | Baseline table (V4) + cold-start after + load-harness table (concurrent/multi-household); deviation note if the floor holds | Development → Testing → Evaluation |
| NFR-004 | Provider check history; SSL-expiry check evidence or re-accepted gap | Development → Testing → Monitoring |
| NFR-008 | Schedule + retry evidence; restore drill re-run if risky migration | Development → Testing |
| NVDA record | Completed record block in `requirements-v3.md` §5.2 (date, tester, versions, pass/fail per step) | Testing (manual) |
| NFR-001 / NFR-002 | Existing isolation and foreign-origin suites stay green; no credentials in the repo; email provider scoped to delivery only | Development → Testing |

---

## 11. Lifecycle status (V5)

| Phase | Status | Evidence / gap |
|---|---|---|
| Requirements | **Done (2026-12-05)** | This document, including §0 and the full Phase 1 substep set |
| Design | **Not started** | `docs/design.md` §14 to be written (email provider, sender verification, load-harness model, cold-start lever, SSL check, backup retry, competitive benchmark) |
| Development | **Not started** | — |
| Testing | **Not started** | — |
| Evaluation | **Not started** | — |
| Deployment | **Not started** | — |
| Monitoring | **Not started** | — |

---

## Proposals (not V5 scope)

- Fold the measurement harness into `bun run` scripts so any future version can reproduce NFR-003 numbers with one command (carried from V4).
- Automate two-account isolation as a test rather than a manual smoke (carried from the brainstorm).
- Revisit ICS export (FR-043) and receipts search (FR-061/062) in V6 once maintenance + email are in production.
- Evaluate D1 read replication and a Service Worker for the cold-start floor if the bundle/import reduction does not move it.