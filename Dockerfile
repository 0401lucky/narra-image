ARG NODE_BASE_IMAGE=node:24.22.1-alpine
ARG GO_BASE_IMAGE=golang:1.25-alpine

FROM ${NODE_BASE_IMAGE} AS base

ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"

RUN corepack enable

WORKDIR /app

FROM base AS deps

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./

RUN pnpm install --frozen-lockfile

FROM deps AS generated

COPY prisma ./prisma
COPY prisma.config.ts ./

ENV DATABASE_URL="postgresql://postgres:postgres@localhost:5432/narra_image?schema=public"
RUN pnpm exec prisma generate

FROM generated AS runtime-deps
COPY scripts/copy-runtime-deps.mjs scripts/migrate-deploy.mjs scripts/init-admin-owner.mjs ./scripts/
COPY scripts/lib/command-runner.mjs scripts/lib/migration-runtime.mjs scripts/lib/migration-safety.mjs ./scripts/lib/
RUN node scripts/copy-runtime-deps.mjs

FROM generated AS builder
ENV NEXT_TELEMETRY_DISABLED=1 \
    NARRA_STANDALONE=1

COPY next.config.ts tsconfig.json postcss.config.mjs ./
COPY scripts ./scripts
COPY src ./src
COPY public ./public
COPY contracts ./contracts
RUN AUTH_SECRET="docker-build-secret-4f2a1c9e7b6d5a0f8e3d2c1b0a9f8e7d" \
    APP_URL="https://narra-build.invalid" \
    BUILTIN_PROVIDER_BASE_URL="https://example.com/v1" \
    BUILTIN_PROVIDER_API_KEY="docker-build-demo-key" \
    pnpm exec next build

FROM ${GO_BASE_IMAGE} AS worker-builder

WORKDIR /src

COPY worker/go.mod worker/go.sum ./
RUN go mod download

COPY worker/ ./
RUN set -e; for cmd in worker prompt-sync rollback-preflight image-history; do \
    CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o "/out/narra-$cmd" "./cmd/$cmd"; \
    done

FROM base AS runner

ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

COPY --from=runtime-deps /app/runtime/node_modules ./node_modules
COPY --from=worker-builder /out/ ./
COPY LICENSE THIRD_PARTY_NOTICES.md prisma.config.ts ./
COPY prisma ./prisma
COPY scripts ./scripts
COPY contracts ./contracts
COPY public ./public
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static

# Existing dedicated Compose installations invoke this exact path with "start".
RUN mkdir -p node_modules/next/dist/bin && ln -s /app/server.js node_modules/next/dist/bin/next

EXPOSE 3000

STOPSIGNAL SIGTERM

HEALTHCHECK --interval=10s --timeout=3s --start-period=30s --retries=6 \
  CMD wget -qO- http://127.0.0.1:3000/api/healthz >/dev/null || exit 1

CMD ["node", "scripts/start-prod.mjs"]
