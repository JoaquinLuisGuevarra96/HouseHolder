#!/usr/bin/env bun
/**
 * doc-lint — requirement-ID ownership and reference check.
 *
 * A requirement ID may be owned by exactly one requirements document. Ownership is
 * declared in a header marker so the ranges are explicit instead of inferred:
 *
 *   <!-- doc-lint: owns FR-001..FR-072, NFR-001..NFR-010 -->
 *
 * A later version may restate (re-declare) an ID it carries forward, but it must not
 * claim it in its own marker. That is how the 2026-12-05 collision was possible:
 * V3 drafted NFR-007..010, which V1 already owned for data export, backup, audit
 * and i18n.
 *
 * Checks:
 *   1. every requirements doc has exactly one ownership marker;
 *   2. no ID is owned by two documents;
 *   3. every ID referenced anywhere is owned, and declared as a `- **ID**` bullet
 *      in its owning document;
 *   4. every `- **ID**` bullet is owned by some document (catches typo'd new IDs).
 *
 * Usage: bun run scripts/lint-docs.ts
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = join(import.meta.dir, "..");
const REQUIREMENT_DOCS = [
  "docs/requirements.md",
  "docs/requirements-v2.md",
  "docs/requirements-v3.md",
  "docs/requirements-v4.md",
  "docs/requirements-v5.md",
];
const SCAN_ROOTS = ["docs", "src", "public", "scripts", ".github"];
const SCAN_FILES = ["README.md", "AGENTS.md", "TODO.md"];
const SCAN_EXTENSIONS = new Set([".md", ".ts", ".js", ".sh", ".yml", ".yaml"]);

const ID_RE = /\b(?:FR|NFR)-\d{3}\b/g;
const OWNER_RE = /<!--\s*doc-lint:\s*owns\s+([^>]*?)-->/;
const DECL_RE = /^\s*[-*]\s+\*\*((?:FR|NFR)-\d{3})\*\*/;
const RANGE_RE = /^((?:FR|NFR))-(\d{3})(?:\.\.(?:\1-)?(\d{3}))?$/;

type Owner = { doc: string; declared: Map<string, number> };

const errors: string[] = [];
const owners = new Map<string, Owner>();

function fail(where: string, message: string): void {
  errors.push(`${where}: ${message}`);
}

function lines(text: string): string[] {
  return text.split(/\r?\n/);
}

function expandMarker(doc: string, list: string): string[] {
  const ids: string[] = [];
  for (const raw of list.split(",")) {
    const item = raw.trim();
    if (!item || item.startsWith("none")) continue;
    const m = RANGE_RE.exec(item);
    if (!m) {
      fail(doc, `malformed ownership entry '${item}' (expected FR-001, NFR-001..NFR-010 or none)`);
      continue;
    }
    const [, prefix, from, to] = m;
    if (!to) {
      ids.push(`${prefix}-${from}`);
      continue;
    }
    const start = Number(from);
    const end = Number(to);
    if (end < start) {
      fail(doc, `reversed ownership range '${item}'`);
      continue;
    }
    for (let n = start; n <= end; n++) ids.push(`${prefix}-${String(n).padStart(3, "0")}`);
  }
  return ids;
}

// 1 + 2: ownership markers, exactly one owner per ID.
for (const doc of REQUIREMENT_DOCS) {
  const text = readFileSync(join(ROOT, doc), "utf8");
  const all = [...text.matchAll(/<!--\s*doc-lint:[^>]*-->/g)];
  if (all.length !== 1) {
    fail(doc, `expected exactly one 'doc-lint: owns' marker, found ${all.length}`);
    continue;
  }
  const marker = OWNER_RE.exec(all[0][0]);
  if (!marker) {
    fail(doc, "ownership marker must read '<!-- doc-lint: owns <ranges> -->'");
    continue;
  }
  const declared = new Map<string, number>();
  lines(text).forEach((line, i) => {
    const m = DECL_RE.exec(line);
    if (m) declared.set(m[1], i + 1);
  });
  for (const id of expandMarker(doc, marker[1])) {
    const existing = owners.get(id);
    if (existing) {
      fail(doc, `${id} is already owned by ${existing.doc}; a requirement ID may only have one owner`);
      continue;
    }
    owners.set(id, { doc, declared });
  }
}

