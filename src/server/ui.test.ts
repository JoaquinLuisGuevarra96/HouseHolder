import { describe, test, expect } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// Static UI smoke tests: theme tokens, contrast and accessibility wiring.
// They read the shipped files directly (serving is covered in tasks.test.ts) so a
// token or ARIA regression fails the suite instead of needing a manual audit.

const PUBLIC = join(import.meta.dir, "..", "..", "public");
const html = readFileSync(join(PUBLIC, "index.html"), "utf8");
const css = readFileSync(join(PUBLIC, "styles.css"), "utf8");
const appJs = readFileSync(join(PUBLIC, "app.js"), "utf8");

const cssBlock = (selector: string): string => {
  const start = css.indexOf(selector);
  if (start === -1) throw new Error(`styles.css: missing '${selector}'`);
  const open = css.indexOf("{", start);
  const close = css.indexOf("}", open);
  return css.slice(open + 1, close);
};

const tokens = (block: string): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const m of block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})\b/g)) out[m[1]] = m[2];
  return out;
};

const light = tokens(cssBlock(":root {"));
const dark = tokens(cssBlock(':root[data-theme="dark"] {'));

const luminance = (hex: string): number => {
  const channels = [0, 2, 4].map((i) => parseInt(hex.replace("#", "").slice(i, i + 2), 16) / 255);
  const linear = channels.map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
};

const contrast = (fg: string, bg: string): number => {
  const [hi, lo] = [luminance(fg), luminance(bg)].sort((a, b) => b - a);
  return (hi + 0.05) / (lo + 0.05);
};

const lineWith = (needle: string): string => html.split(/\r?\n/).find((l) => l.includes(needle)) ?? "";

const CONTRAST_PAIRS = [
  ["text", "bg"],
  ["text", "surface"],
  ["text", "surface-2"],
  ["muted", "bg"],
  ["muted", "surface"],
  ["muted", "surface-2"],
  ["primary-contrast", "primary"],
  ["danger", "bg"],
  ["danger", "surface"],
  ["primary", "bg"],
  ["prio-low-fg", "prio-low-bg"],
  ["prio-medium-fg", "prio-medium-bg"],
  ["prio-high-fg", "prio-high-bg"],
] as const;

describe("theme tokens (NFR-011, NFR-014)", () => {
  test("light and dark define the same token set", () => {
    expect(Object.keys(light).sort()).toEqual(Object.keys(dark).sort());
    expect(Object.keys(light).length).toBeGreaterThanOrEqual(13);
  });

  test("each theme declares color-scheme", () => {
    expect(cssBlock(":root {")).toContain("color-scheme: light dark");
    expect(cssBlock(':root[data-theme="dark"] {')).toContain("color-scheme: dark");
    expect(css).toContain(':root[data-theme="light"] { color-scheme: light; }');
  });

  test("theme is resolved in <head> before first paint and persists", () => {
    const script = html.indexOf('localStorage.getItem("hh-theme")');
    expect(script).toBeGreaterThan(-1);
    expect(script).toBeLessThan(html.indexOf("</head>"));
    expect(html).toContain("prefers-color-scheme: dark");
    expect(html).toContain("document.documentElement.dataset.theme = t");
  });

  test("the toggle persists the choice and exposes aria-pressed", () => {
    expect(appJs).toContain('localStorage.setItem("hh-theme", theme)');
    expect(appJs).toContain('themeToggle.setAttribute("aria-pressed"');
    expect(lineWith('id="themeToggle"')).toContain('aria-label="Toggle color theme"');
  });

  test("theming stays CSS-only (no framework or build step)", () => {
    const externals = [...html.matchAll(/<script\b[^>]*src="([^"]+)"/g)].map((m) => m[1]);
    expect(externals).toEqual(["/app.js"]);
    expect(html).not.toContain('type="module"');
    expect(html).not.toContain("/vite");
  });
});

describe("contrast (NFR-013, WCAG 2.1 AA)", () => {
  for (const [theme, palette] of [
    ["light", light],
    ["dark", dark],
  ] as const) {
    test(`${theme} token pairs reach 4.5:1`, () => {
      const failures: string[] = [];
      for (const [fg, bg] of CONTRAST_PAIRS) {
        if (!palette[fg] || !palette[bg]) {
          failures.push(`${fg} on ${bg}: token not defined`);
          continue;
        }
        const ratio = contrast(palette[fg], palette[bg]);
        if (ratio < 4.5) failures.push(`${fg} on ${bg}: ${ratio.toFixed(2)}:1`);
      }
      expect(failures).toEqual([]);
    });
  }
});

