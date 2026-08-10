import { MongoClient } from 'mongodb'
import { v4 as uuidv4 } from 'uuid'
import { NextResponse } from 'next/server'
import OpenAI from 'openai'
import { extractText, getDocumentProxy } from 'unpdf'

export const runtime = 'nodejs'
export const maxDuration = 60

let client
let db
async function connectToMongo() {
  if (!client) {
    client = new MongoClient(process.env.MONGO_URL)
    await client.connect()
    db = client.db(process.env.DB_NAME)
  }
  return db
}

const openai = new OpenAI({
  apiKey: process.env.EMERGENT_LLM_KEY,
  baseURL: 'https://integrations.emergentagent.com/llm',
})

function handleCORS(response) {
  response.headers.set('Access-Control-Allow-Origin', process.env.CORS_ORIGINS || '*')
  response.headers.set('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS')
  response.headers.set('Access-Control-Allow-Headers', 'Content-Type, Authorization')
  response.headers.set('Access-Control-Allow-Credentials', 'true')
  return response
}

export async function OPTIONS() {
  return handleCORS(new NextResponse(null, { status: 200 }))
}

async function analyzeResumeWithAI(resumeText, jobTitle, jobDescription) {
  const systemPrompt = `You are JobHunter AI — an elite career strategist and ATS expert. You have decades of experience with resume optimization, hiring pipelines, and job matching. You reply ONLY with valid JSON matching the requested schema. Be direct, specific, and useful. Never invent facts not in the resume.`

  const userPrompt = `Analyze this resume against the target role.\n\n=== RESUME TEXT ===\n${resumeText.slice(0, 12000)}\n\n=== TARGET ROLE ===\n${jobTitle || 'Software Engineer'}\n${jobDescription ? `\n=== JOB DESCRIPTION ===\n${jobDescription.slice(0, 4000)}` : ''}\n\nReturn STRICT JSON with EXACTLY this schema (no extra keys, no markdown):\n{\n  "candidate_name": "string",\n  "current_title": "string",\n  "years_experience": number,\n  "summary": "1-2 sentence executive summary of the candidate",\n  "ats_score": number 0-100,\n  "job_match_score": number 0-100,\n  "resume_health_score": number 0-100,\n  "score_breakdown": {\n    "keyword_match": number 0-100,\n    "formatting": number 0-100,\n    "impact_quantification": number 0-100,\n    "skills_relevance": number 0-100,\n    "experience_relevance": number 0-100\n  },\n  "top_strengths": ["3-5 concise strengths as strings"],\n  "critical_issues": ["3-5 concise issues to fix"],\n  "matched_keywords": ["array of keywords found"],\n  "missing_keywords": ["array of important keywords missing"],\n  "missing_skills": [{"skill": "string", "importance": "high|medium|low", "why": "1-line reason"}],\n  "ai_suggestions": [{"title": "string", "detail": "2-3 sentence actionable advice", "priority": "high|medium|low"}],\n  "rewrite_examples": [{"section": "string", "original": "weak bullet from resume", "improved": "stronger quantified rewrite"}],\n  "recommended_roles": [{"title": "string", "fit": number 0-100, "reason": "1-line why"}],\n  "skill_gap": [{"skill": "string", "current_level": number 0-100, "target_level": number 0-100}],\n  "daily_brief": "2-3 sentence personalized career insight for today"\n}`

  const completion = await openai.chat.completions.create({
    model: 'gpt-4o-mini',
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    response_format: { type: 'json_object' },
    temperature: 0.3,
  })

  const raw = completion.choices[0]?.message?.content || '{}'
  return JSON.parse(raw)
}

async function handleRoute(request, { params }) {
  const { path = [] } = await params
  const route = `/${path.join('/')}`
  const method = request.method

  try {
    const database = await connectToMongo()

    if ((route === '/' || route === '/root') && method === 'GET') {
      return handleCORS(NextResponse.json({ message: 'JobHunter AI API online', model: 'gpt-4o-mini' }))
    }

    // POST /api/resume/analyze — multipart with `file` + jobTitle + jobDescription
    if (route === '/resume/analyze' && method === 'POST') {
      const formData = await request.formData()
      const file = formData.get('file')
      const jobTitle = formData.get('jobTitle') || 'Software Engineer'
      const jobDescription = formData.get('jobDescription') || ''

      if (!file || typeof file === 'string') {
        return handleCORS(NextResponse.json({ error: 'file (PDF) is required' }, { status: 400 }))
      }

      const buf = new Uint8Array(await file.arrayBuffer())
      let resumeText = ''
      try {
        const pdf = await getDocumentProxy(buf)
        const { text } = await extractText(pdf, { mergePages: true })
        resumeText = (text || '').trim()
      } catch (e) {
        return handleCORS(NextResponse.json({ error: 'Failed to parse PDF: ' + e.message }, { status: 400 }))
      }

      if (resumeText.length < 50) {
        return handleCORS(NextResponse.json({ error: 'Could not extract enough text from PDF. Try a text-based PDF (not scanned image).' }, { status: 400 }))
      }

      const analysis = await analyzeResumeWithAI(resumeText, jobTitle, jobDescription)

      const id = uuidv4()
      const doc = {
        id,
        file_name: file.name,
        file_size: file.size,
        job_title: jobTitle,
        job_description: jobDescription,
        resume_text_preview: resumeText.slice(0, 500),
        analysis,
        created_at: new Date().toISOString(),
      }
      await database.collection('resume_analyses').insertOne(doc)

      return handleCORS(NextResponse.json({ id, ...analysis, file_name: file.name, created_at: doc.created_at }))
    }

    // GET /api/resume/analyses — recent list
    if (route === '/resume/analyses' && method === 'GET') {
      const items = await database.collection('resume_analyses')
        .find({}).sort({ created_at: -1 }).limit(20).toArray()
      const cleaned = items.map(({ _id, ...rest }) => rest)
      return handleCORS(NextResponse.json(cleaned))
    }

    // POST /api/coach/chat — quick AI Career Coach
    if (route === '/coach/chat' && method === 'POST') {
      const body = await request.json()
      const messages = body.messages || []
      const context = body.context || ''
      const completion = await openai.chat.completions.create({
        model: 'gpt-4o-mini',
        messages: [
          { role: 'system', content: `You are JobHunter AI Career Coach — warm, expert, direct. Keep answers concise (under 180 words). Context about the user (may be empty): ${context}` },
          ...messages,
        ],
        temperature: 0.6,
      })
      return handleCORS(NextResponse.json({ reply: completion.choices[0]?.message?.content || '' }))
    }

    return handleCORS(NextResponse.json({ error: `Route ${route} not found` }, { status: 404 }))
  } catch (error) {
    console.error('API Error:', error)
    return handleCORS(NextResponse.json({ error: 'Internal server error', detail: error.message }, { status: 500 }))
  }
}

export const GET = handleRoute
export const POST = handleRoute
export const PUT = handleRoute
export const DELETE = handleRoute
export const PATCH = handleRoute
