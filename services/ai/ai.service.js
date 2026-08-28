import { getProvider } from './providers/index.js'
import { resolveRouting, AI_OPERATIONS } from './task-routing.js'
import { RESUME_ANALYSIS_SYSTEM, resumeAnalysisPrompt } from './prompts/resume.prompts.js'
import { coachSystemPrompt } from './prompts/coach.prompts.js'

export class AIService {
  constructor(providerName) { this.providerName = providerName }
  provider() { return getProvider(this.providerName) }

  /**
   * Resolve the provider + model for a specific named AI operation
   * (see services/ai/task-routing.js). An explicit providerName passed to
   * this AIService's constructor is honored as the caller's choice and
   * still wins over the global DEFAULT_AI_PROVIDER, but per-operation env
   * overrides (AI_PROVIDER_<OP> / AI_MODEL_<OP>) take precedence over both,
   * since those are an explicit operator decision made after deployment.
   */
  providerFor(operation) {
    const { providerName, model } = resolveRouting(operation, { defaultProviderName: this.providerName })
    return { provider: getProvider(providerName), model }
  }

  async analyzeResume({ resumeText, jobTitle, jobDescription, userId }) {
    const { provider, model } = this.providerFor(AI_OPERATIONS.RESUME_INTELLIGENCE)
    return provider.generateJSON({
      messages: [
        { role: 'system', content: RESUME_ANALYSIS_SYSTEM },
        { role: 'user', content: resumeAnalysisPrompt({ resumeText, jobTitle, jobDescription }) },
      ],
      temperature: 0.3,
      model,
      userId,
      operation: AI_OPERATIONS.RESUME_INTELLIGENCE,
    })
  }

  async coachChat({ messages, userContext, userId }) {
    const { provider, model } = this.providerFor(AI_OPERATIONS.COACH_CHAT)
    const reply = await provider.generate({
      messages: [{ role: 'system', content: coachSystemPrompt(userContext) }, ...messages],
      temperature: 0.6,
      model,
      userId,
      operation: AI_OPERATIONS.COACH_CHAT,
    })
    return { reply }
  }
}

export const aiService = new AIService()
