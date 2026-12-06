import { makeAuth } from "../core/auth";
import { handle as coreHandle } from "../core/handler";

import { db, wrappedDb } from "./db";
import { createFileStorage } from "./storage";
import { resolve } from "node:path";

const origin = process.env.APP_ORIGIN ?? "http://127.0.0.1:3000";
const auth = makeAuth(process.env.FREEBUFF_CLIENT_ID ?? "", origin, process.env.FREEBUFF_ISSUER);

const port = Number(new URL(origin).port || 3000);

// Serve UI file (Bun-specific).
const uiFile = new URL("../../public/index.html", import.meta.url);

export async function handle(req: Request): Promise<Response> {
  // Auth routes are served by auth.handle; if it returns a response, use it.
  const authRes = await auth.handle(req);
  if (authRes) return authRes;

  const url = new URL(req.url);
  if ((req.method === "GET" || req.method === "HEAD") && (url.pathname === "/" || url.pathname === "/index.html")) {
    return new Response(req.method === "HEAD" ? null : Bun.file(uiFile), {
      headers: { "Content-Type": "text/html; charset=utf-8" },
    });
  }

  // Serve other static assets from public/ (e.g. styles.css, app.js).
  if (req.method === "GET" || req.method === "HEAD") {
    const rel = url.pathname.replace(/^\/+/, "");
    if (rel && !rel.includes("..") && !rel.startsWith("api/")) {
      const file = new URL(rel, new URL("../../public/", import.meta.url));
      const f = Bun.file(file);
      if (await f.exists()) {
        return new Response(req.method === "HEAD" ? null : f);
      }
    }
  }

  return coreHandle(req, {
    db: wrappedDb,
    auth,
    origin,
    resendApiKey: process.env.RESEND_API_KEY,
    resendFrom: process.env.RESEND_FROM,
    unsubscribeSecret: process.env.UNSUBSCRIBE_SECRET,
    backupToken: process.env.BACKUP_TOKEN,
    files: createFileStorage(resolve(process.cwd(), "data", "receipts")),
  });
}

if (import.meta.main) {
  const server = Bun.serve({
    port,
    hostname: "127.0.0.1",
    fetch: auth.wrap((req: Request) => handle(req).catch((err) => {
      console.error(err);
      return new Response(JSON.stringify({ error: { code: "internal", message: "Internal error" } }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      });
    })),
  });

  console.log(`HouseHolder dev server running at http://localhost:${server.port}`);
  console.log(`Auth: ${origin} (clientId ${process.env.FREEBUFF_CLIENT_ID ? "set" : "MISSING"})`);
}