# syntax=docker/dockerfile:1
# @idrisi/worker image (Plan 04). Build from the repository root:
#   docker build -f apps/worker/Dockerfile -t idrisi-worker .
# `make up` builds it through apps/docker-compose.yml.
#
# Stage 1 installs the workspace and bundles the worker (and the migration
# runner, which the compose `migrate` service uses) into plain JavaScript.
# Stage 2 holds only Node, the bundles and the SQL migrations.

FROM node:22-alpine AS build
WORKDIR /repo
RUN corepack enable
# Fetch dependencies from the lockfile alone (package.json pins pnpm), so this layer is cached until
# the lockfile changes.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm fetch
COPY . .
RUN pnpm install --offline --frozen-lockfile
RUN node scripts/bundle.mjs apps/worker/src/main.ts /out/dist/worker.js \
 && node scripts/bundle.mjs packages/db/src/cli.ts /out/dist/migrate.js \
 && cp -r packages/db/migrations /out/migrations

FROM node:22-alpine
# Today's Alpine security updates, and no npm or corepack: the app runs with
# node alone, and npm's own bundled dependencies carry most of the base image's
# known vulnerabilities (scripts/image-scan.sh).
RUN apk upgrade --no-cache && \
    rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
      /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
ENV NODE_ENV=production
WORKDIR /app
# The migration runner reads ../migrations relative to dist/.
COPY --from=build /out/ ./
USER node
CMD ["node", "--enable-source-maps", "dist/worker.js"]
