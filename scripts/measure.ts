#!/usr/bin/env bun
/**
 * NFR-003 latency measurement (docs/design.md §13.6).
 *
 * One run = one cold sample, then warmed sequential samples per target.
 * The cold sample is only meaningful if nothing hit the origin for >= 10
 * minutes before the run, so take it first and do not re-run it after warm-up
 * traffic.
 *
 * Usage:
 *   bun run scripts/measure.ts --url https://example.com [--samples 50]
 *   bun run scripts/measure.ts --url http://127.0.0.1:3000 --samples 10
 *
 * Exit codes: 0 = measured, 1 = usage error, 2 = at least one request failed.
 */

const TARGETS = ["/", "/api/health", "/styles.css"] as const;
const WARMUPS = 5;
const SLOW_WARM_P95_MS = 500;

type Args = { url: string; samples: number };

function parseArgs(argv: string[]): Args {
  let url = "";
  let samples = 50;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--url") url = argv[++i] ?? "";
    else if (arg === "--samples") samples = Number(argv[++i]);
    else if (arg === "--help" || arg === "-h") {
      console.log("usage: bun run scripts/measure.ts --url <origin> [--samples N]");
      process.exit(0);
    } else {
      console.error(`unknown argument: ${arg}`);
      process.exit(1);
    }
  }
  if (!url) {
    console.error("--url is required (for example https://householder-kjkgic.freebuff.site)");
    process.exit(1);
  }
  if (!Number.isInteger(samples) || samples < 1) {
    console.error("--samples must be a positive integer");
    process.exit(1);
  }
  return { url: url.replace(/\/+$/, ""), samples };
}

async function timed(url: string): Promise<{ ms: number; status: number }> {
  const start = performance.now();
  const res = await fetch(url, { redirect: "manual" });
  await res.arrayBuffer();
  return { ms: performance.now() - start, status: res.status };
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return Number.NaN;
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[index];
}

const { url, samples } = parseArgs(process.argv.slice(2));

// Cold probe: the first request in the run, before any warm-up.
let cold: { ms: number; status: number };
try {
  cold = await timed(`${url}/`);
} catch (error) {
  console.error(`cold request failed: ${(error as Error).message}`);
  process.exit(2);
}

const report: Record<string, { p50: number; p95: number; max: number; errors: number; statuses: number[] }> = {};
let failures = cold.status >= 400 ? 1 : 0;

for (const target of TARGETS) {
  const samplesMs: number[] = [];
  const statuses = new Set<number>();
  let errors = 0;
  for (let i = 0; i < WARMUPS; i++) {
    try {
      await timed(`${url}${target}`);
    } catch {
      errors++;
    }
  }
  for (let i = 0; i < samples; i++) {
    try {
      const { ms, status } = await timed(`${url}${target}`);
      samplesMs.push(ms);
      statuses.add(status);
      if (status >= 400) failures++;
    } catch {
      errors++;
      failures++;
    }
  }
  samplesMs.sort((a, b) => a - b);
  report[target] = {
    p50: Number(percentile(samplesMs, 50).toFixed(1)),
    p95: Number(percentile(samplesMs, 95).toFixed(1)),
    max: Number((samplesMs[samplesMs.length - 1] ?? Number.NaN).toFixed(1)),
    errors,
    statuses: [...statuses].sort(),
  };
}

console.log(`\nNFR-003 measurement — ${url}`);
console.log(`cold start (first request, idle >= 10 min): ${cold.ms.toFixed(1)} ms · HTTP ${cold.status}\n`);
console.log(`warm samples per target: ${samples} (after ${WARMUPS} warm-ups), sequential`);
console.log("target          p50 ms   p95 ms   max ms   errors   status");
for (const target of TARGETS) {
  const r = report[target];
  console.log(
    `${target.padEnd(14)}  ${String(r.p50).padStart(6)}   ${String(r.p95).padStart(6)}   ${String(r.max).padStart(6)}   ${String(r.errors).padStart(6)}   ${r.statuses.join(",") || "-"}`,
  );
}

const health = report["/api/health"];
if (health && health.p95 > SLOW_WARM_P95_MS) {
  console.log(
    `\nverdict: /api/health warm p95 ${health.p95} ms exceeds the ${SLOW_WARM_P95_MS} ms target — record the floor as an accepted deviation.`,
  );
} else if (health) {
  console.log(`\nverdict: /api/health warm p95 ${health.p95} ms is within the ${SLOW_WARM_P95_MS} ms target.`);
}

console.log(`\nMEASURE_JSON ${JSON.stringify({ url, cold, samples, warmups: WARMUPS, targets: report })}`);

process.exit(failures > 0 ? 2 : 0);
