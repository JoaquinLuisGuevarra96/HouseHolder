import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";

import type { FileStorage } from "../core/handler.ts";

export function createFileStorage(root: string): FileStorage {
  const base = root;
  return {
    async put(key, data, _contentType) {
      const path = join(base, key);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, data);
    },
    async get(key) {
      const path = join(base, key);
      if (!existsSync(path)) return null;
      const buf = readFileSync(path);
      return { body: new Uint8Array(buf) };
    },
    async delete(key) {
      const path = join(base, key);
      if (existsSync(path)) unlinkSync(path);
    },
    // Mirrors the Worker's R2 listing closely enough for the backup inventory:
    // keys are prefix-filtered, POSIX-separated and returned in a stable order.
    async list(prefix = "") {
      if (!existsSync(base)) return [];
      const out: { key: string; size: number; uploaded?: string }[] = [];
      const walk = (dir: string) => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
          const full = join(dir, entry.name);
          if (entry.isDirectory()) {
            walk(full);
            continue;
          }
          const key = relative(base, full).split(sep).join("/");
          if (!key.startsWith(prefix)) continue;
          const stat = statSync(full);
          out.push({ key, size: stat.size, uploaded: stat.mtime.toISOString() });
        }
      };
      walk(base);
      return out.sort((a, b) => a.key.localeCompare(b.key));
    },
  };
}
