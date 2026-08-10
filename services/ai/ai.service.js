import { getProvider } from './providers/index.js'
import { RESUME_ANALYSIS_SYSTEM, resumeAnalysisPrompt } from './prompts/resume.prompts.js'
import { coachSystemPrompt } from './prompts/coach.prompts.js'

export class AIService {
  constructor(providerName) { this.providerName = providerName }
  provider() { return getProvider(this.providerName) }

  async analyzeResume({ resumeText, jobTitle, jobDescription }) {
    const p = this.provider()
    return p.generateJSON({
      messages: [
        { role: 'system', content: RESUME_ANALYSIS_SYSTEM },
        { role: 'user', content: resumeAnalysisPrompt({ resumeText, jobTitle, jobDescription }) },
      ],
      temperature: 0.3,
    })
  }

  async coachChat({ messages, userContext }) {
    const p = this.provider()
    const reply = await p.generate({
      messages: [{ role: 'system', content: coachSystemPrompt(userContext) }, ...messages],
      temperature: 0.6,
    })
    return { reply }
  }
}

export const aiService = new AIService()
