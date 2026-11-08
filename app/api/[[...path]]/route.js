// Thin API controller — delegates to services. NO business logic here.
import { NextResponse } from 'next/server'
import { auth, currentUser } from '@clerk/nextjs/server'
import { aiService, AIService } from '@/services/ai/ai.service'
import { resumeService } from '@/services/resume/resume.service'
import { atsService } from '@/services/ats/ats.service'
import { jobsService } from '@/services/jobs/jobs.service'
import { applicationsService } from '@/services/applications/applications.service'
import { companiesService } from '@/services/companies/companies.service'
import { coachService } from '@/services/coach/coach.service'
import { analyticsService } from '@/services/analytics/analytics.service'
import { reportsService } from '@/services/reports/reports.service'
import { pricingService, subscriptionService } from '@/services/billing/pricing.service'
import { adminUsersService } from '@/services/admin/admin-users.service'
import { canOpenAdmin, canManageAdmins, describeAdminAccess } from '@/services/admin/admin-access'
import { renderAtsReportPdf, renderCareerReportPdf, renderCoverLetterPdf, renderResumePdf } from '@/services/pdf/pdf.service.jsx'
import { successProbabilityService } from '@/services/intelligence/success-probability.service'
import { coverLetterService } from '@/services/intelligence/cover-letter.service'
import { resumeReviewService } from '@/services/intelligence/resume-review.service'
import { careerIntelligenceService } from '@/services/intelligence/career-intelligence.service'
import { interviewIntelligenceService } from '@/services/interview/interview.service'
import { recordingService, toPublicRecordingView } from '@/services/interview/recording.service'
import { careerRoadmapService } from '@/services/intelligence/career-roadmap.service'
import { opportunityIntelligenceService } from '@/services/intelligence/opportunity.service'
import { feedbackService } from '@/services/feedback/feedback.service'
import { clientErrorsService } from '@/services/log/client-errors.service'
import { notificationsService } from '@/services/notifications/notifications.service'
import { visitsService } from '@/services/analytics/visits.service'
import { countryFromHeaders } from '@/services/analytics/visit-sources'
import { aiFeedbackService } from '@/services/feedback/ai-feedback.service'
import { companyMatchService } from '@/services/company/company-match.service'
import { rateLimit as securityRateLimit, clientIp, rateLimitHeaders, auditLog } from '@/services/security/rate-limit'
import { adminService } from '@/services/admin/admin.service'
import { entitlementEngine } from '@/services/entitlements/entitlement.engine'
import { featureGate, consume, planGuard, planSettle, softGuard, denialBody } from '@/services/gating/feature-gate'
import { didWork, skippedWork } from '@/services/gating/work-flag'
import { jobSearchGuard } from '@/services/gating/job-search-guard'
import { studioStepPlan } from '@/services/gating/studio-policy'
import { listFeatures } from '@/services/entitlements/feature.registry'
import { getActivePlans, getPlanByCode } from '@/services/entitlements/plan.registry'
import { systemConfigService } from '@/services/config/system.config.service'
import { bootstrapEntitlements } from '@/services/entitlements/bootstrap'
import { getPaymentProvider, currentProviderName } from '@/services/payments/provider.factory'
import { verifyEnv as verifyRazorpayEnv, razorpayMode, razorpayConfigured } from '@/services/payments/providers/razorpay/client'
import { syncPlans as razorpaySyncPlans, detectDrift as razorpayDetectDrift } from '@/services/payments/providers/razorpay/sync-plans'
import { diag } from '@/services/observability/rc22-log'
import { getDb, mongoUriDiagnostics, mongoLiveDiagnostics } from '@/repositories/mongo/mongo.client'
import { listTemplates, getTemplate, INDUSTRIES, SENIORITIES } from '@/services/resume/templates.data'
import { repos } from '@/repositories'
import { CoachChatRequestSchema, CareerProfileUpdateSchema } from '@/packages/types/schemas'
import { rateLimit, LIMITS } from '@/lib/rate-limit'
import { log } from '@/lib/logger'
import { avatarProblemFields, avatarHealthFields, avatarTurnFields } from '@/services/interview/avatar/avatar-problem.js'

function checkLimit(userId, bucket) {
  const cfg = LIMITS[bucket] || LIMITS.ai_light
  const res = rateLimit({ key: `${userId}:${bucket}`, ...cfg })
  if (!res.ok) return NextResponse.json({ error: 'Rate limit exceeded', retry_after_ms: res.retryAfterMs }, { status: 429 })
  return null
}

// The plan check for the tools that had NO check before catalog version 4. The table of every door is services/gating/route-policy.js,
// and tests/billing/gating-coverage.test.mjs fails when a route is added without a decision there.
//   const pg = await planGate(userId, 'resume_rewrite'); if (pg.denied) return pg.denied    // 'use': in the plan, free days open, allowance left
//   ...the work...
//   await planSettle(pg.g, userId, 'resume_rewrite', { kind: 'bullet' })                      // takes ONE use, only now that the work succeeded
//   const pg = await planGate(userId, 'resume_builder', { mode: 'access' })                   // 'access': in the plan and open; allowance not looked at
// Every one of them is inert (nothing refused, nothing counted, nothing audited, no extra rate limit) unless NCJ_PLAN_GATES=on AND the plan update
// has been applied, so shipping them changes nothing (services/gating/feature-gate.js, "the master switch").
async function planGate(userId, feature, opts) {
  const g = await planGuard(userId, feature, opts)
  if (!g.ok) return { denied: cors(NextResponse.json(denialBody(g), { status: g.status || 402 })) }
  return { g }
}

export const runtime = 'nodejs'
export const maxDuration = 60

function cors(res) {
  // SEC hardening: default to same-origin, matching next.config.js's own static-header CORS
  // policy (see its headers() function). Set CORS_ORIGINS explicitly for a real allow-list;
  // '*' remains available as an explicit opt-in, it is just no longer the silent default when
  // the env var is left unset (Sept 2026 Emergent-exit security audit finding).
  res.headers.set('Access-Control-Allow-Origin', process.env.CORS_ORIGINS || 'same-origin')
  res.headers.set('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS')
  res.headers.set('Access-Control-Allow-Headers', 'Content-Type, Authorization')
  return res
}
export async function OPTIONS() { return cors(new NextResponse(null, { status: 200 })) }

