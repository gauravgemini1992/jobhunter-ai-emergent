import { aiService, AIService } from '@/services/ai/ai.service'
import { repos } from '@/repositories'

export class CompaniesService {
  constructor(providerName) { this.ai = providerName ? new AIService(providerName) : aiService }
  async summarize({ userId, name }) {
    if (!name) throw new Error('company name required')
    const p = this.ai.provider()
    const system = `You are JobHunter AI's Company Intelligence engine. Return STRICT JSON only. Never fabricate specific numbers you don't know; use qualitative language (e.g. "strong", "limited") when uncertain.`
    const user = `Provide a hiring-focused intelligence brief for company: ${name}\n\nReturn JSON:\n{\n  "name": string,\n  "industry": string,\n  "summary": "3-4 sentence overview for a job candidate",\n  "headquarters": string,\n  "size_range": "e.g. 10k-50k employees or 'unknown'",\n  "tech_stack": [strings],\n  "hiring_trends": "1-2 sentence qualitative summary",\n  "salary_qualitative": "1-2 sentences on comp reputation",\n  "culture_pillars": [3-5 strings],\n  "interview_style": "1-2 sentence description",\n  "strengths_for_candidate": [3-5 strings],\n  "watchouts_for_candidate": [2-4 strings],\n  "typical_open_roles": [strings]\n}`
    const data = await p.generateJSON({ messages: [{ role: 'system', content: system }, { role: 'user', content: user }], temperature: 0.4 })
    // cache
    try { await repos.activity.create({ userId, type: 'company_researched', title: `Researched ${data.name || name}`, detail: data.industry || '', ref: name }) } catch {}
    return data
  }
}
export const companiesService = new CompaniesService()
