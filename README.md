# Working Title: HouseHolder
A general household management application.

## Development (walking skeleton)

Requires Bun (https://bun.sh).

```sh
bun install   # no external deps; safe to skip
bun run dev   # serves UI + API at http://localhost:3000
```

Dev auth is a stub (`dev@example.com` / household `dev-household`). Replace with @freebuff/auth before any real deployment.
Data is stored in `./data/householder.db` (SQLite; override with `DB_PATH`).