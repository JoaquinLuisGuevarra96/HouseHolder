# HouseHolder — version lifecycle ledger

**Purpose:** the version-controlled record of where each release stands in the Agile lifecycle defined in `AGENTS.md` §12.1 (seven phases, each with substeps, a required artifact and exit criteria, plus the version gate rule Evaluation → next Requirements Analysis).

**Owner:** Joaquin (project lead). **Updated:** 2026-12-05.

**Supersedes:** the "Agile Development Lifecycle" block formerly kept in `TODO.md`. `TODO.md` is gitignored in this repository, so this file is the tracked copy; `TODO.md` keeps the session post-work notes and points here.

## 1. Ledger

| Version | Requirements | Design | Development | Testing | Evaluation | Deployment | Status |
|---|---|---|---|---|---|---|---|
| V1 — tasks + households | ✅ `requirements.md` v0.1 + §0 release record | ✅ `design.md` v0.2 | ✅ | ✅ | ✅ §9, recorded 2026-12-05 | ✅ preview 2026-12-02; no monitoring | **Closed** — complete with accepted deviations |
| V2 — modules, receipts, notifications | ✅ `requirements-v2.md` v2.0 + §0 gate | ✅ `design.md` v0.3 | ✅ | ✅ | ✅ §9, recorded 2026-12-05 | ✅ preview 2026-12-03, production 2026-12-04; no monitoring | **Closed** — complete with accepted deviations |
| V3 — consumer-grade UI | ✅ `requirements-v3.md` v3.0 + §0 gate | ✅ `design.md` §12 locked | ✅ planned increments | 🔄 partial | ⏳ not started | ✅ preview + production 2026-12-04; monitoring not started | **Open** |

## 2. Version gates

| Gate | Status | Evidence | Note |
|---|---|---|---|
| V1 Evaluation → V2 Requirements | Recorded 2026-12-05 | `requirements.md` §9 → `requirements-v2.md` §0 | Retroactive: the V2 requirements were drafted 2026-12-02 from V1 close-out evidence, before §12.1 required the gate. |
| V2 Evaluation → V3 Requirements | Recorded 2026-12-05 | `requirements-v2.md` §9 → `requirements-v3.md` §0 | Retroactive: the V3 requirements were drafted 2026-12-04. |
| V3 Evaluation → V4 Requirements | Pending | — | V4 requirements must cite the V3 verdict. V3 must not be called complete first. |

## 3. Open deficits (carried, not dropped)

- NFR-003 performance: warm ≈0.6 s / cold ≈6.7 s against the <500 ms p95 target (accepted deviation in V2 §9; the remote floor is dominated by cold start, auth and D1).
- NFR-004 uptime monitoring: no monitor configured for any version.
- NFR-008 backup/restore: no restore drill performed.
- NFR-010 i18n: Won't for V1/V2; strings are not externalized.
- V3 Testing: 375 px visual check of the newest nav/validation increment; authenticated real-data screen-reader pass.

## 4. Release records

- **V1:** `docs/requirements.md` §0 (release record and Definition of Done) and §9 (evaluation, accepted deviations). Deployment and smoke evidence in the `TODO.md` post-work notes for 2026-12-02 to 2026-12-04.
- **V2:** `docs/requirements-v2.md` §0 (predecessor gate) and §9 (per-requirement evaluation, defects fixed, hand-over findings).
- **V3:** `docs/requirements-v3.md` §4 (phase status and process assessment). No verdict yet.

## 5. Keeping this ledger current

1. Update a phase's cell only when its exit criteria in `AGENTS.md` §12.1 are met, and link the artifact that proves it.
2. Record the Evaluation verdict in the version's requirements doc first, then update the row, the gate table and the release records here.
3. Open the next version's requirements doc with a §0 Predecessor gate that cites that evaluation record.
4. Move an open deficit to the closing version's §9 accepted deviations with an owner and target version; do not delete it.
5. `bun run lint:docs` must pass. It enforces that requirement IDs have exactly one owning document (the `doc-lint: owns` marker at the top of each `docs/requirements*.md`) and that no doc or source file references an undeclared ID.
