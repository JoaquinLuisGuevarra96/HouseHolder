# HouseHolder — version lifecycle ledger

**Purpose:** the version-controlled record of where each release stands in the Agile lifecycle defined in `AGENTS.md` §12.1 (seven phases, each with substeps, a required artifact and exit criteria, plus the version gate rule Evaluation → next Requirements Analysis).

**Owner:** Joaquin (project lead). **Updated:** 2026-12-05.

**Supersedes:** the "Agile Development Lifecycle" block formerly kept in `TODO.md`. `TODO.md` is gitignored in this repository, so this file is the tracked copy; `TODO.md` keeps the session post-work notes and points here.

## 1. Ledger

| Version | Requirements | Design | Development | Testing | Evaluation | Deployment | Status |
|---|---|---|---|---|---|---|---|
| V1 — tasks + households | ✅ `requirements.md` v0.1 + §0 release record | ✅ `design.md` v0.2 | ✅ | ✅ | ✅ §9, recorded 2026-12-05 | ✅ preview 2026-12-02; no monitoring | **Closed** — complete with accepted deviations |
| V2 — modules, receipts, notifications | ✅ `requirements-v2.md` v2.0 + §0 gate | ✅ `design.md` v0.3 | ✅ | ✅ | ✅ §9, recorded 2026-12-05 | ✅ preview 2026-12-03, production 2026-12-04; no monitoring | **Closed** — complete with accepted deviations |
| V3 — consumer-grade UI | ✅ `requirements-v3.md` v3.0 + §0 gate | ✅ `design.md` §12 locked | ✅ planned increments + post-close a11y fixes | ✅ 152 pass / 0 fail / 797 expect; 320/375/1440 px; authenticated a11y-tree pass; NVDA production session pending a human run | ✅ §5, recorded 2026-12-05 | ✅ preview + production 2026-12-04; no monitoring | **Closed** — complete with accepted deviations |
| V4 — operational hardening | ✅ `requirements-v4.md` v4.0 + §0 gate, full Phase 1 substep set | ✅ `design.md` §13 locked (provider, thresholds, backup + drill, measure harness) | 🟡 in progress — measure harness + baseline; backup endpoints + `scripts/backup.ts` + `scripts/restore-drill.ts` landed; UptimeRobot monitors created and alert path verified 2026-12-05 | ⬜ not started | ⬜ not started | ⬜ unchanged since 2026-12-04 | **In progress — Development underway (2026-12-05)** |

## 2. Version gates

| Gate | Status | Evidence | Note |
|---|---|---|---|
| V1 Evaluation → V2 Requirements | Recorded 2026-12-05 | `requirements.md` §9 → `requirements-v2.md` §0 | Retroactive: the V2 requirements were drafted 2026-12-02 from V1 close-out evidence, before §12.1 required the gate. |
| V2 Evaluation → V3 Requirements | Recorded 2026-12-05 | `requirements-v2.md` §9 → `requirements-v3.md` §0 | Retroactive: the V3 requirements were drafted 2026-12-04. |
| V3 Evaluation → V4 Requirements | Recorded 2026-12-05, before V4 design | `requirements-v3.md` §5 → `requirements-v4.md` §0 | V4 cites the verdict: scope is the carried deficits (NFR-003, NFR-004, NFR-008) plus the pending NVDA session; product features are deferred to V5. |

## 3. Open deficits (carried, not dropped)

