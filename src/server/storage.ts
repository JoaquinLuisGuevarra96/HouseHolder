import { mkdirSync, writeFileSync, readFileSync, existsSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";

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
  };
}
