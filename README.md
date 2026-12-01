# Working Title: HouseHolder
A general household management application.

## Development (walking skeleton)

Requires Bun (https://bun.sh) and Node (bundled with Freebuff Desktop).

Bun/SQLite (fast local dev + tests):

```sh
bun install
bun run dev    # serves UI + API at http://127.0.0.1:3000
bun run test   # in-memory SQLite
```

Cloudflare Worker + D1 (wrangler dev, port 8787):

```sh
PATH="$FREEBUFF_BUN_DIR:$PATH" node node_modules/wrangler/bin/wrangler.js dev
# or: bun run dev:worker  (requires node on PATH)
```

Set `FREEBUFF_CLIENT_ID` in `wrangler.toml` `[vars]` (or `.dev.vars`) for real sign-in.

Auth uses @freebuff/auth (OIDC). Set these env vars before running:

- `FREEBUFF_CLIENT_ID` — public client ID for a development environment (register via `npx @freebuff/auth register --environment development --redirect-uri http://127.0.0.1:3000/auth/freebuff/callback`, or `sites_enable_auth` for a Freebuff Site).
- `APP_ORIGIN` — canonical origin, e.g. `http://127.0.0.1:3000` (default).
- `FREEBUFF_ISSUER` — optional; defaults to `https://freebuff.com/oidc`.

Without `FREEBUFF_CLIENT_ID`, all protected routes return 401 (safe default).
Data is stored in `./data/householder.db` (SQLite; override with `DB_PATH`).