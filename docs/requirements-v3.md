# HouseHolder — Requirements Analysis (v3.0)
<!-- doc-lint: owns NFR-011..NFR-014 -->

**Status:** **Closed — complete with accepted deviations (2026-12-05).** Testing finished and the Evaluation verdict is recorded in §5.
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
| Remaining verification gaps (375 px visual, real-data screen reader) | Became the two V3 Testing items, both closed 2026-12-05 (§5.2) |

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
| Testing | Done | `DB_PATH=:memory: bun test` → 152 pass / 0 fail / 797 expect across 6 files, incl. the 18 UI smoke tests in `src/server/ui.test.ts` (2026-12-05; four added or extended by the post-close a11y fixes); impeccable 0 findings; contrast measured; 375 px recheck with the newest nav and validation increment, plus 320 px and 1440 px (§5.2); authenticated real-data screen-reader pass (§5.2); manual NVDA production session scripted and pending a human run (§5.2) |
| Evaluation | Done | §5: verdict "Complete with accepted deviations", exit-criteria check, metrics, SWOT, lessons learned, four deviations with owner and target version |
| Deployment | Preview and production 2026-12-04 | Production bundle verified loading; V3 UI live |
| Monitoring | Not started | No monitor configured |

**Process assessment:** V3 ran Requirements → Design → Development → Testing in order, but its Requirements phase used the V1 personas and the V2 evaluation as inputs without separate benchmarking, SWOT or empathy-map artifacts (those substeps entered `AGENTS.md` §12.1 on 2026-12-05). V3 reached Evaluation on 2026-12-05 (§5) and is closed; V4 requirements must produce the full Phase 1 substep set and cite the V3 verdict.

---

## 5. Evaluation (2026-12-05) — verdict: **Complete with accepted deviations**

Phase 5 of `AGENTS.md` §12.1: exit-criteria check, coverage audit, metric review, SWOT of the increment, lessons learned, and accepted deviations with an owner and a target version.

### 5.1 Requirement outcomes

| Requirement | Verdict | Evidence (2026-12-05; Chromium; local dev server `http://127.0.0.1:3000`; authenticated session reading real `/api` data) |
|---|---|---|
| NFR-011 Theming | Met | Toggle flips `data-theme` light↔dark, `aria-pressed` and the button label follow ("Dark"/"Light"), `localStorage.hh-theme` becomes `dark`/`light`; the `<head>` script applies the stored or preferred theme before first paint; automated token-parity and persistence checks in `src/server/ui.test.ts` |
| NFR-012 Responsive | Met | 375×812: `documentElement.scrollWidth` 358 ≤ 375 with the validation error showing, so no horizontal scroll; mobile `navigation "Section navigation"` (7 links, 605 px strip inside a 334 px box, `overflow-x: auto`) with `Settings` reachable at the scroll end (270–346 px); 320×568: 303 ≤ 320; 1440×900: 1423 (= viewport minus scrollbar), section nav `display: none`, cards capped at 928 px |
| NFR-013 Accessibility | Met | 13 token pairs per theme ≥4.5:1 (automated); skip link targets `#tasksSection` (`tabindex="-1"`); one h1 and an h2 per section; banner, named navigation and `main` landmarks; table exposes column headers; every input, select, button and file picker on the authenticated page has an accessible name; six `role="status"` regions plus `role="alert"`; interactive targets share a 44 px minimum and the mobile nav hides its native scrollbar; notifications use human copy with summary-based action names; the required Start `datetime-local` declares `aria-required` instead of native `required`, so it is not invalid before interaction; validation announcement and focus movement verified (§5.2) |
| NFR-014 Performance / CSS-only | Met | No framework and no build step; only `/app.js` is loaded (asserted in `src/server/ui.test.ts`); theming is CSS custom properties switched by `data-theme` |

### 5.2 The two previously open Testing items (now closed)

**375 px recheck (nav + validation increment).** Submitting the empty task form at 375 px sets `aria-invalid="true"` and `aria-describedby="title-error"`, renders `<span class="field-error" role="alert" aria-live="assertive">Title is required.</span>` inside the viewport (29–329 px), and moves focus to `#title`; typing removes `aria-invalid` and the description. The accessibility tree reads `textbox "Task title" [invalid=true, focused]` immediately followed by `alert "Title is required."`. The error introduces no overflow. Mobile nav links are 44 px tall (WCAG 2.5.5 target size). The scroll-spy sets `aria-current="true"` on the section in the middle band (observed for Settings and Tasks); the IntersectionObserver needs a rendered frame and stays silent in a throttled background view, so a DOM probe there reports no current item spuriously.

**Manual NVDA session on production (one-off).** A real screen-reader run is the one check automation cannot make. Procedure for the tester (Windows 11, NVDA 2025+/2026, Chrome and Firefox, production URL below), about 15 minutes:

1. Open `https://householder-kjkgic.freebuff.site` signed in as the owner, with at least one task, expense, low-stock inventory item, calendar event and unread notification.
2. NVDA `Insert+F7` → landmarks: expect `banner`, `navigation` ("Section navigation"), `main`; no unlabeled region.
3. NVDA `Insert+F6` headings: one level 1 ("HouseHolder"), one level 2 per section ("Tasks", "Budget", …).
4. `Tab` to the skip link, press `Enter`: focus lands on Tasks and NVDA reads the Tasks heading, not the header links.
5. Theme toggle: name "Toggle color theme", state pressed/not pressed, label flips Dark/Light.
6. Tasks list: checkbox reads "Mark <title> as done"; edit button reads "Edit <title>"; no bare "Edit".
7. Notifications: each row reads a sentence (e.g. "Milk is running low."), then the kind ("Inventory"), and the button reads "Mark read: Milk is running low."; no raw `inventory.low_stock` or JSON payload. After activation the row shows "Read" and offers no button.
8. Forms: submit the empty task form at 375 px. NVDA announces "Title is required.", the field is invalid, and focus moves to it; typing clears the error.
9. Status regions: a budget alert or save status is spoken once, not on every refresh.
10. Calendar: at rest, Start is announced as required but not invalid; submitting the form with an empty Start announces "Start date is required." and moves focus to it.

