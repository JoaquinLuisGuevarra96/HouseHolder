#!/usr/bin/env bun
/**
 * NFR-004 uptime probe (docs/design.md §13.2).
 *
 * Probes the production origin and exits non-zero on failure so an OS
 * scheduler (Task Scheduler / cron) can page the owner. No external account
 * or paid service is required; UptimeRobot Free is the recommended hosted
 * alternative (see docs/design.md §13.2).
 *
 * Usage:
 *   bun run scripts/monitor.ts --url https://householder-kjkgic.freebuff.site
 *
 * Exit codes: 0 = all probes OK, 1 = usage error, 2 = at least one probe failed.
 */
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

type Args = { url: string; log: string };

function parseArgs(argv: string[]): Args {
  let url = process.env.APP_ORIGIN ?? "";
  let log = process.env.MONITOR_LOG ?? join(process.cwd(), "data", "monitor.log");
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--url") url = argv[++i] ?? "";
    else if (arg === "--log") log = argv[++i] ?? "";
    else if (arg === "--help" || arg === "-h") {
      console.log("usage: bun run scripts/monitor.ts [--url <origin>] [--log <path>]");
      process.exit(0);
    } else {
      console.error(`unknown argument: ${arg}`);
      process.exit(1);
    }
  }
  if (!url) {
    console.error("--url is required (or set APP_ORIGIN)");
    process.exit(1);
  }
  return { url: url.replace(/\/+$/, ""), log };
}

const { url, log } = parseArgs(process.argv.slice(2));

const probes: { path: string; check: (res: Response, body: string) => boolean }[] = [
  { path: "/api/health", check: (_r, body) => body.includes('"ok":true') },
  { path: "/", check: (r, body) => r.status === 200 && body.includes("HouseHolder") },
  { path: "/styles.css", check: (r) => r.status === 200 },
];

let failures = 0;
const lines: string[] = [];
for (const probe of probes) {
  const endpoint = `${url}${probe.path}`;
  let ok = false;
  let detail = "";
  try {
    const res = await fetch(endpoint, { redirect: "manual" });
    const body = await res.text();
    ok = probe.check(res, body);
    detail = `HTTP ${res.status}`;
  } catch (error) {
    detail = (error as Error).message;
  }
  if (!ok) failures++;
  const status = ok ? "OK" : "FAIL";
  const line = `${new Date().toISOString()} ${status} ${endpoint} ${detail}`;
  lines.push(line);
  console.log(line);
}

try {
  mkdirSync(join(log, ".."), { recursive: true });
  appendFileSync(log, lines.join("\n") + "\n");
} catch {
  // Logging is best-effort; the exit code still reports failure.
}

process.exit(failures > 0 ? 2 : 0);
