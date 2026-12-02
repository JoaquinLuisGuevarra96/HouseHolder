import { makeAuth } from "../core/auth";
import { handle as coreHandle } from "../core/handler";
import { ensureSchema } from "../core/db";

interface Env {
  DB: any;
  ASSETS: any;
  FREEBUFF_CLIENT_ID: string;
  APP_ORIGIN: string;
  FREEBUFF_ISSUER?: string;
  RESEND_API_KEY?: string;
  RESEND_FROM?: string;
}

let schemaReady: Promise<void> | null = null;

export default {
  async fetch(request: Request, env: Env, ctx: any) {
    const origin = env.APP_ORIGIN || "http://127.0.0.1:8787";
    const auth = makeAuth(env.FREEBUFF_CLIENT_ID || "", origin, env.FREEBUFF_ISSUER);

    if (!schemaReady) {
      schemaReady = ensureSchema(env.DB);
    }
    await schemaReady;

    const wrapped = auth.wrap(async (req: Request) => {
      const authRes = await auth.handle(req);
      if (authRes) return authRes;
      const url = new URL(req.url);
      if (!url.pathname.startsWith("/api/")) {
        return env.ASSETS.fetch(req);
      }
      return coreHandle(req, {
        db: env.DB,
        auth,
        origin,
        resendApiKey: env.RESEND_API_KEY,
        resendFrom: env.RESEND_FROM,
      });
    });
    return wrapped(request);
  },
};