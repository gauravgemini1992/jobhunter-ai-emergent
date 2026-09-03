# NotCookedJobs — independent, Emergent-free production image.
#
# NOT build-tested against a live Docker daemon in the session that wrote
# this (no daemon was available in that sandbox) -- validate with
# `docker build .` in a real environment before relying on it. Written
# against the standard Next.js `output: "standalone"` Docker pattern, with
# one deliberate addition: the `canvas` native module (a transitive
# dependency of `unpdf`, used for PDF parsing) needs system cairo/pango
# libraries to build and run -- confirmed missing in the audit sandbox
# (Phase 1), which is exactly the kind of silent-degradation risk this
# Dockerfile exists to close. Package names below are node-canvas's own
# documented Debian/Ubuntu requirements.

# ---------- deps: install dependencies once, cached across builds ----------
FROM node:22-bookworm-slim AS deps
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends \
      python3 make g++ pkg-config \
      libcairo2-dev libpango1.0-dev libjpeg-dev libgif-dev librsvg2-dev \
    && rm -rf /var/lib/apt/lists/*
COPY package.json yarn.lock ./
RUN yarn install --frozen-lockfile

# ---------- builder: produce the standalone build ----------
FROM node:22-bookworm-slim AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# NEXT_PUBLIC_* vars are inlined into the client bundle at build time, so
# they must be supplied as build args (via `--build-arg` or your platform's
# build-time secrets), not just as runtime env vars, or the deployed app
# will silently ship with a missing publishable key.
ARG NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY
ARG NEXT_PUBLIC_BASE_URL
ARG NEXT_PUBLIC_CLERK_SIGN_IN_URL=/sign-in
ARG NEXT_PUBLIC_CLERK_SIGN_UP_URL=/sign-up
ARG NEXT_PUBLIC_CLERK_AFTER_SIGN_IN_URL=/dashboard
ARG NEXT_PUBLIC_CLERK_AFTER_SIGN_UP_URL=/dashboard
# Same build-time requirement applies to these three: next.config.js reads
# them inside its async headers()/experimental.serverActions config, which
# Next.js evaluates once during `next build` to produce the static
# routes-manifest — not per-request. Without passing them through as build
# args here, they are undefined during the build regardless of what's set
# as a runtime env var on the platform, and the app silently falls back to
# next.config.js's hardcoded defaults (same-origin CORS, frame-ancestors
# 'self'). That gap (values set in the platform dashboard having no effect
# on the built app) was confirmed live, pre-fix, against both the
# validation and production Render services (Sept 2026). The fix below —
# declaring them as ARG here, mirroring the NEXT_PUBLIC_* pattern — has NOT
# itself been deployed or live-verified as of this commit; it follows
# Render's documented Docker build-arg behavior (any dashboard env var is
# passed through automatically when a matching ARG is declared, per
# render.com/docs/docker — not limited to NEXT_PUBLIC_* names) and this
# repo's own already-working NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY precedent
# above. Confirm live after the next real deploy before relying on this
# comment as proof. Non-secret values only — safe as build args.
ARG CORS_ORIGINS
ARG NEXT_ALLOWED_ORIGINS
ARG ALLOW_IFRAME_EMBED
ENV NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=$NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY \
    NEXT_PUBLIC_BASE_URL=$NEXT_PUBLIC_BASE_URL \
    NEXT_PUBLIC_CLERK_SIGN_IN_URL=$NEXT_PUBLIC_CLERK_SIGN_IN_URL \
    NEXT_PUBLIC_CLERK_SIGN_UP_URL=$NEXT_PUBLIC_CLERK_SIGN_UP_URL \
    NEXT_PUBLIC_CLERK_AFTER_SIGN_IN_URL=$NEXT_PUBLIC_CLERK_AFTER_SIGN_IN_URL \
    NEXT_PUBLIC_CLERK_AFTER_SIGN_UP_URL=$NEXT_PUBLIC_CLERK_AFTER_SIGN_UP_URL \
    CORS_ORIGINS=$CORS_ORIGINS \
    NEXT_ALLOWED_ORIGINS=$NEXT_ALLOWED_ORIGINS \
    ALLOW_IFRAME_EMBED=$ALLOW_IFRAME_EMBED
RUN yarn build

# ---------- runner: minimal runtime image ----------
FROM node:22-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
# Runtime needs the shared libraries (not the -dev headers) for the
# already-compiled `canvas` native binding to load.
RUN apt-get update && apt-get install -y --no-install-recommends \
      libcairo2 libpango-1.0-0 libpangocairo-1.0-0 libjpeg62-turbo libgif7 librsvg2-2 \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --system --gid 1001 nodejs \
    && useradd --system --uid 1001 --gid nodejs nextjs

COPY --from=builder /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static

USER nextjs
EXPOSE 3000
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

# Next.js standalone output writes server.js at the project root.
CMD ["node", "server.js"]
