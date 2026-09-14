#!/usr/bin/env node
// Standalone smoke test for services/ai/task-routing.js — no Next.js
// bundler or live API keys required (this module has zero dependencies,
// so it runs under plain `node`). Run with:
//   node scripts/smoke-test-ai-routing.mjs
//
// This is a stopgap, not a replacement for a real test framework (Phase 1
// audit confirmed none exists yet — that's Phase 14's job). It exists so
// the routing logic added in Phase 3 has *some* automated check instead of
// "trust the code review."

import { resolveRouting, isHeavyOperation, AI_OPERATIONS } from '../services/ai/task-routing.js'

let failures = 0
function assertEqual(actual, expected, label) {
  const a = JSON.stringify(actual)
  const e = JSON.stringify(expected)
  if (a !== e) {
    failures++
    console.error(`FAIL: ${label}\n  expected: ${e}\n  actual:   ${a}`)
  } else {
    console.log(`ok — ${label}`)
  }
}

// Clean env for deterministic assertions
for (const k of Object.keys(process.env)) {
  if (k.startsWith('AI_PROVIDER_') || k.startsWith('AI_MODEL_') || k === 'DEFAULT_AI_PROVIDER' || k.startsWith('AI_HEAVY_MODEL_')) delete process.env[k]
}

// 1) Default: light operation, no overrides -> openai, no model pin (use provider default)
assertEqual(resolveRouting(AI_OPERATIONS.RESUME_EXTRACTION), { providerName: 'openai', model: undefined }, 'light op defaults to openai with no model pin')

// 2) Heavy operation, no overrides -> escalates to the heavy default model
assertEqual(resolveRouting(AI_OPERATIONS.INTERVIEW_EVALUATION), { providerName: 'openai', model: 'gpt-4o' }, 'heavy op escalates to gpt-4o by default')
assertEqual(isHeavyOperation(AI_OPERATIONS.INTERVIEW_EVALUATION), true, 'INTERVIEW_EVALUATION is classified heavy')
assertEqual(isHeavyOperation(AI_OPERATIONS.RESUME_EXTRACTION), false, 'RESUME_EXTRACTION is classified light')

// 2b) Interview Intelligence Rebuild (Part C, Sept 2026): the adaptive
// follow-up understanding step (services/interview/answer-analysis.service.js)
// was deliberately escalated to the heavy model table — a generic
// "tell me more" follow-up is exactly the failure mode a cheap default
// model risks, and the governing directive requires a specific, answer-
// grounded follow-up question instead.
assertEqual(isHeavyOperation(AI_OPERATIONS.INTERVIEW_ADAPTIVE_QUESTION), true, 'INTERVIEW_ADAPTIVE_QUESTION is classified heavy')
assertEqual(resolveRouting(AI_OPERATIONS.INTERVIEW_ADAPTIVE_QUESTION), { providerName: 'openai', model: 'gpt-4o' }, 'INTERVIEW_ADAPTIVE_QUESTION escalates to gpt-4o by default')

// 3) DEFAULT_AI_PROVIDER changes the resolved provider for a heavy op's model table too
process.env.DEFAULT_AI_PROVIDER = 'gemini'
assertEqual(resolveRouting(AI_OPERATIONS.CAREER_INTELLIGENCE), { providerName: 'gemini', model: 'gemini-2.0-pro' }, 'DEFAULT_AI_PROVIDER=gemini routes heavy op to gemini heavy model')
delete process.env.DEFAULT_AI_PROVIDER

// 4) An AIService-style explicit provider choice (defaultProviderName) wins over global default
assertEqual(resolveRouting(AI_OPERATIONS.CHAT, { defaultProviderName: 'gemini' }), { providerName: 'gemini', model: undefined }, 'explicit defaultProviderName overrides global default for a light op')

// 5) Per-operation env override wins over everything, including heavy-model table
process.env.AI_MODEL_INTERVIEW_EVALUATION = 'gpt-4.1-mini'
assertEqual(resolveRouting(AI_OPERATIONS.INTERVIEW_EVALUATION), { providerName: 'openai', model: 'gpt-4.1-mini' }, 'AI_MODEL_<OP> override wins over heavy-model default')
delete process.env.AI_MODEL_INTERVIEW_EVALUATION

// 6) Per-operation provider override without a model override falls through to that provider's own default (or heavy default if applicable)
process.env.AI_PROVIDER_RESUME_EXTRACTION = 'gemini'
assertEqual(resolveRouting(AI_OPERATIONS.RESUME_EXTRACTION), { providerName: 'gemini', model: undefined }, 'AI_PROVIDER_<OP> override routes a light op to gemini with no model pin')
delete process.env.AI_PROVIDER_RESUME_EXTRACTION

if (failures > 0) {
  console.error(`\n${failures} assertion(s) failed.`)
  process.exit(1)
}
console.log('\nAll ai routing smoke assertions passed.')
