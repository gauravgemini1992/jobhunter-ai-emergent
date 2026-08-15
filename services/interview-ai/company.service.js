// v4.1.0 — Company Profile registry (config-driven, NOT hardcoded logic).
//
// Each profile is a plain object. Adding a new company = adding a new object.
// The interview planner + prompt builder consume these values verbatim.

const PROFILES = {
  google:     { tone: 'analytical, structured',        difficulty: 'high',     followup_aggressiveness: 4, question_style: 'first-principles, deep technical, structured behavioural', priority_competencies: ['problem_solving', 'technical', 'communication', 'leadership'] },
  amazon:     { tone: 'LP-driven, direct',              difficulty: 'high',     followup_aggressiveness: 5, question_style: 'STAR-heavy, 14 Leadership Principles, high ownership', priority_competencies: ['ownership', 'bias_for_action', 'customer_obsession', 'leadership'] },
  microsoft:  { tone: 'collaborative, structured',     difficulty: 'medium',   followup_aggressiveness: 3, question_style: 'growth mindset + technical depth', priority_competencies: ['problem_solving', 'collaboration', 'technical', 'communication'] },
  meta:       { tone: 'ambitious, direct',              difficulty: 'high',     followup_aggressiveness: 4, question_style: 'move fast + architecture + coding', priority_competencies: ['technical', 'business_impact', 'communication', 'ownership'] },
  apple:      { tone: 'craft-obsessed, understated',   difficulty: 'high',     followup_aggressiveness: 3, question_style: 'design taste + attention to detail + collaboration', priority_competencies: ['craft', 'communication', 'ownership', 'problem_solving'] },
  netflix:    { tone: 'candor, senior-only',            difficulty: 'high',     followup_aggressiveness: 5, question_style: 'senior judgment + freedom & responsibility + business impact', priority_competencies: ['judgment', 'business_impact', 'communication', 'leadership'] },
  adobe:      { tone: 'craft + collaboration',          difficulty: 'medium',   followup_aggressiveness: 3, question_style: 'product taste + technical depth', priority_competencies: ['craft', 'problem_solving', 'communication', 'technical'] },
  oracle:     { tone: 'enterprise-grade, formal',       difficulty: 'medium',   followup_aggressiveness: 3, question_style: 'enterprise systems + reliability + customer', priority_competencies: ['technical', 'reliability', 'communication', 'ownership'] },
  nvidia:     { tone: 'deep-technical',                 difficulty: 'very-high',followup_aggressiveness: 4, question_style: 'systems + parallel compute + fundamentals', priority_competencies: ['technical', 'problem_solving', 'communication'] },
  salesforce: { tone: 'trust-first, customer-centric',  difficulty: 'medium',   followup_aggressiveness: 3, question_style: 'customer success + business impact + values', priority_competencies: ['customer_obsession', 'business_impact', 'communication', 'ownership'] },
  accenture:  { tone: 'consultative, structured',       difficulty: 'medium',   followup_aggressiveness: 3, question_style: 'consulting cases + client management', priority_competencies: ['problem_solving', 'communication', 'business_impact', 'leadership'] },
  mckinsey:   { tone: 'consultative, MECE',             difficulty: 'very-high',followup_aggressiveness: 5, question_style: 'case interview + PEI + MECE structuring', priority_competencies: ['problem_solving', 'communication', 'leadership', 'business_impact'] },
  deloitte:   { tone: 'consultative, client-first',     difficulty: 'medium',   followup_aggressiveness: 3, question_style: 'case + behavioural + technical hybrid', priority_competencies: ['problem_solving', 'communication', 'business_impact'] },
  ey:         { tone: 'consultative, professional',     difficulty: 'medium',   followup_aggressiveness: 3, question_style: 'case + values + technical hybrid', priority_competencies: ['problem_solving', 'communication', 'ownership'] },
  infosys:    { tone: 'process-oriented, calm',         difficulty: 'medium',   followup_aggressiveness: 3, question_style: 'technical fundamentals + delivery', priority_competencies: ['technical', 'communication', 'ownership'] },
  tcs:        { tone: 'process-oriented, calm',         difficulty: 'medium',   followup_aggressiveness: 3, question_style: 'technical + delivery + client', priority_competencies: ['technical', 'communication', 'ownership'] },
  wipro:      { tone: 'process-oriented, warm',         difficulty: 'medium',   followup_aggressiveness: 3, question_style: 'technical + delivery + client', priority_competencies: ['technical', 'communication', 'ownership'] },
}

const DEFAULT_PROFILE = { tone: 'professional, warm', difficulty: 'balanced', followup_aggressiveness: 3, question_style: 'structured behavioural + role-appropriate depth', priority_competencies: ['communication', 'problem_solving', 'ownership', 'business_impact'] }

export const companyService = {
  listCompanies() { return Object.keys(PROFILES) },
  getProfile(name) {
    if (!name) return DEFAULT_PROFILE
    const key = String(name).toLowerCase().replace(/[^a-z0-9]/g, '')
    return PROFILES[key] || DEFAULT_PROFILE
  },
}