describe("accessibility wiring (NFR-013)", () => {
  test("skip link targets an existing section and focus is visible", () => {
    const skip = lineWith('class="skip-link"');
    const target = /href="#([^"]+)"/.exec(skip)?.[1] ?? "";
    expect(target).not.toBe("");
    expect(html).toContain(`id="${target}"`);
    expect(css).toContain(":focus-visible { outline:");
  });

  test("reduced motion is respected", () => {
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
    expect(css).toContain("transition: none !important");
  });

  test("every async status region is announced", () => {
    for (const id of ["status", "inviteResult", "budgetStatus", "inventoryStatus", "calendarStatus", "notificationStatus"]) {
      const tag = lineWith(`id="${id}"`);
      expect({ id, tag }).toMatchObject({ id, tag: expect.stringContaining('role="status"') });
      expect(tag).toContain('aria-live="polite"');
    }
    const alert = lineWith('id="budgetAlerts"');
    expect(alert).toContain('role="alert"');
    expect(alert).toContain('aria-live="assertive"');
  });

  test("form controls have accessible names", () => {
    const unlabeled: string[] = [];
    for (const [tag] of html.matchAll(/<(?:input|select)\b[^>]*>/g)) {
      const id = /\bid="([^"]+)"/.exec(tag)?.[1];
      if (!id || tag.includes('type="hidden"')) continue;
      const named =
        tag.includes("aria-label=") ||
        html.includes(`<label for="${id}"`) ||
        new RegExp(`<label[^>]*>\\s*<input[^>]*id="${id}"`).test(html);
      if (!named) unlabeled.push(id);
    }
    expect(unlabeled).toEqual([]);
  });

  test("no positive tabindex and one h1", () => {
    expect(html).not.toMatch(/tabindex="[1-9]/);
    expect(html.match(/<h1\b/g)?.length).toBe(1);
  });

  test("content sits in a main landmark outside the navigation", () => {
    const start = html.indexOf("<main");
    const end = html.indexOf("</main>");
    expect(start).toBeGreaterThan(html.indexOf("</nav>"));
    expect(end).toBeGreaterThan(start);
    const main = html.slice(start, end);
    for (const id of ["settingsSection", "membersSection", "tasksSection", "budgetSection", "inventorySection", "calendarSection", "notificationsSection"]) {
      expect(main).toContain(`id="${id}"`);
    }
  });

  test("notification rows carry human copy and a summary-based action name", () => {
    expect(appJs).toContain("function notificationText");
    expect(appJs).not.toContain('n.payload_json || ""');
    expect(appJs).not.toContain("notification ${n.id}");
    for (const type of ["task.assigned", "expense.split", "bill.reminder", "inventory.low_stock", "reminder.due"]) {
      expect(appJs).toContain(type);
    }
  });

  test("a required date field declares aria-required, not native invalid state", () => {
    const start = lineWith('id="calStart"');
    expect(start).toContain('aria-required="true"');
    expect(start).not.toMatch(/\srequired[\s/>]/);
    expect(appJs).toContain('if (!calStart.value) { setFieldError(calStart, "Start date is required."); calStart.focus(); return; }');
  });
});

describe("responsive layout (NFR-012)", () => {
  test("viewport is declared and phone widths cannot scroll sideways", () => {
    expect(html).toContain('name="viewport" content="width=device-width, initial-scale=1"');
    expect(css).toMatch(/@media \(max-width: 640px\) \{[^}]*body \{[^}]*overflow-x: hidden/);
  });

  test("interactive targets share a 44 px minimum and the nav keeps no native scrollbar", () => {
    expect(css).toContain("--target: 2.75rem");
    expect(css).toMatch(/input, select, button \{[^}]*min-height: var\(--target\)/);
    expect(css).toMatch(/\.section-nav a \{[^}]*min-height: var\(--target\)/);
    expect(css).toContain("scrollbar-width: none");
  });

  test("mobile section nav is hidden on desktop, shown on phones, and its links resolve", () => {
    expect(css).toContain(".section-nav { display: none;");
    expect(css).toMatch(/@media \(max-width: 640px\) \{\s*\.section-nav \{ display: flex; \}/);
    const nav = html.slice(html.indexOf('<nav class="section-nav"'), html.indexOf("</nav>"));
    const targets = [...nav.matchAll(/href="#([^"]+)"/g)].map((m) => m[1]);
    expect(targets.length).toBeGreaterThanOrEqual(7);
    for (const target of targets) expect(html).toContain(`id="${target}"`);
  });
});
