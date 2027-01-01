# syntax=docker/dockerfile:1
# @idrisi/api image (Plan 04). Build from the repository root:
#   docker build -f apps/api/Dockerfile -t idrisi-api .
# `make up` builds it through apps/docker-compose.yml.
#
# Stage 1 installs the workspace and bundles the API into plain JavaScript.
# Stage 2 holds only Node and the bundle.

FROM node:22-alpine AS build
WORKDIR /repo
RUN corepack enable
# Fetch dependencies from the lockfile alone (package.json pins pnpm), so this layer is cached until
# the lockfile changes.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm fetch
COPY . .
RUN pnpm install --offline --frozen-lockfile
RUN node scripts/bundle.mjs apps/api/src/main.ts /out/dist/api.js

FROM node:22-alpine
# Today's Alpine security updates, and no npm or corepack: the app runs with
# node alone, and npm's own bundled dependencies carry most of the base image's
# known vulnerabilities (scripts/image-scan.sh).
RUN apk upgrade --no-cache && \
    rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
      /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /out/ ./
USER node
EXPOSE 4000
HEALTHCHECK --interval=5s --timeout=3s --start-period=10s --retries=5 \
  CMD wget -qO- http://127.0.0.1:4000/healthz >/dev/null || exit 1
CMD ["node", "--enable-source-maps", "dist/api.js"]
