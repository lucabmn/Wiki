// Container entry point. Docker Compose only interpolates the `.env` next to the compose file, while
// Octavo keeps its single `.env` at the repository root and hands it to the container as `env_file`.
// So the derived settings are computed here: APP_URL from DOMAIN, DATABASE_URL from POSTGRES_PASSWORD
// (host `db`, user and database `octavo`, as in deploy/docker-compose.yml). Explicit values always win.
const env = process.env;

if (!env.APP_URL && env.DOMAIN) env.APP_URL = `https://${env.DOMAIN}`;

if (!env.DATABASE_URL && env.POSTGRES_PASSWORD) {
  const password = encodeURIComponent(env.POSTGRES_PASSWORD);
  env.DATABASE_URL = `postgres://octavo:${password}@db:5432/octavo`;
}

await import("./server/index.mjs");
