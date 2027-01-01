# syntax=docker/dockerfile:1
# @idrisi/web image: the map as a self-contained Next.js server. Build from the
# repository root:
#   docker build -f apps/web/Dockerfile -t idrisi-web .
# Settings (NEXT_PUBLIC_API_URL, NEXT_PUBLIC_OIDC_ISSUER, ...) are read when the
# server renders a page, not at build time (src/lib/config.ts), so one image
# serves any environment.

FROM node:22-alpine AS build
WORKDIR /repo
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm fetch
COPY . .
RUN pnpm install --offline --frozen-lockfile
ENV NEXT_TELEMETRY_DISABLED=1 NEXT_OUTPUT=standalone
RUN pnpm -F @idrisi/web build

FROM node:22-alpine
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
WORKDIR /app
COPY --from=build /repo/apps/web/.next/standalone ./
COPY --from=build /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=build /repo/apps/web/public ./apps/web/public
USER node
EXPOSE 3000
HEALTHCHECK --interval=5s --timeout=3s --start-period=10s --retries=5 \
  CMD wget -qO- http://127.0.0.1:3000/api/healthz >/dev/null || exit 1
CMD ["node", "apps/web/server.js"]
