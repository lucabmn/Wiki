# Getting help

Octavo is maintained by volunteers. There is no commercial support contract behind
it and no guaranteed response time — please pick the channel that matches what
you need so the people who can answer actually see it.

## Where to go

| You want to…                                             | Go to                                                                                                                                                                                                                                     |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Deploy, upgrade or operate an instance                   | [Self-hosting](README.md#self-hosting) in the README, and the docs pages [Docker](apps/site/src/content/docs/self-hosting/docker.mdx), [Configuration](apps/site/src/content/docs/self-hosting/configuration.mdx), [Backups](apps/site/src/content/docs/self-hosting/backups.mdx), [Upgrades](apps/site/src/content/docs/self-hosting/upgrades.mdx) |
| Understand who can see or do what                        | [Permissions](apps/site/src/content/docs/security/permissions.mdx)                                                                                                                                                                        |
| Connect Claude, Langdock or another AI client            | [Connect AI](apps/site/src/content/docs/connect-ai/overview.mdx)                                                                                                                                                                         |
| Ask a question, or figure out whether something is a bug | [GitHub Discussions](https://github.com/lucabmn/Wiki/discussions)                                                                                                                                                                         |
| Report a reproducible bug                                | [Open an issue](https://github.com/lucabmn/Wiki/issues/new/choose)                                                                                                                                                                        |
| Propose a feature                                        | [Open an issue](https://github.com/lucabmn/Wiki/issues/new/choose)                                                                                                                                                                        |
| Report a **security vulnerability**                      | **Not** a public issue — see [SECURITY.md](SECURITY.md)                                                                                                                                                                                   |
| Contribute code                                          | [CONTRIBUTING.md](CONTRIBUTING.md)                                                                                                                                                                                                        |

## Before opening an issue

A bug report that can be reproduced gets fixed; one that cannot usually gets
closed. Please include:

- **Version** — the image tag or commit (`git rev-parse --short HEAD` in your checkout).
- **How you deployed** — `deploy/docker-compose.yml` as shipped, a modified stack, a published GHCR image,
  or `pnpm dev` / `pnpm start` from source.
- **What you expected and what happened**, with the exact error text.
- **Logs** from the app: `docker compose -f deploy/docker-compose.yml logs --tail=200 app`.
  Redact secrets — your URLs and email addresses are in there.
- **`GET /api/health`** output if anything looks like an infrastructure problem. It reports whether the
  database is reachable.

## Things that are usually configuration, not bugs

Worth checking before you write the issue:

- **The app refuses to start** → almost always configuration validation. The error names the variable
  (for example `BETTER_AUTH_SECRET` missing, too short or a placeholder).
- **Registration is refused** → by default only the very first account may sign up on a self-hosted
  instance; everyone else needs an invitation. See `AUTH_ALLOW_SIGNUP` in `.env.example`.
- **No invitation or password-reset mail arrives** → `SMTP_URL` is unset, so mail is printed to the app log
  instead of being sent.
- **No certificate / the site is unreachable** → `DOMAIN` does not resolve to the server, or ports 80 and 443
  are not reachable from the internet. `docker compose -f deploy/docker-compose.yml logs caddy` says which.
- **Search only finds exact words** → the local embedding model could not be downloaded or loaded, and search
  fell back to keyword-only. The app log has a warning naming the cause.

## What we cannot help with

- Running Docker, DNS, or a mail server. Those are prerequisites; we can point
  at the relevant setting, but not debug your infrastructure.
- Restoring a deployment with no backups. Please read
  [Backups](apps/site/src/content/docs/self-hosting/backups.mdx) _before_ you need it.
- Private forks with modifications, unless the problem reproduces on `main`.
