# Security Policy

## Reporting a Vulnerability

Please do **not** report security vulnerabilities through public GitHub issues, discussions, or pull requests.

Instead, report them privately via [GitHub Security Advisories](https://docs.github.com/en/code-security/security-advisories/guidance-on-reporting-and-writing-information-about-vulnerabilities/privately-reporting-a-security-vulnerability): open the repository's **Security** tab and click **Report a vulnerability**.

Please include as much of the following as you can:

- A description of the vulnerability and its impact
- Steps to reproduce (proof of concept if possible)
- Affected component (app/package) and version or commit
- Any suggested mitigation or fix

## What to expect

- We will acknowledge your report within 7 days.
- We will keep you informed while we investigate and work on a fix.
- Once a fix is released, we will credit you in the advisory unless you prefer to remain anonymous.

## Scope

This policy covers the code in this repository. Vulnerabilities in third-party dependencies should be reported upstream, but feel free to notify us as well if they affect this project.

## Security model

Octavo is one Node process serving the UI, the API, authentication, the MCP endpoint and files. In short:

- Every request is authorised on the server against the caller's workspace role and space membership. AI clients
  (MCP and the REST API, authenticated with OAuth or `oct_` API keys) go through the same checks as the web UI, and an
  admin can switch AI access, and AI write access, off per workspace.
- API keys are stored hashed. Writes are recorded in an append-only audit log.
- Responses carry a nonce-based Content Security Policy, HSTS on HTTPS, `nosniff`, a Referrer-Policy, a
  Permissions-Policy and COOP. Session cookies are HttpOnly, SameSite=Lax and Secure on HTTPS; state-changing cookie
  requests must come from the configured `APP_URL` origin.
- In production the server refuses to start with a missing or placeholder `BETTER_AUTH_SECRET`.
- The Docker stack in `deploy/` runs the app as a non-root user on a read-only root filesystem with all Linux
  capabilities dropped, and does not publish the database to the host.

The full description, including what an operator is responsible for, is in the
[security overview](apps/site/src/content/docs/security/overview.mdx). A report showing that the code does not do what
this section says is a vulnerability report.

## Supported versions

Security fixes are applied to the latest release / `main` branch.
