import { MongoClient } from 'mongodb'
import { ensureApplicationsJobKeyIndex } from './applications-indexes.js'

const globalKey = '__jobhunter_mongo__'
if (!global[globalKey]) global[globalKey] = { client: null, db: null, indexed: false }

// Redacts anything that could be a credential fragment from a driver error
// message before it's ever logged or returned in an API response. MongoDB
// connection-string errors occasionally echo back the offending substring;
// this strips any "user:pass@"-shaped fragment and, defensively, the raw
// configured URI itself if it somehow appears verbatim.
function sanitizeMongoErrorMessage(message) {
  let out = String(message || '')
  const rawUri = process.env.MONGO_URL
  if (rawUri) out = out.split(rawUri).join('[REDACTED_URI]')
  out = out.replace(/[^\s@/]+:[^\s@/]+@/g, '[REDACTED_CREDENTIALS]@')
  return out
}

// Classifies a Mongo driver error into a coarse, sanitized category so
// operators can tell configuration problems apart from network/TLS/auth/
// access problems without ever seeing the connection string itself.
function classifyMongoError(e) {
  const msg = String(e?.message || '').toLowerCase()
  const code = e?.code
  if (!process.env.MONGO_URL) return 'CONFIGURATION_ERROR'
  if (msg.includes('must include hostname') || msg.includes('invalid scheme') || msg.includes('invalid connection string') || msg.includes('uri malformed')) return 'CONFIGURATION_ERROR'
  if (msg.includes('ssl') || msg.includes('tls') || msg.includes('alert number 80') || msg.includes('alert internal error')) return 'TLS_ERROR'
  if (code === 8000 || msg.includes('bad auth') || msg.includes('authentication failed')) return 'AUTHENTICATION_ERROR'
  if (msg.includes('server selection timed out') || msg.includes('etimedout') || msg.includes('enotfound') || msg.includes('econnrefused') || msg.includes('querysrv')) return 'NETWORK_ERROR'
  if (msg.includes('not authorized') || msg.includes('unauthorized') || msg.includes('permission')) return 'DATABASE_ACCESS_ERROR'
  return 'UNKNOWN_ERROR'
}

