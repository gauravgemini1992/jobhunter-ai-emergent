// Comma-separated env override supported for both allowed origins list.
const parseList = (s) => (s || '').split(',').map(x => x.trim()).filter(Boolean)

// Hosts that this app can be reached at (preview + production + custom domain).
// Keep this list explicit — do NOT use '*' in production once the app has real users.
//
// Sept 2026 fix: TWO different Next.js config surfaces read from these
// hosts below, and they use TWO different, INCOMPATIBLE entry formats
// (ground-truthed against the real Next.js 15.5.18 docs, not assumed):
//   - allowedDevOrigins matches ONLY the Origin header's hostname — no
//     scheme, no port (a 'host:port' entry never matches anything, ever,
//     silently — the docs are explicit: "Write your entries that way too,
//     without https:// and without a port").
//   - experimental.serverActions.allowedOrigins matches the Origin header's
//     full host — hostname AND port TOGETHER whenever the origin carries
//     one (the docs' own table: entry 'my-proxy.com' does NOT match
//     'my-proxy.com:8443' — the port has to be written out).
// This file used to share ONE array (with ':3000' suffixes, for the local-
// dev entries) for both. That satisfies neither correctly for local dev,
// and in practice meant allowedDevOrigins never actually matched
// 127.0.0.1/localhost here: every Playwright E2E test that needs real
// client-side hydration (not just a bare page load) got a 403 on every
// /_next/static/* chunk and the page never hydrated, so no button ever
// appeared for any test in tests/e2e/ that targets an authenticated,
// client-rendered page like /interview — found and root-caused while
// validating the avatar layer (Sept 2026), reproduced directly with curl
// against a live dev server: `curl -H 'Origin: http://127.0.0.1:3000'
// .../_next/static/chunks/webpack.js` returned 403 even with
// '127.0.0.1:3000' already listed. The production domains are unaffected
// either way (always reached over the standard HTTPS port, so a bare
// hostname is correct for both surfaces there) — only the local-dev
// entries actually need the two different treatments below.
const PRODUCTION_HOSTS = [
  'jobhunter-ai.com',
  'www.jobhunter-ai.com',
  'notcookedjobs.com',
  'www.notcookedjobs.com',
]
const extraOrigins = parseList(process.env.NEXT_ALLOWED_ORIGINS)

// allowedDevOrigins — hostname only, no port.
const allDevOrigins = [...new Set([
  ...PRODUCTION_HOSTS,
  'localhost',
  '127.0.0.1',
  ...extraOrigins.map((o) => o.replace(/:\d+$/, '')),
])]

// Server Actions allowed origins (Next.js 15 CSRF hardening) — host AND
// port together where a port applies. Deliberately its OWN array now, not
// reused from allDevOrigins — the two configs need opposite port
// conventions, so one shared list cannot satisfy both. The
// localhost:3000/127.0.0.1:3000 entries here are harmless defensive
// entries (a genuine same-origin request is already allowed regardless of
// this list); the load-bearing entries are the production hosts, for the
// documented x-forwarded-host/Kubernetes-ingress preview-cluster mismatch
// this was originally added to fix.
const serverActionsOrigins = [...new Set([
  ...PRODUCTION_HOSTS,
  'localhost:3000',
  '127.0.0.1:3000',
  ...extraOrigins,
])]

