// LLM-driven narrator — turns the analyzer output into recruiter-quality prose.
// The narrator is the ONLY place we let the LLM "write". It NEVER invents scores;
// it only paraphrases evidence + recommendations that came from the deterministic
// engine. If the LLM fails, we fall back to a deterministic template so the
// endpoint stays production-stable.
import { aiService } from '@/services/ai/ai.service'
import { AI_OPERATIONS } from '@/services/ai/task-routing'

function fallbackNarrate(engineOut) {
  const overall = engineOut.scores?.overall ?? 0
  const topStrengths = []
  const topRisks = []
  for (const [k, s] of Object.entries(engineOut.score_map || {})) {
    if ((s.value || 0) >= 80) topStrengths.push(`${s.name}: ${s.value}/100`)
    if ((s.value || 0) <= 45) topRisks.push(`${s.name}: ${s.value}/100`)
  }
  const priority = (engineOut.priority_fixes || []).slice(0, 5).map(p => ({ title: p.title, reason: p.reason, impact: p.impact, priority: p.priority, example_rewrite: p.fix || null }))
  return {
    executive_summary: `Your resume scores ${overall}/100 overall. ${topRisks.length ? `Main risks: ${topRisks.slice(0, 3).join('; ')}.` : 'No critical risks detected.'} ${topStrengths.length ? `Notable strengths: ${topStrengths.slice(0, 3).join('; ')}.` : ''}`.trim(),
    recruiter_summary: `A recruiter would read this as a ${overall >= 75 ? 'strong' : overall >= 60 ? 'promising but improvable' : 'work-in-progress'} candidate profile.${topRisks.length ? ` The most common concerns would be around ${topRisks.slice(0, 2).map(r => r.split(':')[0]).join(' and ')}.` : ''}`,
    strengths: topStrengths.map(s => s.split(':')[0]),
    weaknesses: topRisks.map(s => s.split(':')[0]),
    priority_improvements: priority,
    hiring_confidence: overall >= 80 ? 'high' : overall >= 65 ? 'medium' : 'low',
    interview_readiness: overall >= 75 ? 'ready' : overall >= 60 ? 'mostly ready' : 'needs work',
    recruiter_recommendation: overall >= 75 ? 'Move forward to first-round screen' : (overall >= 60 ? 'Consider with reservations — request clarifications' : 'Reject or ask for a rewrite before consideration'),
    _llm: false,
  }
}

export async function narrateReport({ resumeText, jobDescription, engineOut, timings, userId }) {
  // Trim the payload aggressively to keep the LLM prompt tight and fast.
  const scoreCard = Object.fromEntries(Object.entries(engineOut.score_map || {}).map(([k, v]) => [k, { name: v.name, value: v.value, weight: v.weight, confidence: v.confidence, evidence: (v.evidence || []).slice(0, 5) }]))
  const priorityBrief = (engineOut.priority_fixes || []).slice(0, 8).map(r => ({ title: r.title, reason: r.reason, impact: r.impact, priority: r.priority, estimated_gain: r.estimated_gain, section: r.section || null, source: r.source, fix: r.fix || null }))

  const system = `You are a senior technical recruiter writing an EXPLAINABLE resume analysis. You will be given a deterministic analyzer output. You MUST NOT invent numeric scores. You may only paraphrase evidence, explain implications for a hiring manager, and rewrite the given recommendations in recruiter-friendly language. Return STRICT JSON. Every claim must be grounded in the provided evidence.`
  const user = `OVERALL SCORE: ${engineOut.scores?.overall ?? 'n/a'}/100

SCORECARD:
${JSON.stringify(scoreCard).slice(0, 4500)}

PRIORITY FIXES (from engine):
${JSON.stringify(priorityBrief).slice(0, 3500)}

RESUME (first 4000 chars):
${(resumeText || '').slice(0, 4000)}

${jobDescription ? `TARGET JOB DESCRIPTION (first 2500 chars):\n${(jobDescription || '').slice(0, 2500)}` : 'NO JOB DESCRIPTION PROVIDED. Note this in the recruiter_summary and skip any JD-dependent claims.'}

Return JSON EXACTLY:
{
  "executive_summary": "2-3 sentence honest verdict grounded in scores",
  "recruiter_summary": "3-4 sentence recruiter perspective; specifically reference at least 2 evidence points from the scorecard",
  "strengths": ["5-7 short bullets referencing evidence from the scorecard"],
  "weaknesses": ["5-7 short bullets referencing evidence from the scorecard"],
  "priority_improvements": [{"title":string,"reason":string,"impact":"high|medium|low","priority":"high|medium|low","example_rewrite":string|null,"section":string|null,"estimated_gain":number}],
  "hiring_confidence": "high|medium|low",
  "interview_readiness": "ready|mostly ready|needs work",
  "recruiter_recommendation": "1-2 sentence directive to a hiring manager"
}`

  const started = Date.now()
  try {
    // Phase 5: previously called aiService.provider() directly with no
    // `operation`/`userId` -- meaning this call silently used the cheap
    // default model instead of the heavier model AI_OPERATIONS.ATS_REASONING
    // was already designated for (services/ai/task-routing.js), and was
    // invisible to AI usage/cost tracking since logging is gated on userId.
    // Routed through the same operation-based path every other AI call uses.
    const { provider: p, model } = aiService.providerFor(AI_OPERATIONS.ATS_REASONING)
    const out = await Promise.race([
      p.generateJSON({ messages: [{ role: 'system', content: system }, { role: 'user', content: user }], temperature: 0.3, model, userId, operation: AI_OPERATIONS.ATS_REASONING }),
      new Promise((_, rej) => setTimeout(() => rej(new Error('narrator_timeout')), 22000)),
    ])
    if (timings) timings.llm_ms = Date.now() - started
    return { ...out, _llm: true, _llm_provider: p.name, _llm_ms: Date.now() - started }
  } catch (e) {
    if (timings) timings.llm_ms = Date.now() - started
    const fb = fallbackNarrate(engineOut)
    return { ...fb, _llm_error: e.message }
  }
}
