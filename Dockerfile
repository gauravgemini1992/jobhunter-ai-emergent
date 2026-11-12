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

# ---------- migration-deps: dependencies private to the scripts/migration CLI ----------
# `mongodb-memory-server` (imported directly by emergent-production-restore-gate.mjs
# and disposable-restore-target.mjs, not just by their smoke tests) used to live in
# the root package.json and, for a while, was moved from devDependencies to
# dependencies there (commit aeaa4c5) in an attempt to fix exactly the runtime
# failure this stage exists to close. That move didn't work, and couldn't have:
# `output: "standalone"` doesn't copy the full node_modules into
# .next/standalone — it copies only what Next's file tracer finds reachable from
# an actually-traced app route/page, plus anything named in
# next.config.js's serverExternalPackages (which is how the app's own `mongodb`
# usage gets included). scripts/migration is never on that traced graph at all —
# it's plain CLI tooling, added to the runtime image via its own explicit COPY
# below for the same reason (see that COPY's comment) — so neither the
# dependencies/devDependencies split nor serverExternalPackages could ever put
# mongodb-memory-server where the tracer can't see it needs to look. The real fix
# is this: give scripts/migration its own tiny, explicit, independently-installed
# dependency set, exactly as self-contained as the source-file COPY already
# treats it, rather than hoping Next's app-focused tracing incidentally covers it.
#
# `mongodb` is pinned here to the EXACT same version as the root app (6.6.0, not
# a caret range) so migration's own `import { MongoClient } from 'mongodb'`
# resolves to the identical driver build the rest of this codebase (notably
# lib/destination-identity.mjs's host-parsing, which depends on this driver
# version's own `.options.hosts`/`.options.srvHost` shape) was already tested
# against — not whatever newer mongodb version mongodb-memory-server-core's own
# ^7.x dependency range would otherwise hoist here. mongodb-memory-server-core
# still resolves its own required ^7.x mongodb privately, nested under its own
# node_modules, where that pin doesn't reach — confirmed via a real local
# install: top-level node_modules/mongodb stays 6.6.0, and
# node_modules/mongodb-memory-server-core/node_modules/mongodb carries the 7.x
# copy on its own. That's correct dependency isolation, not a conflict.
#
# `yarn install` here also downloads a real mongod binary (mongodb-memory-
# server-core's postinstall step, ~210MB uncompressed) — needed at RUNTIME,
# not just install time: the migration tool actually launches a disposable
# local mongod process to stage data into before migrate.mjs's existing
# pipeline takes over (see lib/emergent-export-adapter.mjs's header, and
# scripts/migration/lib/disposable-mongo.mjs).
#
# CORRECTION (Sept 2026, found while fixing the /home/nextjs EACCES bug --
# see disposable-mongo.mjs's own header for the full writeup): this
# paragraph used to claim that postinstall download gets cached under
# node_modules/.cache, and that baking it into the image this way meant a
# live migration run would never depend on a fresh runtime download. Neither
# half of that held up: this stage runs as root with no HOME override, so
# mongodb-memory-server-core's own default (an install-time env var it sets
# pointing at `<homedir>/.cache/mongodb-binaries`) sends the download to
# /root/.cache — confirmed by an actual install in a root shell — not
# anywhere under node_modules. Only /app/scripts/migration/node_modules
# itself is copied into the runner stage below, so that downloaded binary
# is NOT currently carried into the runtime image, and the live migration
# run DOES still depend on a real network fetch the first time it runs in
# any given container. disposable-mongo.mjs fixes the bug this caused (that
# fetch failing closed with a permission error rather than a network one)
# by giving it somewhere writable to land; it does not eliminate the fetch
# itself. Actually baking a pre-warmed binary into the runtime image so no
# live download is ever needed remains open — a real, separate follow-up,
# not something either this stage or disposable-mongo.mjs does today.
FROM node:22-bookworm-slim AS migration-deps
WORKDIR /app/scripts/migration
COPY scripts/migration/package.json scripts/migration/yarn.lock ./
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
# The public Razorpay key id (the publishable half; the key SECRET is never a build arg) decides whether the
# pages that sell the plans say "Payments are opening soon": the footer on every page, the home page and the
# FAQ. Those three are built into the site (packages/seo/video-interview.js: paymentsEnabledAtBuild), so the
# value has to reach `next build`, or the pages could say one thing while the Pricing pages (which read the
# key on each request) say another. When the key is added to, or removed from, the Render dashboard, the
# site has to be built again ("Save, rebuild, and deploy"), not only restarted. Unset gives an empty string,
# which counts as "no key", exactly as an unset variable does.
ARG NEXT_PUBLIC_RAZORPAY_KEY_ID
# The Google Analytics measurement ID and the Microsoft Clarity project ID are public identifiers (anyone can read
# them in the page source of any site that uses them), not secrets. packages/ui/analytics/AnalyticsProviders.jsx
# reads them as process.env.NEXT_PUBLIC_GA_ID and process.env.NEXT_PUBLIC_CLARITY_ID, and Next.js replaces those
# with the literal text at `next build`. Render hands a dashboard variable to a Docker build only when a matching
# ARG is declared, so without these two lines the IDs saved in the dashboard never reached the build (found live
# on 9 November 2026: both were saved, the site was rebuilt, and the bundle still had neither). When either ID is
# added, changed or removed in the dashboard, the site has to be built again ("Save, rebuild, and deploy"), not
# only restarted. Unset gives an empty string, which the loader treats as "not configured": nothing is loaded and
# nothing is sent to either service.
ARG NEXT_PUBLIC_GA_ID
ARG NEXT_PUBLIC_CLARITY_ID
ENV NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=$NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY \
    NEXT_PUBLIC_BASE_URL=$NEXT_PUBLIC_BASE_URL \
    NEXT_PUBLIC_CLERK_SIGN_IN_URL=$NEXT_PUBLIC_CLERK_SIGN_IN_URL \
    NEXT_PUBLIC_CLERK_SIGN_UP_URL=$NEXT_PUBLIC_CLERK_SIGN_UP_URL \
    NEXT_PUBLIC_CLERK_AFTER_SIGN_IN_URL=$NEXT_PUBLIC_CLERK_AFTER_SIGN_IN_URL \
    NEXT_PUBLIC_CLERK_AFTER_SIGN_UP_URL=$NEXT_PUBLIC_CLERK_AFTER_SIGN_UP_URL \
    NEXT_PUBLIC_RAZORPAY_KEY_ID=$NEXT_PUBLIC_RAZORPAY_KEY_ID \
    NEXT_PUBLIC_GA_ID=$NEXT_PUBLIC_GA_ID \
    NEXT_PUBLIC_CLARITY_ID=$NEXT_PUBLIC_CLARITY_ID \
    CORS_ORIGINS=$CORS_ORIGINS \
    NEXT_ALLOWED_ORIGINS=$NEXT_ALLOWED_ORIGINS \
    ALLOW_IFRAME_EMBED=$ALLOW_IFRAME_EMBED