Record: date, tester, NVDA and browser versions, pass/fail per step. **Status: not yet run (2026-12-05) — the agent cannot operate NVDA or capture its speech, so a human tester records the result here.**

**Authenticated real-data screen-reader pass.** Signed in as the project owner against one personal household, with data seeded through the public API (a task with due date and high priority, an expense, a low-stock inventory item, a calendar event, and the `inventory.low_stock` notification they generate). Accessibility tree at 375 px reads: task — checkbox "Mark Screen-reader pass task as done", title, "12/6/2026, 6:00:00 PM", "HIGH", button "Edit Screen-reader pass task"; expense — "$42.50 · Entertainment", "You · 2026-12-05", "Edit expense 7", "Delete expense 7", "Upload receipt for expense 7"; inventory — "Milk — 1 L", "low stock", "Delete Milk"; event — title, date, "Delete Screen-reader pass event"; unread count announced in the heading ("Notifications (1 unread)"). No unlabeled control, wrong heading level or unannounced status region was found. The seeded records were deleted after the pass.

### 5.3 Accepted deviations

| # | Deviation | Severity | Owner | Target |
|---|---|---|---|---|
| 1 | Notifications render the raw type and payload — `inventory.low_stock · {"item_id":1,"name":"Milk"}` — which screen readers read verbatim, and the per-row button is named "Mark read notification 1" (row id). Pre-dates V3 (V2 notification centre, FR-070) and is not a V3 regression. | medium | Joaquin | V4 — FR-070 display refinement |
| 2 | No `main` landmark: sections sit directly under `banner` and `navigation`, so landmark navigation jumps from the header to the content; the skip link covers the keyboard path. | low | Joaquin | V4 |
| 3 | An empty required `datetime-local` (Calendar → Start) is reported `invalid` in the accessibility tree before any interaction because Chromium maps the native `:invalid` state for date/time controls; text and number fields are only announced invalid once our `aria-invalid` is set. | low | Joaquin | V4 |
| 4 | The mobile section nav keeps a visible native horizontal scrollbar at rest, and its 30 px links miss the AAA 44 px target. | cosmetic | Joaquin | V4 |

**Post-close fixes (2026-12-05):** all four deviations are fixed — notification rows render a human sentence with a summary-based action name, the sections sit in a `<main>` landmark, interactive targets share `--target: 2.75rem` (44 px) and the mobile nav hides its native scrollbar, and the required Start `datetime-local` uses `aria-required="true"` instead of native `required` so Chromium has no constraint to expose as `:invalid` before interaction (`public/app.js`, `public/index.html`, `public/styles.css`; guarded by the UI smoke tests). The submit handler still rejects an empty Start with the inline error and focus move. The NVDA production session above is the remaining manual confirmation.

Carried from earlier versions and unchanged by V3: NFR-003 performance (≈0.6 s warm / ≈6.7 s cold vs <500 ms p95), NFR-004 no uptime monitor, NFR-008 no restore drill — all accepted in `docs/requirements-v2.md` §9 — and NFR-010 i18n (Won't).

### 5.4 SWOT of the increment

- **Strengths:** the design system is pure CSS custom properties, so theming costs no runtime; the theme is resolved before first paint (no flash); accessibility is wired at component level (live regions, `aria-invalid` + `aria-describedby`, accessible names on dynamic controls); the layout holds from 320 px to 1440 px; `src/server/ui.test.ts` now guards tokens, contrast, ARIA wiring and responsive invariants.
- **Weaknesses:** the screen-reader pass was an accessibility-tree read, not NVDA/JAWS/VoiceOver; data was seeded through the API by one account, so multi-member list states were not exercised; notification copy, the `main` landmark, target sizing and the native-invalid date field were fixed after the verdict but are not yet confirmed with a real screen reader.
- **Opportunities:** V4 can confirm the post-close accessibility fixes with the NVDA production session and reuse the `aria-required` pattern for any future native-required date/time control.
- **Threats:** a colour or spacing change made outside the token block will silently break contrast (the test catches tokens, not hard-coded values); the horizontal nav strip depends on scroll affordance; empty-state coverage can hide defects that only appear with data.

### 5.5 Lessons learned

- Structural tests catch what manual passes forget (token drift, a missing role), but they cannot replace a populated-data pass: the empty states hid the raw notification copy until records existed.
- The acceptance criteria named 375 px while NFR-012 promises 320–1440 px; checking the ends is cheap and is now recorded.
- The automation harness could not deliver real clicks or key presses into the throttled tab, so validation was exercised through the app's own handlers in the page; a real screen-reader session remains a manual step.
- IntersectionObserver-based state is unreliable in a non-rendered tab; DOM probes taken there must be read with that caveat.

### 5.6 Hand-off to V4

V4 Requirements opens with a §0 Predecessor gate citing this section. Candidate scope: the NVDA session record once a human runs it, the carried deficits (NFR-003, NFR-004, NFR-008), and the full Phase 1 substep set (intake, stakeholder map, empathy map, personas/JTBD, benchmarking, SWOT, MoSCoW, risk log, traceability seeds) that V3 skipped. V3 is closed as of 2026-12-05 (this section) and may be cited as complete with the deviations above.
