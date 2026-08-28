// v4.1.0 — Interview Planner.
//
// The application decides the SHAPE of the interview (competencies, ordering,
// difficulty progression, timing). The LLM decides the wording. This keeps
// interview flow predictable and testable while the phrasing stays natural.

import { companyService } from './company.service.js'

const COMPETENCY_LIBRARY = {
  HR:            ['motivation', 'communication', 'career_journey', 'culture_fit', 'red_flags'],
  Behavioural:   ['ownership', 'problem_solving', 'communication', 'leadership', 'business_impact', 'star_structure'],
  Technical:     ['technical_knowledge', 'problem_solving', 'communication', 'depth_of_reasoning'],
  Leadership:    ['leadership', 'executive_presence', 'business_impact', 'judgment', 'communication', 'ownership'],
  SystemDesign:  ['problem_scoping', 'tradeoffs', 'scale', 'reliability', 'communication', 'cost'],
}

const DIFFICULTY_TABLE = {
  easy:      { warmup: 1, core: 3, deep: 0, target_minutes: 12 },
  balanced:  { warmup: 1, core: 4, deep: 1, target_minutes: 15 },
  hard:      { warmup: 1, core: 4, deep: 2, target_minutes: 18 },
  'very-high':{ warmup: 1, core: 3, deep: 3, target_minutes: 20 },
}

export const plannerService = {
  async plan({ interviewType = 'Behavioural', company, difficulty = 'balanced', roleFamily, context }) {
    const companyProfile = companyService.getProfile(company)
    const libraryCompetencies = COMPETENCY_LIBRARY[interviewType] || COMPETENCY_LIBRARY.Behavioural
    // Merge library + company priority (company priority first).
    const seen = new Set()
    const merged = [...(companyProfile.priority_competencies || []), ...libraryCompetencies].filter((c) => !seen.has(c) && seen.add(c)).slice(0, 6)
    const shape = DIFFICULTY_TABLE[difficulty] || DIFFICULTY_TABLE.balanced
    const totalQuestions = shape.warmup + shape.core + shape.deep

    const questions = []
    for (let i = 0; i < shape.warmup; i++) questions.push({ position: questions.length + 1, kind: 'warmup',   competency: merged[0] || 'communication', difficulty: 'easy' })
    for (let i = 0; i < shape.core;   i++) questions.push({ position: questions.length + 1, kind: 'core',     competency: merged[(i + 1) % merged.length] || 'problem_solving', difficulty: 'medium' })
    for (let i = 0; i < shape.deep;   i++) questions.push({ position: questions.length + 1, kind: 'deep_dive', competency: merged[(shape.core + i) % merged.length] || 'depth_of_reasoning', difficulty: 'hard' })

    return {
      interview_type: interviewType,
      company: company || null,
      role_family: roleFamily || null,
      difficulty,
      target_minutes: shape.target_minutes,
      competencies: merged,
      total_questions: totalQuestions,
      followup_aggressiveness: companyProfile.followup_aggressiveness,
      questions,
      tools: [], // reserved for tool-calling (context lookups etc.)
      // `public` = safe-to-send-into-prompt subset (no PII, no full context)
      public: {
        interview_type: interviewType,
        company: company || null,
        difficulty,
        target_minutes: shape.target_minutes,
        competencies: merged,
        total_questions: totalQuestions,
        questions: questions.map((q) => ({ position: q.position, kind: q.kind, competency: q.competency, difficulty: q.difficulty })),
      },
      // Reserved: context-driven anchoring the LLM should ask about.
      anchors: pickAnchors(context, 3),
    }
  },
}

function pickAnchors(ctx, n) {
  const out = []
  const t = (ctx?.resume || '').split(/\n+/).filter((l) => /(led|built|shipped|owned|scaled|reduced|improved|managed|drove)/i.test(l)).slice(0, n)
  for (const line of t) out.push({ source: 'resume', text: line.trim().slice(0, 240) })
  return out
}