async function handler(request, { params }) {
  const { path = [] } = await params
  const route = `/${path.join('/')}`
  const method = request.method

  try {
    // ---- Public ----
    if (route === '/root' || route === '/health') return cors(NextResponse.json({ service: 'Not Cooked Jobs', engine: 'Not Cooked Jobs', product: 'Career OS', version: '2.3.0-brand', status: 'online', default_ai_provider: process.env.DEFAULT_AI_PROVIDER || 'openai' }))
    if (route === '/pricing/plans' && method === 'GET') return cors(NextResponse.json({ items: await pricingService.list({ activeOnly: true }) }))
    // Public error sink — needs to work even when the user isn't authed
    // (e.g. crash on public pages or after sign-out). Rate-limited server-side.
    if (route === '/log/client-error' && method === 'POST') {
      try {
        const body = await request.json()
        // Best-effort read of userId; may be null on public pages
        let uid = null
        try { const a = await auth(); uid = a?.userId || null } catch {}
        const res = await clientErrorsService.record({ ...body, userId: uid })
        return cors(NextResponse.json(res))
      } catch (e) { return cors(NextResponse.json({ ok: false }, { status: 200 })) }
    }
    // ---- Cron: cache warmup ----
    // Public endpoint protected by bearer token so any external scheduler can hit it.
    if (route === '/cron/warm-jobs-cache' && method === 'POST') {
      const secret = process.env.CRON_SECRET
      const auth = request.headers.get('authorization') || ''
      if (!secret || auth !== `Bearer ${secret}`) return cors(NextResponse.json({ error: 'Unauthorized' }, { status: 401 }))
      const { cacheWarmupService } = await import('@/services/cron/cache-warmup.service')
      const result = await cacheWarmupService.warmJobs()
      return cors(NextResponse.json(result))
    }
    // ---- Cron: direct company career-source ingestion (Round 23, Part 8) ----
    // Separate endpoint and separate CRON_SECRET-protected trigger from the
    // aggregator cache-warmup above — deliberately not merged into it, so
    // this environment's (validation's) ingestion schedule can never be
    // accidentally coupled to the existing preview environment's schedule.
    // See services/jobs/sources/company-source.service.js.
    if (route === '/cron/ingest-company-jobs' && method === 'POST') {
      const secret = process.env.CRON_SECRET
      const auth = request.headers.get('authorization') || ''
      if (!secret || auth !== `Bearer ${secret}`) return cors(NextResponse.json({ error: 'Unauthorized' }, { status: 401 }))
      // Housekeeping first (Oct 2026 "Atlas full" incident): a read-only storage
      // report plus a bounded sweep of old telemetry / cache rows. Time-boxed and
      // best-effort -- it is wrapped so it can never fail or block the ingestion
      // below. See services/maintenance/maintenance.service.js.
      try {
        const maintenance = await import('@/services/maintenance/maintenance.service')
        await maintenance.maintenanceService.runHourly()
      } catch (e) { console.warn('[maintenance] skipped:', e?.message || e) }
      // Release 16: this endpoint is called EVERY HOUR (housekeeping above, reminders in the cron script)
      // but new listings are pulled once every 3 hours (INGEST_EVERY_HOURS). The cadence gate decides:
      // when no pull is due it answers { ok: true, skipped: true, reason: 'not_due', next_due_at } and
      // starts nothing; when one is due it claims it atomically, runs it, and records how it ended. A
      // broken gate fails open (the pull runs). See services/jobs/sources/pull-schedule.js.
      const { pullSchedule } = await import('@/services/jobs/sources/pull-schedule')
      const { companySourceService } = await import('@/services/jobs/sources/company-source.service')
      const result = await pullSchedule.runIfDue(() => companySourceService.ingestAll())
      return cors(NextResponse.json(result))
    }
    // ---- Cron: centralized reminder + notification processing (v3.1.9) ----
    // Same CRON_SECRET bearer-token pattern as the ingestion cron above —
    // deliberately the ONE centralized processing path for every reminder/
    // notification type (requirement F), not one cron per type. See
    // services/notifications/reminder-processor.service.js and
    // scripts/cron/process-reminders-production.mjs (the Render Cron Job
    // entry point that calls this route).
    if (route === '/cron/process-reminders' && method === 'POST') {
      const secret = process.env.CRON_SECRET
      const auth = request.headers.get('authorization') || ''
      if (!secret || auth !== `Bearer ${secret}`) return cors(NextResponse.json({ error: 'Unauthorized' }, { status: 401 }))
      try {
        const { reminderProcessorService } = await import('@/services/notifications/reminder-processor.service')
        const result = await reminderProcessorService.run({})
        return cors(NextResponse.json(result))
      } catch (e) {
        return cors(NextResponse.json({ error: e?.message || 'processing failed', code: 'REMINDER_PROCESSOR_FAILED' }, { status: 500 }))
      }
    }
    // Public, read-only coverage summary — real sync state, not a static
    // claim (Round 23, Parts 5/9/13). No auth needed: contains only
    // aggregate counts and per-company sync status, nothing sensitive.
    if (route === '/jobs/sources/coverage' && method === 'GET') {
      const { companySourceService } = await import('@/services/jobs/sources/company-source.service')
      try {
        return cors(NextResponse.json(await companySourceService.coverageReport()))
      } catch (e) {
        return cors(NextResponse.json({ error: e.message, code: 'COVERAGE_REPORT_FAILED' }, { status: 500 }))
      }
    }

    // Public AI feedback beacon — signed-in only (userId required)
    if (route === '/log/ai-feedback' && method === 'POST') {
      try {
        let uid = null; try { const a = await auth(); uid = a?.userId || null } catch {}
        if (!uid) return cors(NextResponse.json({ ok: false, reason: 'auth_required' }, { status: 200 }))
        const body = await request.json().catch(() => ({}))
        const result = await aiFeedbackService.record({ ...body, userId: uid, userAgent: request.headers.get('user-agent') || '' })
        return cors(NextResponse.json(result))
      } catch { return cors(NextResponse.json({ ok: false })) }
    }

    // Public perf beacon (client posts Web Vitals). Rate-limited by IP+route.
    if (route === '/log/perf' && method === 'POST') {
      try {
        const body = await request.json()
        const routeName = String(body.route || '').slice(0, 120)
        if (!routeName) return cors(NextResponse.json({ ok: false, reason: 'no_route' }))
        const doc = {
          route: routeName,
          ttfb: Number.isFinite(body.ttfb) ? Number(body.ttfb) : null,
          lcp:  Number.isFinite(body.lcp)  ? Number(body.lcp)  : null,
          cls:  Number.isFinite(body.cls)  ? Number(body.cls)  : null,
          fid:  Number.isFinite(body.fid)  ? Number(body.fid)  : null,
          load: Number.isFinite(body.load) ? Number(body.load) : null,
          nav_type: String(body.nav_type || '').slice(0, 24),
          ua: String(body.ua || '').slice(0, 200),
          createdAt: new Date().toISOString(),
        }
        try { const db = await getDb(); await db.collection('perf_samples').insertOne(doc) } catch {}
        return cors(NextResponse.json({ ok: true }))
      } catch { return cors(NextResponse.json({ ok: false })) }
    }

    // Public visitor beacon — records anonymous pageviews for admin analytics.
    if (route === '/log/visit' && method === 'POST') {
      const ip0 = clientIp(request)
      const rl = securityRateLimit(`visit:${ip0}`, { limit: 120, windowMs: 60_000 })
      if (!rl.ok) return cors(NextResponse.json({ ok: false, reason: 'rate_limited' }, { status: 429, headers: rateLimitHeaders(rl) }))
      try {
        const body = await request.json().catch(() => ({}))
        let uid = null
        try { const a = await auth(); uid = a?.userId || null } catch {}
        // userId, ip, the request's own user agent and the country come from the request, never from the body (they are named after the spread on purpose).
        const result = await visitsService.record({
          ...body, userId: uid, ip: ip0,
          headerUserAgent: request.headers.get('user-agent') || '',
          country: countryFromHeaders(request.headers),
        })
        return cors(NextResponse.json(result))
      } catch { return cors(NextResponse.json({ ok: false })) }
    }

    // Public roadmap \u2014 served to /product-roadmap
    if (route === '/public/roadmap' && method === 'GET') {
      const items = await repos.publicRoadmap.listPublic()
      return cors(NextResponse.json({ items }))
    }

    // Public beta waitlist \u2014 anonymous sign-up
    if (route === '/beta/waitlist' && method === 'POST') {
      const ip = clientIp(request)
      const rl = securityRateLimit(`beta:${ip}`, { limit: 5, windowMs: 60_000 })
      if (!rl.ok) return cors(NextResponse.json({ ok: false, reason: 'rate_limited' }, { status: 429, headers: rateLimitHeaders(rl) }))
      const body = await request.json().catch(() => ({}))
      const { betaWaitlistService } = await import('@/services/beta/beta-waitlist.service')
      const result = await betaWaitlistService.create(body, { ip, userAgent: request.headers.get('user-agent') || '' })
      return cors(NextResponse.json(result))
    }

    // ---- Razorpay Webhook (PUBLIC \u2014 signature-verified) ----
    // Server-to-server callback from Razorpay. MUST read raw body BEFORE any JSON parse
    // so HMAC verification succeeds. Rate-limited by source IP to blunt abuse.
    if (route === '/webhooks/razorpay' && method === 'POST') {
      const ip = clientIp(request)
      const rl = securityRateLimit(`rzp-webhook:${ip}`, { limit: 300, windowMs: 60_000 })
      if (!rl.ok) return cors(NextResponse.json({ ok: false, reason: 'rate_limited' }, { status: 429, headers: rateLimitHeaders(rl) }))
      const rawBuf = Buffer.from(await request.arrayBuffer())
      // The signature, the replay window, the "seen this event?" claim (an event whose first attempt failed is run again on
      // Razorpay's retry) and the dispatch all live in services/payments/webhook.service.js, where they are tested.
      // The signature is always checked as a Razorpay one, whichever provider is selected for checkout.
      const provider = getPaymentProvider()
      const rzpModule = await import('@/services/payments/providers/razorpay/razorpay.provider')
      const rzp = provider?.name === 'razorpay' ? provider : new rzpModule.RazorpayPaymentProvider()
      const { processRazorpayWebhook } = await import('@/services/payments/webhook.service')
      const out = await processRazorpayWebhook({ rawBody: rawBuf, headers: request.headers, provider: rzp })
      return cors(NextResponse.json(out.body, { status: out.status }))
    }

    // ---- Nova (public — works for both anon and authed users) ----
    if (route === '/nova/coach' && method === 'POST') {
      let uid = null; try { const a = await auth(); uid = a?.userId || null } catch {}
      let coachGuard = null
      // v4.1 Phase 5 — Anonymous protection. Per-IP rate limit for unauth traffic
      // shields the LLM budget from marketing-page abuse.
      if (!uid) {
        const ip = clientIp(request)
        const rl = securityRateLimit(`nova-anon:${ip}`, { limit: 12, windowMs: 60_000 })
        if (!rl.ok) return cors(NextResponse.json({ error: 'Too many requests. Please slow down.', code: 'RATE_LIMITED', retry_after: rl.retryAfter }, { status: 429, headers: rateLimitHeaders(rl) }))
        const rlDaily = securityRateLimit(`nova-anon-daily:${ip}`, { limit: 120, windowMs: 24 * 60 * 60_000 })
        if (!rlDaily.ok) return cors(NextResponse.json({ error: 'Daily limit reached. Please sign in to keep chatting with Nova.', code: 'DAILY_LIMIT', retry_after: rlDaily.retryAfter }, { status: 429, headers: rateLimitHeaders(rlDaily) }))
      } else {
        // v4.1 Phase 7 Sprint 7.2 (SEC-001) — per-user rate limit for authed chat
        // to protect LLM budget from cost-abuse by legitimate accounts.
        const rl = checkLimit(uid, 'ai_light'); if (rl) return cors(rl)
        // The PERSONAL coach (it reads the person's resume, ATS score and past conversations) is the Career Coach on the plan: one use per
        // message, taken once the answer was written. A person whose plan does not include it still gets Nova as the public product guide
        // (no personal data), held to the same limits as a visitor, so the assistant never disappears and never hands out the coach for free.
        // A soft door: quiet (no audit rows for an answer that merely switches to the guide), and a guard that cannot answer is treated as inert.
        coachGuard = await softGuard(uid, 'career_coach')
        if (!coachGuard.ok) {
          const lim = securityRateLimit(`nova-guide:${uid}`, { limit: 12, windowMs: 60_000 })
          if (!lim.ok) return cors(NextResponse.json({ error: 'Too many requests. Please slow down.', code: 'RATE_LIMITED', retry_after: lim.retryAfter }, { status: 429, headers: rateLimitHeaders(lim) }))
          const limDay = securityRateLimit(`nova-guide-daily:${uid}`, { limit: 120, windowMs: 24 * 60 * 60_000 })
          if (!limDay.ok) return cors(NextResponse.json({ error: 'Daily limit reached for the Nova guide. Personal coaching is part of Premium.', code: 'DAILY_LIMIT', retry_after: limDay.retryAfter }, { status: 429, headers: rateLimitHeaders(limDay) }))
        }
      }
      // v4.1 Phase 7 — hard request-size limit (32KB) as first line of defence.
      const raw = await request.text()
      if (raw && raw.length > 32_000) return cors(NextResponse.json({ error: 'Payload too large', code: 'PAYLOAD_TOO_LARGE' }, { status: 413 }))
      const { novaCoach } = await import('@/services/nova/coach.service.js')
      try {
        const body = raw ? JSON.parse(raw) : {}
        const personal = !!uid && (!coachGuard || coachGuard.ok)
        const out = await novaCoach.chat({ userId: personal ? uid : null, message: String(body?.message || '').slice(0, 4000), page: body?.page || null, history: Array.isArray(body?.history) ? body.history.slice(-8) : [] })
        // The use is taken only when the model really wrote the answer (the canned "temporary snag" reply after an AI failure costs nothing).
        if (personal && coachGuard && didWork(out)) await planSettle(coachGuard, uid, 'career_coach', { kind: 'nova_chat' })
        return cors(NextResponse.json({ ...out, authed: personal, ...(uid && !personal ? { plan_limited: true, plan_note: coachGuard?.message || 'Personal coaching is not part of your plan.' } : {}) }))
      } catch (e) {
        console.error('[nova/coach]', e?.stack || e)
        // Do not leak stack trace to the client.
        return cors(NextResponse.json({ error: 'Nova is temporarily unavailable. Please try again.', code: 'NOVA_UNAVAILABLE' }, { status: 500 }))
      }
    }
    if (route === '/nova/quick-actions' && method === 'GET') {
      const { novaCoach } = await import('@/services/nova/coach.service.js')
      return cors(NextResponse.json({ items: novaCoach.quickActions() }))
    }
    // Public anonymous analytics beacon — captures marketing-page interactions.
    // Signed-in analytics take a different path below (userId is preserved).
    if (route === '/nova/events' && method === 'POST') {
      let uid = null; try { const a = await auth(); uid = a?.userId || null } catch {}
      const ip = clientIp(request)
      const rl = securityRateLimit(`nova-ev:${ip}`, { limit: 60, windowMs: 60_000 })
      if (!rl.ok) return cors(NextResponse.json({ ok: false, reason: 'rate_limited' }, { status: 429, headers: rateLimitHeaders(rl) }))
      try {
        // v4.1 Phase 7 — hard size cap on beacon payloads (defence against abuse).
        const raw = await request.text()
        if (!raw || raw.length > 8000) return cors(NextResponse.json({ ok: false, reason: 'payload_too_large' }, { status: 413 }))
        const body = JSON.parse(raw)
        const event = String(body?.event || '').slice(0, 64).replace(/[^a-z0-9_.-]/gi, '')
        if (!event) return cors(NextResponse.json({ ok: false, reason: 'no_event' }, { status: 400 }))
        const { NovaAnalyticsMongoRepository } = await import('@/repositories/mongo/nova-state.mongo.repo.js')
        const r = await new NovaAnalyticsMongoRepository().track(uid || null, { event, meta: body?.meta || {} })
        return cors(NextResponse.json(r || { ok: true }))
      } catch { return cors(NextResponse.json({ ok: false })) }
    }

    // ---- Auth gate ----
    const { userId } = await auth()
    if (!userId) return cors(NextResponse.json({ error: 'Unauthorized' }, { status: 401 }))

    // ---- Diagnostics (signed-in only; never returns MONGO_URL or any
    // credential fragment — structural checks + a live parse/connect/ping
    // test against the exact same getDb() singleton every other route
    // uses. See repositories/mongo/mongo.client.js for the sanitization.) ----
    if (route === '/health/db' && method === 'GET') {
      const structural = mongoUriDiagnostics('notcookedjobs.x8s5mza.mongodb.net')
      const live = await mongoLiveDiagnostics()
      return cors(NextResponse.json({ mongo_url: structural, live_test: live, checked_at: new Date().toISOString() }))
    }

    // ---- Dashboard ----
    if (route === '/dashboard/summary' && method === 'GET') {
      const [latestResume, funnel, savedCount, activity, cp, subStatus, latestAts] = await Promise.all([
        repos.resume.findByUser(userId, { limit: 1 }),
        applicationsService.byStatus(userId),
        repos.job.count(userId, { saved: true }),
        repos.activity.findByUser(userId, { limit: 8 }),
        repos.careerProfile.getForUser(userId),
        subscriptionService.status(userId),
        repos.ats.findByUser(userId, { limit: 1 }),
      ])
      const latest = latestResume[0]; const a = latest?.analysis || {}
      const ats = latestAts[0]
      // Composite Career Health = weighted avg of ATS + resume health + engagement
      const engagement = Math.min(100, Object.values(funnel).reduce((s, arr) => s + arr.length, 0) * 5)
      const careerHealth = Math.round(((ats?.overall_ats_score || a.ats_score || 0) * 0.4 + (a.resume_health_score || 0) * 0.3 + engagement * 0.3))
      // Interview readiness = weighted (ats>=70 + has resume + has applications in interview)
      const interviewStage = (funnel.interview_r1 || []).length + (funnel.interview_r2 || []).length + (funnel.manager || []).length + (funnel.hr || []).length + (funnel.interview || []).length
      const interviewReady = Math.min(100, (ats?.overall_ats_score || a.ats_score || 0) * 0.5 + (interviewStage > 0 ? 30 : 0) + (cp ? 20 : 0))
      return cors(NextResponse.json({
        career_health_score: careerHealth,
        interview_readiness: Math.round(interviewReady),
        profile_strength: cp ? 90 : (latest ? 60 : 20),
        has_resume: !!latest, latest_resume_id: latest?.id || null,
        ats_score: ats?.overall_ats_score ?? a.ats_score ?? null,
        resume_health_score: a.resume_health_score ?? null,
        job_match_score: a.job_match_score ?? null,
        saved_jobs: savedCount,
        applications_by_status: Object.fromEntries(Object.entries(funnel).map(([k, v]) => [k, v.length])),
        applications_total: Object.values(funnel).reduce((s, v) => s + v.length, 0),
        recommended_roles: a.recommended_roles || [],
        missing_skills: a.missing_skills || [],
        daily_brief: a.daily_brief || null,
        activity, has_career_profile: !!cp,
        subscription: subStatus,
      }))
    }

    // ---- Career Profile ----
    if (route === '/career-profile' && method === 'GET') return cors(NextResponse.json(await repos.careerProfile.getForUser(userId)))
    if (route === '/career-profile' && method === 'POST') { const parsed = CareerProfileUpdateSchema.safeParse(await request.json()); if (!parsed.success) return cors(NextResponse.json({ error: 'Invalid request', issues: parsed.error.issues }, { status: 400 })); return cors(NextResponse.json(await repos.careerProfile.upsertForUser(userId, parsed.data))) }

    // ---- Resume ----
    if (route === '/resume/upload' && method === 'POST') {
      const rl = checkLimit(userId, 'upload'); if (rl) return cors(rl)
      // Uploading analyses the resume (an AI call): it is a Resume Analysis on the plan, taken once the analysis has worked.
      const pg = await planGate(userId, 'resume_analysis'); if (pg.denied) return pg.denied
      const form = await request.formData(); const file = form.get('file')
      if (!file || typeof file === 'string') return cors(NextResponse.json({ error: 'file required' }, { status: 400 }))
      try {
        const uploaded = await resumeService.uploadAndAnalyze({ userId, file, jobTitle: form.get('jobTitle') || null, jobDescription: form.get('jobDescription') || null })
        await planSettle(pg.g, userId, 'resume_analysis', { resource_id: uploaded?.id || null })
        return cors(NextResponse.json(uploaded))
      }
      catch (e) { return cors(NextResponse.json({ error: e.message, code: e.code }, { status: ['PDF_TEXT_TOO_SHORT', 'UNSUPPORTED_FORMAT', 'DOC_UNSUPPORTED', 'FILE_TOO_LARGE'].includes(e.code) ? 400 : 500 })) }
    }
    if (route === '/resume/list' && method === 'GET') return cors(NextResponse.json({ items: await resumeService.list(userId, { limit: 30 }) }))
    // ---- Resume Templates (marketplace) ----
    if (route === '/resume/templates' && method === 'GET') {
      const u = new URL(request.url)
      const items = listTemplates({ industry: u.searchParams.get('industry') || undefined, seniority: u.searchParams.get('seniority') || undefined })
      return cors(NextResponse.json({ items, industries: INDUSTRIES, seniorities: SENIORITIES }))
    }
    const tm = route.match(/^\/resume\/templates\/([^/]+)$/)
    if (tm && method === 'GET') { const d = getTemplate(tm[1]); return cors(d ? NextResponse.json(d) : NextResponse.json({ error: 'Template not found' }, { status: 404 })) }

    // ---- Phase 6: Gap Intelligence (6-tier evidence classification) ----
    if (route === '/resume/gap-intelligence' && method === 'POST') {
      const rl = checkLimit(userId, 'ai_light'); if (rl) return cors(rl)
      const gate = await featureGate(userId, 'skill_gap_analysis'); if (!gate.ok) return cors(NextResponse.json(denialBody(gate), { status: gate.status || 402 }))
      const b = await request.json().catch(() => ({}))
      try {
        const { gapIntelligenceService } = await import('@/services/resume/gap-intelligence.service')
        const r = await gapIntelligenceService.analyze({ userId, resumeId: b.resumeId, jobDescription: b.jobDescription })
        await consume(userId, 'skill_gap_analysis', { resumeId: b.resumeId })
        return cors(NextResponse.json(r))
      } catch (e) { return cors(NextResponse.json({ error: e.message, code: e.code || 'GAP_INTELLIGENCE_FAILED' }, { status: e.code ? 400 : 500 })) }
    }

    // ---- Phase 6: Master Resume + job-specific variants ----
    if (route === '/resume/variants' && method === 'GET') {
      const u = new URL(request.url); const masterResumeId = u.searchParams.get('masterResumeId')
      if (!masterResumeId) return cors(NextResponse.json({ error: 'masterResumeId required' }, { status: 400 }))
      const { variantService } = await import('@/services/resume/variant.service')
      return cors(NextResponse.json({ items: await variantService.listVariants(masterResumeId, userId) }))
    }
    if (route === '/resume/variants' && method === 'POST') {
      const rl = checkLimit(userId, 'ai_light'); if (rl) return cors(rl)
      const pg = await planGate(userId, 'resume_builder', { mode: 'access' }); if (pg.denied) return pg.denied
      const b = await request.json().catch(() => ({}))
      try {
        const { variantService } = await import('@/services/resume/variant.service')
        return cors(NextResponse.json(await variantService.createVariant({ userId, masterResumeId: b.masterResumeId, jobDescription: b.jobDescription, jobTitle: b.jobTitle, resumeText: b.resumeText, provenance: b.provenance || [] })))
      } catch (e) { return cors(NextResponse.json({ error: e.message, code: e.code || 'VARIANT_CREATE_FAILED' }, { status: e.code ? 400 : 500 })) }
    }
    if (route === '/resume/master' && method === 'GET') {
      const { variantService } = await import('@/services/resume/variant.service')
      const m = await variantService.getMaster(userId)
      return cors(m ? NextResponse.json(m) : NextResponse.json({ error: 'No resumes found' }, { status: 404 }))
    }

    // ROUND 7 FIX: this generic by-id matcher was swallowing the literal
    // '/resume/versions' (and any '/resume/versionsXYZ') GET/DELETE request
    // before execution ever reached the dedicated '/resume/versions' list
    // handler and the '/resume/versions/:id' regex further down. A GET to
    // '/resume/versions?resumeId=...' matched here with id='versions',
    // sub=undefined, ran resumeService.get('versions', userId) (never found,
    // since resume IDs are UUIDs), and returned a generic 404 {"error":"Not
    // found"} instead of the versions list — making the entire saved-resume-
    // versions feature (targeted versions, recommendations, before/after
    // diff) unreachable via this endpoint for every user. The negative
    // lookahead reserves 'versions' as a route segment, not a resume id.
    const rm = route.match(/^\/resume\/(?!versions(?:$|\/))([^/]+)(?:\/(rewrite|compare|optimize|promote-master|finalize-version))?$/)
    if (rm) {
      const [, id, sub] = rm
      if (!sub && method === 'GET') { const d = await resumeService.get(id, userId); return cors(d ? NextResponse.json(d) : NextResponse.json({ error: 'Not found' }, { status: 404 })) }
      if (!sub && method === 'DELETE') return cors(NextResponse.json({ ok: await resumeService.remove(id, userId) }))
      if (sub === 'rewrite' && method === 'POST') {
        const pg = await planGate(userId, 'resume_rewrite'); if (pg.denied) return pg.denied
        const b = await request.json(); if (!b?.original) return cors(NextResponse.json({ error: 'original required' }, { status: 400 }))
        const out = await resumeService.rewriteBullet({ userId, resumeId: id, original: b.original, tone: b.tone })
        await planSettle(pg.g, userId, 'resume_rewrite', { kind: 'bullet', resumeId: id })
        return cors(NextResponse.json(out))
      }
      if (sub === 'optimize' && method === 'POST') {
        const pg = await planGate(userId, 'resume_rewrite'); if (pg.denied) return pg.denied
        const b = await request.json()
        const out = await resumeService.optimizeFull({ userId, resumeId: id, target: b.target, geo: b.geo })
        await planSettle(pg.g, userId, 'resume_rewrite', { kind: 'optimize', resumeId: id })
        return cors(NextResponse.json(out))
      }
      if (sub === 'compare' && method === 'POST') { const b = await request.json(); const other = await resumeService.get(b.otherId, userId); const self = await resumeService.get(id, userId); if (!other || !self) return cors(NextResponse.json({ error: 'One or both resumes not found' }, { status: 404 })); return cors(NextResponse.json({ a: self, b: other })) }
      if (sub === 'promote-master' && method === 'POST') {
        const pg = await planGate(userId, 'resume_builder', { mode: 'access' }); if (pg.denied) return pg.denied
        try { const { variantService } = await import('@/services/resume/variant.service'); return cors(NextResponse.json(await variantService.promoteToMaster(id, userId))) }
        catch (e) { return cors(NextResponse.json({ error: e.message, code: e.code || 'PROMOTE_MASTER_FAILED' }, { status: e.code ? 404 : 500 })) }
      }
      // Resume Intelligence / Job-Specific Optimization phase — STEP F.
      // Materializes an already-accepted/edited resume_versions row (from
      // the /ats Preview/Accept/Edit/Reject flow) as a real, independent
      // job-specific resume variant, then re-scores it against the same JD
      // — reachable directly from /ats, with no Studio session required.
      // Shares its entire implementation with the pre-existing Studio-only
      // /studio/session/:id/finalize-variant route via
      // variantService.finalizeVersionAsResume(). It takes no allowance of
      // its own: saving the variant is a resume-tool action (an access check
      // below) and the re-score is one ATS Analysis use.
      if (sub === 'finalize-version' && method === 'POST') {
        const b = await request.json().catch(() => ({}))
        if (!b?.versionId) return cors(NextResponse.json({ error: 'versionId required' }, { status: 400 }))
        // Saving the variant is a resume-tool action; the re-score it does when a job description comes along is an ATS Analysis.
        const pgSave = await planGate(userId, 'resume_builder', { mode: 'access' }); if (pgSave.denied) return pgSave.denied
        const pgScore = b.jobDescription ? await planGate(userId, 'ats_analysis') : null; if (pgScore?.denied) return pgScore.denied
        try {
          const { variantService } = await import('@/services/resume/variant.service')
          const out = await variantService.finalizeVersionAsResume({
            userId,
            resumeId: id,
            versionId: b.versionId,
            jobDescription: b.jobDescription || null,
            jobTitle: b.jobTitle || null,
            note: b.note || null,
          })
          if (pgScore && out?.rescore && !out.rescore.error) await planSettle(pgScore.g, userId, 'ats_analysis', { kind: 'finalize_rescore', resumeId: id })
          return cors(NextResponse.json(out))
        } catch (e) {
          console.error('[resume/finalize-version]', e?.stack || e)
          const status = e.code === 'VERSION_NOT_FOUND' || e.code === 'RESUME_NOT_FOUND' ? 404 : (e.code ? 400 : 500)
          return cors(NextResponse.json({ error: e.message, code: e.code }, { status }))
        }
      }
    }

    // ---- ATS Intelligence ----
    if (route === '/ats/analyze' && method === 'POST') {
      const rl = checkLimit(userId, 'ai_expensive'); if (rl) return cors(rl)
      // v3.1.1a \u2014 centralised entitlement gate. All premium endpoints follow this pattern.
      const gate = await featureGate(userId, 'ats_analysis')
      if (!gate.ok) return cors(NextResponse.json(denialBody(gate), { status: gate.status || 402 }))
      const b = await request.json()
      try {
        const result = await atsService.analyze({ userId, resumeId: b.resumeId, jobDescription: b.jobDescription })
        await consume(userId, 'ats_analysis', { resource_id: result?.id, resumeId: b.resumeId })
        return cors(NextResponse.json({ ...result, _entitlement: { plan: gate.plan, remaining: (gate.remaining ?? null) !== null ? Math.max(0, gate.remaining - 1) : gate.remaining, limit: gate.limit, unlimited: gate.unlimited || false } }))
      } catch (e) {
        return cors(NextResponse.json({ error: e.message, code: e.code || 'ATS_ANALYZE_FAILED' }, { status: 500 }))
      }
    }
    if (route === '/ats/semantic/role-match' && method === 'POST') {
      const rl = checkLimit(userId, 'ai_light'); if (rl) return cors(rl)
      const pg = await planGate(userId, 'ats_analysis'); if (pg.denied) return pg.denied
      const b = await request.json()
      const out = await atsService.semanticRoleMatch({ candidateTitle: b.candidateTitle, targetTitle: b.targetTitle })
      await planSettle(pg.g, userId, 'ats_analysis', { kind: 'role_match' })
      return cors(NextResponse.json(out))
    }
    if (route === '/ats/semantic/skill-diff' && method === 'POST') {
      const rl = checkLimit(userId, 'ai_light'); if (rl) return cors(rl)
      const pg = await planGate(userId, 'ats_analysis'); if (pg.denied) return pg.denied
      const b = await request.json()
      try {
        const out = await atsService.semanticSkillDiff({ userId, resumeId: b.resumeId, jobDescription: b.jobDescription })
        // The use is for the semantic comparison: with the embeddings down the answer is lexical only and costs nothing.
        if (didWork(out)) await planSettle(pg.g, userId, 'ats_analysis', { kind: 'skill_diff', resumeId: b.resumeId })
        return cors(NextResponse.json(out))
      } catch (e) { return cors(NextResponse.json({ error: e.message }, { status: 400 })) }
    }
    if (route === '/ats/list' && method === 'GET') return cors(NextResponse.json({ items: await atsService.list(userId) }))
    if (route === '/ats/engine/info' && method === 'GET') return cors(NextResponse.json(atsService.info()))

    // ---- v3.1.3 Resume Rewrite Suite ----
    // Every rewrite is anchored to an ATS-derived intent (recommendation, style, or ATS report).
    if (route === '/resume/rewrite/bullet' && method === 'POST') {
      const rl = checkLimit(userId, 'ai_light'); if (rl) return cors(rl)
      const gate = await featureGate(userId, 'resume_rewrite'); if (!gate.ok) return cors(NextResponse.json(denialBody(gate), { status: gate.status || 402 }))
      const b = await request.json().catch(() => ({}))
      try { const { rewriteService } = await import('@/services/resume/rewrite.service'); const r = await rewriteService.rewriteBullet({ ...b, userId }); await consume(userId, 'resume_rewrite', { resource_id: r.version_id, kind: 'bullet' }); return cors(NextResponse.json(r)) }
      catch (e) { return cors(NextResponse.json({ error: e.message, code: e.code || 'REWRITE_FAILED' }, { status: e.code ? 400 : 500 })) }
    }
    if (route === '/resume/rewrite/section' && method === 'POST') {
      const rl = checkLimit(userId, 'ai_light'); if (rl) return cors(rl)
      const gate = await featureGate(userId, 'resume_rewrite'); if (!gate.ok) return cors(NextResponse.json(denialBody(gate), { status: gate.status || 402 }))
      const b = await request.json().catch(() => ({}))
      try { const { rewriteService } = await import('@/services/resume/rewrite.service'); const r = await rewriteService.rewriteSection({ ...b, userId }); await consume(userId, 'resume_rewrite', { resource_id: r.version_id, kind: 'section', section: b.section }); return cors(NextResponse.json(r)) }
      catch (e) { return cors(NextResponse.json({ error: e.message, code: e.code || 'REWRITE_FAILED' }, { status: e.code ? 400 : 500 })) }
    }
    if (route === '/resume/rewrite/full' && method === 'POST') {
      const rl = checkLimit(userId, 'ai_expensive'); if (rl) return cors(rl)
      const gate = await featureGate(userId, 'resume_rewrite'); if (!gate.ok) return cors(NextResponse.json(denialBody(gate), { status: gate.status || 402 }))
      const b = await request.json().catch(() => ({}))
      try { const { rewriteService } = await import('@/services/resume/rewrite.service'); const r = await rewriteService.rewriteFull({ ...b, userId }); await consume(userId, 'resume_rewrite', { resource_id: r.version_id, kind: 'full', style: b.style }); return cors(NextResponse.json(r)) }
      catch (e) { return cors(NextResponse.json({ error: e.message, code: e.code || 'REWRITE_FAILED' }, { status: e.code ? 400 : 500 })) }
    }
    if (route === '/resume/rewrite/apply-recommendation' && method === 'POST') {
      const rl = checkLimit(userId, 'ai_light'); if (rl) return cors(rl)
      const gate = await featureGate(userId, 'resume_rewrite'); if (!gate.ok) return cors(NextResponse.json(denialBody(gate), { status: gate.status || 402 }))
      const b = await request.json().catch(() => ({}))
      try { const { rewriteService } = await import('@/services/resume/rewrite.service'); const r = await rewriteService.applyRecommendation({ ...b, userId }); await consume(userId, 'resume_rewrite', { resource_id: r.version_id, kind: 'apply_rec', recommendation: b.recommendation?.title }); return cors(NextResponse.json(r)) }
      catch (e) { return cors(NextResponse.json({ error: e.message, code: e.code || 'REWRITE_FAILED' }, { status: e.code ? 400 : 500 })) }
    }
    if (route === '/resume/versions' && method === 'GET') {
      const u = new URL(request.url); const resumeId = u.searchParams.get('resumeId')
      if (!resumeId) return cors(NextResponse.json({ error: 'resumeId required' }, { status: 400 }))
      const { versionsService } = await import('@/services/resume/versions.service')
      return cors(NextResponse.json({ items: await versionsService.list(userId, resumeId) }))
    }
    const vm = route.match(/^\/resume\/versions\/([^/]+)(?:\/(accept|reject|restore|edit))?$/)
    if (vm && method === 'GET' && !vm[2]) {
      const { versionsService } = await import('@/services/resume/versions.service')
      const v = await versionsService.get(vm[1], userId); return cors(v ? NextResponse.json(v) : NextResponse.json({ error: 'Not found' }, { status: 404 }))
    }
    // Phase 6: the "Edit" step of Preview/Accept/Edit/Reject -- needs a body
    // (the user's edited text), unlike accept/reject/restore, so it's handled
    // separately from the generic no-arg dispatcher below.
    if (vm && method === 'POST' && vm[2] === 'edit') {
      const pg = await planGate(userId, 'resume_builder', { mode: 'access' }); if (pg.denied) return pg.denied
      const b = await request.json().catch(() => ({}))
      const { versionsService } = await import('@/services/resume/versions.service')
      const r = await versionsService.edit(vm[1], userId, b.text).catch(e => ({ error: e.message, code: e.code }))
      return cors(NextResponse.json(r, { status: r?.error ? 400 : 200 }))
    }
    if (vm && method === 'POST' && vm[2]) {
      const pg = await planGate(userId, 'resume_builder', { mode: 'access' }); if (pg.denied) return pg.denied
      const { versionsService } = await import('@/services/resume/versions.service')
      const r = await versionsService[vm[2]](vm[1], userId).catch(e => ({ error: e.message, code: e.code }))
      return cors(NextResponse.json(r, { status: r?.error ? 400 : 200 }))
    }
    if (route === '/resume/diff' && method === 'POST') {
      const b = await request.json().catch(() => ({}))
      const { diffText, diffResumes } = await import('@/services/resume/diff.service')
      const { versionsService } = await import('@/services/resume/versions.service')
      let A = b.text_a, B = b.text_b
      if (b.from_version_id && b.to_version_id) {
        const [va, vb] = await Promise.all([versionsService.get(b.from_version_id, userId), versionsService.get(b.to_version_id, userId)])
        if (!va || !vb) return cors(NextResponse.json({ error: 'version(s) not found' }, { status: 404 }))
        A = va.resume_text; B = vb.resume_text
      }
      if (A == null || B == null) return cors(NextResponse.json({ error: 'text_a + text_b OR from_version_id + to_version_id required' }, { status: 400 }))
      if (b.mode === 'sections') return cors(NextResponse.json(await diffResumes(A, B)))
      return cors(NextResponse.json(diffText(A, B, { granularity: b.granularity || 'line' })))
    }
    // Resume Intelligence / Job-Specific Optimization phase — STEP E. Real,
    // non-persisting, reproducible projected-score recalculation (directive
    // §9): never an LLM guess (see services/ats/engine/project-score.js's
    // own header for the full rationale). No allowance is taken (nothing is
    // consumed) — this is a recompute of data the user already paid for with
    // the original /api/ats/analyze call, not new AI generation. It is still
    // part of the ATS tool on the plan (access check below), because it can
    // call the embedding service.
    if (route === '/resume/project-score' && method === 'POST') {
      // It can call the embedding service (includeSemanticBlend), so it is part of the ATS tool on the plan; it takes no allowance.
      const pg = await planGate(userId, 'ats_analysis', { mode: 'access' }); if (pg.denied) return pg.denied
      const b = await request.json().catch(() => ({}))
      try {
        const { resumeId, versionId, proposedResumeText, jobDescription, includeSemanticBlend } = b
        if (!resumeId) return cors(NextResponse.json({ error: 'resumeId required' }, { status: 400 }))
        const resume = await repos.resume.findById(resumeId, userId)
        if (!resume) return cors(NextResponse.json({ error: 'Resume not found' }, { status: 404 }))
        let proposedText = proposedResumeText
        if (!proposedText && versionId) {
          const { versionsService } = await import('@/services/resume/versions.service')
          const v = await versionsService.get(versionId, userId)
          if (!v) return cors(NextResponse.json({ error: 'version not found' }, { status: 404 }))
          proposedText = v.resume_text
        }
        if (!proposedText) return cors(NextResponse.json({ error: 'proposedResumeText or versionId required' }, { status: 400 }))
        const analysis = resume.analysis || {}
        const resumeMeta = { job_title: resume.job_title || null, detected_title: analysis.detected_title || analysis.current_role || null, skills: analysis.skills || analysis.top_skills || [] }
        const { projectScore } = await import('@/services/ats/engine/project-score')
        const result = await projectScore({
          originalResumeText: resume.resume_text || '',
          proposedResumeText: proposedText,
          jobDescription: jobDescription || null,
          resumeMeta,
          includeSemanticBlend: includeSemanticBlend !== false,
        })
        // Echo back exactly what was scored (cheap -- already a string in
        // memory) so a caller that resolved `proposedText` via `versionId`
        // can cache it client-side as the new working draft without a
        // second round trip to re-fetch the version.
        return cors(NextResponse.json({ ...result, scored_resume_text: proposedText }))
      } catch (e) {
        return cors(NextResponse.json({ error: e.message, code: e.code || 'PROJECT_SCORE_FAILED' }, { status: e.code ? 400 : 500 }))
      }
    }
    if (route === '/resume/cover-letter' && method === 'POST') {
      const rl = checkLimit(userId, 'ai_light'); if (rl) return cors(rl)
      const gate = await featureGate(userId, 'cover_letter_generation'); if (!gate.ok) return cors(NextResponse.json(denialBody(gate), { status: gate.status || 402 }))
      const b = await request.json().catch(() => ({}))
      try { const { rewriteService } = await import('@/services/resume/rewrite.service'); const r = await rewriteService.generateCoverLetter({ ...b, userId }); await consume(userId, 'cover_letter_generation', { tone: b.tone }); return cors(NextResponse.json(r)) }
      catch (e) { return cors(NextResponse.json({ error: e.message, code: e.code || 'COVER_LETTER_FAILED' }, { status: e.code ? 400 : 500 })) }
    }
    if (route === '/resume/export/docx' && method === 'POST') {
      const gate = await featureGate(userId, 'pdf_export'); if (!gate.ok) return cors(NextResponse.json(denialBody(gate), { status: gate.status || 402 }))
      const b = await request.json().catch(() => ({}))
      let text = b.resume_text
      if (b.version_id) { const { versionsService } = await import('@/services/resume/versions.service'); const v = await versionsService.get(b.version_id, userId); if (!v) return cors(NextResponse.json({ error: 'version not found' }, { status: 404 })); text = v.resume_text }
      if (!text) return cors(NextResponse.json({ error: 'version_id or resume_text required' }, { status: 400 }))
      const { renderResumeDocx } = await import('@/services/exports/docx.service')
      const buf = await renderResumeDocx({ resumeText: text, headerLine: b.headerLine || null })
      await consume(userId, 'pdf_export', { format: 'docx' })
      return new Response(buf, { headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'Content-Disposition': `attachment; filename="resume_${(b.version_id || 'current').slice(0,8)}.docx"` } })
    }
    // Resume Intelligence / Job-Specific Optimization phase — STEP D/§22 fix.
    // The STEP A audit found no route anywhere that could export the actual
    // RESUME as a PDF from /ats — only the ATS *analysis report* PDF existed
    // there, and the one resume-PDF renderer that did exist was buried
    // inside a Studio session and pinned to that session's original
    // resumeId even after a job-specific variant was generated. Mirrors
    // /resume/export/docx exactly, including version_id support, so
    // download-after-accept actually reflects accepted changes in BOTH
    // formats, not just DOCX.
    if (route === '/resume/export/pdf' && method === 'POST') {
      const gate = await featureGate(userId, 'pdf_export'); if (!gate.ok) return cors(NextResponse.json(denialBody(gate), { status: gate.status || 402 }))
      const b = await request.json().catch(() => ({}))
      let text = b.resume_text
      let resumeMeta = {}
      if (b.version_id) {
        const { versionsService } = await import('@/services/resume/versions.service')
        const v = await versionsService.get(b.version_id, userId)
        if (!v) return cors(NextResponse.json({ error: 'version not found' }, { status: 404 }))
        text = v.resume_text
      }
      if (!text) return cors(NextResponse.json({ error: 'version_id or resume_text required' }, { status: 400 }))
      if (b.resumeId) { const r = await repos.resume.findById(b.resumeId, userId); if (r) resumeMeta = { name: r.name || r.file_name, headline: r.job_title } }
      const buffer = await renderResumePdf({ resume: { ...resumeMeta, resume_text: text }, meta: { generatedAt: new Date().toISOString() } })
      const bytes = buffer instanceof Uint8Array ? buffer : Buffer.from(buffer)
      await consume(userId, 'pdf_export', { format: 'pdf' })
      return new Response(bytes, { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="resume_${(b.version_id || 'current').slice(0,8)}.pdf"`, 'Content-Length': String(bytes.length) } })
    }
    if (route === '/resume/cover-letter/export/docx' && method === 'POST') {
      const gate = await featureGate(userId, 'pdf_export'); if (!gate.ok) return cors(NextResponse.json(denialBody(gate), { status: gate.status || 402 }))
      const b = await request.json().catch(() => ({}))
      if (!b?.text) return cors(NextResponse.json({ error: 'text required' }, { status: 400 }))
      const { renderCoverLetterDocx } = await import('@/services/exports/docx.service')
      const buf = await renderCoverLetterDocx({ text: b.text, senderName: b.senderName, company: b.company, date: b.date })
      await consume(userId, 'pdf_export', { format: 'docx_cover' })
      return new Response(buf, { headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'Content-Disposition': 'attachment; filename="cover_letter.docx"' } })
    }

    // ---- v3.1.5 Career Intelligence Platform ----
    if (route === '/career/linkedin/analyze' && method === 'POST') {
      const rl = checkLimit(userId, 'ai_light'); if (rl) return cors(rl)
      const gate = await featureGate(userId, 'linkedin_analysis'); if (!gate.ok) return cors(NextResponse.json(denialBody(gate), { status: gate.status || 402 }))
      const b = await request.json().catch(() => ({}))
      try { const { linkedinService } = await import('@/services/career/linkedin.service'); const r = await linkedinService.analyze({ ...b, userId }); await consume(userId, 'linkedin_analysis', {}); return cors(NextResponse.json(r)) }
      catch (e) { return cors(NextResponse.json({ error: e.message, code: e.code || 'LINKEDIN_FAILED' }, { status: e.code ? 400 : 500 })) }
    }
    if (route === '/career/gap' && method === 'POST') {
      const gate = await featureGate(userId, 'skill_gap_analysis'); if (!gate.ok) return cors(NextResponse.json(denialBody(gate), { status: gate.status || 402 }))
      const b = await request.json().catch(() => ({}))
      try { const { careerGapService } = await import('@/services/career/career.service'); const r = await careerGapService.analyze({ ...b, userId }); await consume(userId, 'skill_gap_analysis', {}); return cors(NextResponse.json(r)) }
      catch (e) { return cors(NextResponse.json({ error: e.message, code: e.code || 'GAP_FAILED' }, { status: e.code ? 400 : 500 })) }
    }
    if (route === '/career/roadmap' && method === 'POST') {
      const rl = checkLimit(userId, 'ai_expensive'); if (rl) return cors(rl)
      const gate = await featureGate(userId, 'career_coach'); if (!gate.ok) return cors(NextResponse.json(denialBody(gate), { status: gate.status || 402 }))
      const b = await request.json().catch(() => ({}))
      try { const { roadmapService } = await import('@/services/career/career.service'); const r = await roadmapService.generate({ ...b, userId }); await consume(userId, 'career_coach', { kind: 'roadmap' }); return cors(NextResponse.json(r)) }
      catch (e) { return cors(NextResponse.json({ error: e.message, code: e.code || 'ROADMAP_FAILED' }, { status: e.code ? 400 : 500 })) }
    }
    if (route === '/career/salary' && method === 'POST') {
      // A look-up in the salary dataset: no model is called, so it is an ACCESS door (the Career Coach must be in the plan; nothing is counted).
      const pg = await planGate(userId, 'career_coach', { mode: 'access' }); if (pg.denied) return pg.denied
      // The per-minute cap came with the plan gates, so it applies only while they are enforced (before that nothing about rate limiting changes).
      if (pg.g.enforced) { const rl = checkLimit(userId, 'ai_light'); if (rl) return cors(rl) }
      const b = await request.json().catch(() => ({}))
      try { const { salaryService } = await import('@/services/career/career.service'); return cors(NextResponse.json(await salaryService.estimate({ ...b, userId }))) }
      catch (e) { return cors(NextResponse.json({ error: e.message, code: e.code || 'SALARY_FAILED' }, { status: e.code ? 400 : 500 })) }
    }
    if (route === '/career/certifications' && method === 'POST') {
      const rl = checkLimit(userId, 'ai_light'); if (rl) return cors(rl)
      const gate = await featureGate(userId, 'career_coach'); if (!gate.ok) return cors(NextResponse.json(denialBody(gate), { status: gate.status || 402 }))
      const b = await request.json().catch(() => ({}))
      try { const { certificationsService } = await import('@/services/career/career.service'); const r = await certificationsService.recommend({ ...b, userId }); await consume(userId, 'career_coach', { kind: 'certifications' }); return cors(NextResponse.json(r)) }
      catch (e) { return cors(NextResponse.json({ error: e.message, code: e.code || 'CERTS_FAILED' }, { status: e.code ? 400 : 500 })) }
    }
    if (route === '/career/learning' && method === 'POST') {
      const rl = checkLimit(userId, 'ai_light'); if (rl) return cors(rl)
      const gate = await featureGate(userId, 'career_coach'); if (!gate.ok) return cors(NextResponse.json(denialBody(gate), { status: gate.status || 402 }))
      const b = await request.json().catch(() => ({}))
      try { const { learningService } = await import('@/services/career/career.service'); const r = await learningService.plan({ ...b, userId }); await consume(userId, 'career_coach', { kind: 'learning' }); return cors(NextResponse.json(r)) }
      catch (e) { return cors(NextResponse.json({ error: e.message, code: e.code || 'LEARNING_FAILED' }, { status: e.code ? 400 : 500 })) }
    }
    if (route === '/career/dashboard' && method === 'GET') {
      const { careerDashboardService } = await import('@/services/career/dashboard.service')
      return cors(NextResponse.json(await careerDashboardService.summary(userId)))
    }

    // ---- v3.1.6 Interview Intelligence Platform ----
    if (route === '/interview/prepare' && method === 'POST') {
      const rl = checkLimit(userId, 'ai_expensive'); if (rl) return cors(rl)
      const gate = await featureGate(userId, 'interview_preparation'); if (!gate.ok) return cors(NextResponse.json(denialBody(gate), { status: gate.status || 402 }))
      const b = await request.json().catch(() => ({}))
      try { const { interviewIntelService } = await import('@/services/interview/intelligence.service'); const r = await interviewIntelService.prepare({ ...b, userId }); await consume(userId, 'interview_preparation', { kind: 'prepare' }); return cors(NextResponse.json(r)) }
      catch (e) { return cors(NextResponse.json({ error: e.message, code: e.code || 'PREPARE_FAILED' }, { status: e.code ? 400 : 500 })) }
    }
    if (route === '/interview/mock/start' && method === 'POST') {
      const rl = checkLimit(userId, 'ai_expensive'); if (rl) return cors(rl)
      const gate = await featureGate(userId, 'interview_preparation'); if (!gate.ok) return cors(NextResponse.json(denialBody(gate), { status: gate.status || 402 }))
      const b = await request.json().catch(() => ({}))
      try { const { interviewIntelService } = await import('@/services/interview/intelligence.service'); const r = await interviewIntelService.mockStart({ ...b, userId }); await consume(userId, 'interview_preparation', { kind: 'mock' }); return cors(NextResponse.json(r)) }
      catch (e) { return cors(NextResponse.json({ error: e.message, code: e.code || 'MOCK_FAILED' }, { status: e.code ? 400 : 500 })) }
    }
    if (route === '/interview/evaluate' && method === 'POST') {
      const rl = checkLimit(userId, 'ai_light'); if (rl) return cors(rl)
      const gate = await featureGate(userId, 'interview_preparation'); if (!gate.ok) return cors(NextResponse.json(denialBody(gate), { status: gate.status || 402 }))
      const b = await request.json().catch(() => ({}))
      try { const { interviewIntelService } = await import('@/services/interview/intelligence.service'); const r = await interviewIntelService.evaluateAnswer({ ...b, userId }); await consume(userId, 'interview_preparation', { kind: 'evaluate' }); return cors(NextResponse.json(r)) }
      catch (e) { return cors(NextResponse.json({ error: e.message, code: e.code || 'EVAL_FAILED' }, { status: e.code ? 400 : 500 })) }
    }
    if (route === '/interview/readiness' && method === 'POST') {
      // Shown by the History page every time it opens, and it makes no AI call: part of the interview tool on the plan, not a use of it.
      const pg = await planGate(userId, 'interview_preparation', { mode: 'access' }); if (pg.denied) return pg.denied
      const b = await request.json().catch(() => ({}))
      try { const { interviewIntelService } = await import('@/services/interview/intelligence.service'); return cors(NextResponse.json(await interviewIntelService.readinessScore({ ...b, userId }))) }
      catch (e) { return cors(NextResponse.json({ error: e.message, code: e.code || 'READINESS_FAILED' }, { status: e.code ? 400 : 500 })) }
    }
    if (route === '/interview/company-research' && method === 'POST') {
      const rl = checkLimit(userId, 'ai_light'); if (rl) return cors(rl)
      const gate = await featureGate(userId, 'interview_preparation'); if (!gate.ok) return cors(NextResponse.json(denialBody(gate), { status: gate.status || 402 }))
      const b = await request.json().catch(() => ({}))
      try { const { interviewIntelService } = await import('@/services/interview/intelligence.service'); const r = await interviewIntelService.companyResearch({ ...b, userId }); await consume(userId, 'interview_preparation', { kind: 'company' }); return cors(NextResponse.json(r)) }
      catch (e) { return cors(NextResponse.json({ error: e.message, code: e.code || 'COMPANY_FAILED' }, { status: e.code ? 400 : 500 })) }
    }
    if (route === '/interview/application-progress' && method === 'POST') {
      // Shown by the application page every time it opens, and it makes no AI call: part of the interview tool on the plan, not a use of it.
      const pg = await planGate(userId, 'interview_preparation', { mode: 'access' }); if (pg.denied) return pg.denied
      const b = await request.json().catch(() => ({}))
      try { const { interviewIntelService } = await import('@/services/interview/intelligence.service'); return cors(NextResponse.json(await interviewIntelService.applicationProgress({ ...b, userId }))) }
      catch (e) { return cors(NextResponse.json({ error: e.message, code: e.code || 'APP_PROGRESS_FAILED' }, { status: e.code ? 400 : 500 })) }
    }
    if (route === '/interview/dashboard' && method === 'GET') {
      const { interviewIntelService } = await import('@/services/interview/intelligence.service')
      return cors(NextResponse.json(await interviewIntelService.dashboard(userId)))
    }
    // v3.1.6 \u2014 Mock interview lifecycle.
    if (route === '/interview/mock/next-question' && method === 'POST') {
      const pg = await planGate(userId, 'interview_preparation', { mode: 'access' }); if (pg.denied) return pg.denied
      const b = await request.json().catch(() => ({}))
      try { const { interviewIntelService } = await import('@/services/interview/intelligence.service'); return cors(NextResponse.json(await interviewIntelService.nextQuestion({ ...b, userId }))) }
      catch (e) { return cors(NextResponse.json({ error: e.message, code: e.code || 'NEXT_FAILED' }, { status: e.code ? 400 : 500 })) }
    }
    if (route === '/interview/mock/save-answer' && method === 'POST') {
      const rl = checkLimit(userId, 'ai_light'); if (rl) return cors(rl)
      // One AI coaching note per answer, inside a session whose start was already taken from the plan.
      const pg = await planGate(userId, 'interview_preparation', { mode: 'access' }); if (pg.denied) return pg.denied
      const b = await request.json().catch(() => ({}))
      try { const { interviewIntelService } = await import('@/services/interview/intelligence.service'); return cors(NextResponse.json(await interviewIntelService.saveAnswer({ ...b, userId }))) }
      catch (e) { return cors(NextResponse.json({ error: e.message, code: e.code || 'SAVE_FAILED' }, { status: e.code ? 400 : 500 })) }
    }
    if (route === '/interview/mock/skip' && method === 'POST') {
      const pg = await planGate(userId, 'interview_preparation', { mode: 'access' }); if (pg.denied) return pg.denied
      const b = await request.json().catch(() => ({}))
      try { const { interviewIntelService } = await import('@/services/interview/intelligence.service'); return cors(NextResponse.json(await interviewIntelService.skipQuestion({ ...b, userId }))) }
      catch (e) { return cors(NextResponse.json({ error: e.message, code: e.code || 'SKIP_FAILED' }, { status: e.code ? 400 : 500 })) }
    }
    if (route === '/interview/mock/pause' && method === 'POST') {
      const pg = await planGate(userId, 'interview_preparation', { mode: 'access' }); if (pg.denied) return pg.denied
      const b = await request.json().catch(() => ({}))
      try { const { interviewIntelService } = await import('@/services/interview/intelligence.service'); return cors(NextResponse.json(await interviewIntelService.pauseSession({ ...b, userId }))) }
      catch (e) { return cors(NextResponse.json({ error: e.message, code: e.code || 'PAUSE_FAILED' }, { status: e.code ? 400 : 500 })) }
    }
    if (route === '/interview/mock/resume' && method === 'POST') {
      const pg = await planGate(userId, 'interview_preparation', { mode: 'access' }); if (pg.denied) return pg.denied
      const b = await request.json().catch(() => ({}))
      try { const { interviewIntelService } = await import('@/services/interview/intelligence.service'); return cors(NextResponse.json(await interviewIntelService.resumeSession({ ...b, userId }))) }
      catch (e) { return cors(NextResponse.json({ error: e.message, code: e.code || 'RESUME_FAILED' }, { status: e.code ? 400 : 500 })) }
    }
    if (route === '/interview/mock/finish' && method === 'POST') {
      const pg = await planGate(userId, 'interview_preparation', { mode: 'access' }); if (pg.denied) return pg.denied
      const b = await request.json().catch(() => ({}))
      try { const { interviewIntelService } = await import('@/services/interview/intelligence.service'); return cors(NextResponse.json(await interviewIntelService.finishSession({ ...b, userId }))) }
      catch (e) { return cors(NextResponse.json({ error: e.message, code: e.code || 'FINISH_FAILED' }, { status: e.code ? 400 : 500 })) }
    }
    {
      const m = route.match(/^\/interview\/mock\/([^/]+)\/review$/)
      if (m && method === 'GET') {
        try { const { interviewIntelService } = await import('@/services/interview/intelligence.service'); return cors(NextResponse.json(await interviewIntelService.reviewSession({ userId, session_id: m[1] }))) }
        catch (e) { return cors(NextResponse.json({ error: e.message, code: e.code || 'REVIEW_FAILED' }, { status: e.code === 'SESSION_NOT_FOUND' ? 404 : e.code ? 400 : 500 })) }
      }
    }
    // v3.1.6 \u2014 Improvement Plan, Question Bank, Analytics, Config.
    if (route === '/interview/improvement-plan' && method === 'POST') {
      // Shown by the History page every time it opens, and it makes no AI call: part of the interview tool on the plan, not a use of it.
      const pg = await planGate(userId, 'interview_preparation', { mode: 'access' }); if (pg.denied) return pg.denied
      const b = await request.json().catch(() => ({}))
      try { const { interviewIntelService } = await import('@/services/interview/intelligence.service'); return cors(NextResponse.json(await interviewIntelService.improvementPlan({ ...b, userId }))) }
      catch (e) { return cors(NextResponse.json({ error: e.message, code: e.code || 'IMPROVEMENT_FAILED' }, { status: e.code ? 400 : 500 })) }
    }
    if (route === '/interview/question-bank' && method === 'GET') {
      const u = new URL(request.url)
      const { interviewIntelService } = await import('@/services/interview/intelligence.service')
      return cors(NextResponse.json(await interviewIntelService.questionBank({
        category: u.searchParams.get('category'),
        difficulty: u.searchParams.get('difficulty'),
        related_skill: u.searchParams.get('related_skill'),
        limit: Math.min(100, Math.max(1, Number(u.searchParams.get('limit') || 20))),
      })))
    }
    if (route === '/interview/question-bank/catalog' && method === 'GET') {
      const { interviewIntelService } = await import('@/services/interview/intelligence.service')
      return cors(NextResponse.json(await interviewIntelService.questionBankCatalog()))
    }
    if (route === '/interview/session-history' && method === 'GET') {
      const u = new URL(request.url)
      const { interviewIntelService } = await import('@/services/interview/intelligence.service')
      return cors(NextResponse.json(await interviewIntelService.sessionHistory(userId, { limit: Math.min(50, Math.max(1, Number(u.searchParams.get('limit') || 20))) })))
    }
    if (route === '/interview/analytics' && method === 'GET') {
      const u = new URL(request.url)
      const { interviewIntelService } = await import('@/services/interview/intelligence.service')
      return cors(NextResponse.json(await interviewIntelService.analytics(userId, { window: Math.min(50, Math.max(1, Number(u.searchParams.get('window') || 10))) })))
    }
    if (route === '/interview/config' && method === 'GET') {
      const { interviewIntelService } = await import('@/services/interview/intelligence.service')
      return cors(NextResponse.json(await interviewIntelService.config()))
    }
    // Sub-reports \u2014 all reuse the SAME cached analysis (no recomputation).
    const subReport = route.match(/^\/ats\/([^/]+)\/(keyword|skill|recruiter|formatting|detailed)$/)
    if (subReport && method === 'GET') {
      const [, id, kind] = subReport
      const fn = { keyword: 'keywordReport', skill: 'skillReport', recruiter: 'recruiterReport', formatting: 'formattingReport', detailed: 'detailedReport' }[kind]
      const data = await atsService[fn](id, userId)
      return cors(data ? NextResponse.json(data) : NextResponse.json({ error: 'Not found' }, { status: 404 }))
    }
    const am2 = route.match(/^\/ats\/([^/]+)(?:\/(pdf))?$/)
    if (am2) {
      const [, id, sub] = am2
      if (!sub && method === 'GET') { const d = await atsService.get(id, userId); return cors(d ? NextResponse.json(d) : NextResponse.json({ error: 'Not found' }, { status: 404 })) }
      if (sub === 'pdf' && method === 'GET') {
        const report = await atsService.get(id, userId); if (!report) return cors(NextResponse.json({ error: 'Not found' }, { status: 404 }))
        // A PDF of the report is a PDF export like the resume's: plans without PDF export (Free) are told so, and every download counts.
        const gate = await featureGate(userId, 'pdf_export'); if (!gate.ok) return cors(NextResponse.json(denialBody(gate), { status: gate.status || 402 }))
        const resume = await repos.resume.findById(report.resumeId, userId)
        try {
          const buffer = await renderAtsReportPdf({ report, resume })
          const bytes = buffer instanceof Uint8Array ? buffer : Buffer.from(buffer)
          await consume(userId, 'pdf_export', { format: 'ats_report' })
          return new Response(bytes, { status: 200, headers: {
            'Content-Type': 'application/pdf',
            'Content-Disposition': `attachment; filename="ATS_Report_${id}.pdf"`,
            'Content-Length': String(bytes.length),
            'Cache-Control': 'no-store',
          }})
        } catch (e) {
          console.error('[ats/pdf] renderAtsReportPdf failed:', e?.stack || e)
          return cors(NextResponse.json({ error: 'PDF generation failed', detail: String(e?.message || e) }, { status: 500 }))
        }
      }
    }

    // ---- Career Intelligence Studio (v4.0.0) ----
    // Pure orchestration. Every endpoint reuses existing v3.x services.
    if (route === '/studio/session' && method === 'POST') {
      const pg = await planGate(userId, 'resume_builder', { mode: 'access' }); if (pg.denied) return pg.denied
      const { studioService } = await import('@/services/studio/studio.service.js')
      const body = await request.json()
      try {
        const out = await studioService.openSession(userId, body?.resumeId)
        return cors(NextResponse.json(out))
      } catch (e) { return cors(NextResponse.json({ error: e.message, code: e.code }, { status: e.code === 'RESUME_NOT_FOUND' ? 404 : 400 })) }
    }
    if (route === '/studio/sessions' && method === 'GET') {
      const { studioService } = await import('@/services/studio/studio.service.js')
      return cors(NextResponse.json({ items: await studioService.list(userId) }))
    }
    const sesMatch = route.match(/^\/studio\/session\/([^/]+)$/)
    if (sesMatch && method === 'GET') {
      const { studioService } = await import('@/services/studio/studio.service.js')
      const s = await studioService.get(userId, sesMatch[1])
      return cors(s ? NextResponse.json(s) : NextResponse.json({ error: 'Not found' }, { status: 404 }))
    }
    const runMatch = route.match(/^\/studio\/session\/([^/]+)\/step\/([^/]+)\/run$/)
    if (runMatch && method === 'POST') {
      const [, sid, stepKey] = runMatch
      const { studioService } = await import('@/services/studio/studio.service.js')
      const rl = checkLimit(userId, 'ai_light'); if (rl) return cors(rl)
      try {
        const body = await request.json().catch(() => ({}))
        // The plan decides per step (services/gating/studio-policy.js): a step whose tool is not in the plan is stored as a locked card, the
        // steps that are free run as always, and a use is taken only for work that really happened. Inert unless NCJ_PLAN_GATES=on and the plan is updated.
        const out = await studioService.runStep(userId, sid, stepKey, body || {}, { policy: (session) => studioStepPlan(userId, session, stepKey, body || {}) })
        return cors(NextResponse.json(out))
      } catch (e) {
        if (e.code === 'PLAN_BLOCKED') return cors(NextResponse.json(denialBody(e.decision), { status: e.decision?.status || 402 }))
        console.error('[studio/run]', stepKey, e?.stack || e)
        // v4.1 Post-Beta Fix — return 409 Conflict for locked scenes so the client can render a helpful message.
        const status = e.code === 'NOT_FOUND' ? 404 : e.code === 'SCENE_LOCKED' ? 409 : 400
        return cors(NextResponse.json({ error: e.message, code: e.code, locked: e.locked || null }, { status }))
      }
    }
    const acceptMatch = route.match(/^\/studio\/session\/([^/]+)\/accept$/)
    if (acceptMatch && method === 'POST') {
      const pg = await planGate(userId, 'resume_builder', { mode: 'access' }); if (pg.denied) return pg.denied
      const { studioService } = await import('@/services/studio/studio.service.js')
      const body = await request.json()
      const s = await studioService.acceptImprovement(userId, acceptMatch[1], body)
      return cors(NextResponse.json(s))
    }
    const confMatch = route.match(/^\/studio\/session\/([^/]+)\/confidence$/)
    if (confMatch && method === 'POST') {
      const pg = await planGate(userId, 'resume_builder', { mode: 'access' }); if (pg.denied) return pg.denied
      const { studioService } = await import('@/services/studio/studio.service.js')
      const body = await request.json()
      const s = await studioService.logConfidence(userId, confMatch[1], body)
      return cors(NextResponse.json(s))
    }
    // Phase 11 — closes the Studio ↔ Master Resume gap: materializes an
    // already-accepted/edited resume_versions row (from the existing /ats
    // Preview/Accept/Edit/Reject flow) as a real, independent job-specific
    // resume variant, then re-scores it against the same JD.
    const finalizeVariantMatch = route.match(/^\/studio\/session\/([^/]+)\/finalize-variant$/)
    if (finalizeVariantMatch && method === 'POST') {
      const { studioService } = await import('@/services/studio/studio.service.js')
      try {
        const body = await request.json().catch(() => ({}))
        if (!body?.versionId) return cors(NextResponse.json({ error: 'versionId required' }, { status: 400 }))
        const pgSave = await planGate(userId, 'resume_builder', { mode: 'access' }); if (pgSave.denied) return pgSave.denied
        const sessionNow = await studioService.get(userId, finalizeVariantMatch[1])
        const pgScore = sessionNow?.jobDescription ? await planGate(userId, 'ats_analysis') : null; if (pgScore?.denied) return pgScore.denied
        const out = await studioService.finalizeJobSpecificVariant(userId, finalizeVariantMatch[1], body.versionId)
        if (pgScore && out?.rescore && !out.rescore.error) await planSettle(pgScore.g, userId, 'ats_analysis', { kind: 'studio_finalize' })
        return cors(NextResponse.json(out))
      } catch (e) {
        console.error('[studio/finalize-variant]', e?.stack || e)
        const status = e.code === 'NOT_FOUND' || e.code === 'VERSION_NOT_FOUND' || e.code === 'RESUME_NOT_FOUND' ? 404 : 400
        return cors(NextResponse.json({ error: e.message, code: e.code }, { status }))
      }
    }
    const exportMatch = route.match(/^\/studio\/session\/([^/]+)\/export$/)
    if (exportMatch && method === 'GET') {
      const { studioService } = await import('@/services/studio/studio.service.js')
      const out = await studioService.exportBundle(userId, exportMatch[1])
      return cors(NextResponse.json(out))
    }
    // Individual PDF exports for the bundle (all use the ONE unified export engine).
    const careerPdfMatch = route.match(/^\/studio\/session\/([^/]+)\/export\/career\.pdf$/)
    if (careerPdfMatch && method === 'GET') {
      const pg = await planGate(userId, 'pdf_export'); if (pg.denied) return pg.denied
      const { studioService, realResult } = await import('@/services/studio/studio.service.js')
      const s = await studioService.get(userId, careerPdfMatch[1])
      if (!s) return cors(NextResponse.json({ error: 'Not found' }, { status: 404 }))
      const [resume, atsReport] = await Promise.all([
        repos.resume.findById(s.resumeId, userId),
        s.atsReportId ? repos.ats.findById(s.atsReportId, userId) : null,
      ])
      try {
        const buffer = await renderCareerReportPdf({
          profile: { name: resume?.name || 'Candidate', target_role: resume?.job_title || 'Next role' },
          careerHealth: s.steps?.health?.data || {},
          atsReport: atsReport || {},
          recruiter: s.steps?.recruiter?.data || {},
          roadmap: s.steps?.recruiter?.data?.roadmap || {},
          learning: realResult(s.steps?.learning?.data) || {},
          linkedin: realResult(s.steps?.linkedin?.data) || {},
          meta: { generatedAt: new Date().toISOString() },
        })
        const bytes = buffer instanceof Uint8Array ? buffer : Buffer.from(buffer)
        await planSettle(pg.g, userId, 'pdf_export', { format: 'studio_career' })
        return new Response(bytes, { status: 200, headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="Career_Intelligence_Report.pdf"`, 'Content-Length': String(bytes.length), 'Cache-Control': 'no-store' } })
      } catch (e) { console.error('[studio/career.pdf]', e?.stack || e); return cors(NextResponse.json({ error: 'PDF generation failed', detail: e.message }, { status: 500 })) }
    }
    const coverPdfMatch = route.match(/^\/studio\/session\/([^/]+)\/export\/cover\.pdf$/)
    if (coverPdfMatch && method === 'GET') {
      const pg = await planGate(userId, 'pdf_export'); if (pg.denied) return pg.denied
      const { studioService } = await import('@/services/studio/studio.service.js')
      const s = await studioService.get(userId, coverPdfMatch[1])
      if (!s) return cors(NextResponse.json({ error: 'Not found' }, { status: 404 }))
      const letters = s.steps?.cover?.data?.letters || []
      const primary = letters[0] || { body: '(no cover letter generated)', tone: 'professional', title: 'Cover Letter' }
      try {
        const buffer = await renderCoverLetterPdf({ letter: { title: primary.title || 'Cover Letter', body: primary.body || primary.content || '', tone: primary.tone, company: primary.company, role: primary.role }, meta: { generatedAt: new Date().toISOString() } })
        const bytes = buffer instanceof Uint8Array ? buffer : Buffer.from(buffer)
        await planSettle(pg.g, userId, 'pdf_export', { format: 'studio_cover' })
        return new Response(bytes, { status: 200, headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="Cover_Letter.pdf"`, 'Content-Length': String(bytes.length), 'Cache-Control': 'no-store' } })
      } catch (e) { console.error('[studio/cover.pdf]', e?.stack || e); return cors(NextResponse.json({ error: 'PDF generation failed', detail: e.message }, { status: 500 })) }
    }
    const resumePdfMatch = route.match(/^\/studio\/session\/([^/]+)\/export\/resume\.pdf$/)
    if (resumePdfMatch && method === 'GET') {
      const pg = await planGate(userId, 'pdf_export'); if (pg.denied) return pg.denied
      const { studioService } = await import('@/services/studio/studio.service.js')
      const s = await studioService.get(userId, resumePdfMatch[1])
      if (!s) return cors(NextResponse.json({ error: 'Not found' }, { status: 404 }))
      const resume = await repos.resume.findById(s.resumeId, userId)
      try {
        const buffer = await renderResumePdf({ resume: { name: resume?.name || resume?.file_name || 'Resume', headline: resume?.job_title || '', resume_text: resume?.resume_text || '' }, meta: { generatedAt: new Date().toISOString() } })
        const bytes = buffer instanceof Uint8Array ? buffer : Buffer.from(buffer)
        await planSettle(pg.g, userId, 'pdf_export', { format: 'studio_resume' })
        return new Response(bytes, { status: 200, headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="Resume.pdf"`, 'Content-Length': String(bytes.length), 'Cache-Control': 'no-store' } })
      } catch (e) { console.error('[studio/resume.pdf]', e?.stack || e); return cors(NextResponse.json({ error: 'PDF generation failed', detail: e.message }, { status: 500 })) }
    }

    if (route === '/nova/memory' && method === 'GET') {
      const { novaCoach } = await import('@/services/nova/coach.service.js')
      return cors(NextResponse.json({ items: await novaCoach.recentMemory(userId) }))
    }

    // ---- v4.1 Phase 5 · Nova Intelligence (authed) ----
    // Daily briefing — cached per (user, day, context signature).
    if (route === '/nova/briefing' && method === 'GET') {
      try {
        const { contextEngine } = await import('@/services/nova/context.engine.js')
        const { dailyBriefingEngine } = await import('@/services/nova/daily-briefing.engine.js')
        const ctx = await contextEngine.gather(userId, { page: 'dashboard' })
        // The briefing itself is rule-built and free. Only its one AI-polished sentence is a Career Coach feature, taken from no allowance
        // (it is made once a day and kept), so a plan without the coach simply gets the plain sentence.
        const polishGuard = await softGuard(userId, 'career_coach', { mode: 'access' })
        const briefing = await dailyBriefingEngine.forUser(userId, ctx, { polish: polishGuard.ok })
        return cors(NextResponse.json({ briefing, context_summary: contextEngine.summarize(ctx) }))
      } catch (e) {
        console.error('[nova/briefing]', e?.stack || e)
        return cors(NextResponse.json({ error: 'Nova could not compose today\'s briefing. Please try again.', code: 'NOVA_BRIEFING_FAILED' }, { status: 500 }))
      }
    }
    if (route === '/nova/briefing/refresh' && method === 'POST') {
      try {
        const { contextEngine } = await import('@/services/nova/context.engine.js')
        const { dailyBriefingEngine } = await import('@/services/nova/daily-briefing.engine.js')
        // Every press re-composes the briefing (one short polish call when the plan has the Career Coach), so it has a per-minute cap -- which came
        // with the plan gates, so it applies only while they are enforced (before that nothing about rate limiting changes).
        const polishGuard = await softGuard(userId, 'career_coach', { mode: 'access' })
        if (polishGuard.enforced) { const rl = checkLimit(userId, 'ai_light'); if (rl) return cors(rl) }
        const ctx = await contextEngine.gather(userId, { page: 'dashboard' })
        const briefing = await dailyBriefingEngine.refreshForUser(userId, ctx, { polish: polishGuard.ok })
        return cors(NextResponse.json({ briefing }))
      } catch (e) {
        console.error('[nova/briefing/refresh]', e?.stack || e)
        return cors(NextResponse.json({ error: 'Refresh failed. Please try again.', code: 'NOVA_BRIEFING_REFRESH_FAILED' }, { status: 500 }))
      }
    }
    // Ranked recommendations for the current user (uses recommendation engine).
    if (route === '/nova/recommendations' && method === 'GET') {
      try {
        const { contextEngine } = await import('@/services/nova/context.engine.js')
        const { recommendationEngine } = await import('@/services/nova/recommendation.engine.js')
        const { NovaRecommendationStateMongoRepository } = await import('@/repositories/mongo/nova-state.mongo.repo.js')
        const ctx = await contextEngine.gather(userId, { page: null })
        const dismissed = await new NovaRecommendationStateMongoRepository().listDismissed(userId).catch(() => [])
        const items = recommendationEngine.rank(ctx, { dismissed, limit: 8 })
        const hero = recommendationEngine.hero(ctx, { dismissed })
        return cors(NextResponse.json({ items, hero }))
      } catch (e) {
        console.error('[nova/recommendations]', e?.stack || e)
        return cors(NextResponse.json({ error: 'Nova could not load your recommendations. Please try again.', code: 'NOVA_RECS_FAILED' }, { status: 500 }))
      }
    }
    // Dismiss / complete / snooze a recommendation.
    const recActionMatch = route.match(/^\/nova\/recommendations\/([^/]+)\/(dismiss|complete|snooze)$/)
    if (recActionMatch && method === 'POST') {
      const [, recId, action] = recActionMatch
      const { NovaRecommendationStateMongoRepository, NovaBriefingMongoRepository } = await import('@/repositories/mongo/nova-state.mongo.repo.js')
      const body = await request.json().catch(() => ({}))
      const until = action === 'snooze'
        ? new Date(Date.now() + (Number(body.hours || 24) * 60 * 60 * 1000)).toISOString()
        : (action === 'dismiss' ? new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString() : null)
      const r = await new NovaRecommendationStateMongoRepository().record(userId, { recId, action, until, meta: body.meta || {} })
      // Invalidate briefing cache so next call reflects the change.
      try { await new NovaBriefingMongoRepository().invalidate(userId) } catch {}
      return cors(NextResponse.json({ ok: true, ...r }))
    }
    // Career journey timeline (derived from context — no separate collection).
    if (route === '/nova/timeline' && method === 'GET') {
      try {
        const { contextEngine } = await import('@/services/nova/context.engine.js')
        const { timelineEngine } = await import('@/services/nova/timeline.engine.js')
        const ctx = await contextEngine.gather(userId, { page: 'timeline' })
        return cors(NextResponse.json(timelineEngine.build(ctx)))
      } catch (e) {
        console.error('[nova/timeline]', e?.stack || e)
        return cors(NextResponse.json({ error: 'Nova could not load your journey. Please try again.', code: 'NOVA_TIMELINE_FAILED' }, { status: 500 }))
      }
    }
    // Full context snapshot — used by Nova UI to show expanded memory.
    if (route === '/nova/context' && method === 'GET') {
      try {
        const { contextEngine } = await import('@/services/nova/context.engine.js')
        const { coachingEngine } = await import('@/services/nova/coaching.engine.js')
        const ctx = await contextEngine.gather(userId, { page: null })
        const coaching = coachingEngine.pick(ctx, { atsGain: ctx?.atsGain })
        return cors(NextResponse.json({ context: ctx, summary: contextEngine.summarize(ctx), coaching }))
      } catch (e) {
        console.error('[nova/context]', e?.stack || e)
        return cors(NextResponse.json({ error: 'Nova could not load your context. Please try again.', code: 'NOVA_CONTEXT_FAILED' }, { status: 500 }))
      }
    }

    // ---- Voice Mock Interview (v4.1.0) ----
    // ALL routes gated by the feature flag. If disabled they return 200 with `{ enabled: false }`
    // or 503 depending on route so the UI can gracefully hide the feature.
    if (route === '/voice/interview/status' && method === 'GET') {
      const { voiceService } = await import('@/services/voice/voice.service.js')
      return cors(NextResponse.json(voiceService.featureFlag()))
    }
    if (route === '/voice/interview/start' && method === 'POST') {
      const { realtimeInterviewService } = await import('@/services/voice/realtime.service.js')
      const { voiceService } = await import('@/services/voice/voice.service.js')
      if (!voiceService.isEnabled()) return cors(NextResponse.json({ error: 'Voice interviews are not enabled yet.', code: 'VOICE_DISABLED' }, { status: 503 }))
      const rl = checkLimit(userId, 'ai_light'); if (rl) return cors(rl)
      try {
        const body = await request.json()
        // A voice interview counts against the plan's voice allowance, then against an extra voice interview the person bought.
        // The charge is taken once, here, and given back if the session cannot be created. NCJ_INTERVIEW_LIMITS=off switches it off.
        const { runInterviewStart } = await import('@/services/entitlements/interview-limits')
        const gate = await runInterviewStart({ userId, mode: 'audio', via: 'voice/interview/start' }, () => realtimeInterviewService.start({ ...body, userId }))
        if (gate.denied) return cors(NextResponse.json(gate.body, { status: gate.status }))
        return cors(NextResponse.json(gate.result))
      } catch (e) {
        console.error('[voice/interview/start]', e?.stack || e)
        return cors(NextResponse.json({ error: e.message, code: e.code }, { status: ['ONE_ACTIVE_ONLY', 'RATE_LIMIT'].includes(e.code) ? 429 : 400 }))
      }
    }
    const viMatch = route.match(/^\/voice\/interview\/session\/([^/]+)$/)
    if (viMatch && method === 'GET') {
      const { realtimeInterviewService } = await import('@/services/voice/realtime.service.js')
      const s = await realtimeInterviewService.get(userId, viMatch[1])
      return cors(s ? NextResponse.json(s) : NextResponse.json({ error: 'Not found' }, { status: 404 }))
    }
    const viLiveMatch = route.match(/^\/voice\/interview\/session\/([^/]+)\/live$/)
    if (viLiveMatch && method === 'POST') {
      const { realtimeInterviewService } = await import('@/services/voice/realtime.service.js')
      return cors(NextResponse.json(await realtimeInterviewService.markLive(userId, viLiveMatch[1])))
    }
    const viTrMatch = route.match(/^\/voice\/interview\/session\/([^/]+)\/transcript$/)
    if (viTrMatch && method === 'POST') {
      const { realtimeInterviewService } = await import('@/services/voice/realtime.service.js')
      const body = await request.json()
      return cors(NextResponse.json(await realtimeInterviewService.appendTranscript(userId, viTrMatch[1], body || {})))
    }
    const viEndMatch = route.match(/^\/voice\/interview\/session\/([^/]+)\/end$/)
    if (viEndMatch && method === 'POST') {
      const { realtimeInterviewService } = await import('@/services/voice/realtime.service.js')
      const body = await request.json().catch(() => ({}))
      return cors(NextResponse.json(await realtimeInterviewService.end(userId, viEndMatch[1], body || {})))
    }
    const viFinMatch = route.match(/^\/voice\/interview\/session\/([^/]+)\/finalize$/)
    if (viFinMatch && method === 'POST') {
      const { realtimeInterviewService } = await import('@/services/voice/realtime.service.js')
      const { scoringService } = await import('@/services/interview/scoring.service.js')
      const sess = await realtimeInterviewService.get(userId, viFinMatch[1])
      if (!sess) return cors(NextResponse.json({ error: 'Not found' }, { status: 404 }))
      let score = sess.score
      try { if (!score) score = await scoringService.score({ userId, session: sess }) } catch (e) { console.error('[voice/interview/finalize/score]', e) }
      const updated = await realtimeInterviewService.get(userId, viFinMatch[1])
      const patched = { ...updated, score, endedAt: updated.endedAt || new Date().toISOString(), status: 'ended' }
      // persist score
      const { MockInterviewMongoRepository } = await import('@/repositories/mongo/mock-interview.mongo.repo.js')
      await new MockInterviewMongoRepository().update(sess.id, userId, { score, status: 'ended', endedAt: patched.endedAt })
      return cors(NextResponse.json(patched))
    }
    const viPdfMatch = route.match(/^\/voice\/interview\/session\/([^/]+)\/report\.pdf$/)
    if (viPdfMatch && method === 'GET') {
      const pg = await planGate(userId, 'pdf_export'); if (pg.denied) return pg.denied
      const { realtimeInterviewService } = await import('@/services/voice/realtime.service.js')
      const { interviewReportService } = await import('@/services/reports/interview-report.service.js')
      const sess = await realtimeInterviewService.get(userId, viPdfMatch[1])
      if (!sess) return cors(NextResponse.json({ error: 'Not found' }, { status: 404 }))
      try {
        const buffer = await interviewReportService.renderPdf({ session: sess, score: sess.score || {} })
        const bytes = buffer instanceof Uint8Array ? buffer : Buffer.from(buffer)
        await planSettle(pg.g, userId, 'pdf_export', { format: 'interview_report' })
        return new Response(bytes, { status: 200, headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="Interview_Report.pdf"`, 'Content-Length': String(bytes.length), 'Cache-Control': 'no-store' } })
      } catch (e) { console.error('[voice/interview/pdf]', e); return cors(NextResponse.json({ error: 'PDF failed', detail: e.message }, { status: 500 })) }
    }
    if (route === '/voice/interview/sessions' && method === 'GET') {
      const { realtimeInterviewService } = await import('@/services/voice/realtime.service.js')
      return cors(NextResponse.json({ items: await realtimeInterviewService.list(userId) }))
    }
    if (route === '/voice/interview/companies' && method === 'GET') {
      const { companyService } = await import('@/services/interview-ai/company.service.js')
      return cors(NextResponse.json({ companies: companyService.listCompanies() }))
    }

    // ---- Locations (Round 8 — Global Location Engine) ----
    // Deterministic, offline dataset — no AI, no LLM, no paid geocoding API.
    // /locations/meta ships the small country + state/province lists in one
    // shot (fetched once by the client, then filtered client-side on every
    // keystroke with zero further network calls). /locations/cities is
    // queried on demand, scoped to one country (+ optional state), because
    // the full city dataset (148k rows, ~8MB) must never reach the browser.
    if (route === '/locations/meta' && method === 'GET') {
      const { locationsService } = await import('@/services/locations/locations.service')
      // Nov 2026: only the countries offered for now (India, Australia, the UK and the UAE; JOB_REGIONS=ALL restores the whole list).
      return cors(NextResponse.json({ countries: locationsService.offeredCountries(), states: locationsService.offeredStates() }))
    }
    if (route === '/locations/cities' && method === 'GET') {
      const u = new URL(request.url)
      const countryCode = u.searchParams.get('countryCode') || ''
      const stateCode = u.searchParams.get('stateCode') || null
      const q = u.searchParams.get('q') || ''
      const limit = Math.min(Number(u.searchParams.get('limit')) || 50, 200)
      if (!countryCode) return cors(NextResponse.json({ error: 'countryCode required' }, { status: 400 }))
      const { locationsService } = await import('@/services/locations/locations.service')
      if (!locationsService.isCountryOffered(countryCode)) return cors(NextResponse.json({ items: [] })) // not offered for now (see /locations/meta)
      return cors(NextResponse.json({ items: locationsService.citiesFor({ countryCode, stateCode, q, limit }) }))
    }

    // ---- Jobs ----
    if (route === '/jobs/search' && method === 'GET') {
      const u = new URL(request.url)
      const q = u.searchParams.get('q') || ''
      const location = u.searchParams.get('location') || ''
      // ROUND 8: no more `|| 'in'` default. A search with no explicit
      // country is now genuinely unrestricted (Worldwide), not silently
      // India. `scope` says which tier of the location hierarchy the
      // client actually picked (global | remote | country | region | city);
      // the frontend LocationPicker always sends one once a value is set.
      const country = u.searchParams.get('country') || null
      const scope = u.searchParams.get('scope') || null
      const page = Number(u.searchParams.get('page') || 1)
      const pageSize = Number(u.searchParams.get('page_size') || u.searchParams.get('pageSize') || 20)
      const sort = u.searchParams.get('sort') || 'best_match'
      const forceRefresh = u.searchParams.get('refresh') === '1'
      // Filters (only real-provider-backed dimensions)
      const filters = {}
      for (const k of ['company', 'location', 'remote', 'hybrid', 'job_type', 'posted_within_days', 'min_salary']) {
        const v = u.searchParams.get(k); if (v) filters[k] = v
      }
      // A NEW search (a new title, place or scope, or the refresh button) takes one search from the plan before any provider is asked; paging,
      // sorting, filters and the same query again do not (services/gating/job-search-guard.js). Inert unless NCJ_PLAN_GATES=on and the plan is updated.
      const searchGuard = await jobSearchGuard(userId, { q, location, country, scope, page, refresh: forceRefresh })
      if (!searchGuard.ok) return cors(NextResponse.json(denialBody(searchGuard.decision), { status: searchGuard.decision?.status || 402 }))
      if (searchGuard.counted) { const rlJobs = checkLimit(userId, 'job_search'); if (rlJobs) { await searchGuard.settle(false); return cors(rlJobs) } }
      const t = diag.start('jobs.search', { userId, q, location, country, scope, page, pageSize, sort, filters, forceRefresh })
      try {
        const result = await jobsService.search({ userId, query: q, location, country, scope, page, pageSize, sort, filters, forceRefresh })
        // Every job board failed (they answer ok:false instead of throwing) and nothing else answered: nothing worked, so the search is handed back.
        // A search that healthy boards answered with no results is still a search.
        await searchGuard.settle(!skippedWork(result))
        t.ok({ items: result.items?.length || 0, pagination: result.pagination, providers: (result.providers || []).map(p => `${p.name}:${p.status || p.count}`), meta: result._meta })
        return cors(NextResponse.json(result))
      } catch (e) {
        await searchGuard.settle(false)
        t.fail(e)
        return cors(NextResponse.json({ error: e.message, code: e.code || 'JOBS_SEARCH_FAILED' }, { status: 500 }))
      }
    }
    if (route === '/jobs/similar' && method === 'GET') {
      const pg = await planGate(userId, 'job_search', { mode: 'access' }); if (pg.denied) return pg.denied
      const u = new URL(request.url)
      const externalId = u.searchParams.get('external_id')
      if (!externalId) return cors(NextResponse.json({ error: 'external_id required' }, { status: 400 }))
      return cors(NextResponse.json(await jobsService.similar({ userId, externalId })))
    }
    if (route === '/jobs/deep-links' && method === 'GET') {
      const { generateDeepLinks } = await import('@/services/jobs/deeplinks')
      const u = new URL(request.url)
      return cors(NextResponse.json({ items: generateDeepLinks({ query: u.searchParams.get('q') || '', location: u.searchParams.get('location') || '', country: u.searchParams.get('country') || 'in' }) }))
    }
    if (route === '/jobs/providers/status' && method === 'GET') {
      const { providerRegistry } = await import('@/services/jobs/providers/registry')
      return cors(NextResponse.json({ items: providerRegistry.list() }))
    }
    if (route === '/jobs/saved' && method === 'GET') return cors(NextResponse.json({ items: await jobsService.savedList(userId) }))
    if (route === '/jobs/save' && method === 'POST') return cors(NextResponse.json(await jobsService.save(userId, await request.json())))
    if (route === '/jobs/unsave' && method === 'POST') { const { external_id } = await request.json(); return cors(NextResponse.json(await jobsService.unsave(userId, external_id))) }
    // Favorites (new)
    if (route === '/jobs/favorites' && method === 'GET') return cors(NextResponse.json({ items: await jobsService.favoritesList(userId) }))
    if (route === '/jobs/favorites/toggle' && method === 'POST') return cors(NextResponse.json(await jobsService.favoriteToggle(userId, await request.json())))
    // Saved searches
    if (route === '/jobs/saved-searches' && method === 'GET') return cors(NextResponse.json({ items: await jobsService.savedSearchesList(userId) }))
    if (route === '/jobs/saved-searches' && method === 'POST') return cors(NextResponse.json(await jobsService.saveSearch(userId, await request.json())))
    const ssm = route.match(/^\/jobs\/saved-searches\/([^/]+)$/)
    if (ssm && method === 'DELETE') { await jobsService.deleteSavedSearch(userId, ssm[1]); return cors(NextResponse.json({ ok: true })) }
    // Recently viewed
    if (route === '/jobs/recently-viewed' && method === 'GET') return cors(NextResponse.json({ items: await jobsService.recentlyViewed(userId) }))
    if (route === '/jobs/recently-viewed' && method === 'POST') return cors(NextResponse.json(await jobsService.recordView(userId, await request.json())))

    // ---- Applications (v3.1.7 Application Intelligence Platform) ----
    // Step 7 — `list()`'s own cap (see applications.service.js) is unchanged;
    // this only ADDS an honest `truncated` flag at the response boundary so
    // the Applications page can say "showing your N most recent" instead of
    // silently dropping anything past the cap with no indication at all.
    if (route === '/applications' && method === 'GET') {
      const items = await applicationsService.list(userId)
      const { APPLICATIONS_LIST_LIMIT } = await import('@/services/applications/config')
      return cors(NextResponse.json({ items, truncated: items.length >= APPLICATIONS_LIST_LIMIT }))
    }
    if (route === '/applications' && method === 'POST') {
      const pg = await planGate(userId, 'job_tracker', { mode: 'access' }); if (pg.denied) return pg.denied
      return cors(NextResponse.json(await applicationsService.create(userId, await request.json())))
    }
    // Step 5 (Application Command Center) — the ONLY route the "Apply"
    // button ever calls. Creates/reopens the in-app application record and
    // hands the id back; it never fetches or redirects to any external URL
    // itself — that stays entirely client-side (Open Employer Application on
    // the Workspace page), matching the Core Product Rule that Apply must
    // never immediately leave the app.
    if (route === '/applications/apply' && method === 'POST') {
      // Keeping a record of an application is the Job Tracker on the plan (the employer's own link is never behind a plan: see `launch` below).
      const pg = await planGate(userId, 'job_tracker', { mode: 'access' }); if (pg.denied) return pg.denied
      try {
        const body = await request.json().catch(() => ({}))
        const result = await applicationsService.applyToJob({ userId, job: body?.job || body || {} })
        return cors(NextResponse.json(result))
      } catch (e) {
        return cors(NextResponse.json({ error: e.message, code: e.code || 'APPLY_FAILED' }, { status: e.code ? 400 : 500 }))
      }
    }
    if (route === '/applications/config' && method === 'GET') {
      const { appConfig } = await import('@/services/applications/config')
      return cors(NextResponse.json(await appConfig.snapshot()))
    }
    if (route === '/applications/analytics' && method === 'GET') {
      const { applicationAnalyticsService } = await import('@/services/applications/analytics.service')
      return cors(NextResponse.json(await applicationAnalyticsService.summary(userId)))
    }
    if (route === '/applications/analytics/timeline' && method === 'GET') {
      const u = new URL(request.url)
      const days = Math.min(180, Math.max(1, Number(u.searchParams.get('days') || 30)))
      const { applicationAnalyticsService } = await import('@/services/applications/analytics.service')
      return cors(NextResponse.json(await applicationAnalyticsService.timelineDigest(userId, { days })))
    }
    // Step 7 (Application Tracking) — deterministic "stalled" applications.
    if (route === '/applications/analytics/stalled' && method === 'GET') {
      const { applicationAnalyticsService } = await import('@/services/applications/analytics.service')
      return cors(NextResponse.json(await applicationAnalyticsService.stalledApplications(userId)))
    }
    if (route === '/applications/by-stage' && method === 'GET') {
      return cors(NextResponse.json(await applicationsService.byStage(userId)))
    }
    if (route === '/applications/reminders/due' && method === 'GET') {
      const u = new URL(request.url)
      const { remindersService } = await import('@/services/applications/reminders.service')
      return cors(NextResponse.json({ items: await remindersService.due({ userId, before: u.searchParams.get('before'), limit: Math.min(100, Math.max(1, Number(u.searchParams.get('limit') || 50))) }) }))
    }
    {
      const m = route.match(/^\/applications\/([^/]+)\/(stage|link|unlink|notes|reminders|documents|timeline|intelligence|interviews|events|snapshot|launch)(?:\/([^/]+))?$/)
      if (m) {
        const [, id, sub, subId] = m
        const bodyOrEmpty = async () => { try { return await request.json() } catch { return {} } }
        // Anything below that WRITES to an application (a stage move, a note, a link, a reminder, a document, an event, a snapshot) is the Job
        // Tracker on the plan. Reading, the employer's link (launch) and removing your own reminders and documents stay open. Inert unless NCJ_PLAN_GATES=on
        // and the plan is updated.
        if (method !== 'GET' && method !== 'DELETE' && sub !== 'launch') { const pg = await planGate(userId, 'job_tracker', { mode: 'access' }); if (pg.denied) return pg.denied }
        if (sub === 'stage' && (method === 'PATCH' || method === 'POST')) {
          const b = await bodyOrEmpty()
          try { return cors(NextResponse.json(await applicationsService.changeStage({ id, userId, stage: b.stage, note: b.note, force: !!b.force }))) }
          catch (e) { return cors(NextResponse.json({ error: e.message, code: e.code || 'STAGE_FAILED' }, { status: e.code === 'APP_NOT_FOUND' ? 404 : e.code ? 400 : 500 })) }
        }
        // Step 6 (External Career Portal Workspace) — the ONLY route that
        // authorizes opening an employer's external application URL. Takes
        // no body at all: the client cannot supply or influence the URL —
        // the server re-derives it from the stored, ownership-checked
        // application record (applicationsService.launchExternal()) and
        // returns it for the client to window.open(). Never trust a
        // client-provided URL for this (section 4/21 of the Step 6 spec).
        if (sub === 'launch' && method === 'POST') {
          try { return cors(NextResponse.json(await applicationsService.launchExternal({ id, userId }))) }
          catch (e) { return cors(NextResponse.json({ error: e.message, code: e.code || 'LAUNCH_FAILED' }, { status: e.code === 'APP_NOT_FOUND' ? 404 : e.code ? 400 : 500 })) }
        }
        if (sub === 'link' && method === 'POST') {
          const b = await bodyOrEmpty()
          try { return cors(NextResponse.json(await applicationsService.link({ id, userId, links: b.links || b }))) }
          catch (e) { return cors(NextResponse.json({ error: e.message, code: e.code || 'LINK_FAILED' }, { status: e.code === 'APP_NOT_FOUND' ? 404 : e.code ? 400 : 500 })) }
        }
        if (sub === 'unlink' && method === 'POST') {
          const b = await bodyOrEmpty()
          try { return cors(NextResponse.json(await applicationsService.unlink({ id, userId, keys: b.keys || [] }))) }
          catch (e) { return cors(NextResponse.json({ error: e.message, code: e.code || 'UNLINK_FAILED' }, { status: e.code === 'APP_NOT_FOUND' ? 404 : e.code ? 400 : 500 })) }
        }
        if (sub === 'notes' && method === 'POST') {
          const b = await bodyOrEmpty()
          try { return cors(NextResponse.json(await applicationsService.addNote({ id, userId, note: b.note }))) }
          catch (e) { return cors(NextResponse.json({ error: e.message, code: e.code || 'NOTE_FAILED' }, { status: e.code === 'APP_NOT_FOUND' ? 404 : e.code ? 400 : 500 })) }
        }
        if (sub === 'timeline' && method === 'GET') {
          const { timelineService } = await import('@/services/applications/timeline.service')
          return cors(NextResponse.json({ items: await timelineService.list({ applicationId: id, userId, limit: 200 }) }))
        }
        if (sub === 'events' && method === 'POST') {
          const { timelineService } = await import('@/services/applications/timeline.service')
          const b = await bodyOrEmpty()
          return cors(NextResponse.json(await timelineService.record({ applicationId: id, userId, type: b.type || 'custom', actor: b.actor || 'user', source: b.source || 'api', detail: b.detail || null, meta: b.meta || null, correlation_id: b.correlation_id || null })))
        }
        if (sub === 'intelligence' && method === 'GET') {
          const { applicationIntelligenceService } = await import('@/services/applications/intelligence.service')
          const app = await applicationsService.get(id, userId)
          if (!app) return cors(NextResponse.json({ error: 'Not found' }, { status: 404 }))
          return cors(NextResponse.json(await applicationIntelligenceService.summary({ userId, application: app })))
        }
        if (sub === 'snapshot' && method === 'POST') {
          const { applicationIntelligenceService } = await import('@/services/applications/intelligence.service')
          const app = await applicationsService.get(id, userId)
          if (!app) return cors(NextResponse.json({ error: 'Not found' }, { status: 404 }))
          const snap = await applicationIntelligenceService.buildSnapshot({ userId, application: app })
          await (await import('@/repositories')).repos.application.update(id, userId, { snapshot: snap })
          return cors(NextResponse.json({ ok: true, snapshot: snap }))
        }
        if (sub === 'interviews' && method === 'GET') {
          const { getDb } = await import('@/repositories/mongo/mongo.client')
          const db = await getDb()
          const items = await db.collection('interview_sessions').find({ userId, applicationId: id }).sort({ updated_at: -1 }).limit(50).project({ _id: 0 }).toArray()
          return cors(NextResponse.json({ items }))
        }
        if (sub === 'reminders') {
          const { remindersService } = await import('@/services/applications/reminders.service')
          if (method === 'GET') return cors(NextResponse.json({ items: await remindersService.list({ applicationId: id, userId, limit: 100 }) }))
          if (method === 'POST') {
            const b = await bodyOrEmpty()
            try { return cors(NextResponse.json(await remindersService.create({ applicationId: id, userId, type: b.type, due_at: b.due_at, message: b.message, meta: b.meta }))) }
            catch (e) { return cors(NextResponse.json({ error: e.message, code: e.code || 'REM_FAILED' }, { status: e.code ? 400 : 500 })) }
          }
          if (subId && (method === 'PATCH' || method === 'PUT')) {
            const b = await bodyOrEmpty()
            try { const r = await remindersService.update({ id: subId, userId, patch: b }); return cors(r ? NextResponse.json(r) : NextResponse.json({ error: 'Not found' }, { status: 404 })) }
            catch (e) { return cors(NextResponse.json({ error: e.message, code: e.code || 'REM_UPDATE_FAILED' }, { status: e.code ? 400 : 500 })) }
          }
          if (subId && method === 'DELETE') return cors(NextResponse.json({ ok: await remindersService.remove({ id: subId, userId }) }))
        }
        if (sub === 'documents') {
          const { documentsService } = await import('@/services/applications/documents.service')
          if (method === 'GET') return cors(NextResponse.json({ items: await documentsService.list({ applicationId: id, userId, limit: 100 }) }))
          if (method === 'POST') {
            const b = await bodyOrEmpty()
            try {
              const doc = await documentsService.attach({ applicationId: id, userId, kind: b.kind, ref: b.ref, label: b.label, meta: b.meta })
              const { timelineService } = await import('@/services/applications/timeline.service')
              await timelineService.record({ applicationId: id, userId, type: 'document_added', actor: 'user', source: 'api', detail: `${b.kind}: ${b.label || b.ref}` })
              return cors(NextResponse.json(doc))
            } catch (e) { return cors(NextResponse.json({ error: e.message, code: e.code || 'DOC_FAILED' }, { status: e.code ? 400 : 500 })) }
          }
          if (subId && method === 'DELETE') {
            const ok = await documentsService.remove({ id: subId, userId })
            const { timelineService } = await import('@/services/applications/timeline.service')
            if (ok) await timelineService.record({ applicationId: id, userId, type: 'document_removed', actor: 'user', source: 'api', detail: `document_id=${subId}` })
            return cors(NextResponse.json({ ok }))
          }
        }
      }
    }
    // GET /applications/:id \u2014 full detail view (kept after sub-routes).
    const appDetail = route.match(/^\/applications\/([^/]+)$/)
    if (appDetail) {
      const [, id] = appDetail
      if (method === 'GET') { const d = await applicationsService.detail({ id, userId }); return cors(d ? NextResponse.json(d) : NextResponse.json({ error: 'Not found' }, { status: 404 })) }
      if (method === 'PATCH' || method === 'PUT') {
        const pg = await planGate(userId, 'job_tracker', { mode: 'access' }); if (pg.denied) return pg.denied
        return cors(NextResponse.json(await applicationsService.update(id, userId, await request.json())))
      }
      if (method === 'DELETE') return cors(NextResponse.json({ ok: await applicationsService.remove(id, userId) }))
    }

    // ---- v3.1.8 Offer Intelligence & Negotiation Platform ----
    if (route === '/offers/config' && method === 'GET') {
      const { offerConfig } = await import('@/services/offers/config')
      return cors(NextResponse.json(await offerConfig.snapshot()))
    }
    if (route === '/offers' && method === 'GET') {
      const u = new URL(request.url)
      const { offersService } = await import('@/services/offers/offers.service')
      return cors(NextResponse.json({ items: await offersService.list({ userId, applicationId: u.searchParams.get('applicationId'), status: u.searchParams.get('status'), limit: Math.min(200, Math.max(1, Number(u.searchParams.get('limit') || 100))) }) }))
    }
    if (route === '/offers' && method === 'POST') {
      const pg = await planGate(userId, 'job_tracker', { mode: 'access' }); if (pg.denied) return pg.denied
      const b = await request.json().catch(() => ({}))
      const { offersService } = await import('@/services/offers/offers.service')
      try { return cors(NextResponse.json(await offersService.create(userId, b))) }
      catch (e) { return cors(NextResponse.json({ error: e.message, code: e.code || 'CREATE_FAILED' }, { status: e.code ? 400 : 500 })) }
    }
    if (route === '/offers/compare' && method === 'POST') {
      const pg = await planGate(userId, 'job_tracker', { mode: 'access' }); if (pg.denied) return pg.denied
      const b = await request.json().catch(() => ({}))
      const { offersService } = await import('@/services/offers/offers.service')
      try { return cors(NextResponse.json(await offersService.compare({ userId, offerIds: b.offerIds || [], targetCompensationAnnual: b.targetCompensationAnnual || null, weights: b.weights || null }))) }
      catch (e) { return cors(NextResponse.json({ error: e.message, code: e.code || 'COMPARE_FAILED' }, { status: e.code ? 400 : 500 })) }
    }
    {
      const m = route.match(/^\/offers\/by-application\/([^/]+)$/)
      if (m && method === 'GET') {
        const { offersService } = await import('@/services/offers/offers.service')
        return cors(NextResponse.json({ items: await offersService.byApplication({ applicationId: m[1], userId }) }))
      }
    }
    {
      const m = route.match(/^\/offers\/([^/]+)\/(compensation|readiness|negotiation|decision|link|notes)$/)
      if (m) {
        const [, id, sub] = m
        const bodyOrEmpty = async () => { try { return await request.json() } catch { return {} } }
        const { offersService } = await import('@/services/offers/offers.service')
        // Keeping an offer and the numbers-only analyses (compensation, readiness, notes, links) are the Job Tracker on the plan. The written
        // negotiation guidance and the decision summary are AI work, so they are the Career Coach: one use each, taken only when the AI
        // really wrote it (a plain numbers-only answer, when the AI could not be reached, costs nothing). Inert unless NCJ_PLAN_GATES=on and the plan is updated.
        const aiOffer = method === 'POST' && (sub === 'negotiation' || sub === 'decision')
        const pgOffer = method !== 'POST' ? null : aiOffer ? await planGate(userId, 'career_coach') : await planGate(userId, 'job_tracker', { mode: 'access' })
        if (pgOffer?.denied) return pgOffer.denied
        try {
          if (sub === 'compensation' && method === 'POST') return cors(NextResponse.json(await offersService.compensationAnalysis({ id, userId })))
          if (sub === 'readiness'   && method === 'POST') { const b = await bodyOrEmpty(); return cors(NextResponse.json(await offersService.readiness({ id, userId, targetCompensationAnnual: b.targetCompensationAnnual || null }))) }
          if (sub === 'negotiation' && method === 'POST') { const b = await bodyOrEmpty(); const out = await offersService.negotiation({ id, userId, competingOfferIds: b.competingOfferIds || [], targetCompensationAnnual: b.targetCompensationAnnual || null, tone: b.tone || 'professional' }); if (out?.llm_used) await planSettle(pgOffer.g, userId, 'career_coach', { kind: 'offer_negotiation' }); return cors(NextResponse.json(out)) }
          if (sub === 'decision'    && method === 'POST') { const b = await bodyOrEmpty(); const out = await offersService.decision({ id, userId, currentSalaryAnnual: b.currentSalaryAnnual || null, targetCompensationAnnual: b.targetCompensationAnnual || null }); if (out?.llm_used) await planSettle(pgOffer.g, userId, 'career_coach', { kind: 'offer_decision' }); return cors(NextResponse.json(out)) }
          if (sub === 'link'        && method === 'POST') { const b = await bodyOrEmpty(); return cors(NextResponse.json(await offersService.link({ id, userId, links: b.links || b }))) }
          if (sub === 'notes'       && method === 'POST') { const b = await bodyOrEmpty(); return cors(NextResponse.json(await offersService.addNote({ id, userId, note: b.note }))) }
        } catch (e) { return cors(NextResponse.json({ error: e.message, code: e.code || 'OFFER_OP_FAILED' }, { status: e.code === 'NOT_FOUND' ? 404 : e.code ? 400 : 500 })) }
      }
    }
    {
      const m = route.match(/^\/offers\/([^/]+)$/)
      if (m) {
        const [, id] = m
        const { offersService } = await import('@/services/offers/offers.service')
        if (method === 'GET') { const d = await offersService.get(id, userId); return cors(d ? NextResponse.json(d) : NextResponse.json({ error: 'Not found' }, { status: 404 })) }
        if (method === 'PATCH' || method === 'PUT') {
          const pg = await planGate(userId, 'job_tracker', { mode: 'access' }); if (pg.denied) return pg.denied
          return cors(NextResponse.json(await offersService.update(id, userId, await request.json().catch(() => ({})))))
        }
        if (method === 'DELETE') return cors(NextResponse.json({ ok: await offersService.remove(id, userId) }))
      }
    }

    // ---- Intelligence: Career Intelligence Layer (unified) ----
    if (route === '/intelligence/career-score' && method === 'POST') { const rl = checkLimit(userId, 'ai_expensive'); if (rl) return cors(rl); const pg = await planGate(userId, 'ats_analysis'); if (pg.denied) return pg.denied; const b = await request.json(); try { const out = await careerIntelligenceService.computeScore({ userId, targetRole: b.targetRole, jobDescription: b.jobDescription }); await planSettle(pg.g, userId, 'ats_analysis', { kind: 'career_score' }); return cors(NextResponse.json(out)) } catch (e) { return cors(NextResponse.json({ error: e.message, code: e.code }, { status: e.code === 'NO_RESUME' ? 400 : 500 })) } }
    if (route === '/intelligence/copilot' && method === 'GET') { const rl = checkLimit(userId, 'ai_light'); if (rl) return cors(rl); const pg = await planGate(userId, 'career_coach'); if (pg.denied) return pg.denied; const out = await careerIntelligenceService.copilotRecommendations(userId); if (!skippedWork(out)) await planSettle(pg.g, userId, 'career_coach', { kind: 'copilot' }); return cors(NextResponse.json(out)) }
    if (route === '/intelligence/job-strategy' && method === 'GET') { const rl = checkLimit(userId, 'ai_expensive'); if (rl) return cors(rl); const pg = await planGate(userId, 'career_coach'); if (pg.denied) return pg.denied; try { const out = await careerIntelligenceService.jobStrategy(userId); await planSettle(pg.g, userId, 'career_coach', { kind: 'job_strategy' }); return cors(NextResponse.json(out)) } catch (e) { return cors(NextResponse.json({ error: e.message, code: e.code }, { status: e.code === 'NO_RESUME' ? 400 : 500 })) } }
    if (route === '/intelligence/weekly-report' && method === 'GET') { const rl = checkLimit(userId, 'ai_light'); if (rl) return cors(rl); const pg = await planGate(userId, 'career_coach'); if (pg.denied) return pg.denied; const out = await careerIntelligenceService.weeklyReport(userId); await planSettle(pg.g, userId, 'career_coach', { kind: 'weekly_report' }); return cors(NextResponse.json(out)) }
    if (route === '/intelligence/daily-brief' && method === 'GET') { const rl = checkLimit(userId, 'ai_light'); if (rl) return cors(rl); const u = new URL(request.url); const pg = await planGate(userId, 'career_coach'); if (pg.denied) return pg.denied; try { const out = await careerIntelligenceService.dailyBrief(userId, { firstName: u.searchParams.get('firstName') || undefined }); await planSettle(pg.g, userId, 'career_coach', { kind: 'daily_brief' }); return cors(NextResponse.json(out)) } catch (e) { if (e.code === 'NO_RESUME') return cors(NextResponse.json({ error: e.message, code: e.code }, { status: 400 })); /* ZAP scan: never hand a provider's error text to the browser; it goes to our log instead */ console.error('[intelligence/daily-brief]', e?.stack || e); return cors(NextResponse.json({ error: 'The daily brief could not be prepared right now. Please try again in a moment.', code: 'DAILY_BRIEF_FAILED' }, { status: 500 })) } }
    if (route === '/intelligence/career-graph' && method === 'GET') { return cors(NextResponse.json(await careerIntelligenceService.getCareerGraph(userId))) }

    // ---- Interview Intelligence ----
    if (route === '/interview/start' && method === 'POST') {
      const rl = checkLimit(userId, 'ai_expensive'); if (rl) return cors(rl)
      const b = await request.json()
      try {
        // A typed interview counts against the plan's typed-interview allowance; an audio or video one against the voice
        // allowance, then an extra voice interview the person bought. The charge is taken once, here, and given back if the
        // session cannot be created (no resume, a failure). Over the limit: 402 with the shape lib/billing/limit-error.js reads.
        const { runInterviewStart } = await import('@/services/entitlements/interview-limits')
        const gate = await runInterviewStart({ userId, mode: b?.mode, via: 'interview/start' }, () => interviewIntelligenceService.startSession({ ...b, userId }))
        if (gate.denied) return cors(NextResponse.json(gate.body, { status: gate.status }))
        return cors(NextResponse.json(gate.result))
      } catch (e) { return cors(NextResponse.json({ error: e.message, code: e.code }, { status: e.code === 'NO_RESUME' ? 400 : 500 })) }
    }
    if (route === '/interview/sessions' && method === 'GET') return cors(NextResponse.json({ items: await interviewIntelligenceService.listSessions(userId) }))
    const im = route.match(/^\/interview\/([^/]+)(?:\/(evaluate|complete|video-presence|avatar\/session|avatar\/speech|avatar\/report))?$/)
    if (im) {
      const [, id, sub] = im
      if (!sub && method === 'GET') { const d = await interviewIntelligenceService.getSession(id, userId); return cors(d ? NextResponse.json(d) : NextResponse.json({ error: 'Not found' }, { status: 404 })) }
      if (sub === 'evaluate' && method === 'POST') { const rl = checkLimit(userId, 'ai_expensive'); if (rl) return cors(rl); const b = await request.json(); try { return cors(NextResponse.json(await interviewIntelligenceService.evaluateAnswer({ userId, sessionId: id, questionId: b.questionId, answer: b.answer }))) } catch (e) { return cors(NextResponse.json({ error: e.message }, { status: 400 })) } }
      if (sub === 'complete' && method === 'POST') { const rl = checkLimit(userId, 'ai_expensive'); if (rl) return cors(rl); try { return cors(NextResponse.json(await interviewIntelligenceService.completeSession({ userId, sessionId: id }))) } catch (e) { return cors(NextResponse.json({ error: e.message }, { status: 400 })) } }
      // Phase 9 — records that the browser resolved camera/mic permission for
      // a video-mode session. No AI call, no rate limit needed (cheap write).
      if (sub === 'video-presence' && method === 'POST') { const b = await request.json(); try { return cors(NextResponse.json(await interviewIntelligenceService.recordVideoPresence({ userId, sessionId: id, cameraGranted: !!b.cameraGranted, microphoneGranted: !!b.microphoneGranted }))) } catch (e) { return cors(NextResponse.json({ error: e.message }, { status: 400 })) } }
      // Part C — REAL-TIME AI INTERVIEWER AVATAR. Both routes take NO body:
      // the character and the text to speak are read server-side off the
      // session's own already-decided state (persona.character.id,
      // current_question.question) — see interview.service.js's
      // createAvatarSession()/prepareAvatarSpeech() header comments for why
      // that is deliberate, not an oversight. Rate-limited like
      // evaluate/complete/start: both hit a metered third-party API (Simli
      // for session, OpenAI TTS for speech).
      // A session or speech that cannot be prepared is written to the log with its reason (the bare HTTP status said
      // nothing on 1 Nov 2026, when the spending guard switched the avatar off). Nothing secret is logged: the cleaner
      // in avatar-problem.js treats every field as untrusted text.
      if (sub === 'avatar/session' && method === 'POST') { const rl = checkLimit(userId, 'ai_expensive'); if (rl) return cors(rl); try { return cors(NextResponse.json(await interviewIntelligenceService.createAvatarSession({ userId, sessionId: id }))) } catch (e) { const status = e.code === 'avatar-unavailable' ? 503 : 400; log.warn('[avatar] session not started', avatarProblemFields({ interviewId: id, stage: 'session', code: e.code, reason: e.reason, status, message: e.message })); return cors(NextResponse.json({ error: e.message, code: e.code }, { status })) } }
      // Speech has its own, wider rate limit: one spoken line is fetched in a few parts and every answer gets a quick
      // acknowledgement, which is several requests per turn (see lib/rate-limit.js). The body holds only closed switches,
      // never words: kind (question | closing | ack; a page from before 2 Nov 2026 may still send 'bridge', which the service refuses),
      // ackKind (default | long | unsure: the shape of the answer, picks the bank of acknowledgements), repeat, part (a small whole number)
      // and qid (the id the server gave the question). Anything else is ignored.
      if (sub === 'avatar/speech' && method === 'POST') { const rl = checkLimit(userId, 'avatar_speech'); if (rl) return cors(rl); let speechBody = null; try { speechBody = await request.json() } catch { speechBody = null } const speechKind = ['closing', 'ack', 'bridge'].includes(speechBody?.kind) ? speechBody.kind : 'question'; const speechAckKind = ['long', 'unsure'].includes(speechBody?.ackKind) ? speechBody.ackKind : 'default'; const speechPart = Number.isInteger(speechBody?.part) && speechBody.part >= 0 && speechBody.part < 50 ? speechBody.part : undefined; const speechQid = typeof speechBody?.qid === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(speechBody.qid) ? speechBody.qid : undefined; try { return cors(NextResponse.json(await interviewIntelligenceService.prepareAvatarSpeech({ userId, sessionId: id, repeat: speechBody?.repeat === true, kind: speechKind, ackKind: speechAckKind, part: speechPart, qid: speechQid }))) } catch (e) { const status = e.code === 'avatar-unavailable' ? 503 : e.code === 'avatar-stale' ? 409 : 400; log.warn('[avatar] speech not prepared', avatarProblemFields({ interviewId: id, stage: 'speech', code: e.code, reason: e.reason, status, message: e.message })); return cors(NextResponse.json({ error: e.message, code: e.code }, { status })) } }
      // What only the BROWSER can see of the avatar (a connection that never opened, a stream that ended) is reported
      // here, so a failure on a candidate's screen shows in the server log within seconds. Cheap: it touches no stored
      // data and no paid service, and the cleaner treats every field as untrusted text.
      // (A 'health' report is not a problem: it is the page's numbers about whether the picture and the voice actually
      // played, sent once per interview. It is logged as information, and only its known number/yes-no fields are kept.)
      if (sub === 'avatar/report' && method === 'POST') { const rl = checkLimit(userId, 'ai_light'); if (rl) return cors(rl); let b = null; try { b = await request.json() } catch { b = null } if (b?.stage === 'health') { log.info('[avatar] health', avatarHealthFields({ interviewId: id, health: b?.health })) } else if (b?.stage === 'turn') { log.info('[turn-latency] page', avatarTurnFields({ interviewId: id, turn: b?.turn })) } else { log.warn('[avatar] reported by the page', avatarProblemFields({ interviewId: id, stage: b?.stage, code: b?.code, status: b?.status, message: b?.message })) } return cors(NextResponse.json({ ok: true })) }
    }

    // ---- Phase E — Interview Recording Upload + Server-Verifiable
    // Transcription. Thin wiring only — all ownership/validation/
    // state-machine logic lives in services/interview/recording.service.js
    // and recording-model.js (see that file's header for the full decision
    // note). Every route below sits AFTER the "Auth gate" above, so
    // `userId` here is always Clerk's trusted server-derived identity —
    // never taken from the request body, and a client-supplied `userId` in
    // any of these request bodies is silently ignored by
    // recording.service.js (it never reads req.body.userId at all).
    if (route === '/interview/recordings/upload' && method === 'POST') {
      const rl = checkLimit(userId, 'upload'); if (rl) return cors(rl)
      try {
        const form = await request.formData()
        const file = form.get('file')
        if (!file || typeof file === 'string') return cors(NextResponse.json({ error: 'file is required', code: 'missing-file' }, { status: 400 }))
        const arrayBuffer = await file.arrayBuffer()
        const bytes = Buffer.from(arrayBuffer)
        const record = await recordingService.uploadRecording({
          userId,
          interviewSessionId: form.get('interviewSessionId'),
          mode: form.get('mode'),
          compositionUsed: form.get('compositionUsed') || null,
          mimeType: file.type || form.get('mimeType') || '',
          durationMs: form.get('durationMs') != null ? Number(form.get('durationMs')) : null,
          endedEarlyReason: form.get('endedEarlyReason') || null,
          bytes,
          clientFilename: file.name,
        })
        return cors(NextResponse.json(toPublicRecordingView(record)))
      } catch (e) {
        const clientCodes = ['missing-session-id', 'invalid-mode', 'invalid-composition', 'unsupported-mime', 'invalid-duration', 'invalid-ended-early-reason', 'empty-upload', 'upload-too-large', 'session-not-found']
        return cors(NextResponse.json({ error: e.message, code: e.code || 'upload-failed' }, { status: e.code === 'session-not-found' ? 404 : clientCodes.includes(e.code) ? 400 : 500 }))
      }
    }
    const rec = route.match(/^\/interview\/recordings\/([^/]+)(?:\/(transcribe|audio|access))?$/)
    if (rec) {
      const [, recordingId, sub] = rec
      if (!sub && method === 'GET') {
        try { return cors(NextResponse.json(toPublicRecordingView(await recordingService.getRecording({ userId, recordingId })))) }
        catch (e) { return cors(NextResponse.json({ error: e.message, code: e.code }, { status: e.code === 'recording-not-found' ? 404 : 500 })) }
      }
      if (!sub && method === 'DELETE') {
        try { return cors(NextResponse.json(toPublicRecordingView(await recordingService.deleteRecording({ userId, recordingId })))) }
        catch (e) { return cors(NextResponse.json({ error: e.message, code: e.code }, { status: e.code === 'recording-not-found' ? 404 : e.code === 'invalid-state-transition' ? 409 : 500 })) }
      }
      // Phase E.1 — Step 5/6: upload a DERIVED, transcription-ready audio
      // artifact against an already-uploaded recording. Same auth-gate
      // position, same formData()-parsing shape, and same
      // ownership-through-recordingService discipline as
      // '/interview/recordings/upload' above. Comment corrected Sept 2026
      // (production-readiness audit): this route IS now called in the
      // production /interview experience — hooks/useInterviewRecording.js's
      // uploadArtifacts() posts here whenever a video-mode interview also
      // produced a parallel audio-only extraction. The prior "not called
      // anywhere" note described the pre-Phase-F.1 state (commit cf88d06
      // wired the caller in) and was stale.
      if (sub === 'audio' && method === 'POST') {
        const rl3 = checkLimit(userId, 'upload'); if (rl3) return cors(rl3)
        try {
          const form = await request.formData()
          const file = form.get('file')
          if (!file || typeof file === 'string') return cors(NextResponse.json({ error: 'file is required', code: 'missing-file' }, { status: 400 }))
          const arrayBuffer = await file.arrayBuffer()
          const bytes = Buffer.from(arrayBuffer)
          const record = await recordingService.uploadAudioArtifact({
            userId,
            recordingId,
            mimeType: file.type || form.get('mimeType') || '',
            durationMs: form.get('durationMs') != null ? Number(form.get('durationMs')) : null,
            bytes,
          })
          return cors(NextResponse.json(toPublicRecordingView(record)))
        } catch (e) {
          const clientCodes = ['unsupported-audio-mime', 'invalid-audio-duration', 'empty-audio-artifact', 'AUDIO_TOO_LARGE', 'invalid-state-for-audio-upload']
          return cors(NextResponse.json({ error: e.message, code: e.code || 'audio-upload-failed' }, { status: e.code === 'recording-not-found' ? 404 : clientCodes.includes(e.code) ? 400 : 500 }))
        }
      }
      if (sub === 'transcribe' && method === 'POST') {
        const rl2 = checkLimit(userId, 'ai_light'); if (rl2) return cors(rl2)
        const b = await request.json().catch(() => ({}))
        try { return cors(NextResponse.json(toPublicRecordingView(await recordingService.transcribeRecording({ userId, recordingId, language: b.language })))) }
        catch (e) { return cors(NextResponse.json({ error: e.message, code: e.code }, { status: e.code === 'recording-not-found' ? 404 : ['unsupported-language', 'transcription-too-large', 'AUDIO_TOO_LARGE', 'invalid-state-transition'].includes(e.code) ? 400 : 500 })) }
      }
      // Phase E.2 — Step 7: server-authorized retrieval. Returns ONLY a
      // short-lived signed access URL (recordingService.getRecordingAccess
      // never returns the raw object_key/bucket) — same auth-gate position,
      // same ownership-through-recordingService discipline as every other
      // route here. Like the 'audio' route above, this is NOT called
      // anywhere in the production /interview experience yet (explicit
      // non-integration carried forward from Phase E/E.1). With
      // STORAGE_PROVIDER left at its default ('memory') in every
      // environment today, this route always resolves to the honest
      // 'signed-access-unsupported' 501 below — it becomes actually usable
      // only once a real signed-URL-capable provider (r2) is configured.
      if (sub === 'access' && method === 'GET') {
        const u = new URL(request.url)
        const kind = u.searchParams.get('kind') || 'video'
        try { return cors(NextResponse.json(await recordingService.getRecordingAccess({ userId, recordingId, kind }))) }
        catch (e) {
          const status = e.code === 'recording-not-found' ? 404
            : e.code === 'invalid-artifact-kind' ? 400
            : ['no-video-object', 'no-audio-artifact'].includes(e.code) ? 404
            : e.code === 'signed-access-unsupported' ? 501
            : 500
          return cors(NextResponse.json({ error: e.message, code: e.code }, { status }))
        }
      }
    }
    const recBySession = route.match(/^\/interview\/([^/]+)\/recordings$/)
    if (recBySession && method === 'GET') {
      const [, sessionId] = recBySession
      try { return cors(NextResponse.json({ items: (await recordingService.listRecordingsForSession({ userId, interviewSessionId: sessionId })).map(toPublicRecordingView) })) }
      catch (e) { return cors(NextResponse.json({ error: e.message, code: e.code }, { status: e.code === 'session-not-found' ? 404 : 500 })) }
    }

    // ---- Career Roadmap ----
    if (route === '/roadmap/generate' && method === 'POST') { const rl = checkLimit(userId, 'ai_expensive'); if (rl) return cors(rl); const pg = await planGate(userId, 'career_coach'); if (pg.denied) return pg.denied; const b = await request.json(); try { const out = await careerRoadmapService.generate({ userId, targetRole: b.targetRole, targetSalaryLpa: b.targetSalaryLpa, geography: b.geography, regenerate: b.regenerate }); /* a roadmap made in the last 7 days is served again at no cost */ if (out && out.cached === false) await planSettle(pg.g, userId, 'career_coach', { kind: 'roadmap_generate' }); return cors(NextResponse.json(out)) } catch (e) { return cors(NextResponse.json({ error: e.message, code: e.code }, { status: e.code === 'NO_RESUME' ? 400 : 500 })) } }
    if (route === '/roadmap/latest' && method === 'GET') return cors(NextResponse.json((await careerRoadmapService.latest(userId)) || { empty: true }))
    if (route === '/roadmap/list' && method === 'GET') return cors(NextResponse.json({ items: await careerRoadmapService.list(userId) }))
    const rm2 = route.match(/^\/roadmap\/([^/]+)(?:\/(milestone))?$/)
    if (rm2) {
      const [, id, sub] = rm2
      if (!sub && method === 'GET') { const d = await careerRoadmapService.get(id, userId); return cors(d ? NextResponse.json(d) : NextResponse.json({ error: 'Not found' }, { status: 404 })) }
      if (sub === 'milestone' && (method === 'PATCH' || method === 'POST')) {
        const b = await request.json()
        try { return cors(NextResponse.json(await careerRoadmapService.setMilestoneStatus({ userId, roadmapId: id, phase: b.phase, milestoneKey: b.milestoneKey, status: b.status, note: b.note }))) }
        catch (e) { return cors(NextResponse.json({ error: e.message }, { status: 400 })) }
      }
    }

    // ---- Opportunity Intelligence (per-job analysis) ----
    if (route === '/opportunity/analyze' && method === 'POST') {
      const rl = checkLimit(userId, 'ai_expensive'); if (rl) return cors(rl)
      // A match analysis of one job against the person's resume: an ATS Analysis on the plan, taken once it has worked.
      const pg = await planGate(userId, 'ats_analysis'); if (pg.denied) return pg.denied
      const b = await request.json()
      const t = diag.start('opportunity.analyze', {
        userId,
        job_title: b.job?.title,
        job_company: b.job?.company,
        job_has_description: !!(b.job?.description && b.job.description.length > 20),
        job_desc_len: b.job?.description?.length || 0,
      })
      try {
        const result = await opportunityIntelligenceService.analyze({ userId, job: b.job })
        await planSettle(pg.g, userId, 'ats_analysis', { kind: 'opportunity' })
        t.ok({
          provider: result?._meta?.provider,
          model: result?._meta?.model,
          overall_match: result?.overall_match?.value,
          missing_skills_count: (result?.missing_skills || []).length,
          suggested_action: result?.suggested_next_action?.action,
        })
        return cors(NextResponse.json(result))
      } catch (e) {
        t.fail(e, { job_title: b.job?.title, code: e.code })
        return cors(NextResponse.json({ error: e.message, code: e.code || 'OPPORTUNITY_ANALYZE_FAILED' }, { status: e.code === 'NO_RESUME' ? 400 : 500 }))
      }
    }

    // ---- Feedback & Ratings ----
    if (route === '/feedback' && method === 'POST') {
      const b = await request.json()
      try { return cors(NextResponse.json(await feedbackService.submit({ userId, feature: b.feature, rating: b.rating, ref_id: b.ref_id, note: b.note }))) }
      catch (e) { return cors(NextResponse.json({ error: e.message }, { status: 400 })) }
    }
    if (route === '/feedback/mine' && method === 'GET') return cors(NextResponse.json({ items: await feedbackService.listForUser(userId, { limit: 100 }) }))

    // ---- Intelligence: Success Probability Engine (legacy alias) ----
    if (route === '/intelligence/success-probability' && method === 'POST') {
      const rl = checkLimit(userId, 'ai_expensive'); if (rl) return cors(rl)
      const pg = await planGate(userId, 'ats_analysis'); if (pg.denied) return pg.denied
      const b = await request.json()
      const out = await successProbabilityService.compute({ userId, resumeId: b.resumeId, targetRole: b.targetRole, jobDescription: b.jobDescription })
      await planSettle(pg.g, userId, 'ats_analysis', { kind: 'success_probability', resumeId: b.resumeId })
      return cors(NextResponse.json(out))
    }

    // ---- Intelligence: Cover Letter ----
    if (route === '/intelligence/cover-letter' && method === 'POST') {
      const rl = checkLimit(userId, 'ai_expensive'); if (rl) return cors(rl)
      const pg = await planGate(userId, 'cover_letter_generation'); if (pg.denied) return pg.denied
      const b = await request.json()
      const out = await coverLetterService.generate({ userId, resumeId: b.resumeId, jobDescription: b.jobDescription, company: b.company, geography: b.geography, industry: b.industry, tone: b.tone })
      await planSettle(pg.g, userId, 'cover_letter_generation', { kind: 'intelligence_cover_letter', resumeId: b.resumeId })
      return cors(NextResponse.json(out))
    }

    // ---- Intelligence: Full Resume Review (12-dimension) ----
    if (route === '/intelligence/resume-review' && method === 'POST') {
      const rl = checkLimit(userId, 'ai_expensive'); if (rl) return cors(rl)
      const pg = await planGate(userId, 'resume_analysis'); if (pg.denied) return pg.denied
      const b = await request.json()
      const resume = await repos.resume.findById(b.resumeId, userId); if (!resume) return cors(NextResponse.json({ error: 'Resume not found' }, { status: 404 }))
      const out = await resumeReviewService.fullReview({ userId, resumeText: resume.resume_text, jobTitle: resume.job_title })
      await planSettle(pg.g, userId, 'resume_analysis', { kind: 'full_review', resumeId: b.resumeId })
      return cors(NextResponse.json(out))
    }

    // ---- Companies ----
    if (route === '/companies/summarize' && method === 'POST') {
      const rl = checkLimit(userId, 'ai_expensive'); if (rl) return cors(rl)
      // A company brief is written by the AI, like the company research inside interview preparation: it is that tool on the plan.
      const pg = await planGate(userId, 'interview_preparation'); if (pg.denied) return pg.denied
      const { name } = await request.json()
      const out = await companiesService.summarize({ userId, name })
      await planSettle(pg.g, userId, 'interview_preparation', { kind: 'company_summary' })
      return cors(NextResponse.json(out))
    }

    // ---- Coach ----
    if (route === '/coach/chat' && method === 'POST') {
      const rl = checkLimit(userId, 'ai_light'); if (rl) return cors(rl)
      // The Career Coach on the plan: one use per message, taken once the reply was written.
      const pg = await planGate(userId, 'career_coach'); if (pg.denied) return pg.denied
      const parsed = CoachChatRequestSchema.safeParse(await request.json()); if (!parsed.success) return cors(NextResponse.json({ error: 'Invalid request', issues: parsed.error.issues }, { status: 400 }))
      const out = await coachService.chat({ ...parsed.data, userId })
      await planSettle(pg.g, userId, 'career_coach', { kind: 'coach_chat' })
      return cors(NextResponse.json(out))
    }
    if (route === '/coach/conversations' && method === 'GET') return cors(NextResponse.json({ items: await coachService.listConversations(userId) }))
    const cm2 = route.match(/^\/coach\/conversations\/([^/]+)$/)
    if (cm2 && method === 'GET') { const d = await coachService.getConversation(cm2[1], userId); return cors(d ? NextResponse.json(d) : NextResponse.json({ error: 'Not found' }, { status: 404 })) }

    // ---- Analytics / Reports ----
    if (route === '/analytics/summary' && method === 'GET') return cors(NextResponse.json(await analyticsService.summary(userId)))
    if (route === '/reports/list' && method === 'GET') return cors(NextResponse.json({ items: await reportsService.list(userId) }))
    const rp2 = route.match(/^\/reports\/([^/]+)$/)
    if (rp2 && method === 'GET') { const d = await reportsService.detail(userId, rp2[1]); return cors(d ? NextResponse.json(d) : NextResponse.json({ error: 'Not found' }, { status: 404 })) }

    // ---- Settings ----
    if (route === '/settings/preferences' && method === 'GET') return cors(NextResponse.json((await repos.preferences.getForUser(userId)) || { theme: 'dark', default_provider: 'openai', notifications: { email: true, product: true, email_categories: { application_reminders: true, interview_reminders: true, offer_reminders: true } } }))
    if (route === '/settings/preferences' && ['POST', 'PUT', 'PATCH'].includes(method)) return cors(NextResponse.json(await repos.preferences.upsert(userId, await request.json())))

    // ---- Subscription ----
    if (route === '/subscription/status' && method === 'GET') return cors(NextResponse.json(await subscriptionService.status(userId)))
    // Retired: this saved a "draft" subscription and charged nothing. Real checkout is /api/payments/checkout.
    if (route === '/subscription/checkout' && method === 'POST') return cors(NextResponse.json({ error: 'This checkout has been replaced. Use the plans on the pricing page.', code: 'LEGACY_CHECKOUT_RETIRED', use: '/api/payments/checkout' }, { status: 410 }))

    // ---- Admin (pricing + usage) ----
    if (route.startsWith('/admin/')) {
      // Identity is only ever the signed-in Clerk id and that same person's Clerk user (see services/admin/admin-access.js: a verified
      // PRIMARY e-mail address only). If the Clerk lookup fails the user is treated as unknown, which can only deny, never open.
      let user = null
      try { user = await currentUser() } catch { user = null }
      const allowed = await canOpenAdmin({ userId, user })
      if (!allowed) return cors(NextResponse.json({ error: 'Forbidden' }, { status: 403 }))
      // The `admin` bucket has existed in lib/rate-limit.js's LIMITS since
      // before this round but was never actually applied to any /admin/*
      // route — found during the Round 10 API-authorization sweep.
      const arl = checkLimit(userId, 'admin'); if (arl) return cors(arl)
      // ---- Admin: billing operations (voice credits, interview give-backs, plan-catalog upgrade, subscription cancel) ----
      // Behind the guard above; the actor is always the signed-in admin. Returns null for any route that is not one of these.
      const { adminBillingRoute } = await import('@/services/payments/admin-billing')
      const billingOp = await adminBillingRoute({ route, method, url: request.url, readBody: () => request.json(), actor: userId })
      if (billingOp) {
        if (billingOp.audit) await auditLog({ userId, action: billingOp.audit.action, resource: billingOp.audit.resource, details: billingOp.audit.details, ip: clientIp(request), userAgent: request.headers.get('user-agent') })
        return cors(NextResponse.json(billingOp.body, { status: billingOp.status }))
      }
      // ---- Admin: the interviewer clip maker (the nine short talking videos shown on the home, Video interview and Pricing pages) ----
      // Behind the guard above; the actor is always the signed-in admin. Returns null for any route that is not one of these.
      const { adminClipRoute } = await import('@/services/interview/avatar/clip-admin')
      const clipOp = await adminClipRoute({ route, method, url: request.url, readBody: () => request.json(), actor: userId })
      if (clipOp) {
        if (clipOp.audit) await auditLog({ userId, action: clipOp.audit.action, resource: clipOp.audit.resource, details: clipOp.audit.details, ip: clientIp(request), userAgent: request.headers.get('user-agent') })
        return cors(NextResponse.json(clipOp.body, { status: clipOp.status }))
      }
      // ---- Admin: the people who have signed in (the list is served further down; the spreadsheet export and the one-off backfill are here) ----
      // Behind the guard above; the actor is always the signed-in admin. Returns null for any route that is not one of these.
      if (route === '/admin/users/export') { const erl = checkLimit(userId, 'admin_export'); if (erl) return cors(erl) }
      const { adminUserDataRoute } = await import('@/services/users/admin-user-data')
      const userDataOp = await adminUserDataRoute({
        route, method, url: request.url, readBody: () => request.json(), actor: userId,
        ip: clientIp(request), userAgent: request.headers.get('user-agent'),
        getClerk: async () => { const { clerkClient } = await import('@clerk/nextjs/server'); return typeof clerkClient === 'function' ? await clerkClient() : clerkClient },
      })
      if (userDataOp) {
        if (userDataOp.audit) await auditLog({ userId, action: userDataOp.audit.action, resource: userDataOp.audit.resource, details: userDataOp.audit.details, ip: clientIp(request), userAgent: request.headers.get('user-agent') })
        if (typeof userDataOp.csv === 'string') {
          // The export was audited inside the helper (and refused if that failed). The file name is made by the server from fixed parts.
          return cors(new NextResponse(userDataOp.csv, { status: 200, headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${userDataOp.filename}"`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } }))
        }
        return cors(NextResponse.json(userDataOp.body, { status: userDataOp.status }))
      }
      // ---- Admin users management (the owner, or a super admin when the saved list is in use) ----
      // Only the owner (named in the Render settings) or, when the saved list is in use, a saved super admin may change who is on the
      // list. A plain admin cannot add anyone or promote anyone. A refusal is written to the audit log.
      const rosterGate = async () => {
        if (await canManageAdmins({ userId, user })) return null
        await auditLog({ userId, action: 'admin.roster_denied', resource: route, ip: clientIp(request), userAgent: request.headers.get('user-agent') })
        return cors(NextResponse.json({ error: 'Only a super admin can change who has admin access.' }, { status: 403 }))
      }
      if (route === '/admin/access-report' && method === 'GET') return cors(NextResponse.json(await describeAdminAccess({ userId, user }), { headers: { 'Cache-Control': 'no-store' } }))
      // ---- Admin: Applications (how much Apply is used; read-only, people shown masked; see services/admin/apply-activity.js) ----
      if (route === '/admin/applications/activity' && method === 'GET') {
        const { applyActivityReport } = await import('@/services/admin/apply-activity')
        const tz = Number(new URL(request.url).searchParams.get('tz'))
        return cors(NextResponse.json(await applyActivityReport({ tzOffsetMinutes: tz })))
      }
      if (route === '/admin/users/list' && method === 'GET') return cors(NextResponse.json({ items: await adminUsersService.list() }))
      if (route === '/admin/users/add' && method === 'POST') { const denied = await rosterGate(); if (denied) return denied; const b = await request.json(); await auditLog({ userId, action: 'admin.add', resource: b.userId, details: b, ip: clientIp(request), userAgent: request.headers.get('user-agent') }); return cors(NextResponse.json(await adminUsersService.add({ ...b, addedBy: userId }))) }
      const admatch = route.match(/^\/admin\/users\/([^/]+)$/)
      if (admatch && method === 'DELETE') { const denied = await rosterGate(); if (denied) return denied; await auditLog({ userId, action: 'admin.remove', resource: admatch[1], ip: clientIp(request), userAgent: request.headers.get('user-agent') }); return cors(NextResponse.json(await adminUsersService.remove(admatch[1], userId))) }
      if (admatch && method === 'PATCH') { const denied = await rosterGate(); if (denied) return denied; const b = await request.json(); await auditLog({ userId, action: 'admin.role_change', resource: admatch[1], details: b, ip: clientIp(request), userAgent: request.headers.get('user-agent') }); return cors(NextResponse.json(await adminUsersService.setRole(admatch[1], b.role, userId))) }
      if (route === '/admin/pricing' && method === 'GET') return cors(NextResponse.json({ items: await pricingService.list({ activeOnly: false }) }))
      if (route === '/admin/pricing' && method === 'POST') return cors(NextResponse.json(await pricingService.upsert(await request.json())))
      const rmp = route.match(/^\/admin\/pricing\/([^/]+)$/)
      if (rmp && method === 'DELETE') return cors(NextResponse.json({ ok: await pricingService.remove(rmp[1]) }))
      if (route === '/admin/usage' && method === 'GET') {
        const since = new Date(Date.now() - 7 * 24 * 3600e3)
        return cors(NextResponse.json({ items: await repos.aiUsage.aggregate({ since }) }))
      }
      if (route === '/admin/feedback' && method === 'GET') {
        const since = new Date(Date.now() - 30 * 24 * 3600e3)
        return cors(NextResponse.json({ items: await feedbackService.summary({ since }) }))
      }
      if (route === '/admin/errors/recent' && method === 'GET') return cors(NextResponse.json({ items: await clientErrorsService.recent({ limit: 200 }) }))
      if (route === '/admin/errors/summary' && method === 'GET') return cors(NextResponse.json({ items: await clientErrorsService.summary({ hours: 24 }) }))
      // ---- Operations Center endpoints ----
      if (route === '/admin/overview' && method === 'GET') return cors(NextResponse.json(await adminService.overview()))
      if (route === '/admin/users' && method === 'GET') {
        const u = new URL(request.url)
        return cors(NextResponse.json(await adminService.users({
          q: u.searchParams.get('q') || '',
          filter: u.searchParams.get('filter') || 'all',
          limit: Math.min(Number(u.searchParams.get('limit') || 50), 200),
          offset: Math.max(Number(u.searchParams.get('offset') || 0), 0),
        })))
      }
      if (route === '/admin/system/health' && method === 'GET') return cors(NextResponse.json(await adminService.systemHealth()))
      if (route === '/admin/providers' && method === 'GET') return cors(NextResponse.json(await adminService.providers()))
      if (route === '/admin/logs' && method === 'GET') {
        const u = new URL(request.url)
        return cors(NextResponse.json(await adminService.logs({ limit: Math.min(Number(u.searchParams.get('limit') || 150), 500) })))
      }
      if (route === '/admin/performance' && method === 'GET') return cors(NextResponse.json(await adminService.performance()))
      // Visitor analytics (admin)
      if (route === '/admin/analytics/visits' && method === 'GET') {
        const u = new URL(request.url)
        const days = Math.max(1, Math.min(90, Number(u.searchParams.get('days') || 7)))
        return cors(NextResponse.json(await visitsService.summary({ days })))
      }
      // Admin broadcast notification
      if (route === '/admin/notifications/broadcast' && method === 'POST') {
        const b = await request.json()
        const n = await notificationsService.broadcast({ type: b.type || 'announcement', title: b.title, body: b.body, url: b.url })
        return cors(NextResponse.json(n || { ok: false }))
      }

      // ---- Admin: Public roadmap CMS ----
      if (route === '/admin/roadmap' && method === 'GET') {
        return cors(NextResponse.json({ items: await repos.publicRoadmap.listAll() }))
      }
      if (route === '/admin/roadmap' && method === 'POST') {
        const b = await request.json()
        return cors(NextResponse.json(await repos.publicRoadmap.createItem(b)))
      }
      const rmadm = route.match(/^\/admin\/roadmap\/([^/]+)$/)
      if (rmadm && (method === 'PATCH' || method === 'PUT')) {
        const b = await request.json()
        return cors(NextResponse.json(await repos.publicRoadmap.updateItem(rmadm[1], b)))
      }
      if (rmadm && method === 'DELETE') {
        return cors(NextResponse.json({ ok: await repos.publicRoadmap.removeItem(rmadm[1]) }))
      }

      // ---- Admin: SEO Content CMS ----
      if (route === '/admin/seo' && method === 'GET') {
        const { seoService } = await import('@/services/seo/seo.service')
        const u = new URL(request.url)
        const items = await seoService.list({ category: u.searchParams.get('category') || undefined, limit: Math.min(Number(u.searchParams.get('limit') || 100), 500), offset: Math.max(Number(u.searchParams.get('offset') || 0), 0) })
        return cors(NextResponse.json({ items }))
      }
      if (route === '/admin/seo' && method === 'DELETE') {
        const { seoService } = await import('@/services/seo/seo.service')
        const u = new URL(request.url)
        return cors(NextResponse.json({ ok: await seoService.remove(u.searchParams.get('category'), u.searchParams.get('slug')) }))
      }
      if (route === '/admin/seo/regenerate' && method === 'POST') {
        const { seoService } = await import('@/services/seo/seo.service')
        const b = await request.json()
        const out = await seoService.getOrGenerate(b.category, b.slug, { regenerate: true })
        // A placeholder (busy, timeout, a refused empty answer, an AI failure) is not a regenerated page: say so, so the screen does not toast "Regenerated".
        if (out?.error === 'not_found') return cors(NextResponse.json({ ok: false, reason: 'not_found' }, { status: 404 }))
        if (out?.fallback) return cors(NextResponse.json({ ok: false, reason: out.reason || 'not_written' }, { status: 409 }))
        return cors(NextResponse.json(out))
      }
      if (route === '/admin/seo/publish' && method === 'POST') {
        const { seoService } = await import('@/services/seo/seo.service')
        const b = await request.json()
        return cors(NextResponse.json(await seoService.setPublished(b.category, b.slug, !!b.published)))
      }
      if (route === '/admin/seo/audit' && method === 'GET') {
        const { seoAudit } = await import('@/services/seo/audit')
        return cors(NextResponse.json(await seoAudit()))
      }
      // ---- Admin: AI Feedback dashboard ----
      if (route === '/admin/ai-feedback' && method === 'GET') {
        const u = new URL(request.url)
        const filter = {}
        const feat = u.searchParams.get('feature'); if (feat) filter.feature = feat
        const rat = u.searchParams.get('rating'); if (rat) filter.rating = rat
        const prov = u.searchParams.get('provider'); if (prov) filter.provider = prov
        const days = Number(u.searchParams.get('days') || 30)
        if (days > 0) filter.createdAt = { $gte: new Date(Date.now() - days * 24 * 3600e3).toISOString() }
        const items = await aiFeedbackService.list({ limit: Math.min(Number(u.searchParams.get('limit') || 200), 500), filter })
        return cors(NextResponse.json({ items }))
      }
      if (route === '/admin/ai-feedback/summary' && method === 'GET') {
        const u = new URL(request.url)
        const days = Number(u.searchParams.get('days') || 30)
        const since = days > 0 ? new Date(Date.now() - days * 24 * 3600e3).toISOString() : undefined
        return cors(NextResponse.json(await aiFeedbackService.summary({ since })))
      }
      // ---- Admin: Launch Audit + Business Intelligence ----
      if (route === '/admin/launch-audit' && method === 'GET') {
        const { computeLaunchAudit } = await import('@/services/intelligence/momentum.service')
        return cors(NextResponse.json(await computeLaunchAudit()))
      }
      if (route === '/admin/business' && method === 'GET') {
        const { computeBusinessIntelligence } = await import('@/services/intelligence/momentum.service')
        const u = new URL(request.url)
        return cors(NextResponse.json(await computeBusinessIntelligence({ days: Math.max(1, Math.min(90, Number(u.searchParams.get('days') || 30))) })))
      }
      // ---- Admin: Security + Performance + Beta Readiness ----
      if (route === '/admin/security-audit' && method === 'GET') {
        const { securityAudit } = await import('@/services/security/audit')
        await auditLog({ userId, action: 'view.security_audit', resource: 'admin', ip: clientIp(request), userAgent: request.headers.get('user-agent') })
        return cors(NextResponse.json(await securityAudit()))
      }
      // NOTE (Round 11): a second `/admin/performance` block used to live here,
      // importing a `performanceStats` export that never existed in
      // services/security/audit.js. It was dead code \u2014 the earlier
      // `/admin/performance` block above (line ~1431, backed by the real,
      // working `adminService.performance()`) already `return`s first for
      // this exact route+method, so this block could never execute and this
      // route never actually 500'd live. Removed rather than duplicated;
      // see services/security/audit.js's header comment for the full story.
      if (route === '/admin/beta-readiness' && method === 'GET') {
        const { betaReadiness } = await import('@/services/security/audit')
        return cors(NextResponse.json(await betaReadiness()))
      }
      if (route === '/admin/audit-log' && method === 'GET') {
        const { getDb } = await import('@/repositories/mongo/mongo.client')
        const db = await getDb()
        const u = new URL(request.url)
        const items = await db.collection('admin_audit_log').find({}).sort({ createdAt: -1 }).limit(Math.min(Number(u.searchParams.get('limit') || 200), 500)).project({ _id: 0 }).toArray()
        return cors(NextResponse.json({ items }))
      }

      // ---- Admin: Entitlements + System Config (v3.1.1a) ----
      if (route === '/admin/entitlements/features' && method === 'GET') {
        return cors(NextResponse.json({ items: await listFeatures({ includeHidden: true }) }))
      }
      if (route === '/admin/entitlements/plans' && method === 'GET') {
        return cors(NextResponse.json({ items: await repos.pricing.listAll() }))
      }
      if (route === '/admin/entitlements/reseed' && method === 'POST') {
        const b = await request.json().catch(() => ({}))
        const result = await bootstrapEntitlements({ force: !!b.force })
        await auditLog({ userId, action: 'entitlements.reseed', resource: 'system', details: { force: !!b.force }, ip: clientIp(request), userAgent: request.headers.get('user-agent') })
        return cors(NextResponse.json(result))
      }
      if (route === '/admin/entitlements/decisions' && method === 'GET') {
        const db = await getDb()
        const u = new URL(request.url)
        const limit = Math.min(Number(u.searchParams.get('limit') || 100), 500)
        const items = await db.collection('audit_logs').find({ event: 'entitlement.decision' }).sort({ created_at: -1 }).limit(limit).project({ _id: 0 }).toArray()
        return cors(NextResponse.json({ items }))
      }
      if (route === '/admin/config' && method === 'GET') {
        return cors(NextResponse.json({ items: await systemConfigService.list() }))
      }
      if (route === '/admin/config' && method === 'POST') {
        const b = await request.json()
        if (!b?.key) return cors(NextResponse.json({ error: 'key required' }, { status: 400 }))
        const r = await systemConfigService.set(b.key, b.value, { by: userId, note: b.note })
        await auditLog({ userId, action: 'config.set', resource: b.key, details: { value: b.value }, ip: clientIp(request), userAgent: request.headers.get('user-agent') })
        return cors(NextResponse.json(r))
      }

      // ---- Admin: Razorpay (v3.1.1b) ----
      if (route === '/admin/razorpay/env' && method === 'GET') {
        return cors(NextResponse.json({ provider: currentProviderName(), ...verifyRazorpayEnv() }))
      }
      if (route === '/admin/razorpay/drift' && method === 'GET') {
        if (!razorpayConfigured()) return cors(NextResponse.json({ error: 'RZP_NOT_CONFIGURED', configured: false }, { status: 503 }))
        try {
          const report = await razorpayDetectDrift()
          return cors(NextResponse.json({ mode: razorpayMode(), items: report }))
        } catch (e) { return cors(NextResponse.json({ error: e.message }, { status: 500 })) }
      }
      if (route === '/admin/razorpay/sync-plans' && method === 'POST') {
        const b = await request.json().catch(() => ({}))
        const dryRun = !!b?.dry_run
        if (!razorpayConfigured() && !dryRun) return cors(NextResponse.json({ error: 'RZP_NOT_CONFIGURED', configured: false }, { status: 503 }))
        try {
          const result = await razorpaySyncPlans({ dryRun, actor: userId })
          await auditLog({ userId, action: 'razorpay.sync_plans', resource: 'pricing_plans', details: { dry_run: dryRun, created: result.created.length, skipped: result.skipped.length, failed: result.failed.length, drifted: result.drifted.length }, ip: clientIp(request), userAgent: request.headers.get('user-agent') })
          return cors(NextResponse.json(result))
        } catch (e) {
          return cors(NextResponse.json({ error: e.message }, { status: 500 }))
        }
      }
      // Manual reconciliation \u2014 pull latest subscription state from Razorpay.
      if (route === '/admin/razorpay/sync-subscription' && method === 'POST') {
        const b = await request.json().catch(() => ({}))
        if (!b?.provider_subscription_id) return cors(NextResponse.json({ error: 'provider_subscription_id required' }, { status: 400 }))
        if (!razorpayConfigured()) return cors(NextResponse.json({ error: 'RZP_NOT_CONFIGURED' }, { status: 503 }))
        try {
          const provider = getPaymentProvider()
          const r = await provider.syncSubscriptionStatus(b.provider_subscription_id)
          return cors(NextResponse.json({ ok: true, status: r.status, current_end: r.current_end }))
        } catch (e) { return cors(NextResponse.json({ error: e.message }, { status: 500 })) }
      }
      // Read-only inspection endpoints for support.
      if (route === '/admin/payments/events' && method === 'GET') {
        const db = await getDb()
        const u = new URL(request.url)
        const items = await db.collection('payment_events').find({}).sort({ received_at: -1 }).limit(Math.min(Number(u.searchParams.get('limit') || 100), 500)).project({ _id: 0 }).toArray()
        return cors(NextResponse.json({ items }))
      }
      if (route === '/admin/payments/list' && method === 'GET') {
        const db = await getDb()
        const u = new URL(request.url)
        const items = await db.collection('payments').find({}).sort({ created_at: -1 }).limit(Math.min(Number(u.searchParams.get('limit') || 100), 500)).project({ _id: 0 }).toArray()
        return cors(NextResponse.json({ items }))
      }
      if (route === '/admin/subscriptions/logs' && method === 'GET') {
        const db = await getDb()
        const u = new URL(request.url)
        const q = {}
        if (u.searchParams.get('subscription_id')) q.subscription_id = u.searchParams.get('subscription_id')
        const items = await db.collection('subscription_logs').find(q).sort({ created_at: -1 }).limit(Math.min(Number(u.searchParams.get('limit') || 100), 500)).project({ _id: 0 }).toArray()
        return cors(NextResponse.json({ items }))
      }

      // ---- Admin: ATS Engine (v3.1.2) ----
      // Debug endpoint \u2014 run the engine on inline text WITHOUT persisting.
      // Admin-only so we can smoke-test without needing a real user resume.
      if (route === '/admin/ats/engine/analyze' && method === 'POST') {
        const b = await request.json().catch(() => ({}))
        if (!b?.resume_text) return cors(NextResponse.json({ error: 'resume_text required' }, { status: 400 }))
        const { analyzeResume } = await import('@/services/ats/engine/engine')
        try {
          const r = await analyzeResume({ userId: `admin_debug_${userId}`, resumeId: 'debug', resumeText: b.resume_text, jobDescription: b.job_description || null, resumeMeta: { job_title: b.job_title || null }, useCache: b.use_cache !== false })
          return cors(NextResponse.json(r))
        } catch (e) { return cors(NextResponse.json({ error: e.message, code: e.code || 'ENGINE_FAILED' }, { status: 500 })) }
      }
      if (route === '/admin/ats/engine/info' && method === 'GET') {
        const { ENGINE_VERSION, ENGINE_NAME, ENGINE_CHANGELOG } = await import('@/services/ats/engine/version')
        return cors(NextResponse.json({ engine_version: ENGINE_VERSION, engine_name: ENGINE_NAME, changelog: ENGINE_CHANGELOG }))
      }
      if (route === '/admin/ats/engine/cache/purge' && method === 'POST') {
        const { purgeCache } = await import('@/services/ats/engine/cache')
        const r = await purgeCache({ olderThanEngineVersion: (await import('@/services/ats/engine/version')).ENGINE_VERSION })
        await auditLog({ userId, action: 'ats.cache.purge', resource: 'ats_report_cache', details: r, ip: clientIp(request), userAgent: request.headers.get('user-agent') })
        return cors(NextResponse.json({ ok: true, ...r }))
      }
      // v3.1.3 \u2014 Configurable ATS scoring weights (admin editable)
      if (route === '/admin/ats/engine/weights' && method === 'GET') {
        const { getWeights, DEFAULT_WEIGHTS } = await import('@/services/ats/engine/config')
        return cors(NextResponse.json({ current: await getWeights(), defaults: DEFAULT_WEIGHTS }))
      }
      if (route === '/admin/ats/engine/weights' && method === 'POST') {
        const { setWeights } = await import('@/services/ats/engine/config')
        const b = await request.json().catch(() => ({}))
        try { const r = await setWeights(b, { by: userId }); await auditLog({ userId, action: 'ats.weights.set', resource: 'ats_engine_weights', details: b, ip: clientIp(request), userAgent: request.headers.get('user-agent') }); return cors(NextResponse.json({ ok: true, weights: r })) }
        catch (e) { return cors(NextResponse.json({ error: e.message, code: e.code || 'INVALID_WEIGHTS' }, { status: 400 })) }
      }
      if (route === '/admin/ats/engine/weights/reset' && method === 'POST') {
        const { resetWeights } = await import('@/services/ats/engine/config')
        const r = await resetWeights({ by: userId })
        await auditLog({ userId, action: 'ats.weights.reset', resource: 'ats_engine_weights', ip: clientIp(request), userAgent: request.headers.get('user-agent') })
        return cors(NextResponse.json({ ok: true, weights: r }))
      }
      // v3.1.5 \u2014 Salary market dataset (admin editable, never fabricated)
      if (route === '/admin/career/salary-dataset' && method === 'GET') {
        const data = await systemConfigService.get('salary_market_dataset', [])
        return cors(NextResponse.json({ items: Array.isArray(data) ? data : [] }))
      }
      if (route === '/admin/career/salary-dataset' && method === 'POST') {
        const b = await request.json().catch(() => ({}))
        try { const { salaryService } = await import('@/services/career/career.service'); const r = await salaryService.setDataset(b?.dataset || [], { by: userId }); await auditLog({ userId, action: 'salary_dataset.set', resource: 'salary_market_dataset', details: { count: r.count }, ip: clientIp(request), userAgent: request.headers.get('user-agent') }); return cors(NextResponse.json(r)) }
        catch (e) { return cors(NextResponse.json({ error: e.message, code: e.code || 'INVALID_DATASET' }, { status: 400 })) }
      }
      // ---- Admin: Beta Waitlist ----
      if (route === '/admin/beta/waitlist' && method === 'GET') {
        const { betaWaitlistService } = await import('@/services/beta/beta-waitlist.service')
        const u = new URL(request.url)
        return cors(NextResponse.json({ items: await betaWaitlistService.list({ status: u.searchParams.get('status') || undefined }) }))
      }
      if (route === '/admin/beta/waitlist/summary' && method === 'GET') {
        const { betaWaitlistService } = await import('@/services/beta/beta-waitlist.service')
        return cors(NextResponse.json(await betaWaitlistService.summary()))
      }
      const bwm = route.match(/^\/admin\/beta\/waitlist\/([^/]+)$/)
      if (bwm && method === 'PATCH') {
        const { betaWaitlistService } = await import('@/services/beta/beta-waitlist.service')
        const body = await request.json()
        await auditLog({ userId, action: 'waitlist.update', resource: bwm[1], details: body, ip: clientIp(request), userAgent: request.headers.get('user-agent') })
        return cors(NextResponse.json(await betaWaitlistService.updateStatus(bwm[1], body.status, body.notes)))
      }
    }

    // ---- Notifications ----
    if (route === '/notifications' && method === 'GET') return cors(NextResponse.json(await notificationsService.list(userId, { limit: 30 })))
    if (route === '/notifications/unread-count' && method === 'GET') return cors(NextResponse.json({ count: await notificationsService.unreadCount(userId) }))
    if (route === '/notifications/mark-all-read' && method === 'POST') { await notificationsService.markAllRead(userId); return cors(NextResponse.json({ ok: true })) }
    const nm = route.match(/^\/notifications\/([^/]+)\/read$/)
    if (nm && method === 'POST') { await notificationsService.markRead(nm[1], userId); return cors(NextResponse.json({ ok: true })) }

    // ---- Career Momentum + Achievements + Recruiter Readiness + Hero Brief ----
    if (route === '/momentum' && method === 'GET') { const { computeCareerMomentum } = await import('@/services/intelligence/momentum.service'); return cors(NextResponse.json(await computeCareerMomentum(userId))) }
    if (route === '/readiness' && method === 'GET') { const { computeRecruiterReadiness } = await import('@/services/intelligence/momentum.service'); return cors(NextResponse.json(await computeRecruiterReadiness(userId))) }
    if (route === '/achievements' && method === 'GET') { const { computeAchievements } = await import('@/services/intelligence/momentum.service'); return cors(NextResponse.json(await computeAchievements(userId))) }
    if (route === '/hero-brief' && method === 'GET') { const { computeHeroBrief } = await import('@/services/intelligence/momentum.service'); const u = new URL(request.url); return cors(NextResponse.json(await computeHeroBrief(userId, { firstName: u.searchParams.get('firstName') || undefined }))) }

    // ---- Company Match (flagship) ----
    const cmm = route.match(/^\/company\/([^/]+)\/match$/)
    if (cmm && method === 'GET') {
      const u = new URL(request.url)
      const force = u.searchParams.get('force') === '1'
      // A match already worked out for the same resume and profile is always served (it costs nothing). `?cached=1` is what the company page asks
      // for when it opens: on a plan that counts a match it never starts a new one by itself (the person asks for it with a click). A NEW match
      // (or Recalculate) is an ATS Analysis on the plan, taken once the AI has written it. While the plan gates are off or the plan is not updated nothing is
      // counted, so the page open still works one out exactly as it always did: shipping this changes nothing until then.
      if (!force) {
        const stored = await companyMatchService.getOrCompute({ userId, companySlug: cmm[1], force: false, computeAllowed: false })
        if (!stored) return cors(NextResponse.json({ error: 'Company not found' }, { status: 404 }))
        if (!stored.needs_compute) return cors(NextResponse.json(stored))
        if (u.searchParams.get('cached') === '1') {
          const probe = await planGate(userId, 'ats_analysis', { mode: 'access' }); if (probe.denied) return probe.denied
          if (probe.g.enforced) return cors(NextResponse.json(stored))
        }
      }
      const pg = await planGate(userId, 'ats_analysis'); if (pg.denied) return pg.denied
      const result = await companyMatchService.getOrCompute({ userId, companySlug: cmm[1], force })
      if (!result) return cors(NextResponse.json({ error: 'Company not found' }, { status: 404 }))
      if (result.cache === 'miss') await planSettle(pg.g, userId, 'ats_analysis', { kind: 'company_match', company: cmm[1] })
      return cors(NextResponse.json(result))
    }

    // ---- Career Success Timeline (public per-user) ----
    if (route === '/timeline' && method === 'GET') {
      const u = new URL(request.url)
      const limit = Math.max(1, Math.min(100, Number(u.searchParams.get('limit') || 30)))
      const items = await repos.activity.findByUser(userId, { limit })
      return cors(NextResponse.json({ items }))
    }

    // ---- Me ----
    if (route === '/me/is-admin' && method === 'GET') {
      let user = null
      try { user = await currentUser() } catch { user = null }
      // The answer belongs to this one signed-in person, right now: no browser, proxy or CDN may keep it for somebody else.
      return cors(NextResponse.json({ is_admin: await canOpenAdmin({ userId, user }) }, { headers: { 'Cache-Control': 'no-store' } }))
    }
    // The person's own details: the welcome step, the Settings card and the offers switch (see services/users/me-profile-route.js).
    // The id is always the verified session's; nothing in the body is read as an id, an e-mail address, a plan or an admin flag.
    if (route === '/me/profile' || route === '/me/details' || route === '/me/consent') {
      const prl = checkLimit(userId, 'profile'); if (prl) return cors(prl)
      const { meProfileRoute, identityFromClerkUser } = await import('@/services/users/me-profile-route')
      const mine = await meProfileRoute({ route, method, userId, readBody: () => request.json(), identity: async () => identityFromClerkUser(await currentUser()) })
      if (mine) return cors(NextResponse.json(mine.body, { status: mine.status, headers: { 'Cache-Control': 'no-store' } }))
    }

    // ---- Entitlements (v3.1.1a) ----
    // Everything the frontend needs to render the current user's plan, quotas
    // and remaining usage. Uses the central Entitlement Engine \u2014 no plan checks
    // anywhere else in the app should ever bypass this.
    if (route === '/entitlements/me' && method === 'GET') {
      return cors(NextResponse.json(await entitlementEngine.snapshot(userId)))
    }
    if (route === '/entitlements/features' && method === 'GET') {
      return cors(NextResponse.json({ items: await listFeatures() }))
    }
    if (route === '/entitlements/plans' && method === 'GET') {
      return cors(NextResponse.json({ items: await getActivePlans() }))
    }
    // Per-feature dry-run \u2014 useful for the frontend to preflight before starting a long AI task.
    const efm = route.match(/^\/entitlements\/can\/([^/]+)$/)
    if (efm && method === 'GET') {
      const feature = efm[1]
      return cors(NextResponse.json(await entitlementEngine.canUseFeature(userId, feature)))
    }

    // ---- Payments / Checkout (v3.1.1b) ----
    // Provider-agnostic. Business code ONLY touches getPaymentProvider().
    // For one-time plans (trial_pass), returns an order. For recurring plans,
    // returns a subscription. The frontend opens Razorpay Checkout with the
    // right ID from the response.
    if (route === '/payments/checkout' && method === 'POST') {
      const rl = securityRateLimit(`checkout:${userId}`, { limit: 10, windowMs: 60_000 })
      if (!rl.ok) return cors(NextResponse.json({ ok: false, reason: 'rate_limited' }, { status: 429, headers: rateLimitHeaders(rl) }))
      const b = await request.json().catch(() => ({}))
      // services/payments/checkout.service.js: the price is the catalog's (the browser sends a plan code and nothing else that
      // matters), a clean 503 "payments open soon" when no Razorpay keys are set, and plain-language errors.
      const { startCheckout } = await import('@/services/payments/checkout.service')
      const { httpError } = await import('@/services/payments/payment-errors')
      try {
        return cors(NextResponse.json(await startCheckout(userId, b)))
      } catch (e) {
        const out = httpError(e, { correlationId: Math.random().toString(36).slice(2, 10) })
        return cors(NextResponse.json(out.body, { status: out.status }))
      }
    }

    // Signature verification for Razorpay browser callback. Recording only \u2014
    // does NOT grant entitlement (webhook is the source of truth).
    if (route === '/payments/verify' && method === 'POST') {
      const rl = securityRateLimit(`verify:${userId}`, { limit: 30, windowMs: 60_000 })
      if (!rl.ok) return cors(NextResponse.json({ ok: false, reason: 'rate_limited' }, { status: 429, headers: rateLimitHeaders(rl) }))
      const b = await request.json().catch(() => ({}))
      // The browser's "payment done" callback: signature checked, the order / subscription must be the caller's own, Razorpay is
      // asked what really happened, and the same work the webhook does is done now (whichever arrives first wins; the other adds nothing).
      const { verifyCheckout } = await import('@/services/payments/checkout.service')
      const { httpError } = await import('@/services/payments/payment-errors')
      try {
        return cors(NextResponse.json(await verifyCheckout(userId, b)))
      } catch (e) {
        const out = httpError(e, { correlationId: Math.random().toString(36).slice(2, 10) })
        return cors(NextResponse.json({ verified: false, ...out.body }, { status: out.status }))
      }
    }

    // User self-service: cancel their own subscription (Razorpay).
    if (route === '/payments/subscription/cancel' && method === 'POST') {
      const rl = securityRateLimit(`sub-cancel:${userId}`, { limit: 5, windowMs: 60_000 })
      if (!rl.ok) return cors(NextResponse.json({ ok: false, reason: 'rate_limited' }, { status: 429, headers: rateLimitHeaders(rl) }))
      const b = await request.json().catch(() => ({}))
      // "Cancel renewal": ALWAYS at the end of the cycle the person has paid for; the browser cannot ask for anything else
      // (an operator who must end a plan at once uses /admin/payments/subscription/cancel). Without an id, the person's own
      // renewing subscription is used. The subscription must be the caller's.
      const { cancelOwnSubscription } = await import('@/services/payments/subscription-cancel')
      const { httpError } = await import('@/services/payments/payment-errors')
      try {
        const r = await cancelOwnSubscription(userId, { providerSubscriptionId: b.provider_subscription_id })
        return cors(NextResponse.json({ ok: true, ...r }))
      } catch (e) {
        const out = httpError(e, { correlationId: Math.random().toString(36).slice(2, 10), fallback: 'CANCEL_FAILED' })
        return cors(NextResponse.json({ ok: false, ...out.body }, { status: out.status }))
      }
    }

    // Settings -> Billing: plan, renewal or end date, usage meters, extra voice interview balance and the person's own payments.
    if (route === '/billing/summary' && method === 'GET') {
      const { getBillingSummary } = await import('@/services/payments/billing-summary')
      return cors(NextResponse.json(await getBillingSummary(userId)))
    }

    return cors(NextResponse.json({ error: `Route ${route} not found` }, { status: 404 }))
  } catch (error) {
    console.error('[API]', route, error)
    // SEC-003: never leak internal error messages/DB internals to clients.
    // Log server-side; return a generic message with a correlation id for support.
    const correlationId = Math.random().toString(36).slice(2, 10)
    log.error('api.unhandled', { route, method, error: error?.message, stack: error?.stack, correlationId })
    return cors(NextResponse.json({ error: 'Internal server error', correlation_id: correlationId }, { status: 500 }))
  }
}

export const GET = handler
export const POST = handler
export const PUT = handler
export const DELETE = handler
export const PATCH = handler
