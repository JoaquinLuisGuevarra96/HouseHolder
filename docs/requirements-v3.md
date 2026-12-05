# HouseHolder — Requirements Analysis (v3.0)
<!-- doc-lint: owns NFR-011..NFR-014 -->

**Status:** **In progress — Development increments done, Testing partial, Evaluation not started (2026-12-05).** V3 is not closed.
**Source:** `docs/requirements-v2.md` (V2, §9 evaluation), `docs/design.md` (v0.3 §12), `docs/lifecycle.md` agile lifecycle, user scope decision 2026-12-04.
**Owner:** Joaquin (project lead). **Date:** 2026-12-04. **Last assessed:** 2026-12-05.

---

## 0. Predecessor gate (V2 → V3)

**Predecessor:** V2.0, verdict "Complete with accepted deviations" (`docs/requirements-v2.md` §9).

| V2 evaluation finding | Handling in V3 |
|---|---|
| Functionally complete but not consumer-grade | V3 scope: design system, theming, responsive layout, component polish |
| Accessibility/responsive audits done ad hoc | Became NFR-013 (accessibility) and NFR-012 (responsive) with acceptance criteria |
| NFR-003 performance deviation open | V3 constrained to CSS-only theming, no framework or backend change (NFR-014) |
| No backend changes required | Out of scope: no new endpoints or data-model changes |
| Remaining verification gaps (375 px visual, real-data screen reader) | Open V3 Testing items (§4) |

**Gate note:** V3 requirements were drafted 2026-12-04; V2's Evaluation record was written 2026-12-05, so this gate is recorded retroactively. Gates are explicit from here on.

---

## 1. Purpose & scope

V2 completed the functional modules (budget, inventory, calendar, receipts, notifications) and closed the date/timezone gaps. V3 does **not** add backend features; it raises the single-page UI (`public/index.html`, `public/styles.css`, `public/app.js`) to a consumer-grade standard: a coherent design system, accessible interactions, and responsive layouts across phone/tablet/desktop, while keeping the vanilla HTML/CSS/JS stack and no build step.

### In scope (V3)
- Design tokens (color, typography, spacing, radius, elevation) applied consistently.
- Light/dark theme with a user-controlled toggle (persisted), in addition to `prefers-color-scheme`.
- Responsive, mobile-first layouts for every section; no horizontal scroll on phone widths.
- Accessibility to WCAG 2.1 AA for the existing flows (focus visible, contrast, keyboard, ARIA, skip link).
- Consistent component styling (buttons, inputs, cards, tables, lists, badges, status messages).
- Empty/loading/error states that are visually distinct and announced.

### Out of scope (V3)
- Framework migration (React/Vite) — remains deferred.
- New API endpoints or data model changes.
- Native/PWA/mobile apps.
- Marketing site or onboarding wizard.

## 1.1 Locked design decisions (2026-12-04)

The V3 visual design is locked (see `docs/design.md` §12). Summary:

- **Personality:** warm & friendly (spacious, approachable, family-oriented).
- **Colors:** teal primary `#0f766e` / `#14b8a6` (dark) + coral accent `#ea580c` / `#fb923c` (dark); warm off-white surfaces; light by default.
- **Typography:** Bitter (display) + Mulish (body), both via Google Fonts.
- **Shape:** medium radius (10px cards / 6px controls); max width 960px.
- **Theme:** light default, persisted toggle, `prefers-color-scheme` fallback.
- **Motion/a11y:** reduced-motion respected, visible focus, skip link, WCAG 2.1 AA contrast.

## 2. Non-functional requirements (V3 additions)

Numbering continues from V2: NFR-001–NFR-010 are owned by `docs/requirements.md` and `docs/requirements-v2.md`. The V3 IDs were originally drafted as NFR-007–010, which collided with the existing data-export/backup/audit/i18n IDs; they were renumbered to NFR-011–014 on 2026-12-05. Commits `071ef17` and `154e753` reference the old numbers.

- **NFR-011** Theming: light and dark themes; user toggle persisted in `localStorage`; respects `prefers-color-scheme` by default.
- **NFR-012** Responsive: usable at 320px–1440px widths; primary actions reachable without horizontal scroll.
- **NFR-013** Accessibility: WCAG 2.1 AA for color contrast, focus, keyboard navigation, and screen-reader announcements on existing flows.
- **NFR-014** Performance: no perceptible regression in initial render; CSS-only theming (no runtime framework).

## 3. Acceptance criteria (V3)

- A theme toggle switches light/dark and persists across reloads.
- All interactive elements have visible focus states.
- No horizontal overflow at 375px width on the main page.
- Empty/error states remain announced via `role="status"`/`role="alert"`.
- Automated tests (`bun run test`) still pass; no backend changes required.

## 4. Lifecycle status (2026-12-05)

Tracked ledger for every version: `docs/lifecycle.md` (phase rows, gate records, open deficits).

| Phase | Status | Evidence / gap |
|---|---|---|
| Requirements | Done | This document and §0 |
| Design | Done | `docs/design.md` §12 locked decisions |
| Development | Done for the planned increments | tokens + persisted theme toggle, responsive pass, component polish, inline validation, loading states, mobile section nav (`public/app.js`, `public/styles.css`, `public/index.html`) |
| Testing | Partial | `DB_PATH=:memory: bun test` → 134 pass / 0 fail / 722 expect (2026-12-05); impeccable 0 findings; contrast measured; 375 px no-overflow verified before the newest nav/validation increment; authenticated real-data screen-reader pass not run |
| Evaluation | Not started | Needs the exit-criteria check, accepted deviations and a verdict (Phase 5 in `AGENTS.md` §12.1) |
| Deployment | Preview and production 2026-12-04 | Production bundle verified loading; V3 UI live |
| Monitoring | Not started | No monitor configured |

**Process assessment:** V3 ran Requirements → Design → Development → Testing in order, but its Requirements phase used the V1 personas and the V2 evaluation as inputs without separate benchmarking, SWOT or empathy-map artifacts (those substeps entered `AGENTS.md` §12.1 on 2026-12-05). V3 has not reached Evaluation, so it is open; V4 requirements must produce the full Phase 1 substep set and cite the V3 verdict.

V3 closes only with a recorded evaluation verdict; until then it must not be cited as complete.
