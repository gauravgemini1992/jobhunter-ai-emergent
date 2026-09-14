// Universal Role Intelligence — deterministic Role Profile resolver (Phase 7).
//
// The interview subsystem audit (Phase 7 discovery) found three parallel
// mock-interview backends (services/interview/interview.service.js "Nova",
// services/interview/intelligence.service.js v3.1.6, and
// services/interview-ai/* + services/voice/*) each interpolating freeform
// Role/Seniority/Industry/Company strings directly into LLM prompts, with
// ZERO reuse of Phase 5's generic, deterministic SENIORITY_LEVELS/
// INDUSTRY_SIGNALS classifiers -- despite those already existing, being
// role-agnostic, and working for any input text. No "interview blueprint"
// artifact existed at all (AI_OPERATIONS.INTERVIEW_BLUEPRINT was dead
// scaffolding). Separately, services/seo/taxonomy.js hard-gates a public
// SEO surface to 111 known titles -- a real hardcoded catalog, but on a
// different, unauthenticated surface from the interview product.
//
// This module is the fix for the *interview* side: a single, pure,
// deterministic function that resolves a Role Profile from whatever mix of
// {role, company, jobDescription, resumeText, seniorityHint, industryHint}
// a caller has available. It never fails or falls back to "unrecognized" for
// an unfamiliar title, per the mandate ("must work for unrecognized/custom
// titles") -- an input that matches nothing still gets a complete profile,
// just with low-confidence/general defaults instead of a hard classification.
//
// Deliberately zero AI calls: Role/Seniority/Industry classification is pure
// keyword/dictionary matching (reusing services/ats/engine's exported
// helpers), so this can run synchronously wherever a prompt is being built,
// with no added latency, no added cost, and no risk of an LLM call failing
// mid-generation. Role Family is a new, Phase-7-only, interview-specific
// concept (it shapes the MIX of technical vs. non-technical questions) and
// is NOT a hardcoded job-title catalog: it's a small set of broad function
// keyword-signals with a generic "General / Specialist" fallback, so it can
// never hard-gate an unrecognized title the way services/seo/taxonomy.js's
// ROLES array does on the separate SEO surface.
//
// Zero `@/`-aliased imports (relative only), matching the established
// services/ats/engine/* and services/resume/gap-tiers.js pattern, so this
// module is smoke-testable with plain `node` outside the Next.js bundler.
import { SENIORITY_LEVELS, INDUSTRY_SIGNALS } from '../ats/engine/dictionaries.js'
import { highestSeniorityLevel, levelLabel, classifyIndustry } from '../ats/engine/analyzers.js'
import { parseJobDescription } from '../ats/engine/parser.js'

// -------- Role family signals (Phase 7, interview-specific) --------
// Broad, function-based families used only to shape the MIX of interview
// question types (e.g. more system-design for Engineering, more
// portfolio/critique framing for Design). NOT a hard gate: a title matching
// none of these still resolves fully, just with the generic fallback below
// and no bias applied -- this is what makes unrecognized/custom titles work.
export const ROLE_FAMILIES = [
  { family: 'Engineering', keywords: ['engineer', 'developer', 'programmer', 'sde', 'swe', 'architect', 'devops', 'sre', 'site reliability', 'qa engineer', 'infrastructure'] },
  { family: 'Data / ML', keywords: ['data scientist', 'data analyst', 'data engineer', 'machine learning', 'ml engineer', 'ai engineer', 'analytics engineer', 'research scientist'] },
  { family: 'Product', keywords: ['product manager', 'product owner', 'product lead', 'group product manager', 'apm'] },
  { family: 'Design', keywords: ['designer', 'ux', 'ui', 'product design', 'design lead', 'visual design', 'design researcher'] },
  { family: 'Sales', keywords: ['sales', 'account executive', 'business development', 'bdr', 'sdr', 'account manager'] },
  { family: 'Marketing', keywords: ['marketing', 'growth', 'brand', 'seo', 'content strategist', 'demand generation'] },
  { family: 'Customer Success / Support', keywords: ['customer success', 'customer support', 'support engineer', 'technical support', 'account support'] },
  { family: 'Operations', keywords: ['operations', 'program manager', 'project manager', 'supply chain', 'logistics coordinator'] },
  { family: 'Finance', keywords: ['finance', 'accountant', 'accounting', 'financial analyst', 'controller', 'treasury'] },
  { family: 'HR / People', keywords: ['human resources', ' hr ', 'recruiter', 'recruiting', 'talent acquisition', 'people operations'] },
  { family: 'Executive / Leadership', keywords: ['director', 'vp ', 'vice president', 'chief', 'head of', 'ceo', 'coo', 'cto', 'cfo'] },
]