- NFR-003 performance: baseline measured 2026-12-05 with `scripts/measure.ts` against production (50 sequential samples per target; the cold sample taken first after idle): cold start **8 990 ms**; warm p95 `/` **50.4 ms**, `/api/health` **290.7 ms**, `/styles.css` **30.6 ms** — `/api/health` is inside the 500 ms target. Caveat: `/api/health` is a `SELECT 1` probe, not an authenticated household query, so the V2 figure of ≈0.6 s for real queries is not contradicted by this number and stays an open deviation (accepted in V2 §9); the design deliberately measures only unauthenticated targets (`design.md` §13.6). Authenticated household-read baseline added 2026-12-05 (`/api/households`, signed-in owner browser session, 5 warm-ups + 50 sequential fetches, client-measured end-to-end): cold **2 608.4 ms**, p50 **928.2 ms**, p95 **1 345.2 ms**, max **1 616.8 ms**, 0 errors (all HTTP 200). Exceeds the 500 ms target and is the reduction target; does not replace the unauthenticated probe above. Reduction attempt 2026-12-05: skip `ensureDefaultHousehold` on `GET /api/households` when the user already has memberships (deployed to production, commit pending). After (same method): cold **9 775.0 ms** (deploy cold start), p50 **938.1 ms**, p95 **1 391.9 ms**, max **1 836.5 ms**, 50 samples, 0 errors. Result: no improvement (p95 +46.7 ms); accepted deviation remains. Measured floor ≈1.39 s p95; cause is platform/auth/session overhead outside the handler's single D1 round trip, not the removed `ensureDefaultHousehold` call. Profiling pass 2026-12-05 (production, same signed-in owner session, 5 warm-ups + 50 fetches): Server-Timing p95 `auth 412 ms`, `db 241 ms`, `total 651 ms`; client p95 `938.1 ms`. `auth.getUser()` therefore accounts for ~63 % of server time (including OIDC token verification and any refresh), while the household query is ~37 %. Next candidate is auth/session verification cost, not D1 query count. Auth-cache deployment 2026-12-05: deployed the per-isolate auth instance cache to production (commits `1c3293a`, `20bd9a2`; deploy op `4275a92b-540c-47a6-a338-7d37e750ed41`). Before (same signed-in owner session, 5 warm-ups + 50 fetches, Server-Timing): auth p50 401.0 ms / p95 1298.0 ms / max 2664.0 ms; db p50 239.0 ms / p95 242.0 ms / max 244.0 ms; total p50 642.0 ms / p95 1537.0 ms / max 2903.0 ms; client p50 674.2 ms / p95 1563.4 ms / max 2932.5 ms; 50 samples, 0 errors. The before run included five slow auth samples (988-2664 ms). After (same method): auth p50 0.0 ms / p95 0.0 ms / max 0.0 ms; db p50 240.0 ms / p95 243.0 ms / max 250.0 ms; total p50 240.0 ms / p95 243.0 ms / max 250.0 ms; client p50 274.0 ms / p95 320.9 ms / max 499.1 ms; 50 samples, 0 errors. Result: auth no longer dominates (JWKS/OIDC discovery cached per isolate); authenticated `/api/households` p95 is now inside the 500 ms target.
- NFR-004 uptime monitoring: self-hosted probe `scripts/monitor.ts` added (three probes, 5-minute cadence, non-zero exit and `data/monitor.log` on failure); hosted UptimeRobot account created and three monitors created — `api-health` (ID 804919418, keyword `"ok":true` on `/api/health`), `shell` (ID 804919427, keyword `HouseHolder` on `/`), `styles` (ID 804919431, HTTP 200 on `/styles.css`) — all 5-minute interval with email alerts to `joaquinluis.guevarra.96@gmail.com`. Alert path verified 2026-12-05: the `shell` monitor was deliberately failed (keyword set to `ALERT_TEST_NO_MATCH`), went Down at 18:55 GMT+8, and the down-alert email was received; the monitor was restored to `HouseHolder` afterwards. Alert path and provider choice are documented in `docs/design.md` §13.2.
- NFR-008 backup/restore: restore drill performed 2026-12-05 against the production snapshot `backups/householder-2026-12-05.json` (households=2, memberships=2, categories=12, receipts=1, and 11 further tables at 0). All 15 per-table counts matched the snapshot; the receipt object `receipts/drill.png` was fetched through `GET /api/backup/object` and its byte length matched (expected 7, actual 7). Result: DRILL PASSED; scratch database removed. The seeded test receipt and its expense were cleaned up afterwards and the production snapshot re-taken with 0 receipts.
- NFR-010 i18n: Won't for V1/V2; strings are not externalized.
- Deviations 1–4 (raw notification copy and id-based row names, missing `main` landmark, native-invalid required `datetime-local`, 30 px nav targets with a visible native scrollbar) were fixed on 2026-12-05; `requirements-v3.md` §5.3.
- Manual NVDA production session: one-off procedure and record block in `requirements-v3.md` §5.2; **not yet run** — it needs a human with NVDA at the machine. Carried into V4 as Must evidence (`requirements-v4.md` §7).
- NFR-003, NFR-004 and NFR-008 above are V4 Must scope (`requirements-v4.md` §7–§8); they stay open here until V4 Evaluation records a measured result or a re-accepted deviation.
- V3 Testing items are closed: the 375 px recheck (nav + validation increment) and the authenticated real-data screen-reader pass are recorded in `requirements-v3.md` §5.2.

## 4. Release records

- **V1:** `docs/requirements.md` §0 (release record and Definition of Done) and §9 (evaluation, accepted deviations). Deployment and smoke evidence in the `TODO.md` post-work notes for 2026-12-02 to 2026-12-04.
- **V2:** `docs/requirements-v2.md` §0 (predecessor gate) and §9 (per-requirement evaluation, defects fixed, hand-over findings).
- **V3:** `docs/requirements-v3.md` §4 (phase status, process assessment) and §5 (verdict "complete with accepted deviations", deviations targeted at V4). Testing evidence 2026-12-05: `DB_PATH=:memory: bun test` → 152 pass / 0 fail / 797 expect across 6 files; 375 px recheck and authenticated accessibility-tree pass in §5.2; post-close fixes for deviations 1–4 (including `aria-required` on Start) in §5.3 with the NVDA production session pending a human run.

## 5. Keeping this ledger current

1. Update a phase's cell only when its exit criteria in `AGENTS.md` §12.1 are met, and link the artifact that proves it.
2. Record the Evaluation verdict in the version's requirements doc first, then update the row, the gate table and the release records here.
3. Open the next version's requirements doc with a §0 Predecessor gate that cites that evaluation record.
4. Move an open deficit to the closing version's §9 accepted deviations with an owner and target version; do not delete it.
5. `bun run lint:docs` must pass. It enforces that requirement IDs have exactly one owning document (the `doc-lint: owns` marker at the top of each `docs/requirements*.md`) and that no doc or source file references an undeclared ID.
