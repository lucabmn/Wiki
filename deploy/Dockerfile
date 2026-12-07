# syntax=docker/dockerfile:1

# Octavo: one image, one Node process (UI, API, auth, MCP, files).
# Build from the repository root:
#   docker build -f deploy/Dockerfile -t octavo .
#
# Debian slim, not Alpine: sharp and onnxruntime-node ship glibc binaries.

ARG NODE_VERSION=26.14.0

FROM node:${NODE_VERSION}-trixie-slim AS base
# Node 25+ no longer bundles corepack; install it so pnpm matches package.json#packageManager.
ARG COREPACK_VERSION=0.36.0
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH
RUN npm install --global --no-fund --no-audit corepack@${COREPACK_VERSION} \
 && corepack enable pnpm
WORKDIR /src

# Dependency layer: only the lockfile and workspace settings, so source edits do not invalidate it.
FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN corepack install \
 && pnpm fetch --frozen-lockfile --store-dir /pnpm/store

FROM deps AS build
# The onnxruntime-node CPU binaries are in the package; never download CUDA extras.
ENV ONNXRUNTIME_NODE_INSTALL=skip
COPY . .
RUN pnpm install --frozen-lockfile --offline --store-dir /pnpm/store \
 && pnpm build

FROM node:${NODE_VERSION}-trixie-slim AS runtime

ARG VERSION=dev
ARG REVISION=unknown
LABEL org.opencontainers.image.title="Octavo" \
      org.opencontainers.image.description="Self-hostable business wiki that AI assistants can read (MCP, OAuth, API keys)" \
      org.opencontainers.image.source="https://github.com/lucabmn/Wiki" \
      org.opencontainers.image.documentation="https://github.com/lucabmn/Wiki#self-hosting" \
      org.opencontainers.image.licenses="GPL-3.0" \
      org.opencontainers.image.version="${VERSION}" \
      org.opencontainers.image.revision="${REVISION}"

# tini reaps zombies and forwards SIGTERM, so `docker stop` shuts Node down cleanly.
# Unpinned on purpose: Debian security updates replace exact versions; Dependabot bumps the base image.
# The upgrade pulls Debian security fixes newer than the base image (image scanners block a deploy otherwise).
# hadolint ignore=DL3005,DL3008
RUN apt-get update \
 && apt-get upgrade --yes --no-install-recommends \
 && apt-get install --yes --no-install-recommends tini \
 && rm -rf /var/lib/apt/lists/*

# The app runs on `node` alone. The package managers bundled with the base image only add packages that
# need security updates of their own (npm's `tar`, for one), so they are removed.
RUN rm -rf /usr/local/lib/node_modules /opt/yarn-v* \
      /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg

# The only writable paths: uploads (STORAGE_DRIVER=fs) and the local embedding model cache.
# Owned by the image's unprivileged `node` user (uid 1000) so fresh named volumes inherit it.
RUN mkdir -p /data/files /data/models \
 && chown -R node:node /data

ENV NODE_ENV=production \
    PORT=3000 \
    STORAGE_FS_PATH=/data/files \
    EMBEDDING_CACHE_DIR=/data/models \
    OCTAVO_MIGRATIONS_DIR=/app/server/migrations

WORKDIR /app
# Nitro's node-server output is self-contained: bundled server, traced node_modules, migrations, public assets.
COPY --from=build --chown=root:root /src/apps/web/.output ./
COPY --chown=root:root deploy/start.mjs ./start.mjs

# uid/gid of the image's `node` user, numeric so orchestrators can verify it is non-root.
USER 1000:1000
EXPOSE 3000

# No curl in the image: Node's fetch does the probe.
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "start.mjs"]