RUN yarn build

# ---------- runner: minimal runtime image ----------
FROM node:22-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
# Runtime needs the shared libraries (not the -dev headers) for the
# already-compiled `canvas` native binding to load: libcairo2 libpango-1.0-0
# libpangocairo-1.0-0 libjpeg62-turbo libgif7 librsvg2-2.
#
# libcurl4 + libssl3 (Sept 2026, found the same way as the EACCES bug below
# -- a real Render Shell run, not guessed): once the EACCES fix let the
# disposable mongod's binary actually download and extract, starting it
# failed with `error while loading shared libraries: libcurl.so.4: cannot
# open shared object file`. Root-cause, confirmed by disassembling the real
# binary rather than assuming: this base image (node:22-bookworm-slim) does
# not install libcurl or OpenSSL's shared libraries by default, but the
# actual mongod 8.x Linux binary dynamically links against them.
# Downloaded the exact debian12 build MongoDB ships for the pinned version
# (scripts/migration's mongodb-memory-server-core resolves to MongoDB
# 8.2.6, and this image's own OS-detection -- confirmed live -- resolves to
# "debian12", so `mongodb-linux-x86_64-debian12-8.2.6.tgz` is the literal
# binary this container runs) and ran `readelf -d`/`ldd` against it
# directly: its NEEDED shared libraries beyond the C library/runtime
# (libc.so.6, libm.so.6, libgcc_s.so.1, ld-linux-x86-64.so.2 -- always
# present -- and libresolv.so.2, part of glibc, also always present) are
# exactly libcurl.so.4, libssl.so.3, and libcrypto.so.3 -- no others.
# Reproduced the reported failure for real in a container built with only
# the package list above (the exact `error while loading shared libraries:
# libcurl.so.4` Gaurav reported, byte for byte), then confirmed via `ldd`
# that libssl.so.3/libcrypto.so.3 were ALSO unresolved and would have been
# the next sequential failure after fixing only libcurl -- so both are
# fixed here together rather than one bug report at a time. On Debian 12,
# libcurl.so.4 is provided by the `libcurl4` package and libssl.so.3 +
# libcrypto.so.3 are both provided by the single `libssl3` package
# (confirmed via `dpkg -L` after a real install, not assumed from the
# package names) -- both are the runtime-only packages (not
# libcurl4-openssl-dev or libssl-dev, which are build-time headers this
# image never needs). Re-verified after adding them: the same real
# debian12 mongod 8.2.6 binary starts and accepts connections as the
# non-root `nextjs` user in a freshly built image (see
# scripts/migration/smoke-test-mongod-runtime-libs.mjs).
#
# The `nextjs` system user created here has no home directory on disk (its
# /etc/passwd HOME still resolves to /home/nextjs, which nothing ever
# creates or grants it write access to) -- confirmed live, this is exactly
# what a real Render Shell run of the migration confirm pipeline hit:
# `EACCES: permission denied, mkdir '/home/nextjs'` from mongodb-memory-
# server trying to create its default, home-directory-relative binary cache
# (see scripts/migration/lib/disposable-mongo.mjs for the full root-cause
# writeup). The mkdir+chown below pre-creates the writable directory that
# module points mongodb-memory-server at instead, so `nextjs` never has to
# create it itself at runtime. This is defense-in-depth, not strictly load-
# bearing: /tmp is already mode 1777 (world-writable, sticky bit) on this
# base image, so `nextjs` could create /tmp/mongodb-binaries itself even
# without this -- but pre-creating it here means that never depends on the
# base image's /tmp permissions staying what they are today, and needs no
# chmod/chown from an operator either way.
RUN apt-get update && apt-get install -y --no-install-recommends \
      libcairo2 libpango-1.0-0 libpangocairo-1.0-0 libjpeg62-turbo libgif7 librsvg2-2 \
      libcurl4 libssl3 \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --system --gid 1001 nodejs \
    && useradd --system --uid 1001 --gid nodejs nextjs \
    && mkdir -p /tmp/mongodb-binaries \
    && chown nextjs:nodejs /tmp/mongodb-binaries