// 3a: every owned ID must be declared by the document that owns it.
for (const [id, { doc, declared }] of owners) {
  if (!declared.has(id)) fail(doc, `owns ${id} but never declares it as a '- **${id}**' bullet`);
}

// 4: every declared bullet must belong to a document that owns it.
for (const doc of REQUIREMENT_DOCS) {
  const text = readFileSync(join(ROOT, doc), "utf8");
  lines(text).forEach((line, i) => {
    const m = DECL_RE.exec(line);
    if (m && !owners.has(m[1])) {
      fail(`${doc}:${i + 1}`, `declares ${m[1]}, which no document owns (add it to that document's marker)`);
    }
  });
}

// 3: every reference to a requirement ID must be owned and declared.
function walk(dir: string, out: string[]): void {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      if (entry === "node_modules" || entry === "data" || entry === ".wrangler" || entry === ".temp") continue;
      walk(full, out);
    } else if (SCAN_EXTENSIONS.has(entry.slice(entry.lastIndexOf(".")))) {
      out.push(full);
    }
  }
}

const files: string[] = [];
for (const root of SCAN_ROOTS) walk(join(ROOT, root), files);
for (const file of SCAN_FILES) {
  const full = join(ROOT, file);
  try {
    if (statSync(full).isFile()) files.push(full);
  } catch {
    // Scan files are optional (e.g. AGENTS.md/TODO.md are gitignored); skip if absent.
  }
}

let references = 0;
for (const file of files) {
  const doc = relative(ROOT, file).replace(/\\/g, "/");
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    continue;
  }
  lines(text).forEach((line, i) => {
    for (const [id] of line.matchAll(ID_RE)) {
      references++;
      const owner = owners.get(id);
      if (!owner) {
        fail(`${doc}:${i + 1}`, `references ${id}, which no requirements document owns`);
      } else if (!owner.declared.has(id)) {
        fail(`${doc}:${i + 1}`, `references ${id}, owned by ${owner.doc} but not declared there`);
      }
    }
  });
}

// Extra: notification-type drift check (T2-5). Emitted notification types in
// src/core/handler.ts must be declared in its KNOWN_TYPES list so that a
// preference row exists for each (otherwise email opt-in is impossible).
try {
  const handlerSrc = readFileSync(join(ROOT, "src/core/handler.ts"), "utf8");
  const ktMatch = handlerSrc.match(/const\s+KNOWN_TYPES\s*=\s*\[([^\]]*)\]/);
  const known = ktMatch
    ? [...ktMatch[1].matchAll(/"([^"]+)"/g)].map((m) => m[1])
    : [];
  const knownSet = new Set(known);
  const emitted = new Set<string>();
  for (const m of handlerSrc.matchAll(/(?:sendNotification|notifyUser)\s*\([^;]*?"([a-z][a-z0-9]*(?:\.[a-z_]+)+)"/g)) {
    emitted.add(m[1]);
  }
  for (const t of emitted) {
    if (!knownSet.has(t)) {
      fail("src/core/handler.ts", `emits notification type '${t}' not present in KNOWN_TYPES`);
    }
  }
  const stale = known.filter((t) => !emitted.has(t));
  if (stale.length > 0) {
    console.warn(`doc-lint: KNOWN_TYPES entries never emitted (consider pruning): ${stale.join(", ")}`);
  }
} catch (e) {
  // Non-fatal: keep the rest of the lint usable.
}

if (errors.length > 0) {
  console.error(`doc-lint: ${errors.length} problem(s)`);
  for (const error of errors) console.error(`  ${error}`);
  process.exit(1);
}

console.log(
  `doc-lint: ${owners.size} requirement IDs, ${references} references across ${files.length} files — OK`,
);
