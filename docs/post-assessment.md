# HouseHolder — Post-Assessment (session wrap-up)

Date: 2026-12-01. Branch: `docs/requirements-and-traceability` (not pushed).
Scope: review of auth replacement + Cloudflare Worker/D1 port with fresh eyes, then collapse of the duplicated Bun and Worker implementations into one shared core.

## 1. What was reviewed

- `src/server/index.ts`, `src/server/db.ts`, `src/server/tasks.test.ts` (Bun/SQLite path)
- `src/worker/index.ts`, `src/worker/db.ts` (Worker/D1 path, now deleted)
- `public/index.html`, `wrangler.toml`
- Requirements/design/traceability docs (rev 5/2/4)

## 2. Findings (fresh eyes)

1. **Two near-identical handlers.** The entire REST router (auth gate, household membership check, CSRF, task CRUD, JSON helpers, TASK_COLUMNS, schema SQL) was copy-pasted between `src/server/index.ts` and `src/worker/index.ts`, differing only in DB access style (sync bun:sqlite vs async D1) and auth env source. This is the single biggest maintainability liability identified.
2. **Schema SQL duplicated verbatim** in both `db.ts` files.
3. **Auth no-op fallback duplicated** in both files.
4. **Two DB access idioms** in one codebase: `db.run`/`db.query` (Bun) vs `db.prepare(...).bind(...).run()` (D1). Any new endpoint had to be written twice.
5. **Tests only exercise the Bun path** (`bun:test` against `src/server`), so the Worker path was verified only by a manual smoke test — a coverage gap.
6. **UI is throwaway** single-file HTML; design calls for Vite+React. Not touched this session.
7. **Auth never actually exercised** — no `FREEBUFF_CLIENT_ID` provisioned; `/auth/freebuff/*` 404s in unconfigured state. All "auth works" claims are based on code review + smoke (401/403), not a real sign-in.
8. **Two runtimes, two data stores** (SQLite file vs D1) — divergent state, easy to drift.

## 3. What was changed this session (collapse)

Created `src/core/` as the single source of truth:

- `src/core/db.ts` — shared `Db`/`DbStatement` interfaces (D1-shaped, async), `TASK_COLUMNS`, `SCHEMA_SQL`, `ensureSchema(db)`, `ensureDefaultHousehold(db, userId)`.
- `src/core/auth.ts` — `makeAuth(clientId, origin, issuer)` returning a real `@freebuff/auth` instance or a no-op fallback.
- `src/core/handler.ts` — the one `handle(request, {db, auth, origin})` router.

Then thinned the entrypoints:

- `src/server/db.ts` — keeps the raw bun:sqlite `db` (for tests' bun-specific API) plus a `wrappedDb` adapter implementing the shared `Db` interface; schema init delegates to `coreEnsureSchema(wrappedDb)`. `ensureDefaultHousehold` kept sync for tests (minor duplication noted below).
- `src/server/index.ts` — builds auth via `makeAuth`, delegates requests to `coreHandle` with `wrappedDb`.
- `src/worker/index.ts` — builds auth via `makeAuth`, delegates to `coreHandle` with `env.DB`.
- Deleted `src/worker/db.ts`.

Net effect: one handler, one schema, one auth factory. DB-access differences are isolated to two thin adapters.

## 4. Verification

- `DB_PATH=:memory: bun test` → 6 pass, 0 fail (auth gating 401/403, CSRF 403, per-user isolation, idempotent household provisioning).
- Bun dev server starts on `:3002` with `APP_ORIGIN` override; serves UI + API.
- `wrangler dev` (Node 24) → ready on `:8787`; `GET /api/me` → 401; `GET /` → 200; foreign-origin POST → 403; D1 schema init clean (no stderr errors).
- All commits conventional, no attribution trailers, no push, branch unchanged.

## 5. Residual duplication / known gaps

- `ensureDefaultHousehold` exists twice: async in core (used by handler) and sync in `src/server/db.ts` (used by tests). The sync copy re-implements the same INSERTs against the raw bun db. Minor; could be eliminated by making tests async-aware, but left to keep tests untouched this pass.
- Tests now cover both paths: Bun/SQLite (`src/server/tasks.test.ts`, 6 tests) and Worker/D1 (`src/worker/worker.test.ts`, 7 tests via `getPlatformProxy`). Real-authenticated end-to-end + two-account isolation still pending (dev client ID provisioned; manual sign-in verification outstanding).
- The Bun server's UI is served from `src/web/index.html` via `new URL(...)`; the Worker serves `public/index.html` via ASSETS. Two UI copies (`src/web` vs `public`) still exist — a separate, pre-existing duplication not addressed here.
- `src/server/db.ts` top-level `await coreEnsureSchema(wrappedDb)` runs on import in tests; harmless but couples import to schema init.

## 6. Post-assessment — what to improve next time (carried over)

1. Check starter templates first (`template_list`) before hand-building auth + D1 + React infra.
2. Resolve the biggest blocker before coding ahead of it — provision the dev auth client ID early so every "verified" claim is real.
3. Single source of truth from day one: pick Worker + D1, test via Miniflare, drop the Bun/SQLite parallel implementation.
4. Don't build throwaway UI; align with the design (Vite+React) once the backend contract is locked.
5. Deploy to a real preview URL earlier — forces auth, D1, assets, and browser testing in one step.
6. Re-scope v1 to Tasks-only for first ship; defer Budget/Inventory/Calendar to v1.1.
7. Get user validation before more engineering — requirements exist but no user evidence yet.
8. Keep docs mirrors in sync with Freebuff artifacts after every edit (done this session; verify on next).

## 7. What to tackle next time (ordered)

1. Provision a dev auth client ID (`sites_enable_auth` with loopback origin), set `FREEBUFF_CLIENT_ID`/`APP_ORIGIN` in `.env` (not `.dev.vars`), verify a real sign-in + two-account isolation end-to-end on both Bun and Worker.
2. Add a Miniflare-based test harness so the Worker path has automated coverage (close gap #5 above).
3. Consolidate UI: migrate `src/web/index.html` into `public/` (or a Vite+React app) so there's one frontend.
4. Deploy the skeleton to a Freebuff Sites preview environment and run the full auth/data check on the real origin.
5. Implement Budget module (next v1 module after Tasks), reusing the shared core pattern.
6. Re-scope decision: confirm Tasks-only v1 ship vs. full v1 (Budget/Inventory/Calendar) with the user.

## 8. Housekeeping state

- Untracked pre-existing dirs left untouched: `.githooks/`, `.github/`, `scripts/`.
- `.wrangler/` is gitignored (local D1 state; useful for dev, not committed).
- `TODO.md` is gitignored per repo convention; updated locally with phase status.
- No secrets committed; `.env` not present.