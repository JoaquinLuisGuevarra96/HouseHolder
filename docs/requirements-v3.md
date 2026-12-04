# HouseHolder — Requirements Analysis (v3.0)

**Status:** Draft for review (V3 scope: consumer-grade UI theme + responsive polish).
**Source:** `docs/requirements-v2.md` (V2), `docs/design.md` (v0.3), `TODO.md` agile lifecycle, user scope decision 2026-12-04.
**Owner:** Joaquin (project lead). **Date:** 2026-12-04.

---

## 1. Purpose & scope

V2 completed the functional modules (budget, inventory, calendar, receipts, notifications) and closed the date/timezone gaps. V3 does **not** add backend features; it raises the single-page UI (`public/index.html`) to a consumer-grade standard: a coherent design system, accessible interactions, and responsive layouts across phone/tablet/desktop, while keeping the vanilla HTML/CSS/JS stack and no build step.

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

- **NFR-007** Theming: light and dark themes; user toggle persisted in `localStorage`; respects `prefers-color-scheme` by default.
- **NFR-008** Responsive: usable at 320px–1440px widths; primary actions reachable without horizontal scroll.
- **NFR-009** Accessibility: WCAG 2.1 AA for color contrast, focus, keyboard navigation, and screen-reader announcements on existing flows.
- **NFR-010** Performance: no perceptible regression in initial render; CSS-only theming (no runtime framework).

## 3. Acceptance criteria (V3)

- A theme toggle switches light/dark and persists across reloads.
- All interactive elements have visible focus states.
- No horizontal overflow at 375px width on the main page.
- Empty/error states remain announced via `role="status"`/`role="alert"`.
- Automated tests (`bun run test`) still pass; no backend changes required.