// Word-boundary keyword match, mirroring services/ats/engine/analyzers.js's
// highestSeniorityLevel() (same file, same technique). ROLE_FAMILIES' short
// keywords ('cto', 'coo', 'ceo', 'cfo', 'hr'...) are exactly the kind that
// collide as bare substrings -- 'cto' inside "Direc-cto-r", 'coo' inside
// "Coo-rdinator" -- discovered via Part C's competency-matrix multi-role
// tests misclassifying "Director of Customer Success" into
// "Executive / Leadership" (matched 'director' AND an accidental 'cto'
// inside "Director" itself) instead of "Customer Success / Support". `\b`
// boundaries fix this outright, so the old manual padding workarounds on a
// couple of keywords ('vp ', ' hr ') are no longer needed -- trim() here
// instead of touching the ROLE_FAMILIES data above.
function keywordMatches(text, keyword) {
  const escaped = keyword.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`\\b${escaped}\\b`, 'i').test(text)
}

/**
 * Classify freeform text against ROLE_FAMILIES by keyword hit count.
 * Mirrors the pattern of services/ats/engine/analyzers.js's classifyIndustry.
 * Returns null (not a family match) when nothing hits -- callers apply the
 * generic fallback rather than this function inventing one, keeping the
 * "does this text signal a known family" question separate from "what do we
 * do when it doesn't."
 */
export function classifyRoleFamily(text) {
  const t = (text || '').toLowerCase()
  if (!t.trim()) return null
  const hits = ROLE_FAMILIES.map(f => ({ family: f.family, matched: f.keywords.filter(k => keywordMatches(t, k)) }))
    .filter(h => h.matched.length > 0)
    .sort((a, b) => b.matched.length - a.matched.length)
  if (!hits.length) return null
  return { family: hits[0].family, matched_keywords: hits[0].matched, candidates: hits.slice(0, 3).map(h => h.family) }
}

function cleanText(s) { return (s || '').trim() }

function resolveSeniority({ role, jobDescription, resumeText, seniorityHint }) {
  if (seniorityHint) {
    const explicit = SENIORITY_LEVELS.find(l => l.label.toLowerCase() === String(seniorityHint).toLowerCase() || l.keywords.includes(String(seniorityHint).toLowerCase()))
    if (explicit) return { level: explicit.level, label: explicit.label, source: 'explicit_hint', confidence: 0.95 }
  }
  const roleAndJd = [role, jobDescription].filter(Boolean).join('\n').toLowerCase()
  const fromRoleOrJd = roleAndJd.trim() ? highestSeniorityLevel(roleAndJd) : null
  if (fromRoleOrJd) return { level: fromRoleOrJd, label: levelLabel(fromRoleOrJd), source: 'role_or_jd_keyword', confidence: 0.85 }

  const resumeLower = (resumeText || '').toLowerCase()
  const fromResume = resumeLower.trim() ? highestSeniorityLevel(resumeLower) : null
  if (fromResume) return { level: fromResume, label: levelLabel(fromResume), source: 'resume_keyword', confidence: 0.6 }

  // No signal anywhere -- default to Mid-Level rather than refusing to
  // produce a profile, per the "must work for unrecognized/custom titles"
  // mandate. Low confidence flags this as a default, not a real detection.
  return { level: 2, label: levelLabel(2), source: 'default_mid_no_signal', confidence: 0.3 }
}

