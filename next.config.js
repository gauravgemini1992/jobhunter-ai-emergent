// Comma-separated env override supported for both allowed origins list.
const parseList = (s) => (s || '').split(',').map(x => x.trim()).filter(Boolean)

// Hosts that this app can be reached at (preview + production + custom domain).
// Keep this list explicit — do NOT use '*' in production once the app has real users.
const DEFAULT_ORIGINS = [
  // Legacy Emergent hosts
  'monorepo-init-1.preview.emergentagent.com',
  'monorepo-init-1.emergent.host',
  'monorepo-init-1.cluster-7.preview.emergentcf.cloud',
  // Live domains
  'jobhunter-ai.com',
  'www.jobhunter-ai.com',
  'notcookedjobs.com',
  'www.notcookedjobs.com',
  // Local dev
  'localhost:3000',
  '127.0.0.1:3000',
]
const extraOrigins = parseList(process.env.NEXT_ALLOWED_ORIGINS)
const allDevOrigins = [...new Set([...DEFAULT_ORIGINS, ...extraOrigins])]

// Server Actions allowed origins (Next.js 15 CSRF hardening)
const serverActionsOrigins = allDevOrigins

const nextConfig = {
  output: 'standalone',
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
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), interest-cohort=()' },
          { key: 'X-DNS-Prefetch-Control', value: 'on' },
        ],
      },
      {
        // Long-cache immutable static assets
        source: '/(.*)\\.(png|jpg|jpeg|webp|svg|ico|woff|woff2)',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }],
      },
    ]
  },
}

module.exports = nextConfig
