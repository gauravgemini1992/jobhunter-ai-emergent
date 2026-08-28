// Explainability wrapper. Every AI output goes through this to attach standardized metadata.
export function attachExplainability(payload, { model, provider, operation, confidence = null, reasoning = null } = {}) {
  return {
    ...payload,
    _explainability: {
      generated_at: new Date().toISOString(),
      model, provider, operation,
      confidence,          // 0-1 or null
      reasoning,           // short string or null
      disclaimer: 'AI-generated output. Estimates are probabilistic, not guarantees. Verify key facts before acting.',
    },
  }
}