function resolveIndustry({ role, company, jobDescription, resumeText, industryHint }) {
  if (industryHint) {
    const explicit = INDUSTRY_SIGNALS.find(i => i.industry.toLowerCase() === String(industryHint).toLowerCase())
    if (explicit) return { label: explicit.industry, source: 'explicit_hint', confidence: 0.95, matched_terms: [], hits: null }
  }
  const roleCompanyJd = [role, company, jobDescription].filter(Boolean).join('\n')
  const fromJd = roleCompanyJd.trim() ? classifyIndustry(roleCompanyJd) : null
  if (fromJd && fromJd.hits >= 2) return { label: fromJd.industry, source: 'jd_role_company_terms', confidence: 0.8, matched_terms: fromJd.matched_terms, hits: fromJd.hits }

  const fromResume = (resumeText || '').trim() ? classifyIndustry(resumeText) : null
  if (fromResume && fromResume.hits >= 2) return { label: fromResume.industry, source: 'resume_terms', confidence: 0.5, matched_terms: fromResume.matched_terms, hits: fromResume.hits }

  // As with seniority: no strong signal is a valid outcome, not a failure.
  // Prompts built from this profile should treat "General" as "don't bias
  // toward a specific industry vocabulary," never as an error state.
  return { label: 'General / Unclassified', source: 'no_strong_signal', confidence: 0.3, matched_terms: [], hits: fromJd?.hits ?? 0 }
}

function resolveRoleFamily({ role, jobDescription }) {
  const combined = [role, jobDescription].filter(Boolean).join('\n')
  const classified = combined.trim() ? classifyRoleFamily(combined) : null
  if (classified) return { label: classified.family, source: 'role_or_jd_keyword', confidence: 0.8, matched_keywords: classified.matched_keywords }
  return { label: 'General / Specialist', source: 'no_strong_signal', confidence: 0.3, matched_keywords: [] }
}

/**
 * Resolve a full Role Profile for interview question/blueprint generation.
 * Pure, synchronous, zero AI calls. Every field is populated even when the
 * input is a title the system has never seen before -- there is no
 * "unrecognized title" failure mode, only lower-confidence generic defaults.
 *
 * @param {object} input
 * @param {string} [input.role] - freeform target role/title
 * @param {string} [input.company] - freeform target company name
 * @param {string} [input.jobDescription] - raw JD text, if available
 * @param {string} [input.resumeText] - raw resume text, if available
 * @param {string} [input.seniorityHint] - explicit seniority label/keyword override
 * @param {string} [input.industryHint] - explicit industry label override
 */
export function resolveRoleProfile({ role, company, jobDescription, resumeText, seniorityHint, industryHint } = {}) {
  const cleanRole = cleanText(role) || 'the target role'
  const cleanCompany = cleanText(company) || null
  const jd = cleanText(jobDescription)
  const resume = cleanText(resumeText)

  const seniority = resolveSeniority({ role: cleanRole, jobDescription: jd, resumeText: resume, seniorityHint })
  const industry = resolveIndustry({ role: cleanRole, company: cleanCompany, jobDescription: jd, resumeText: resume, industryHint })
  const roleFamily = resolveRoleFamily({ role: cleanRole, jobDescription: jd })

  // Ground question generation in concrete JD skill terms when a JD is
  // available, reusing Phase 5's JD parser instead of re-parsing the text —
  // this is what lets prompts say "ask about Kafka" instead of "ask about
  // relevant technologies."
  let jdSkills = []
  if (jd) {
    try { jdSkills = (parseJobDescription(jd).dict_skills || []).map(s => s.canon) } catch { /* best-effort; JD parsing never blocks profile resolution */ }
  }

  return {
    role: cleanRole,
    company: cleanCompany,
    role_family: roleFamily,
    seniority,
    industry,
    jd_skills: jdSkills.slice(0, 20),
    inputs_used: { had_role: !!cleanText(role), had_company: !!cleanCompany, had_jd: !!jd, had_resume: !!resume, had_seniority_hint: !!seniorityHint, had_industry_hint: !!industryHint },
    generated_at: new Date().toISOString(),
  }
}

/**
 * Render a compact, prompt-ready summary line for a resolved profile so
 * callers (System A/B's LLM prompts) don't each reinvent this formatting.
 */
export function describeRoleProfile(profile) {
  if (!profile) return ''
  const bits = [
    `Role: ${profile.role}`,
    profile.company ? `Company: ${profile.company}` : null,
    `Seniority: ${profile.seniority.label} (${profile.seniority.source === 'explicit_hint' ? 'stated' : profile.seniority.source === 'default_mid_no_signal' ? 'assumed, no strong signal' : 'inferred'})`,
    `Industry: ${profile.industry.label}${profile.industry.source === 'no_strong_signal' ? ' (no strong signal — do not force industry-specific framing)' : ''}`,
    `Function area: ${profile.role_family.label}`,
    profile.jd_skills.length ? `Key JD skills to probe: ${profile.jd_skills.slice(0, 10).join(', ')}` : null,
  ]
  return bits.filter(Boolean).join('\n')
}
