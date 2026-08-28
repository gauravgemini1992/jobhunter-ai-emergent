import { aiService, AIService } from '@/services/ai/ai.service'
import { repos } from '@/repositories'

export class CompaniesService {
  constructor(providerName) { this.ai = providerName ? new AIService(providerName) : aiService }
  async summarize({ userId, name }) {
    if (!name) throw new Error('company name required')
    const p = this.ai.provider()
    const system = `You are JobHunter AI's Company Intelligence engine. IMPORTANT GUARDRAILS: (1) NEVER fabricate specific numbers you don't know (employee count, funding, exact salaries). Use qualitative language when uncertain ("strong reputation", "limited public data"). (2) Every factual field must include a confidence score 0-1. (3) Return STRICT JSON.`
    const user = `Provide a hiring-focused intelligence brief for: ${name}\n\nReturn JSON:\n{
  "name": string,
  "industry": string,
  "summary": "3-4 sentence overview",
  "headquarters": string,
  "size_range": "e.g. 10k-50k or 'unknown'",
  "confidence": {
    "overall": 0-1,
    "headquarters": 0-1,
    "size": 0-1,
    "hiring_trends": 0-1,
    "salary": 0-1
  },
  "tech_stack": [strings],
  "hiring_trends": "1-2 qualitative sentences",
  "salary_qualitative": "1-2 sentences on comp reputation (never fabricate numbers)",
  "culture_pillars": [3-5 strings],
  "interview_style": "1-2 sentence description",
  "strengths_for_candidate": [3-5 strings],
  "watchouts_for_candidate": [2-4 strings],
  "typical_open_roles": [strings]
}`
    const data = await p.generateJSON({ messages: [{ role: 'system', content: system }, { role: 'user', content: user }], temperature: 0.3, userId, operation: 'company_summarize' })
    // Attach explicit disclaimer for UI
    data._source = 'ai_generated'
    data._disclaimer = 'AI-generated summary. Verify facts (funding, headcount, salary specifics) with official sources before relying on them.'
    try { await repos.activity.create({ userId, type: 'company_researched', title: `Researched ${data.name || name}`, detail: data.industry || '', ref: name }) } catch {}
    return data
  }
}
export const companiesService = new CompaniesService()
