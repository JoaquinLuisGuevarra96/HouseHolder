import { makeAuth } from "../core/auth";
import { handle as coreHandle } from "../core/handler";
import { ensureSchema } from "../core/db";

interface Env {
  DB: any;
  ASSETS: any;
  FILES?: any;
  FREEBUFF_CLIENT_ID: string;
  APP_ORIGIN: string;
  FREEBUFF_ISSUER?: string;
  RESEND_API_KEY?: string;
  RESEND_FROM?: string;
  BACKUP_TOKEN?: string;
}

let schemaReady: Promise<void> | null = null;

// Auth instances own the OIDC discovery and JWKS caches. Constructing one per
// request discards those caches and forces a network round trip on every call.
let authCache: { key: string; origin: string; auth: any } | null = null;

function cachedAuth(env: Env): { origin: string; auth: any } {
  const origin = env.APP_ORIGIN || "http://127.0.0.1:8787";
  const key = `${env.FREEBUFF_CLIENT_ID || ""}\u0000${origin}\u0000${env.FREEBUFF_ISSUER || ""}`;
  if (!authCache || authCache.key !== key) {
    authCache = {
      key,
      origin,
      auth: makeAuth(env.FREEBUFF_CLIENT_ID || "", origin, env.FREEBUFF_ISSUER),
    };
  }
  return authCache;
}

export default {
  async fetch(request: Request, env: Env, ctx: any) {
    const { auth, origin } = cachedAuth(env);

    if (!schemaReady) {
      // Wrap the raw D1 binding so ensureSchema can batch the schema DDL into a
      // single round trip (the raw binding's batch takes prepared statements).
      const schemaDb = {
        prepare: (sql: string) => env.DB.prepare(sql),
        async batch(queries: { sql: string; params?: any[] }[]) {
          const stmts = queries.map((q) => {
            const stmt = env.DB.prepare(q.sql);
            return q.params && q.params.length ? stmt.bind(...q.params) : stmt;
          });
          return env.DB.batch(stmts);
        },
      };
      schemaReady = ensureSchema(schemaDb as any);
    }
    await schemaReady;

    const wrapped = auth.wrap(async (req: Request) => {
      const authRes = await auth.handle(req);
      if (authRes) return authRes;
      const url = new URL(req.url);
      if (!url.pathname.startsWith("/api/")) {
        return env.ASSETS.fetch(req);
      }
      const db = {
        prepare: (sql: string) => env.DB.prepare(sql),
        async batch(queries: { sql: string; params?: any[] }[]) {
          const stmts = queries.map((q) => {
            const stmt = env.DB.prepare(q.sql);
            return q.params && q.params.length ? stmt.bind(...q.params) : stmt;
          });
          return env.DB.batch(stmts);
        },
      };
      return coreHandle(req, {
        db,
        auth,
        origin,
        resendApiKey: env.RESEND_API_KEY,
        resendFrom: env.RESEND_FROM,
        unsubscribeSecret: env.UNSUBSCRIBE_SECRET,
        backupToken: env.BACKUP_TOKEN,
        files: env.FILES
          ? {
              async put(key, data, contentType) {
                await env.FILES.put(key, data, { httpMetadata: { contentType } });
              },
              async get(key) {
                const obj = await env.FILES.get(key);
                if (!obj) return null;
                const buf = await obj.arrayBuffer();
                return { body: new Uint8Array(buf), contentType: obj.httpMetadata?.contentType || "application/octet-stream" };
              },
              async delete(key) {
                await env.FILES.delete(key);
              },
              async list(prefix) {
                const out: { key: string; size: number; uploaded?: string; contentType?: string }[] = [];
                let cursor: string | undefined;
                do {
                  const page = await env.FILES.list({ prefix, cursor });
                  for (const obj of page.objects) {
                    out.push({
                      key: obj.key,
                      size: obj.size,
                      uploaded: obj.uploaded ? new Date(obj.uploaded).toISOString() : undefined,
                      contentType: obj.httpMetadata?.contentType,
                    });
                  }
                  cursor = page.truncated ? page.cursor : undefined;
                } while (cursor);
                return out;
              },
            }
          : undefined,
      });
    });
    return wrapped(request);
  },
};