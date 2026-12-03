# Contributing to Octavo

Thanks for contributing! This document covers how to get a development environment running and what we expect from changes.

## Prerequisites

- [Node.js](https://nodejs.org) 24.11 or newer (the current LTS is what CI uses)
- [pnpm](https://pnpm.io) 12 (the repo pins the exact version in the `packageManager` field of `package.json`)

No Docker and no Postgres server are needed for development: the app uses an embedded database (PGlite) in `.data/`.

## Setup

```bash
pnpm install          # install all workspace dependencies
pnpm db:seed          # demo workspace "Fernhill Robotics" (idempotent)
pnpm dev              # http://localhost:3000
```

Sign in as `mara@fernhill.example` (owner) with the password `octavo-demo-2026`. The other demo users and the
layout of the repository are described in the [README](README.md).

No `.env` is required for development. To change something, copy `.env.example` to `.env` at the repository root;
every variable is documented there and validated in `packages/env`.

## Checks

Run these before opening a PR — CI runs the same set:

```bash
pnpm check            # format check, lint (oxlint, type-aware) and type check, through Vite+ (`vp check`)
pnpm test             # vitest across packages (in-memory PGlite, never touches .data/)
pnpm build            # production build of apps/web into apps/web/.output
```

`pnpm exec vp check --fix` formats and applies safe lint fixes.

The docs site in `apps/site` is built standalone; see [apps/site/README.md](apps/site/README.md).

### Deployment files

If you touch anything in `deploy/` (Dockerfile, `docker-compose.yml`, `Caddyfile`, `backup.sh`) or the
`/api/health` endpoint, build and start the stack locally before pushing:

```bash
cp .env.example .env      # set DOMAIN, ACME_EMAIL, POSTGRES_PASSWORD, BETTER_AUTH_SECRET
docker compose -f deploy/docker-compose.yml up -d --build --wait
docker compose -f deploy/docker-compose.yml ps
```

CI builds the image for amd64 and arm64 on every pull request ([`.github/workflows/docker.yml`](.github/workflows/docker.yml)).

## Database changes

- Edit `packages/db/src/schema/<domain>.ts`, then run `pnpm db:generate` and commit the new migration.
- Migrations run automatically when the server starts. Never edit a migration that has shipped; add a new one.
- `pnpm db:reset` deletes the local PGlite database (stop `pnpm dev` first).

Details: [packages/db/README.md](packages/db/README.md).

## Pull requests

- Keep PRs focused; one logical change per PR.
- Include tests for behavior changes where practical.
- Make sure `pnpm check`, `pnpm test` and `pnpm build` pass.
- Describe anything a user or an operator would notice in the PR description, so it reaches the release notes.
  A new env variable, a changed default, or a new endpoint all count.
- If your change breaks one of the [public contracts](GOVERNANCE.md#releases-and-versioning)
  — the REST surface, the MCP tools, an env variable, the schema, or a compose service or volume name — say so in
  the PR description and open an issue first. Those need agreement before code.

## How decisions get made

[GOVERNANCE.md](GOVERNANCE.md) covers who merges what, which changes need
broader agreement, and what the project considers in scope. Worth two minutes
before a large PR.

## Code of Conduct

Participation is governed by the [Code of Conduct](CODE_OF_CONDUCT.md).

## Getting help

Questions about _using_ or _operating_ Octavo belong in [SUPPORT.md](SUPPORT.md) —
it lists where each kind of question goes.

## Security issues

Please do not open public issues for vulnerabilities — see [SECURITY.md](SECURITY.md).
