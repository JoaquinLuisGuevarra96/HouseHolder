#!/usr/bin/env bun
/**
 * NFR-008 restore drill (docs/design.md §13.5).
 *
 * Loads the newest local snapshot in ./backups into a scratch SQLite database,
 * compares per-table row counts against the snapshot's own counts, and fetches
 * one receipt object through GET /api/backup/object, comparing its byte length
 * with the snapshot's R2 inventory entry.
 *
 * The drill never touches a live database: it always builds a fresh scratch db.
 *
 * Usage:
 *   bun run scripts/restore-drill.ts [--dir ./backups] [--url <origin>] [--token <token>] [--db <scratch.db>] [--keep]
 *   APP_ORIGIN=... BACKUP_TOKEN=... bun run scripts/restore-drill.ts
 *
 * Exit codes: 0 = drill passed, 1 = usage/config error, 2 = drill failed.
 */
import { existsSync, readdirSync, readFileSync, statSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { createBunDb } from "../src/server/db.ts";
import { ensureSchema } from "../src/core/db.ts";
import { BACKUP_TABLES } from "../src/core/handler.ts";

export const RESTORE_TABLES = BACKUP_TABLES;

export type CountComparison = {
  table: string;
  expected: number;
  actual: number;
  ok: boolean;
  reason?: string;
};

export type ReceiptEntry = { key: string; size: number; uploaded?: string; contentType?: string };

export function pickNewestSnapshot(
  entries: { name: string; mtimeMs: number }[],
): string | null {
  const snapshots = entries
    .filter((e) => e.name.endsWith(".json") && !e.name.endsWith(".tmp"))
    .sort((a, b) => {
      const aDated = /^householder-\d{4}-\d{2}-\d{2}\.json$/.test(a.name);
      const bDated = /^householder-\d{4}-\d{2}-\d{2}\.json$/.test(b.name);
      if (aDated !== bDated) return aDated ? -1 : 1;
      if (aDated) {
        if (a.name !== b.name) return b.name.localeCompare(a.name);
      }
      if (a.mtimeMs !== b.mtimeMs) return b.mtimeMs - a.mtimeMs;
      return b.name.localeCompare(a.name);
    });
  return snapshots.length ? snapshots[0].name : null;
}

export function compareCounts(
  snapshotCounts: Record<string, number> | undefined,
  actualCounts: Record<string, number>,
  tables: readonly string[],
): CountComparison[] {
  const out: CountComparison[] = [];
  for (const table of tables) {
    const expected = Number(snapshotCounts?.[table] ?? 0);
    const actual = Number(actualCounts[table] ?? 0);
    const ok = expected === actual;
    out.push({
      table,
      expected,
      actual,
      ok,
      reason: ok ? undefined : `expected ${expected}, got ${actual}`,
    });
  }
  return out;
}

export function pickReceiptObject(r2: any): { key: string; size: number } | null {
  const list = Array.isArray(r2) ? r2 : [];
  const entry = list.find(
    (o) => typeof o?.key === "string" && o.key.startsWith("receipts/"),
  );
  if (!entry) return null;
  return { key: entry.key, size: Number(entry.size ?? 0) };
}

type Args = {
  dir: string;
  url: string;
  token: string;
  db: string | null;
  keep: boolean;
};

function parseArgs(argv: string[]): Args {
  const env = process.env;
  let dir = env.BACKUP_DIR ?? join(process.cwd(), "backups");
  let url = env.APP_ORIGIN ?? "";
  let token = env.BACKUP_TOKEN ?? "";
  let db: string | null = null;
  let keep = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--dir") dir = argv[++i] ?? "";
    else if (arg === "--url") url = argv[++i] ?? "";
    else if (arg === "--token") token = argv[++i] ?? "";
    else if (arg === "--db") db = argv[++i] ?? null;
    else if (arg === "--keep") keep = true;
    else if (arg === "--help" || arg === "-h") {
      console.log(
        "usage: bun run scripts/restore-drill.ts [--dir <path>] [--url <origin>] [--token <token>] [--db <scratch.db>] [--keep]",
      );
      process.exit(0);
    } else {
      console.error(`unknown argument: ${arg}`);
      process.exit(1);
    }
  }
  if (!dir) {
    console.error("missing --dir");
    process.exit(1);
  }
  return { dir: dir.replace(/\/+$/, ""), url: url.replace(/\/+$/, ""), token, db, keep };
}

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2));

  let entries: { name: string; mtimeMs: number }[] = [];
  try {
    entries = readdirSync(args.dir, { withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => {
        const full = join(args.dir, e.name);
        return { name: e.name, mtimeMs: statSync(full).mtimeMs };
      });
  } catch (error) {
    console.error(`cannot read backup dir ${args.dir}: ${(error as Error).message}`);
    return 1;
  }

  const newest = pickNewestSnapshot(entries);
  if (!newest) {
    console.error(`no snapshot (.json) found in ${args.dir}`);
    return 1;
  }
  const backupPath = join(args.dir, newest);

  let snapshot: any;
  try {
    snapshot = JSON.parse(readFileSync(backupPath, "utf8"));
  } catch (error) {
    console.error(`cannot parse ${backupPath}: ${(error as Error).message}`);
    return 2;
  }
  if (!snapshot?.meta?.counts || !snapshot?.tables) {
    console.error(`snapshot ${backupPath} is missing meta.counts or tables`);
    return 2;
  }

  const scratchPath =
    args.db ?? join(tmpdir(), `householder-restore-drill-${Date.now()}.db`);
  for (const suffix of ["", "-wal", "-shm"]) {
    try {
      unlinkSync(scratchPath + suffix);
    } catch {
      /* ignore */
    }
  }

  const { db: rawDb, wrappedDb } = createBunDb(scratchPath);
  try {
    await ensureSchema(wrappedDb);
  } catch (error) {
    console.error(`schema init failed: ${(error as Error).message}`);
    cleanupScratch(scratchPath, args.keep);
    return 2;
  }

  const insertErrors: string[] = [];
  try {
    rawDb.transaction(() => {
      for (const table of RESTORE_TABLES) {
        const rows = snapshot.tables[table];
        if (!Array.isArray(rows) || rows.length === 0) continue;
        const columns = Object.keys(rows[0]);
        if (columns.length === 0) continue;
        const sql = `INSERT INTO ${table} (${columns
          .map((c) => `"${c}"`)
          .join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`;
        const stmt = rawDb.prepare(sql);
        for (const row of rows) {
          const values = columns.map((c) =>
            row[c] === undefined ? null : row[c],
          );
          stmt.run(...values);
        }
      }
    })();
  } catch (error) {
    insertErrors.push((error as Error).message);
  }

  const actualCounts: Record<string, number> = {};
  for (const table of RESTORE_TABLES) {
    try {
      const row = rawDb.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as {
        n: number;
      };
      actualCounts[table] = Number(row?.n ?? 0);
    } catch (error) {
      actualCounts[table] = -1;
      insertErrors.push(`${table}: ${(error as Error).message}`);
    }
  }

  const comparisons = compareCounts(
    snapshot.meta.counts,
    actualCounts,
    RESTORE_TABLES,
  );

  // Fetch one receipt object through the backup endpoint.
  let objectResult: {
    key: string;
    expectedSize: number;
    actualSize: number | null;
    ok: boolean;
    status?: number;
    reason?: string;
  } | null = null;
  const receipt = pickReceiptObject(snapshot.r2);
  if (receipt) {
    if (!args.url || !args.token) {
      objectResult = {
        key: receipt.key,
        expectedSize: receipt.size,
        actualSize: null,
        ok: true,
        reason: "skipped (no --url/--token)",
      };
    } else {
      try {
        const res = await fetch(
          `${args.url}/api/backup/object?key=${encodeURIComponent(receipt.key)}`,
          { headers: { Authorization: `Bearer ${args.token}` } },
        );
        if (!res.ok) {
          objectResult = {
            key: receipt.key,
            expectedSize: receipt.size,
            actualSize: null,
            ok: false,
            status: res.status,
            reason: `HTTP ${res.status}`,
          };
        } else {
          const buf = await res.arrayBuffer();
          const ok = buf.byteLength === receipt.size;
          objectResult = {
            key: receipt.key,
            expectedSize: receipt.size,
            actualSize: buf.byteLength,
            ok,
            reason: ok
              ? undefined
              : `size mismatch: expected ${receipt.size}, got ${buf.byteLength}`,
          };
        }
      } catch (error) {
        objectResult = {
          key: receipt.key,
          expectedSize: receipt.size,
          actualSize: null,
          ok: false,
          reason: (error as Error).message,
        };
      }
    }
  }

  const countsOk = comparisons.every((c) => c.ok);
  const success =
    insertErrors.length === 0 && countsOk && (objectResult === null || objectResult.ok);

  // Report.
  console.log(`restore drill — ${backupPath}`);
  console.log(`scratch db: ${scratchPath}${args.keep ? " (kept)" : " (removed)"}`);
  console.log("");
  console.log("table                  expected  actual  status");
  for (const c of comparisons) {
    console.log(
      `${c.table.padEnd(22)} ${String(c.expected).padStart(8)}  ${String(c.actual).padStart(6)}  ${c.ok ? "OK" : "MISMATCH"}`,
    );
  }
  if (insertErrors.length) {
    console.log("");
    console.log("insert errors:");
    for (const e of insertErrors) console.log(`  - ${e}`);
  }
  console.log("");
  if (objectResult) {
    console.log(
      `receipt object: ${objectResult.key} expected=${objectResult.expectedSize} actual=${objectResult.actualSize ?? "n/a"} ${objectResult.ok ? "OK" : "MISMATCH"}${objectResult.reason ? ` (${objectResult.reason})` : ""}`,
    );
  } else {
    console.log("receipt object: none in snapshot (skipped)");
  }
  console.log("");
  console.log(success ? "DRILL PASSED" : "DRILL FAILED");

  console.log(
    `DRILL_JSON ${JSON.stringify({
      date: new Date().toISOString(),
      backupFile: newest,
      scratchPath: args.keep ? scratchPath : null,
      comparisons,
      insertErrors,
      objectResult,
      success,
    })}`,
  );

  cleanupScratch(scratchPath, args.keep);
  return success ? 0 : 2;
}

function cleanupScratch(path: string, keep: boolean): void {
  if (keep) return;
  for (const suffix of ["", "-wal", "-shm"]) {
    try {
      unlinkSync(path + suffix);
    } catch {
      /* ignore */
    }
  }
}

if (import.meta.main) {
  main()
    .then((code) => process.exit(code))
    .catch((error) => {
      console.error(`restore drill crashed: ${(error as Error).message}`);
      process.exit(2);
    });
}