// Safe, structural diagnostics for MONGO_URL — never returns the value
// itself, or any substring that could contain the username/password. Only
// booleans, lengths, and the post-'@' host section (which, in a valid Atlas
// SRV string, is a plain hostname with no credential material in it).
export function mongoUriDiagnostics(expectedHostname) {
  const uri = process.env.MONGO_URL
  const out = { present: !!uri }
  if (!uri) return out

  out.length = uri.length
  out.starts_with_mongodb_srv = uri.startsWith('mongodb+srv://')
  out.starts_with_mongodb_standard = uri.startsWith('mongodb://')
  out.scheme = out.starts_with_mongodb_srv ? 'mongodb+srv' : out.starts_with_mongodb_standard ? 'mongodb' : 'unrecognized'
  out.at_symbol_count = (uri.match(/@/g) || []).length
  out.contains_at_separator = out.at_symbol_count > 0
  out.contains_duplicate_at = out.at_symbol_count > 1
  out.contains_whitespace_or_newline = /\s/.test(uri)
  out.contains_literal_quotes = /^['"]|['"]$/.test(uri) || uri.includes('"') || uri.includes("'")
  out.contains_angle_brackets = uri.includes('<') || uri.includes('>')

  // Host section = everything after the LAST '@', up to the first '/' or '?'.
  let hostSection = null
  const atIdx = uri.lastIndexOf('@')
  if (atIdx !== -1) {
    hostSection = uri.slice(atIdx + 1).split('/')[0].split('?')[0]
  }
  out.parsed_hostname_present = !!hostSection
  out.parsed_hostname = hostSection || null // safe: strictly after '@', contains no credentials
  if (hostSection) {
    const labels = hostSection.split('.')
    out.hostname_label_count = labels.length
    out.hostname_ends_with_mongodb_net = hostSection.endsWith('mongodb.net')
    out.hostname_structurally_valid_for_srv = labels.length >= 3 && out.hostname_ends_with_mongodb_net
    if (expectedHostname) out.hostname_matches_expected = hostSection === expectedHostname
  }

  // Does the mongodb driver's own connection-string parser accept it? The
  // driver parses the URI synchronously in the MongoClient constructor, so
  // this reproduces the exact same parse the real getDb() call makes,
  // without opening a connection.
  try {
    const probeClient = new MongoClient(uri)
    void probeClient
    out.uri_parser_accepts = true
  } catch (e) {
    out.uri_parser_accepts = false
    out.uri_parser_error = sanitizeMongoErrorMessage(e?.message)
    out.uri_parser_error_category = classifyMongoError(e)
  }

  return out
}

// Live runtime test against the exact same getDb() singleton every other
// route uses — proves (or disproves) parse -> connect -> auth -> ping ->
// db access using the real, current process.env.MONGO_URL, without ever
// printing it.
export async function mongoLiveDiagnostics() {
  const steps = { uri_parse: 'SKIP', dns_and_tls: 'SKIP', auth: 'SKIP', ping: 'SKIP', db_access: 'SKIP' }
  if (!process.env.MONGO_URL) {
    return { steps, category: 'CONFIGURATION_ERROR', error: 'MONGO_URL is not configured for this environment' }
  }
  try {
    const db = await getDb()
    steps.uri_parse = 'PASS'
    steps.dns_and_tls = 'PASS'
    steps.auth = 'PASS'
    try {
      await db.command({ ping: 1 })
      steps.ping = 'PASS'
    } catch (e) {
      steps.ping = 'FAIL'
      return { steps, category: classifyMongoError(e), error: sanitizeMongoErrorMessage(e?.message) }
    }
    try {
      await db.listCollections({}, { nameOnly: true }).toArray()
      steps.db_access = 'PASS'
    } catch (e) {
      steps.db_access = 'FAIL'
      return { steps, category: classifyMongoError(e), error: sanitizeMongoErrorMessage(e?.message) }
    }
    return { steps, category: 'HEALTHY', error: null }
  } catch (e) {
    const category = classifyMongoError(e)
    // Attribute the failing step by category, since a thrown error from
    // getDb() could have come from parse, DNS/TLS, or auth.
    if (category === 'CONFIGURATION_ERROR') steps.uri_parse = 'FAIL'
    else if (category === 'TLS_ERROR' || category === 'NETWORK_ERROR') { steps.uri_parse = 'PASS'; steps.dns_and_tls = 'FAIL' }
    else if (category === 'AUTHENTICATION_ERROR') { steps.uri_parse = 'PASS'; steps.dns_and_tls = 'PASS'; steps.auth = 'FAIL' }
    else steps.uri_parse = 'PASS'
    return { steps, category, error: sanitizeMongoErrorMessage(e?.message) }
  }
}

// One-shot index bootstrap. Runs on the first getDb() call after boot.
// Idempotent — createIndex is a no-op if the index already exists.
async function ensureIndexes(db) {
  const plans = [
    ['visits',           [{ createdAt: -1 }, { path: 1 }, { userId: 1 }, { anonId: 1 }]],
    // v3.1.9 — Notifications & Reminders Delivery: the (userId, dedupeKey)
    // index is now UNIQUE + PARTIAL (not the old plain index). Partial
    // (matches only docs where dedupeKey is an actual string) rather than
    // sparse is deliberate — it is safe to add against existing production
    // data with zero migration, because it is impossible for any
    // pre-existing document to violate a constraint that only ever applies
    // to documents carrying a real dedupeKey string; documents with no
    // dedupeKey (or an explicit null) were never indexed by it either way.
    // This is the backing store for notifications.service.js's idempotent
    // insert-and-catch-E11000 push(). The channels.email.state index backs
    // reminder-processor.service.js's retry/delivery scan.
    ['notifications',    [
      { userId: 1, createdAt: -1 }, { userId: 1, read: 1 },
      [{ userId: 1, dedupeKey: 1 }, { unique: true, partialFilterExpression: { dedupeKey: { $type: 'string' } }, name: 'uniq_userId_dedupeKey' }],
      { 'channels.email.state': 1 },
    ]],
    ['ai_feedback',      [{ userId: 1, createdAt: -1 }, { feature: 1 }, { rating: 1 }, { provider: 1 }, { createdAt: -1 }]],
    ['seo_pages',        [{ category: 1, slug: 1 }, { updatedAt: -1 }]],
    ['company_matches',  [{ userId: 1, companySlug: 1 }]],
    ['client_perf',      [{ createdAt: -1 }, { name: 1 }, { path: 1 }]],
    ['client_errors',    [{ createdAt: -1 }, { userId: 1 }]],
    ['admin_audit_log',  [{ createdAt: -1 }, { userId: 1 }, { action: 1 }]],
    ['activity',         [{ userId: 1, createdAt: -1 }]],
    // Step 5 (Application Command Center) — a user can only ever have ONE
    // application per job_key (`${source}:${external_id}`). That unique guard is
    // PARTIAL on job_key being a string (so applications without a job identity,
    // such as manually added ones, are never limited) and is created, with the
    // old sparse index retired, by ensureApplicationsJobKeyIndex() below: see
    // repositories/mongo/applications-indexes.js for why. Only the two plain
    // indexes are listed here.
    ['applications',     [{ userId: 1, createdAt: -1 }, { userId: 1, status: 1 }]],
    ['resumes',          [{ userId: 1, createdAt: -1 }]],
    ['ats_reports',      [{ userId: 1, createdAt: -1 }]],
    // v3.1.1a \u2014 Commercial Architecture Foundation
    ['subscriptions',      [{ userId: 1, status: 1 }, { userId: 1, createdAt: -1 }, { plan_code: 1 }, { provider_subscription_id: 1 }, { provider_payment_id: 1 }]],
    ['pricing_plans',      [{ code: 1 }, { active: 1 }, { display_order: 1 }, { razorpay_plan_id: 1 }]],
    ['feature_registry',   [{ code: 1 }, { displayOrder: 1 }]],
    ['feature_usage',      [{ userId: 1, feature: 1, bucket: 1 }, { userId: 1, feature: 1 }]],
    ['usage_history',      [{ userId: 1, feature: 1, created_at: -1 }, { created_at: -1 }]],
    ['payments',           [{ userId: 1, createdAt: -1 }, { provider_payment_id: 1 }, { provider_order_id: 1 }, { status: 1 }]],
    ['payment_events',     [[{ eventId: 1 }, { unique: true, sparse: true, name: 'uniq_eventId' }], { event: 1, created_at: -1 }, { provider: 1 }]],
    ['subscription_logs',  [{ userId: 1, created_at: -1 }, { subscription_id: 1 }]],
    ['coupons',            [{ code: 1 }, { active: 1 }]],
    ['referrals',          [{ referrer_user_id: 1 }, { referred_user_id: 1 }, { code: 1 }]],
    ['referral_rewards',   [{ userId: 1, created_at: -1 }]],
    ['audit_logs',         [{ userId: 1, created_at: -1 }, { event: 1, created_at: -1 }]],
    ['system_config',      [{ key: 1 }]],
    ['resume_versions',    [{ userId: 1, resumeId: 1, created_at: -1 }, { id: 1 }, { userId: 1, status: 1 }]],
    ['ats_report_cache',   [{ 'report.engine_version': 1 }]],
    // v3.1.6 \u2014 Interview Intelligence Platform
    ['interview_sessions',   [{ userId: 1, updated_at: -1 }, { userId: 1, category: 1 }, { userId: 1, target_role: 1 }, { userId: 1, applicationId: 1 }, { id: 1 }]],
    // v3.1.7 \u2014 Application Intelligence Platform
    ['application_timeline',  [{ applicationId: 1, at: -1 }, { userId: 1, at: -1 }, { userId: 1, type: 1 }]],
    // v3.1.9 addition: {state, due_at} with NO userId prefix backs
    // remindersService.dueAcrossUsers() -- the global, cross-user due-scan
    // used only by the CRON_SECRET-gated reminder processor, never a
    // user-facing query path. due() (per-user) keeps using the existing
    // {userId, due_at} index above, unchanged.
    ['application_reminders', [{ userId: 1, due_at: 1 }, { userId: 1, state: 1 }, { applicationId: 1, due_at: 1 }, { id: 1 }, { state: 1, due_at: 1 }]],
    ['application_documents', [{ applicationId: 1, createdAt: -1 }, { userId: 1, createdAt: -1 }, { id: 1 }]],
    // v3.1.8 \u2014 Offer Intelligence Platform
    ['offers',                [
      { userId: 1, createdAt: -1 }, { userId: 1, status: 1 }, { applicationId: 1, createdAt: -1 }, { id: 1 },
      // v3.1.9 -- offer-expiry scan in reminder-processor.service.js queries
      // active offers by expiry_date. Sparse: most offers have none.
      [{ expiry_date: 1 }, { sparse: true, name: 'expiry_date_sparse' }],
    ]],
  ]
  await Promise.allSettled([
    ...plans.map(async ([col, idxs]) => {
      for (const key of idxs) {
        try {
          if (Array.isArray(key)) await db.collection(col).createIndex(key[0], key[1] || {})
          else await db.collection(col).createIndex(key)
        } catch {}
      }
    }),
    // Never throws; see applications-indexes.js. Its result used to be swallowed, so nothing in the log said whether the duplicate-guard repair
    // worked on the live database. It is now written once per start: `already_in_place` (or `created`, `created_then_dropped_legacy`,
    // `dropped_legacy`, `replaced_legacy_first`) means the partial unique index is there; `create_failed`, `replace_failed` or `failed` is a warning.
    ensureApplicationsJobKeyIndex(db).then((r) => {
      const action = String(r?.action || 'unknown')
      const line = `[applications-index] ${action}${r?.error ? ` -- ${String(r.error).slice(0, 160)}` : ''}`
      if (/failed/.test(action)) console.warn(line)
      else console.info(line)
    }).catch(() => {}),
  ])
}

export async function getDb() {
  // Fix-sprint (preview env-var audit): when MONGO_URL is unset, the
  // MongoDB driver's own connection-string parser crashes with a
  // confusing, unrelated TypeError ("Cannot read properties of undefined
  // (reading 'startsWith')" inside mongodb-connection-string-url) instead
  // of failing clearly. That crash was surfacing as raw, unhandled 500s
  // on every DB-touching route (notifications, hero-brief, etc.) with no
  // indication in the logs of what was actually wrong. Fail fast here
  // instead, with one clear, greppable error message at the single place
  // every DB access goes through — root-causing this once rather than
  // wrapping every call site.
  if (!process.env.MONGO_URL) {
    const e = new Error('MONGO_URL is not configured for this environment')
    e.code = 'MONGO_URL_MISSING'
    throw e
  }
  const cache = global[globalKey]
  if (!cache.db) {
    cache.client = new MongoClient(process.env.MONGO_URL)
    await cache.client.connect()
    cache.db = cache.client.db(process.env.DB_NAME)
  }
  if (!cache.indexed) {
    cache.indexed = true
    ensureIndexes(cache.db).catch(() => { cache.indexed = false })
    // v3.1.1a bootstrap \u2014 seed plans + feature registry idempotently.
    // Fire-and-forget so first request isn't blocked on seeding.
    ;(async () => {
      try {
        const mod = await import('../../services/entitlements/bootstrap.js')
        await mod.bootstrapEntitlements()
      } catch (e) {
        console.error('[mongo.client] bootstrapEntitlements failed:', e?.message)
      }
    })()
  }
  return cache.db
}
