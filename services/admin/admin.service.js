// AdminService — aggregation layer for the Operations Center.
// Reads across every repository to produce operator-friendly views.
import { getDb } from '@/repositories/mongo/mongo.client'
import { repos } from '@/repositories'
import { clientErrorsService } from '@/services/log/client-errors.service'
import { feedbackService } from '@/services/feedback/feedback.service'

function bucketBy(rows, keyFn, valueFn = () => 1) {
  const map = new Map()
  for (const r of rows) {
    const k = keyFn(r); if (k == null) continue
    map.set(k, (map.get(k) || 0) + valueFn(r))
  }
  return map
}

export class AdminService {
  /** Overview page — top KPIs + timeseries. */
  async overview() {
    const db = await getDb()
    const [users, resumes, ats, apps, jobs, coach, interviews, roadmaps, subs, usage7d, errors24h, feedback30d] = await Promise.all([
      db.collection('users').countDocuments({}).catch(() => 0),
      db.collection('resumes').countDocuments({}).catch(() => 0),
      db.collection('ats_reports').countDocuments({}).catch(() => 0),
      db.collection('applications').countDocuments({}).catch(() => 0),
      db.collection('jobs').countDocuments({ saved: true }).catch(() => 0),
      db.collection('coach_conversations').countDocuments({}).catch(() => 0),
      db.collection('interview_sessions').countDocuments({}).catch(() => 0),
      db.collection('career_roadmaps').countDocuments({}).catch(() => 0),
      db.collection('subscriptions').countDocuments({ status: 'active' }).catch(() => 0),
      repos.aiUsage.aggregate({ since: new Date(Date.now() - 7 * 86400e3) }).catch(() => []),
      clientErrorsService.summary({ hours: 24 }).catch(() => []),
      feedbackService.summary({ since: new Date(Date.now() - 30 * 86400e3) }).catch(() => []),
    ])
    const totalAiCalls = usage7d.reduce((s, r) => s + (r.count || 0), 0)
    const totalAiErrors = usage7d.reduce((s, r) => s + (r.errors || 0), 0)
    const totalFeedbackUp = feedback30d.reduce((s, r) => s + (r.up || 0), 0)
    const totalFeedbackDown = feedback30d.reduce((s, r) => s + (r.down || 0), 0)
    const feedbackRatio = (totalFeedbackUp + totalFeedbackDown) > 0
      ? Math.round((totalFeedbackUp / (totalFeedbackUp + totalFeedbackDown)) * 100)
      : null

    // Signups timeseries (14 days)
    const since14 = new Date(Date.now() - 14 * 86400e3).toISOString()
    const usersRaw = await db.collection('users').find({ createdAt: { $gte: since14 } }, { projection: { createdAt: 1 } }).toArray().catch(() => [])
    const dayBuckets = new Array(14).fill(0)
    for (const u of usersRaw) {
      const day = Math.floor((Date.now() - new Date(u.createdAt).getTime()) / 86400e3)
      if (day >= 0 && day < 14) dayBuckets[13 - day] += 1
    }

    return {
      totals: {
        users, resumes, ats_reports: ats, applications: apps, saved_jobs: jobs,
        coach_conversations: coach, interview_sessions: interviews, roadmaps,
        active_subscriptions: subs,
      },
      ai: {
        calls_7d: totalAiCalls,
        errors_7d: totalAiErrors,
        error_rate_pct: totalAiCalls > 0 ? Math.round((totalAiErrors / totalAiCalls) * 100) : 0,
      },
      feedback: {
        up_30d: totalFeedbackUp,
        down_30d: totalFeedbackDown,
        approval_pct: feedbackRatio,
      },
      errors: {
        distinct_24h: errors24h.length,
        total_24h: errors24h.reduce((s, r) => s + (r.count || 0), 0),
        top_message: errors24h[0]?.message || null,
        top_message_count: errors24h[0]?.count || 0,
      },
      signups_daily_14d: dayBuckets,
      generated_at: new Date().toISOString(),
    }
  }

  /** Users page — paginated list with per-user stats. */
  async users({ q = '', limit = 50, offset = 0 } = {}) {
    const db = await getDb()
    const filter = q ? {
      $or: [
        { email: { $regex: String(q).slice(0, 60), $options: 'i' } },
        { full_name: { $regex: String(q).slice(0, 60), $options: 'i' } },
        { clerk_id: String(q).slice(0, 60) },
      ],
    } : {}
    const [rows, total] = await Promise.all([
      db.collection('users').find(filter).sort({ createdAt: -1 }).skip(offset).limit(limit).toArray().catch(() => []),
      db.collection('users').countDocuments(filter).catch(() => 0),
    ])
    // Enrich each user with a resume + ATS + subscription snapshot
    const enriched = await Promise.all(rows.map(async u => {
      const userId = u.clerk_id || u.userId || u.id
      const [rc, ac, appc, sub] = await Promise.all([
        db.collection('resumes').countDocuments({ userId }).catch(() => 0),
        db.collection('ats_reports').countDocuments({ userId }).catch(() => 0),
        db.collection('applications').countDocuments({ userId }).catch(() => 0),
        db.collection('subscriptions').findOne({ userId, status: 'active' }).catch(() => null),
      ])
      return {
        id: u.id, clerk_id: userId, email: u.email || '(unknown)',
        full_name: u.full_name || null, tier: u.tier || 'free',
        createdAt: u.createdAt,
        resumes: rc, ats_reports: ac, applications: appc,
        subscription: sub ? { plan: sub.plan, status: sub.status } : null,
      }
    }))
    return { items: enriched, total, limit, offset }
  }

