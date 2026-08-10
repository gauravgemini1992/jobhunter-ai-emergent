// Thin API controller — delegates to services. NO business logic here.
import { NextResponse } from 'next/server'
import { auth } from '@clerk/nextjs/server'
import { aiService, AIService } from '@/services/ai/ai.service'
import { resumeService } from '@/services/resume/resume.service'
import { jobsService } from '@/services/jobs/jobs.service'
import { applicationsService } from '@/services/applications/applications.service'
import { companiesService } from '@/services/companies/companies.service'
import { coachService } from '@/services/coach/coach.service'
import { analyticsService } from '@/services/analytics/analytics.service'
import { reportsService } from '@/services/reports/reports.service'
import { repos } from '@/repositories'
import { CoachChatRequestSchema } from '@/packages/types/schemas'

export const runtime = 'nodejs'
export const maxDuration = 60

function cors(res) {
  res.headers.set('Access-Control-Allow-Origin', process.env.CORS_ORIGINS || '*')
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
    if (route === '/root' || route === '/health') {
      return cors(NextResponse.json({
        service: 'JobHunter AI', version: '1.0.0', status: 'online',
        default_ai_provider: process.env.DEFAULT_AI_PROVIDER || 'openai',
      }))
    }

    // ---- Auth gate ----
    const { userId } = await auth()
    if (!userId) return cors(NextResponse.json({ error: 'Unauthorized' }, { status: 401 }))

    // ---- Dashboard ----
    if (route === '/dashboard/summary' && method === 'GET') {
      const [latestResume, funnel, savedCount, activity] = await Promise.all([
        repos.resume.findByUser(userId, { limit: 1 }),
        applicationsService.byStatus(userId),
        repos.job.count(userId, { saved: true }),
        repos.activity.findByUser(userId, { limit: 6 }),
      ])
      const latest = latestResume[0]; const a = latest?.analysis || {}
      return cors(NextResponse.json({
        has_resume: !!latest,
        latest_resume_id: latest?.id || null,
        ats_score: a.ats_score ?? null,
        resume_health_score: a.resume_health_score ?? null,
        job_match_score: a.job_match_score ?? null,
        saved_jobs: savedCount,
        applications_by_status: Object.fromEntries(Object.entries(funnel).map(([k, v]) => [k, v.length])),
        applications_total: Object.values(funnel).reduce((s, v) => s + v.length, 0),
        recommended_roles: a.recommended_roles || [],
        missing_skills: a.missing_skills || [],
        daily_brief: a.daily_brief || null,
        activity,
      }))
    }

    // ---- Resume ----
    if (route === '/resume/upload' && method === 'POST') {
      const form = await request.formData()
      const file = form.get('file')
      if (!file || typeof file === 'string') return cors(NextResponse.json({ error: 'file required' }, { status: 400 }))
      try {
        const saved = await resumeService.uploadAndAnalyze({ userId, file, jobTitle: form.get('jobTitle') || null, jobDescription: form.get('jobDescription') || null })
        return cors(NextResponse.json(saved))
      } catch (e) { return cors(NextResponse.json({ error: e.message }, { status: e.code === 'PDF_TEXT_TOO_SHORT' ? 400 : 500 })) }
    }
    if (route === '/resume/list' && method === 'GET') {
      return cors(NextResponse.json({ items: await resumeService.list(userId, { limit: 30 }) }))
    }
    const rm = route.match(/^\/resume\/([^/]+)(?:\/(rewrite|compare))?$/)
    if (rm) {
      const [, id, sub] = rm
      if (!sub && method === 'GET') { const d = await resumeService.get(id, userId); return cors(d ? NextResponse.json(d) : NextResponse.json({ error: 'Not found' }, { status: 404 })) }
      if (!sub && method === 'DELETE') return cors(NextResponse.json({ ok: await resumeService.remove(id, userId) }))
      if (sub === 'rewrite' && method === 'POST') {
        const body = await request.json()
        if (!body?.original) return cors(NextResponse.json({ error: 'original required' }, { status: 400 }))
        return cors(NextResponse.json(await resumeService.rewriteBullet({ userId, resumeId: id, original: body.original, tone: body.tone })))
      }
      if (sub === 'compare' && method === 'POST') {
        const body = await request.json()
        const other = await resumeService.get(body.otherId, userId)
        const self = await resumeService.get(id, userId)
        if (!other || !self) return cors(NextResponse.json({ error: 'One or both resumes not found' }, { status: 404 }))
        return cors(NextResponse.json({ a: self, b: other }))
      }
    }

    // ---- Jobs ----
    if (route === '/jobs/search' && method === 'GET') {
      const u = new URL(request.url)
      const items = await jobsService.search({ userId, query: u.searchParams.get('q') || '', location: u.searchParams.get('location') || '', limit: Number(u.searchParams.get('limit') || 30) })
      return cors(NextResponse.json({ items }))
    }
    if (route === '/jobs/saved' && method === 'GET') {
      return cors(NextResponse.json({ items: await jobsService.savedList(userId) }))
    }
    if (route === '/jobs/save' && method === 'POST') {
      const job = await request.json()
      return cors(NextResponse.json(await jobsService.save(userId, job)))
    }
    if (route === '/jobs/unsave' && method === 'POST') {
      const { external_id } = await request.json()
      return cors(NextResponse.json(await jobsService.unsave(userId, external_id)))
    }

    // ---- Applications ----
    if (route === '/applications' && method === 'GET') return cors(NextResponse.json({ items: await applicationsService.list(userId) }))
    if (route === '/applications' && method === 'POST') return cors(NextResponse.json(await applicationsService.create(userId, await request.json())))
    const am = route.match(/^\/applications\/([^/]+)$/)
    if (am) {
      const [, id] = am
      if (method === 'PATCH' || method === 'PUT') return cors(NextResponse.json(await applicationsService.update(id, userId, await request.json())))
      if (method === 'DELETE') return cors(NextResponse.json({ ok: await applicationsService.remove(id, userId) }))
    }

    // ---- Companies ----
    if (route === '/companies/summarize' && method === 'POST') {
      const { name } = await request.json()
      return cors(NextResponse.json(await companiesService.summarize({ userId, name })))
    }

    // ---- Coach ----
    if (route === '/coach/chat' && method === 'POST') {
      const body = await request.json()
      const parsed = CoachChatRequestSchema.safeParse(body)
      if (!parsed.success) return cors(NextResponse.json({ error: 'Invalid request', issues: parsed.error.issues }, { status: 400 }))
      return cors(NextResponse.json(await coachService.chat({ userId, ...parsed.data })))
    }
    if (route === '/coach/conversations' && method === 'GET') return cors(NextResponse.json({ items: await coachService.listConversations(userId) }))
    const cm = route.match(/^\/coach\/conversations\/([^/]+)$/)
    if (cm && method === 'GET') { const d = await coachService.getConversation(cm[1], userId); return cors(d ? NextResponse.json(d) : NextResponse.json({ error: 'Not found' }, { status: 404 })) }

    // ---- Analytics ----
    if (route === '/analytics/summary' && method === 'GET') return cors(NextResponse.json(await analyticsService.summary(userId)))

    // ---- Reports ----
    if (route === '/reports/list' && method === 'GET') return cors(NextResponse.json({ items: await reportsService.list(userId) }))
    const rp = route.match(/^\/reports\/([^/]+)$/)
    if (rp && method === 'GET') { const d = await reportsService.detail(userId, rp[1]); return cors(d ? NextResponse.json(d) : NextResponse.json({ error: 'Not found' }, { status: 404 })) }

    // ---- Settings ----
    if (route === '/settings/preferences' && method === 'GET') {
      const p = await repos.preferences.getForUser(userId)
      return cors(NextResponse.json(p || { theme: 'dark', default_provider: 'openai', notifications: { email: true, product: true } }))
    }
    if (route === '/settings/preferences' && (method === 'POST' || method === 'PUT' || method === 'PATCH')) {
      const patch = await request.json()
      return cors(NextResponse.json(await repos.preferences.upsert(userId, patch)))
    }

    return cors(NextResponse.json({ error: `Route ${route} not found` }, { status: 404 }))
  } catch (error) {
    console.error('[API]', error)
    return cors(NextResponse.json({ error: 'Internal server error', detail: error.message }, { status: 500 }))
  }
}

export const GET = handler
export const POST = handler
export const PUT = handler
export const DELETE = handler
export const PATCH = handler