COPY --from=builder /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
# Phase 6C/6D — the Phase 6 migration/verification tooling under
# scripts/migration (check-destination-connectivity.mjs, migrate.mjs, the
# Emergent-export adapter, etc.) is a set of standalone CLI scripts that
# nothing in app/ or services/ ever imports — Next.js's `output: "standalone"`
# file tracer only follows imports actually reachable from a page/API route,
# so it has no way to know these files exist and silently never includes
# them in .next/standalone (confirmed empirically: a real `yarn build` in
# this repo produces a .next/standalone with no `scripts/` directory at
# all, the same "tracer can't see it" gap already documented three times
# over in next.config.js's outputFileTracingIncludes comments — except
# that setting only helps files reachable via a *traced* runtime
# fs.readFileSync path, not entirely untraced top-level CLI tooling like
# this, which needs its own explicit COPY here instead). This line is
# additive only: it does not change what Next.js serves, does not run
# anything, and copies no credentials (there are none in this directory —
# every script here reads its Mongo URI from an environment variable that
# must already exist in the target shell, exactly like the app's own
# MONGO_URL already does).
COPY --from=builder --chown=nextjs:nodejs /app/scripts/migration ./scripts/migration
# The migration CLI's own node_modules (mongodb-memory-server and its
# resolved dependency tree — NOT including a pre-cached mongod binary; see
# the migration-deps stage's own "CORRECTION" comment above for why) — see
# the migration-deps stage above for why this can't come from Next's
# standalone tracer or from the app's own node_modules the way `mongodb`
# itself does.
COPY --from=migration-deps --chown=nextjs:nodejs /app/scripts/migration/node_modules ./scripts/migration/node_modules
# Build-time proof (Task 4C/6D item 11) that the copy above actually
# landed where the operator runbook expects it. Fails the image build
# loudly, immediately, if this ever regresses (e.g. someone renames
# scripts/migration later and forgets to update the COPY line above) —
# far earlier and more reliably than discovering it the next time someone
# opens a Render Shell to run a verification command.
RUN test -f ./scripts/migration/check-destination-connectivity.mjs \
    && echo "OK: scripts/migration/check-destination-connectivity.mjs present in runtime image" \
    || (echo "FATAL: scripts/migration was not copied into the runtime image — see the COPY line above this RUN step in the Dockerfile" && exit 1)