  /** System Health page — DB, AI providers, external APIs, disk. */
  async systemHealth() {
    const results = []
    const t0 = Date.now()
    // DB
    try { const db = await getDb(); await db.command({ ping: 1 }); results.push({ component: 'MongoDB', status: 'ok', latency_ms: Date.now() - t0, detail: db.databaseName }) }
    catch (e) { results.push({ component: 'MongoDB', status: 'down', latency_ms: null, detail: e.message }) }
    // AI providers
    const providers = [
      { name: 'openai', envKeys: ['OPENAI_API_KEY', 'EMERGENT_LLM_KEY'] },
      { name: 'gemini', envKeys: ['GEMINI_API_KEY', 'EMERGENT_LLM_KEY'] },
    ]
    for (const p of providers) {
      const hasKey = p.envKeys.some(k => !!process.env[k])
      results.push({ component: `AI · ${p.name}`, status: hasKey ? 'ok' : 'unconfigured', latency_ms: null, detail: hasKey ? 'API key present' : 'No API key in env' })
    }
    // Adzuna
    const adzunaConfigured = !!(process.env.ADZUNA_APP_ID && process.env.ADZUNA_APP_KEY)
    results.push({ component: 'Job Provider · Adzuna', status: adzunaConfigured ? 'ok' : 'unconfigured', latency_ms: null, detail: adzunaConfigured ? 'Credentials present' : 'ADZUNA_APP_ID/KEY missing' })
    // Clerk
    const clerkConfigured = !!(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY && process.env.CLERK_SECRET_KEY)
    results.push({ component: 'Auth · Clerk', status: clerkConfigured ? 'ok' : 'unconfigured', latency_ms: null, detail: clerkConfigured ? 'Keys configured' : 'Clerk keys missing' })
    // Node uptime
    results.push({ component: 'Runtime · Node', status: 'ok', latency_ms: null, detail: `Uptime ${Math.round(process.uptime())}s · ${process.version}` })
    return { components: results, generated_at: new Date().toISOString() }
  }

  /** Providers page — Adzuna specifics + recent job-fetch health. */
  async providers() {
    const db = await getDb()
    const totalJobs = await db.collection('jobs').countDocuments({}).catch(() => 0)
    const bySource = await db.collection('jobs').aggregate([
      { $group: { _id: '$source', count: { $sum: 1 } } },
      { $project: { _id: 0, source: '$_id', count: 1 } },
      { $sort: { count: -1 } },
    ]).toArray().catch(() => [])
    return {
      adzuna: {
        configured: !!(process.env.ADZUNA_APP_ID && process.env.ADZUNA_APP_KEY),
        default_country: process.env.ADZUNA_COUNTRY || 'in',
      },
      totals: { total_jobs_cached: totalJobs },
      by_source: bySource,
    }
  }

  /** Logs page — cross-collection recent operational events. */
  async logs({ limit = 100 } = {}) {
    const db = await getDb()
    const [errs, feedbacks, activity] = await Promise.all([
      db.collection('client_errors').find({}).sort({ createdAt: -1 }).limit(limit).toArray().catch(() => []),
      db.collection('ai_feedback').find({}).sort({ createdAt: -1 }).limit(limit).toArray().catch(() => []),
      db.collection('activity').find({}).sort({ createdAt: -1 }).limit(limit).toArray().catch(() => []),
    ])
    const events = [
      ...errs.map(e => ({ level: 'error', type: 'client_error', createdAt: e.createdAt, message: e.message, meta: { userId: e.userId, url: e.url, digest: e.digest } })),
      ...feedbacks.map(f => ({ level: f.rating === 'down' ? 'warn' : 'info', type: 'feedback', createdAt: f.createdAt, message: `${f.feature} · ${f.rating}${f.note ? ` — ${f.note.slice(0, 80)}` : ''}`, meta: { userId: f.userId } })),
      ...activity.map(a => ({ level: 'info', type: `activity:${a.type}`, createdAt: a.createdAt, message: a.title || a.type, meta: { userId: a.userId, detail: a.detail } })),
    ].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '')).slice(0, limit)
    return { events }
  }

  /** Performance page — perf samples posted by the client (see /api/log/perf). */
  async performance() {
    const db = await getDb()
    const since = new Date(Date.now() - 24 * 3600e3).toISOString()
    const rows = await db.collection('perf_samples').aggregate([
      { $match: { createdAt: { $gte: since } } },
      { $group: {
        _id: '$route',
        p50_ttfb: { $avg: '$ttfb' },
        p50_lcp: { $avg: '$lcp' },
        p50_cls: { $avg: '$cls' },
        p50_load: { $avg: '$load' },
        samples: { $sum: 1 },
      } },
      { $project: { _id: 0, route: '$_id', p50_ttfb: 1, p50_lcp: 1, p50_cls: 1, p50_load: 1, samples: 1 } },
      { $sort: { samples: -1 } },
      { $limit: 40 },
    ]).toArray().catch(() => [])
    return { routes: rows, since }
  }
}

export const adminService = new AdminService()
