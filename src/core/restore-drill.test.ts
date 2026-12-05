import { describe, test, expect } from "bun:test";

import {
  pickNewestSnapshot,
  compareCounts,
  pickReceiptObject,
} from "../../scripts/restore-drill.ts";

describe("restore-drill helpers", () => {
  test("pickNewestSnapshot prefers the newest dated householder snapshot", () => {
    const entries = [
      { name: "householder-2026-12-01.json", mtimeMs: 1 },
      { name: "householder-2026-12-03.json", mtimeMs: 2 },
      { name: "householder-2026-12-02.json", mtimeMs: 3 },
      { name: "notes.json", mtimeMs: 99 },
    ];
    expect(pickNewestSnapshot(entries)).toBe("householder-2026-12-03.json");
  });

  test("pickNewestSnapshot returns null when there are no json files", () => {
    expect(pickNewestSnapshot([{ name: "backup.log", mtimeMs: 1 }])).toBeNull();
  });

  test("pickNewestSnapshot falls back to mtime for non-dated json", () => {
    const entries = [
      { name: "snap-a.json", mtimeMs: 10 },
      { name: "snap-b.json", mtimeMs: 20 },
    ];
    expect(pickNewestSnapshot(entries)).toBe("snap-b.json");
  });

  test("compareCounts reports matching and mismatched tables", () => {
    const res = compareCounts(
      { households: 2, tasks: 5, memberships: 2 },
      { households: 2, tasks: 4, memberships: 2 },
      ["households", "tasks", "memberships"],
    );
    expect(res.find((r) => r.table === "households")?.ok).toBe(true);
    const t = res.find((r) => r.table === "tasks");
    expect(t?.ok).toBe(false);
    expect(t?.reason).toBe("expected 5, got 4");
    expect(res.find((r) => r.table === "memberships")?.ok).toBe(true);
  });

  test("pickReceiptObject selects the first receipts/ entry", () => {
    const r2 = [
      { key: "backups/x.json", size: 1 },
      { key: "receipts/a.png", size: 3, contentType: "image/png" },
      { key: "receipts/b.pdf", size: 5 },
    ];
    expect(pickReceiptObject(r2)).toEqual({ key: "receipts/a.png", size: 3 });
  });

  test("pickReceiptObject returns null when no receipt entry", () => {
    expect(pickReceiptObject([{ key: "backups/x.json", size: 1 }])).toBeNull();
    expect(pickReceiptObject(null)).toBeNull();
  });
});
