# HouseHolder — Requirements Analysis (v4.0)
<!-- doc-lint: owns none — V4 adds no new IDs; it scopes existing FR/NFR IDs carried from V1/V2 -->

**Status:** **In progress — Requirements complete (2026-12-05), Design not started.**
**Source:** `docs/requirements-v3.md` §5 (V3 verdict and hand-off), `docs/requirements.md` §9, `docs/requirements-v2.md` §9, `docs/lifecycle.md` (ledger and open deficits), `AGENTS.md` §12.1 (Phase 1 substeps).
**Owner:** Joaquin (project lead). **Date:** 2026-12-05.

Tracked ledger: `docs/lifecycle.md`.

---

## 0. Predecessor gate (V3 → V4)

**Predecessor:** V3.0, verdict "Complete with accepted deviations" (`docs/requirements-v3.md` §5, recorded 2026-12-05).

| V3 evaluation finding | Handling in V4 |
|---|---|
| NFR-003 performance: warm ≈0.6 s / cold ≈6.7 s against a <500 ms p95 target (accepted deviation since V2) | In scope as a Must, but scoped as *measure, then reduce, then record*. See §8 NFR-003 and §9 D3. |
| NFR-004 uptime: no monitor configured for any version | In scope as a Must: monitoring plus an alert path (§8 NFR-004). |
| NFR-008 backup/restore: no restore drill performed | In scope as a Must: automated backup schedule plus a restore drill with recorded counts (§8 NFR-008). |
| Manual NVDA production session not run (needs a human at the machine) | In scope as a manual evidence item carried from `requirements-v3.md` §5.2. It adds no requirement ID; it closes a V3 Testing record. |
| Deviations 1–4 (notification copy, `main` landmark, native-invalid date field, 30 px nav targets) | Fixed 2026-12-05 (`requirements-v3.md` §5.3, `public/app.js`, `public/index.html`, `public/styles.css`). V4 only needs the NVDA confirmation above. |
| V3 skipped the full Phase 1 substep set (no benchmarking, SWOT, empathy map or stakeholders artifact) | This document produces the full substep set: §1.1 intake, §2 stakeholders, §3 personas/JTBD, §4 empathy map, §5 benchmarking, §6 SWOT, §7 MoSCoW, §8 acceptance criteria, §9 risks/decisions, §10 traceability seeds. |
| Deferred product scope (FR-014, FR-015, FR-033, FR-034, FR-043, FR-050–FR-052, FR-061, FR-062, FR-071, FR-072) | Not V4 scope (§7 Won't). Deferred to V5, which must open with its own Predecessor gate citing this section. |

**Gate note:** recorded before any V4 design or development work, as §12.1 requires.

---

## 1. Purpose & scope

### 1.1 Intake & problem framing

**Problem.** Since 2026-12-04 HouseHolder runs in production at `https://householder-kjkgic.freebuff.site` for a real household, but the deployment is unobserved and unrecoverable:

- **Unobserved.** No uptime check, no error signal. A failure is discovered by a household member who cannot load the page. NFR-004 has never had evidence for any version.
- **Unrecoverable.** No backup schedule and no restore drill. D1 and R2 hold the household's tasks, expenses, receipts, calendar and history with no tested path back (NFR-008).
- **Slow at the edges.** A cold request costs ≈6.7 s and a warm API call ≈0.6 s against a <500 ms p95 target (NFR-003). Every version so far has deferred this; three versions of deferral without measurement is the actual defect.

The three deficits share a cause: versions V1–V3 were scoped by *product surface*, so operational quality never had an owner. V4 gives it one. This is deliberately not a feature release.

**Framing statement.** *If the household's data is lost or the site is down, the product's functional completeness is worth nothing. V4 makes the running system observable, recoverable and measurably fast.*

### 1.2 In scope (V4)

- Uptime and error monitoring with a documented alert path (NFR-004).
- Automated backup plus a restore drill with recorded evidence (NFR-008).
- A performance baseline and a reduction attempt against NFR-003, with the measurement method fixed in advance.
- The manual NVDA production session carried from V3 (§5.2 of `requirements-v3.md`).

### 1.3 Out of scope (V4)

- Any new product feature or endpoint; the API surface stays as V2 shipped it.
- Framework migration (React/Vite) — still deferred.
- Native/PWA apps, offline-first sync, multi-currency, i18n externalization (NFR-010 stays Won't).
- Redesign of the V3 UI.
- Marketing, onboarding, billing.

---

## 2. Stakeholder map

| Stakeholder | Interest in V4 | Influence | What they need from it |
|---|---|---|---|
| Household members (the actual users) | Indirect: they notice downtime and data loss, not the fixes | Low (no say in operations) | The app loads; their data survives a mistake |
| Project owner / operator (Joaquin) | Direct: owns the deployment and the data | High | Alerting he can act on, a restore he has practised, numbers he can compare across versions |
| Agent contributors (coding agents) | Medium: they change and deploy the system | Medium | A repeatable measurement and restore procedure that does not depend on chat history |
| Hosting provider (Freebuff Sites / Cloudflare) | Medium: supplies D1, R2, Workers limits | High (constrains what is possible) | Only well-behaved usage: bounded queries, no runaway jobs |
| Future household (V5 user) | Low now | Low | That the foundation carries forward without a rewrite |

---

## 3. Personas & jobs-to-be-done

The V1 personas (`docs/requirements.md` §2) still hold for the product. V4 adds the persona the previous versions had no owner for.

| Persona | Role | Job to be done | Success looks like |
|---|---|---|---|
| Owner | Creates and configures the household | "When I set up my household, I want it to just work." | Unchanged by V4 |
| Member | Adult household member | "When I open the app, my tasks and money are there." | No new steps |
| Guest / child | Limited access | "When I'm assigned a chore, I can see it." | Unchanged |
| **Operator** (new in V4) | Maintains the deployment | "When something breaks, I want to know before my household does — and when data is lost, I want to restore it without guessing." | Alerts arrive before a member reports an outage; a restore drill has been run and recorded |

---

## 4. Empathy map

**Member, during an outage.**

- *Sees:* a spinner or an error page instead of the task list.
- *Thinks:* "Did I break it? Is my data gone?" — doubt about the product, not about the operator.
- *Feels:* mildly anxious, then annoyed; stops trusting the app with money data.
- *Says:* "It's down again" — with no diagnostic detail.
- *Does:* refreshes twice, then goes back to a spreadsheet or a notes app.
- *Pain to remove:* short, explained outages are tolerable; silent multi-hour ones are not.
- *Gain to create:* confidence that the record is safe even when the app misbehaves.

**Operator, today.**

- *Sees:* nothing, until a member messages.
- *Thinks:* "I don't know whether it's Workers, D1, auth or my last deploy."
- *Feels:* uncertain before every deploy; avoids changes to a system he cannot measure.
- *Says:* "I'd have to check the logs."
- *Does:* checks the site manually, guesses at the cause, measures latency by hand in chat.
- *Pain to remove:* no signal, no baseline, no practised recovery path.
- *Gain to create:* an alert with a timestamp, a p95 number comparable to last version, and a restore he has performed once already.

---

## 5. Benchmarking

**Internal baseline (measured, from this project's own records).** These are the comparables that matter for V4, because V4's scope is operational quality rather than features:

| Baseline | Value | Source |
|---|---|---|
| Warm API request | ≈0.6 s | `docs/requirements-v2.md` §9, `docs/lifecycle.md` §3 |
| Cold request after idle | ≈6.7 s | same |
| Target p95 | <500 ms | NFR-003 (`docs/requirements.md`) |
| Uptime monitoring | none | `docs/lifecycle.md` §3 |
| Restore drill | none | `docs/lifecycle.md` §3 |
| Automated suite | 152 pass / 0 fail / 797 expect (6 files) | `docs/requirements-v3.md` §4 |

**Platform constraints (documented, not measured here).** Cloudflare Workers cold starts and the D1 request floor dominate remote latency; D1 has no point-in-time restore for this project's usage, so backup is an export-and-retain procedure rather than a platform feature. Any V4 target must be achievable within these limits or recorded as a deviation.

**Competitive benchmarking: not run, deliberately.** V4's requirements are non-competitive (uptime, recoverability, latency). Comparable household apps (Cozi, OurHome, shared Notion templates) set no expectation for a self-hosted single-household deployment's restore time. External benchmarking is deferred to the V5 product-scope iteration, where it informs features; recording it here would be unpriced work.

---

## 6. SWOT (of the V4 increment as scoped)

- **Strengths:** the deficits are narrow, measurable and already reproduced; the codebase has no long-running jobs, so monitoring and backup are external procedures rather than architecture changes; measurement can reuse the preview/production origins already used in V3.
- **Weaknesses:** monitoring and backup depend on a third-party provider whose selection is still open (§9 D2); performance is constrained by a platform floor the project does not control, so NFR-003 may end in another accepted deviation rather than a pass; the only "user" of V4's output is the operator, so the increment is invisible to household members.
- **Opportunities:** a fixed measurement method turns NFR-003 from an annual apology into a comparable number per version; a practised restore removes the largest single risk in the product (irreversible data loss); the same harness can later cover V5 features.
- **Threats:** alert fatigue if thresholds are guessed rather than measured; a backup that is never restored is not a backup (hence the drill is a Must, not a Should); optimizing latency by caching reintroduces the invalidation risks V2 removed.

---

## 7. Scope & MoSCoW

| Requirement | Priority | V4 intent |
|---|---|---|
| NFR-004 Availability (99.5% monthly) | **M** | Make it observable: three uptime monitors plus an alert path to the owner (no exception tracking in V4; `docs/design.md` §13.2, §13.8) |
| NFR-008 Backup/restore (daily automated) | **M** | Automate the export, retain it, and prove a restore with recorded evidence |
| NFR-003 Performance (API p95 <500 ms) | **M** | Fix a measurement method, record the baseline, attempt one reduction, then record met or an explicit deviation with numbers |
| Manual NVDA production session (V3 §5.2) | **M** (manual evidence, no new ID) | A human runs the script in `requirements-v3.md` §5.2 and records the result there |
| FR-014, FR-015, FR-033, FR-034, FR-043, FR-050–FR-052, FR-061, FR-062, FR-071, FR-072 | **W** | Product features stay deferred to V5; V4 spends its capacity on reliability |
| NFR-010 i18n | **W** | Unchanged: English only |

No Should or Could items are in V4. If capacity remains after the Musts, it goes to V5 requirements rather than to unplanned polish.

---

## 8. Restated requirements & acceptance criteria (V4)

These IDs are owned by `docs/requirements.md` (and restated in `docs/requirements-v2.md`); V4 narrows their acceptance criteria rather than changing their meaning.

- **NFR-004** Availability: 99.5% monthly (hosting-dependent). **V4 AC:** three UptimeRobot Free monitors on the production origin — `GET /api/health` expecting the keyword `"ok":true`, `GET /` expecting `HouseHolder`, and `GET /styles.css` expecting 200 — checked every 5 minutes, alerting the owner by email and mobile push after 2 consecutive failures with a recovery notification; setup and rationale recorded in `docs/design.md` §13.2; availability computed from the provider's check history (3-month retention). SSL-expiry monitoring is paid-only and is recorded as an accepted gap, not as coverage.
- **NFR-008** Backup/restore: daily automated backups; point-in-time not required. **V4 AC:** the token-guarded `GET /api/backup` (`docs/design.md` §13.4) returns a snapshot of all 15 tables plus an R2 receipt inventory and write-throughs it to `backups/` in R2, pruning to the newest 7; a daily OS-scheduled `scripts/backup.ts` keeps a parallel local 7-day copy for off-account recovery; a restore drill loads the newest local snapshot into a scratch SQLite database, compares per-table row counts, and fetches one receipt object back through the endpoint, recording date, counts and any differences in `docs/lifecycle.md` §3. Days missed because the trigger host was offline are recorded as gaps. A backup that has never been restored does not satisfy this AC.
- **NFR-003** Performance: core pages load <2 s; API p95 <500 ms. **V4 AC:** the measurement method is fixed before optimizing — warmed requests only, sequential, against one deployed environment, reported as p50/p95 over at least 50 requests per endpoint, with cold-start measured separately after ≥10 minutes idle. The baseline is recorded. At least one reduction is attempted and measured. Then either warm p95 <500 ms, or the residual is recorded as an accepted deviation with its measured floor and the platform cause. **A V4 "done" with an unmeasured p95 does not satisfy this AC.**
- **NFR-001** Security and **NFR-002** Privacy: unchanged, but any monitoring or backup provider must not receive household content beyond what the export already contains, and credentials live in the provider's secret store, never in the repository.

---

## 9. Risks, assumptions & decisions log

### 9.1 Risks

| # | Risk | Impact | Mitigation |
|---|---|---|---|
| R1 | A monitoring provider becomes another unmaintained dependency | Medium | One provider, one check, alert to a channel already used; no agent-based setup |
| R2 | Backup runs but is corrupt or partial | High | Restore drill is a Must; per-table row counts compared, not just "file exists" |
| R3 | Performance work re-introduces the V2 cache invalidation bugs | High | No read cache; prefer cold-start reduction and query work, measured against the same harness |
| R4 | The D1 floor makes <500 ms unreachable remotely | High (likely) | Approved path: record a measured deviation with numbers rather than weakening the target silently |
| R5 | NVDA session never runs because it needs a human | Medium | It is carried as manual evidence with a script; V4 does not close until the record exists or the deviation is re-accepted |

### 9.2 Assumptions

- A1 The production origin stays reachable for the measurement window. **Resolved:** production is live at `https://householder-kjkgic.freebuff.site` since 2026-12-04; the harness targets it (`docs/design.md` §13.6).
- A2 The owner accepts alerts on an existing channel rather than a new one. **Resolved:** email to the owner's account address plus mobile push (`docs/design.md` §13.2); creating the monitor account is the owner's action.
- A3 Freebuff Sites/Cloudflare permit a scheduled export (a Worker cron or an external scheduled request). **Resolved:** the Sites deploy manifest has no cron support and the repository has no remote, so the daily snapshot is driven by an OS scheduler with an external-cron fallback (`docs/design.md` §13.4).

### 9.3 Decisions log

| # | Question | Decision | Alternative rejected |
|---|---|---|---|
| D1 | Should V4 be a feature release or a reliability release? | Reliability: NFR-003/004/008 plus the NVDA record | Shipping maintenance/email features first — accumulates product risk on an unobserved, unrecoverable base |
| D2 | Which monitoring/alert provider? | **UptimeRobot Free**; alerts by email + mobile push (`docs/design.md` §13.2) | Naming a provider in Requirements would fix technology before the measurement needs are known; Better Stack rejected as oversized for one site |
| D3 | How is NFR-003 measured? | Warmed sequential requests, one environment, p50/p95 over ≥50 samples, cold start separate | Ad-hoc timing in chat (V1–V3) — not comparable between versions |
| D4 | Does i18n (NFR-010) enter V4? | No, remains Won't | Externalizing strings now would touch every UI file for no user-visible gain |
| D5 | Monitoring interval and alert threshold | **5-minute checks, alert after 2 consecutive failures, recovery alert on** (`docs/design.md` §13.2) | 1-minute polling (not on the free plan, noisier) and single-failure alerting (transient noise) |

D6–D11 settle the mechanisms these decisions left open — health-check reuse, backup transport, trigger, retention, latency alerting and drill target — in `docs/design.md` §13.1.

---

## 10. Traceability seeds (ID → planned evidence)

| ID | Planned evidence | Phase |
|---|---|---|
| NFR-004 | Provider check history export for 7 days; alert delivery timestamp; documented alert path | Development → Testing → Monitoring |
| NFR-008 | Scheduled export artifacts; restore-drill record with per-table counts; one restored receipt object | Development → Testing |
| NFR-003 | Baseline table (p50/p95, warm/cold) before and after the reduction, same harness; deviation note if the floor holds | Development → Testing → Evaluation |
| NVDA record | Completed record block in `requirements-v3.md` §5.2 (date, tester, versions, pass/fail per step) | Testing (manual) |
| NFR-001 / NFR-002 | Existing isolation and foreign-origin suites stay green; no credentials in the repo; provider scoped to the export only | Development → Testing |

---

## 11. Lifecycle status (V4)

| Phase | Status | Evidence / gap |
|---|---|---|
| Requirements | **Done (2026-12-05)** | This document, including §0 and the full Phase 1 substep set |
| Design | **Done (2026-12-05)** | `docs/design.md` §13: provider and alert channels, thresholds, health contract, backup transport/trigger/retention, restore drill, measurement harness, secrets, limits |
| Development | **In progress (2026-12-05)** | Done: `scripts/measure.ts` and the production NFR-003 baseline; `FileStorage.list`, token-guarded `GET /api/backup` and `/api/backup/object`, `scripts/backup.ts`, `scripts/restore-drill.ts` (with `src/core/restore-drill.test.ts`), with `src/core/backup.test.ts`, the filesystem `list()` test and the worker R2 test. Remaining: monitor creation (owner action), alert-path record, production `BACKUP_TOKEN` secret + deploy |
| Testing | Not started | Planned evidence in §10 |
| Evaluation | Not started | Needs the restore drill and a measured p95 to have anything to evaluate |
| Deployment | Unchanged since V2/V3 (production live 2026-12-04) | Monitoring and backup change operations, not the deployed app |
| Monitoring | Not started | This version exists to start it |

---

## Proposals (not V4 scope)

- V5 opens with product scope and formal competitive benchmarking (maintenance log FR-050–052, email notifications FR-071, ICS export FR-043 are the strongest candidates by household value).
- Fold the measurement harness into `bun run` scripts so any future version can reproduce NFR-003 numbers with one command.