# Build-time proof that the migration CLI's actual runtime dependency graph
# resolves in THIS image — not just that the source files exist (the check
# above) or that mongodb-memory-server was installed somewhere in some build
# stage. See verify-runtime-deps.mjs's own header for exactly what this does
# and does not exercise, and why disposable-restore-target.mjs is
# deliberately not part of it. This is exactly the failure mode a prior
# deploy hit live in Render Shell (ERR_MODULE_NOT_FOUND: mongodb-memory-server)
# — this check exists so that regression fails the BUILD instead of surfacing
# the next time an operator opens a shell to run a real migration.
RUN node ./scripts/migration/verify-runtime-deps.mjs

USER nextjs
EXPOSE 3000
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

# Oct 2026 production-OOM fix -- runtime memory settings for Render's 512MB
# (0.5 CPU) instance. Context: the web process was OOM-killed every 3-8 hours,
# always during the hourly in-process company-source ingestion run (evidence
# and the code-level fixes: services/jobs/sources/company-source.service.js).
#  * MALLOC_ARENA_MAX=2: glibc gives every thread its own malloc arena and
#    rarely hands freed memory back. The ingestion run does TLS, gzip and BSON
#    work on libuv worker threads; in an offline replay of the production load
#    (encrypted + compressed responses, simulated 512MB container, 4 runs each)
#    capping the arenas at 2 lowered the ORIGINAL code's resting RSS by ~40MB
#    and its peaks by ~25MB on average. Nothing else this image runs is
#    sensitive to it.
#  * --max-old-space-size=256 (CMD below, server process only so the migration
#    CLIs run from a Render Shell are not capped): an explicit V8 heap ceiling.
#    Node 22 derives ~259MB by itself when it can read a 512MB cgroup limit
#    (checked against a simulated one), so on a normal container this changes
#    nothing; it just makes the ceiling deterministic instead of depending on
#    what the platform exposes. It is a ceiling, not the fix. If this service
#    is ever moved to a bigger instance, raise or drop it (Render dashboard ->
#    Docker Command overrides this CMD without a code change).
#  * --expose-gc (Nov 2026, push40): makes global.gc() exist so the hourly
#    ingestion run can do ONE full garbage collection after it finishes and log
#    the memory before and after it (services/jobs/sources/memory-report.js,
#    the `ingestion heap` line). Nothing else calls gc(): the memory guard's own
#    call is switched off in the service (gc: null). COMPANY_SOURCE_POST_PULL_GC=off
#    skips the collection without a code change.
#  * MALLOC_MMAP_THRESHOLD_=65536 / MALLOC_TRIM_THRESHOLD_=131072 (Nov 2026):
#    MALLOC_ARENA_MAX stopped the kills, but the resting RSS still sticks. On
#    12 Nov the hourly `ingestion memory` line showed the process keeping about
#    330MB between runs while heapUsed stayed near 158MB, and after the 18:00
#    run the container stayed at 325MB instead of dropping to about 278MB as it
#    had after the 17:00 run; the memory guard (soft ceiling 358MB) then slowed
#    that run 42 times and 66 of 213 boards missed the 255s run deadline.
#    Likely cause (glibc behaviour): the first time a large mmap'd block is
#    freed, glibc raises its mmap threshold (up to 32MB), and from then on
#    multi-MB response buffers are carved out of the arena heap, which
#    fragments and is rarely handed back. Setting both thresholds explicitly
#    switches that dynamic adjustment off: blocks of 64KB and up stay mmap'd
#    and go back to the OS the moment they are freed. Offline replay (TLS +
#    gzip, 240 boards x 5 consecutive runs, Node 22, one CPU, 150MB of ballast
#    standing in for Next.js, global.gc() after each run): resting RSS after a
#    run 346-362MB and ratcheting up about 4MB per run with MALLOC_ARENA_MAX=2
#    alone, against 320-327MB and nearly flat (about +1MB per run) with these
#    thresholds; peak 354-371MB against 344-349MB; same wall time (24-29s).
#    Thresholds of 32KB/64KB were no better (326-331MB). LD_PRELOAD=libjemalloc
#    gave 284-292MB resting but no lower peak and adds a native dependency, so
#    it is not used. Nothing in the code depends on these variables: removing
#    them restores the old behaviour.
ENV MALLOC_ARENA_MAX=2 \
    MALLOC_MMAP_THRESHOLD_=65536 \
    MALLOC_TRIM_THRESHOLD_=131072

# Next.js standalone output writes server.js at the project root.
CMD ["node", "--max-old-space-size=256", "--expose-gc", "server.js"]
