// v4.1.0 — Extended Interview Scoring service.
// Reuses rubric.js competencies where possible; adds v4.1 dimensions with
// numeric score + explanation + evidence + improvement recommendation.

import { aiService } from '@/services/ai/ai.service.js'

const DIMENSIONS = [
  'communication', 'confidence', 'star_structure', 'leadership', 'ownership',
  'business_impact', 'problem_solving', 'technical_knowledge', 'executive_presence',
]

export const scoringService = {
  dimensions() { return DIMENSIONS.slice() },

  async score({ userId, session }) {
    const transcript = (session?.transcript || []).map((t) => `${t.speaker}: ${t.text}`).join('\n').slice(0, 12000)
    const p = aiService.provider()
    const system = 'You are a Senior Hiring Manager scoring a mock interview. STRICT JSON.'
    const user = `INTERVIEW_TYPE: ${session?.interviewType}\nCOMPANY: ${session?.company || 'general'}\nDIFFICULTY: ${session?.difficulty}\nCOMPETENCIES: ${(session?.plan?.competencies || []).join(', ')}\n\nTRANSCRIPT:\n${transcript || '(no transcript)'}\n\nReturn STRICT JSON:\n{\n  "overall": 0-100,\n  "hiring_recommendation": "strong_yes|yes|maybe|no",\n  "selection_probability": 0-100,\n  "dimensions": {\n    "communication": {"score":0-100,"explanation":str,"evidence":str,"improvement":str},\n    "confidence": {...},\n    "star_structure": {...},\n    "leadership": {...},\n    "ownership": {...},\n    "business_impact": {...},\n    "problem_solving": {...},\n    "technical_knowledge": {...},\n    "executive_presence": {...}\n  },\n  "strengths": [str],\n  "weaknesses": [str],\n  "improvement_plan": [str]\n}`
    let out = null
    try {
      out = await p.generateJSON({ messages: [{ role: 'system', content: system }, { role: 'user', content: user }], temperature: 0.25, userId, operation: 'interview_scoring' })
    } catch (e) {
      // Deterministic fallback if AI unavailable — never block the report.
      out = {
        overall: 60, hiring_recommendation: 'maybe', selection_probability: 55,
        dimensions: Object.fromEntries(DIMENSIONS.map((d) => [d, { score: 60, explanation: 'AI scoring unavailable — baseline recorded.', evidence: '', improvement: 'Retry scoring or upgrade provider.' }])),
        strengths: ['Completed the mock interview.'],
        weaknesses: ['Automated scoring is temporarily unavailable.'],
        improvement_plan: ['Retry when the scoring provider is back online.'],
      }
    }
    return out
  },
}
