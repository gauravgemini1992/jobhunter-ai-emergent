// Thin controller — delegates to services. NO business logic here.
import { NextResponse } from 'next/server'
import { auth } from '@clerk/nextjs/server'
import { aiService } from '@/services/ai/ai.service'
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
  console.log(`[API] ${method} ${route} (path=${JSON.stringify(path)})`)

  try {
    // Public endpoints
    if (route === '/root' || route === '/health') {
      return cors(NextResponse.json({
        service: 'JobHunter AI', version: '1.0.0', status: 'online',
        default_ai_provider: process.env.DEFAULT_AI_PROVIDER || 'openai',
      }))
    }

    // From here on, all endpoints require auth (enforced by middleware, but we also read userId here)
    const { userId } = await auth()
    if (!userId) return cors(NextResponse.json({ error: 'Unauthorized' }, { status: 401 }))

    // GET /api/dashboard/summary — aggregated counts for user
    if (route === '/dashboard/summary' && method === 'GET') {
      const [resumeCount, atsCount, appCount] = await Promise.all([
        repos.resume.count(userId),
        repos.ats.count(userId),
        repos.application.count(userId),
      ])
      return cors(NextResponse.json({
        resume_count: resumeCount,
        ats_reports: atsCount,
        applications: appCount,
      }))
    }

    // POST /api/coach/chat — delegates to AIService (provider pattern)
    if (route === '/coach/chat' && method === 'POST') {
      const body = await request.json()
      const parsed = CoachChatRequestSchema.safeParse(body)
      if (!parsed.success) return cors(NextResponse.json({ error: 'Invalid request', issues: parsed.error.issues }, { status: 400 }))

      const ai = parsed.data.provider ? new (await import('@/services/ai/ai.service')).AIService(parsed.data.provider) : aiService
      const { reply } = await ai.coachChat({ messages: parsed.data.messages, userContext: '' })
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
