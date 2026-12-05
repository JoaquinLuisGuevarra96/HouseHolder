#!/usr/bin/env bun
/**
 * Daily off-account backup (docs/design.md §13.4).
 *
 * Fetches GET /api/backup with the owner's backup token and keeps the newest
 * seven snapshots in ./backups (gitignored: they contain household data).
 *
 * Usage:
 *   APP_ORIGIN=https://householder-kjkgic.freebuff.site BACKUP_TOKEN=... bun run scripts/backup.ts
 *   bun run scripts/backup.ts --url https://... --dir ./backups
 *
 * Exit codes: 0 = stored, 1 = usage/config error, 2 = request or write failed.
 */
import { mkdirSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const RETAIN = 7;

type Args = { url: string; dir: string; token: string };

function parseArgs(argv: string[]): Args {
  const env = process.env;
  let url = env.APP_ORIGIN ?? "";
  let dir = env.BACKUP_DIR ?? join(process.cwd(), "backups");
  let token = env.BACKUP_TOKEN ?? "";
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--url") url = argv[++i] ?? "";
    else if (arg === "--dir") dir = argv[++i] ?? "";
    else if (arg === "--help" || arg === "-h") {
      console.log("usage: bun run scripts/backup.ts [--url <origin>] [--dir <path>]  (env: BACKUP_TOKEN)");
      process.exit(0);
    } else {
      console.error(`unknown argument: ${arg}`);
      process.exit(1);
    }
  }
  if (!url) {
    console.error("missing origin: pass --url or set APP_ORIGIN");
    process.exit(1);
  }
  if (!token) {
    console.error("missing BACKUP_TOKEN in the environment");
    process.exit(1);
  }
  return { url: url.replace(/\/+$/, ""), dir, token };
}

function log(dir: string, message: string): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "backup.log"), `${new Date().toISOString()} ${message}\n`, { flag: "a" });
}

/**
 * Keeps the newest RETAIN snapshot files. Snapshot names start with the date
 * (householder-YYYY-MM-DD.json), so a reverse lexical sort is chronological.
 * backup.log is deliberately not a snapshot and is never pruned.
 */
function prune(dir: string): string[] {
  const snapshots = readdirSync(dir)
    .filter((name) => /^householder-\d{4}-\d{2}-\d{2}\.json$/.test(name))
    .sort()
    .reverse();
  const removed: string[] = [];
  for (const stale of snapshots.slice(RETAIN)) {
    unlinkSync(join(dir, stale));
    removed.push(stale);
  }
  return removed;
}

const { url, dir, token } = parseArgs(process.argv.slice(2));
const endpoint = `${url}/api/backup`;

let body: string;
try {
  const res = await fetch(endpoint, { headers: { Authorization: `Bearer ${token}` } });
  body = await res.text();
  if (!res.ok) {
    log(dir, `FAILED ${endpoint} → HTTP ${res.status} ${body.slice(0, 200)}`);
    console.error(`backup failed: HTTP ${res.status}`);
    process.exit(2);
  }
} catch (error) {
  log(dir, `FAILED ${endpoint} → ${(error as Error).message}`);
  console.error(`backup failed: ${(error as Error).message}`);
  process.exit(2);
}

// Validate before replacing anything: a truncated body must never look like a backup.
let parsed: any;
try {
  parsed = JSON.parse(body);
  if (!parsed?.meta?.counts || !parsed?.tables) throw new Error("snapshot missing meta.counts or tables");
} catch (error) {
  log(dir, `FAILED invalid snapshot: ${(error as Error).message}`);
  console.error(`backup failed: invalid snapshot: ${(error as Error).message}`);
  process.exit(2);
}

const day = new Date().toISOString().slice(0, 10);
const target = join(dir, `householder-${day}.json`);
const temp = `${target}.tmp`;
try {
  mkdirSync(dir, { recursive: true });
  writeFileSync(temp, body);
  renameSync(temp, target);
} catch (error) {
  log(dir, `FAILED write ${target}: ${(error as Error).message}`);
  console.error(`backup failed: could not write ${target}: ${(error as Error).message}`);
  process.exit(2);
}

const removed = prune(dir);
const kept = readdirSync(dir).filter((name) => /^householder-\d{4}-\d{2}-\d{2}\.json$/.test(name));
const counts = Object.entries(parsed.meta.counts)
  .map(([table, n]) => `${table}=${n}`)
  .join(" ");
log(dir, `OK ${target} (${statSync(target).size} bytes) retained=${kept.length} pruned=${removed.length}`);
console.log(`stored ${target} (${statSync(target).size} bytes)`);
console.log(`${kept.length} snapshot(s) retained${removed.length ? `, pruned ${removed.join(", ")}` : ""}`);
console.log(`rows: ${counts}`);
