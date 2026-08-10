// Thin controller — delegates to services. NO business logic here.
import { NextResponse } from 'next/server'
import { auth } from '@clerk/nextjs/server'
import { aiService, AIService } from '@/services/ai/ai.service'
import { resumeService } from '@/services/resume/resume.service'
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
    // -------- Public endpoints --------
    if (route === '/root' || route === '/health') {
      return cors(NextResponse.json({
        service: 'JobHunter AI', version: '1.0.0', status: 'online',
        default_ai_provider: process.env.DEFAULT_AI_PROVIDER || 'openai',
      }))
    }

    // -------- Auth required for everything below --------
    const { userId } = await auth()
    if (!userId) return cors(NextResponse.json({ error: 'Unauthorized' }, { status: 401 }))

    // -------- Dashboard --------
    if (route === '/dashboard/summary' && method === 'GET') {
      const [resumes, atsCount, appCount, latestList] = await Promise.all([
        repos.resume.findByUser(userId, { limit: 1 }),
        repos.ats.count(userId),
        repos.application.count(userId),
        repos.activity.findByUser(userId, { limit: 6 }),
      ])
      const latest = resumes[0]
      const a = latest?.analysis || {}
      return cors(NextResponse.json({
        has_resume: !!latest,
        latest_resume_id: latest?.id || null,
        ats_score: a.ats_score ?? null,
        resume_health_score: a.resume_health_score ?? null,
        job_match_score: a.job_match_score ?? null,
        job_matches_count: (a.recommended_roles || []).length,
        applications_count: appCount,
        reports_count: atsCount + (latest ? 1 : 0),
        daily_brief: a.daily_brief || null,
        recommended_roles: a.recommended_roles || [],
        missing_skills: a.missing_skills || [],
        activity: latestList,
      }))
    }

    // -------- Resume Intelligence (Phase 2) --------
    if (route === '/resume/upload' && method === 'POST') {
      const form = await request.formData()
      const file = form.get('file')
      if (!file || typeof file === 'string') return cors(NextResponse.json({ error: 'file (PDF) is required' }, { status: 400 }))
      const jobTitle = form.get('jobTitle') || null
      const jobDescription = form.get('jobDescription') || null
      try {
        const saved = await resumeService.uploadAndAnalyze({ userId, file, jobTitle, jobDescription })
        return cors(NextResponse.json(saved))
      } catch (e) {
        const status = e.code === 'PDF_TEXT_TOO_SHORT' ? 400 : 500
        return cors(NextResponse.json({ error: e.message }, { status }))
      }
    }

    if (route === '/resume/list' && method === 'GET') {
      const items = await resumeService.list(userId, { limit: 20 })
      return cors(NextResponse.json({ items }))
    }

    // /resume/:id and /resume/:id/rewrite
    const rm = route.match(/^\/resume\/([^/]+)(?:\/(rewrite))?$/)
    if (rm) {
      const [, id, subRoute] = rm
      if (!subRoute && method === 'GET') {
        const doc = await resumeService.get(id, userId)
        if (!doc) return cors(NextResponse.json({ error: 'Not found' }, { status: 404 }))
        return cors(NextResponse.json(doc))
      }
      if (!subRoute && method === 'DELETE') {
        const ok = await resumeService.remove(id, userId)
        return cors(NextResponse.json({ ok }))
      }
      if (subRoute === 'rewrite' && method === 'POST') {
        const body = await request.json()
        if (!body?.original) return cors(NextResponse.json({ error: 'original bullet is required' }, { status: 400 }))
        const result = await resumeService.rewriteBullet({ userId, resumeId: id, original: body.original, tone: body.tone })
        return cors(NextResponse.json(result))
      }
    }

    // -------- Coach --------
    if (route === '/coach/chat' && method === 'POST') {
      const body = await request.json()
      const parsed = CoachChatRequestSchema.safeParse(body)
      if (!parsed.success) return cors(NextResponse.json({ error: 'Invalid request', issues: parsed.error.issues }, { status: 400 }))
      const ai = parsed.data.provider ? new AIService(parsed.data.provider) : aiService
      // Build user context from latest resume
      const latest = (await repos.resume.findByUser(userId, { limit: 1 }))[0]
      const ctx = latest ? `Latest resume ATS: ${latest.analysis?.ats_score ?? '?'}%, target role: ${latest.job_title || 'unspecified'}. Missing keywords: ${(latest.analysis?.missing_keywords || []).slice(0, 8).join(', ')}.` : ''
      const { reply } = await ai.coachChat({ messages: parsed.data.messages, userContext: ctx })
      return cors(NextResponse.json({ reply, provider: ai.provider().name }))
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
