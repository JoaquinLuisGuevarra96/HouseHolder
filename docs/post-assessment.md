# HouseHolder — Post-Assessment (session wrap-up)

Date: 2026-12-01. Branch: `docs/requirements-and-traceability` (not pushed; last commit `d3fc79f`).
Scope: finish the Tasks slice (assignment, due dates, priority, filters, inline editing), add household invites/roles and a household switcher, wire the Bun UI path, deploy a Sites preview, and review the new health/ASSETS code.

## 1. What shipped

### Tasks
- `POST/PATCH /api/households/:hid/tasks` accept `assignee_id`, `due_at`, `priority`; assignees must be active household members; due dates are validated.
- `PATCH` supports partial updates and clearing (`null`) for assignee/due/description; `completed` still toggles status and audit fields.
- `GET .../tasks` filters: `assignee` (`unassigned` or user id), `status`, `priority`, `due` (`overdue`, `today`, `week`; week = today through day 6).
- UI: create form with assignee/due/priority, filter bar, inline per-row Edit (assignee/due/priority), and per-task PATCH.
- UI: household switcher driven by `GET /api/households`, persisted in `localStorage`; switching reloads members and tasks for that household.

### Households / auth
- Invites: create (owner), accept (email-bound, single-use, expiring), role changes, member removal; `GET /api/households`.
- Bun dev server serves the UI at `/`; binds to `127.0.0.1`.
- Sites preview deployed: `https://householder-kjkgic-preview.freebuff.site`; preview environment published; D1 `DB` attached.
- Worker: `/api/health` is a GET-only `SELECT 1` probe; non-API requests fall through to `env.ASSETS`.
- CI: `tests` job runs `DB_PATH=:memory: bun test`.

### Tests
- `src/core/parity.test.ts`: Bun/SQLite vs D1 parity for auth, tasks, invites/roles, filters.
- `src/worker/worker.test.ts`: hermetic D1 tests via `getPlatformProxy` (gating, schema, assets, isolation, invites, switcher data, task fields/filters).
- `src/server/tasks.test.ts`: Bun gating, isolation, and the UI route.
- Total: 35 tests, 105 assertions.

## 2. Verification

- `DB_PATH=:memory: "$FREEBUFF_BUN" test` → 35 pass, 0 fail, 105 assertions.
- `git diff --check` clean.
- Local Bun server: `GET /` → 200 `text/html`; `GET /api/health` → 200 `{"ok":true}`; `GET /api/me` → 401.
- Preview origin: `GET /` → 200 HTML; `/api/health` → 200 `{"ok":true}`; `/api/me` → 401; `/auth/freebuff/session` → `{"user":null}`; `/auth/freebuff/signin` → 303 to Freebuff OIDC with the preview client ID and callback.
- UI interactions were verified in the real page with a stubbed API:
  - switching from the personal household to the shared household rendered that household's task list;
  - inline editing PATCHed assignee/due/priority and cleared them with `null` values.
- Full authenticated sign-in/CRUD on D1 was not completed: the local browser had no Freebuff session and stopped at `freebuff.com/login`.

## 3. Known gaps

- No real end-to-end authenticated run; two-account isolation on the live origin remains unverified.
- The deployed preview predates the household switcher, inline editor, and the final review cleanup; redeploy before using it.
- Two UI copies remained at wrap-up (`src/web/index.html` for Bun, `public/index.html` for the Worker); collapsed to the single `public/index.html` source on 2026-12-02.
- `due=today`/`due=week` use SQLite `date('now')` (UTC); household timezone is not applied.
- `docs/design.md` still describes planned Vite+React/zod and some endpoints that differ from the skeleton (`PATCH .../members/:uid` vs `POST .../members/:uid/role`; `PATCH .../tasks/:id` with `completed` vs `POST .../tasks/:id/complete`). Reconcile the design artifact before the next slice.
- No commit or push. All changes are uncommitted on the current branch.

## 4. Housekeeping

- `.env` is present and gitignored; no secret values are committed.
- Temporary deploy/syntax-check artifacts under `.temp/` were removed.
- Local Bun dev server stopped at wrap-up; restart with `bun run dev`.
- Branch: `docs/requirements-and-traceability`; last commit `d3fc79f`.

## 5. Next steps

1. Deploy the current Worker + `public/index.html` to the preview and repeat the origin checks.
2. Sign in with a real Freebuff session; verify `/api/me`, default household, task CRUD, and two-account isolation against D1.
3. Collapse the duplicated UI to one source (Bun serves `public/index.html`, or move to Vite+React).
4. Add Playwright coverage for the household switcher and inline editor; add a real authenticated e2e test.
5. Reconcile `docs/design.md` with the implemented API, then decide Tasks-only v1 vs full v1.
6. Commit the work in logical chunks when asked (no commit made this session).
