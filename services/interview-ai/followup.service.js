// v4.1.0 — Follow-up Engine (application-side heuristic).
// The LLM decides wording; the application decides WHEN to push for a
// follow-up (based on aggressiveness and remaining plan).

export const followupService = {
  shouldFollowUp({ plan, memory, lastAnswer }) {
    if (!plan || !lastAnswer) return false
    const done = (memory?.answered?.length || 0)
    const total = plan.total_questions || 0
    const remainingRatio = total ? (total - done) / total : 0
    // More aggressive = more follow-ups, but never so many we skip planned questions.
    const agg = plan.followup_aggressiveness || 3
    if (remainingRatio < 0.25) return false                    // conserve remaining questions
    if (agg >= 5) return true                                   // always dig
    if (agg >= 4) return (lastAnswer.length || 0) < 400         // short answers -> dig
    if (agg >= 3) return (lastAnswer.length || 0) < 250
    return (lastAnswer.length || 0) < 120
  },
  hintFor({ plan, memory, lastCompetency }) {
    return {
      dig_deeper: true,
      focus: lastCompetency || 'evidence',
      technique: 'STAR + specific numbers or decision points',
      hint: 'Ask for the concrete metric, decision, tradeoff, or outcome that made the difference.',
      remaining: Math.max(0, (plan?.total_questions || 0) - (memory?.answered?.length || 0)),
    }
  },
}