const nextConfig = {
  output: 'standalone',
  // ZAP scan (Nov 2026): the `X-Powered-By: Next.js` header names the framework for nothing, so it is off
  // (tests/security/no-powered-by-header.mjs).
  poweredByHeader: false,
  // Lint is a separate quality gate (`yarn lint`), not a build gate. ESLint
  // was only wired up (Phase 2, Aug 2026) after this project had already
  // accumulated ~66 pre-existing lint issues (mostly cosmetic
  // react/no-unescaped-entities). Keeping builds decoupled from lint avoids
  // blocking every deploy on a backlog unrelated to the change being shipped;
  // remove this once that backlog is cleared and lint is enforced in CI instead.
  eslint: { ignoreDuringBuilds: true },
  // Fixes: "x-forwarded-host does not match origin ... Invalid Server Actions request"
  // when the preview host & cluster host differ (Kubernetes ingress).
  experimental: {
    serverActions: {
      allowedOrigins: serverActionsOrigins,
      allowedForwardedHosts: serverActionsOrigins,
    },
  },
  // Silences the "Cross origin request detected" warning for _next/* HMR in dev.
  allowedDevOrigins: allDevOrigins,
  images: {
    unoptimized: true,
    remotePatterns: [
      { protocol: 'https', hostname: 'avatars.githubusercontent.com', pathname: '/**' },
      { protocol: 'https', hostname: 'img.clerk.com', pathname: '/**' },
    ],
  },
  serverExternalPackages: ['mongodb'],
  // Phase 11 — discovered by actually running `output: 'standalone'` in a
  // real Docker container for the first time (the Phase 4 Dockerfile had
  // never been build- or run-tested against a live daemon until now, per
  // the independent-hosting migration audit). Next's file-tracer prunes
  // `pdfkit`'s standard-font asset files (a transitive dependency of
  // @react-pdf/renderer's font metrics subsystem, used by every PDF export
  // in services/pdf/pdf.service.jsx) because it loads them via a computed
  // require() path it cannot statically see. Without this, every standalone
  // deployment boots fine and serves normal pages, but silently spams
  // `MODULE_NOT_FOUND` unhandled rejections and would fail any real PDF
  // export (ATS report, resume, Career Intelligence Studio bundle) — this
  // never surfaced on Emergent because that platform does not build via
  // `output: 'standalone'`.
  outputFileTracingIncludes: {
    '/**': [
      './node_modules/pdfkit/js/standard-fonts/**',
      // Round 8 — Global Location Engine: the 148k-row city dataset
      // (services/locations/data/cities.json, ~8.4MB) is deliberately too
      // large to statically import (unlike countries.json/states.json,
      // which are small enough to import directly and get inlined into the
      // bundle). It's read at runtime via a computed
      // `path.join(process.cwd(), ...)` fs.readFileSync call instead — the
      // exact same "tracer can't see it" shape as the pdfkit case above.
      // Without this, city search silently 404s/500s in a standalone
      // deployment even though `next build` and local `next start` both
      // work fine.
      './services/locations/data/cities.json',
      // Round 23 — same "tracer can't see a runtime fs.readFileSync()"
      // shape: services/jobs/sources/company-source.service.js loads this
      // registry via a computed process.cwd()-relative path, not a static
      // import, so a standalone deployment silently 500s with ENOENT on
      // GET /api/jobs/sources/coverage and POST /api/cron/ingest-company-jobs
      // without this entry — caught live against the validation deployment
      // during this round's Part 12 verification (see
      // NOTCOOKEDJOBS_PROGRESS.md).
      './services/jobs/sources/registry.json',
    ],
  },
  webpack(config, { dev }) {
    if (dev) {
      config.watchOptions = {
        poll: 2000,
        aggregateTimeout: 300,
        ignored: ['**/node_modules'],
      }
    }
    return config
  },
  onDemandEntries: {
    maxInactiveAge: 10000,
    pagesBufferLength: 2,
  },
  // Route Google Search Console's file-based verification URL to a Next.js route
  // handler. Necessary because `output: 'standalone'` doesn't include /public/
  // in the bundle by default — some deploys drop the file, returning 404. The
  // rewrite makes the URL work regardless of whether the public file made it in.
  async rewrites() {
    return [
      { source: '/googled30c94cc773321ef.html', destination: '/gsc-verify' },
    ]
  },
  // Interview-engine consolidation (Round 25): /interview (System 1) is now
  // the single canonical live-interview experience. /mock-interview/browser
  // (System 2's free browser-voice Q&A loop, app/(dashboard)/mock-interview/
  // browser/page.jsx, backed by services/interview/intelligence.service.js
  // and the mock_interview_sessions collection) used to be a second,
  // independently-live interview engine reachable from the /mock-interview
  // setup wizard. This redirect is the entire consolidation change at the
  // routing layer: it makes the old page unreachable via normal navigation
  // without deleting a single line of it, its API routes (/api/interview/
  // mock/*), or its Mongo data — all three are fully intact for compatibility
  // and rollback (see docs — INTERVIEW_ENGINE_CONSOLIDATION.md). Deliberately
  // a temporary (307) redirect, not permanent: this is a routing decision we
  // may revisit (e.g. once /interview absorbs System 3's server-verifiable
  // transcription), not a permanent URL retirement, and a 307 never gets
  // cached indefinitely by browsers/CDNs the way a 308/301 can.
  async redirects() {
    return [
      { source: '/mock-interview/browser', destination: '/interview', permanent: false },
    ]
  },
  async headers() {
    const allowFraming = process.env.ALLOW_IFRAME_EMBED === 'true' // opt-in for Emergent preview
    // SEC hardening: default to same-origin CORS. Set CORS_ORIGINS env for explicit allow-list.
    // '*' still supported as an opt-in for public endpoints during dev.
    const corsOrigin = process.env.CORS_ORIGINS || 'same-origin'
    const frameHeaders = allowFraming
      ? [
          { key: 'X-Frame-Options', value: 'ALLOWALL' },
          { key: 'Content-Security-Policy', value: "frame-ancestors *;" },
        ]
      : [
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'Content-Security-Policy', value: "frame-ancestors 'self';" },
        ]
    return [
      {
        source: '/(.*)',
        headers: [
          ...frameHeaders,
          { key: 'Access-Control-Allow-Origin', value: corsOrigin },
          { key: 'Access-Control-Allow-Methods', value: 'GET, POST, PUT, DELETE, PATCH, OPTIONS' },
          { key: 'Access-Control-Allow-Headers', value: 'Content-Type, Authorization' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains; preload' },
          // ROUND 6 FIX: this used to be 'camera=(), microphone=(), ...' — the
          // empty-allowlist syntax disables the feature for EVERY origin,
          // including this site's own top-level document. Since this header
          // is applied to '/(.*)' (every route), it silently made
          // getUserMedia() impossible to grant ANYWHERE on the site,
          // including /interview's real voice-interview feature, which
          // needs the microphone (and, in video mode, the camera). This is
          // the confirmed root cause of the microphone ALLOW-path never
          // working: the browser never even offers a permission prompt
          // because policy forbids it outright (visible in devtools as
          // "Permissions policy violation: microphone is not allowed in
          // this document" on every page). '(self)' keeps the original
          // security intent — no third-party embedded content can access
          // camera/mic — while allowing this site's own first-party pages
          // to request them normally. geolocation stays fully disabled
          // since nothing in the product uses it.
          { key: 'Permissions-Policy', value: 'camera=(self), microphone=(self), geolocation=(), interest-cohort=()' },
          { key: 'X-DNS-Prefetch-Control', value: 'on' },
        ],
      },
      {
        // Long-cache immutable static assets. The interviewer recordings (public/interviewers/clips/*.mp4) are in the list: their address carries
        // a fingerprint of the file (packages/seo/video-interviewers.js), so a recording that is made again is fetched afresh.
        source: '/(.*)\\.(png|jpg|jpeg|webp|svg|ico|woff|woff2|mp4)',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }],
      },
      {
        // The default share picture (public/og-default.png) keeps its address when it is replaced, so it must not be cached "for ever" like the
        // fingerprinted files above: one day, and a week of stale-while-revalidate. This rule comes after the general one so that it wins.
        source: '/og-default.png',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=86400, stale-while-revalidate=604800' }],
      },
    ]
  },
}

module.exports = nextConfig
