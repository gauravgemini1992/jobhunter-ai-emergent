// Career Intelligence — gap analysis + roadmap + salary + certifications.
// Every LLM call is deterministic-anchored: it receives the ATS engine's
// skill_intelligence + resume context and must ground its output in evidence.
import { aiService } from '@/services/ai/ai.service'
import { repos } from '@/repositories'
import { extractSkills, parseJobDescription, normalize } from '@/services/ats/engine/parser'
import { SKILL_TAXONOMY } from '@/services/ats/engine/dictionaries'
import { systemConfigService } from '@/services/config/system.config.service'
import { ENGINE_VERSION } from '@/services/ats/engine/version'

async function loadResume(userId, resumeId) {
  const r = await repos.resume.findById(resumeId, userId)
  if (!r) { const e = new Error('Resume not found'); e.code = 'RESUME_NOT_FOUND'; throw e }
  return r
}
async function getAtsReport(userId, id) { try { return await repos.ats.findById(id, userId) } catch { return null } }

async function llmJSON(system, user, { timeoutMs = 25000, temperature = 0.3 } = {}) {
  try {
    const p = aiService.provider()
    const started = Date.now()
    const out = await Promise.race([
      p.generateJSON({ messages: [{ role: 'system', content: system }, { role: 'user', content: user }], temperature }),
      new Promise((_, rj) => setTimeout(() => rj(new Error('llm_timeout')), timeoutMs))
    ])
    return { ...out, _ai_ms: Date.now() - started, _ai_provider: p.name }
  } catch (e) { return { _error: e.message } }
}

// -------- Career Gap (deterministic; LLM only classifies transferable) --------
export const careerGapService = {
  // `enrich: false` skips the language-model call that only adds reasons to the learning priorities. Everything else here (matched, missing,
  // critical, transferable, readiness) is worked out from the resume and the job description without an AI call. The interview tools build
  // their context this way, so the pages that show them on every visit never cost an AI request.
  async analyze({ userId, resumeId, targetRole = null, targetJd = null, atsReportId = null, enrich: wantEnrich = true }) {
    const resume = await loadResume(userId, resumeId)
    const resumeSkills = extractSkills(resume.resume_text)
    const jd = targetJd ? parseJobDescription(targetJd) : null
    const ats = atsReportId ? await getAtsReport(userId, atsReportId) : null
    const jdSkills = jd?.dict_skills || (ats?.skill_intelligence ? (ats.skill_intelligence.matched || []).concat(ats.skill_intelligence.missing || []).map(canon => SKILL_TAXONOMY.find(s => s.canon === canon)).filter(Boolean) : [])
    const rSet = new Set(resumeSkills.map(s => s.canon))
    const jSet = new Set(jdSkills.map(s => s.canon))
    const matched = [...jSet].filter(s => rSet.has(s))
    const missing = [...jSet].filter(s => !rSet.has(s))
    const critical = missing.filter(m => {
      const t = jdSkills.find(s => s.canon === m)
      return t && ['language', 'framework', 'cloud', 'database', 'ml'].includes(t.cat)
    })
    const transferable = resumeSkills.filter(s => !jSet.has(s.canon) && ['language', 'framework', 'ml'].includes(s.cat)).map(s => s.canon)
    const emerging   = resumeSkills.filter(s => ['ml', 'cloud'].includes(s.cat)).map(s => s.canon)
    const readiness = jdSkills.length ? Math.round((matched.length / jdSkills.length) * 100) : Math.min(80, resumeSkills.length * 4)
    // LLM enriches the learning priority with reasoning (never invents skill names).
    const enrich = !wantEnrich ? { _error: 'enrichment_skipped' } : await llmJSON(
      'You classify learning priority for the given missing skills. Ground every priority in the provided context. Never invent skills. Return STRICT JSON.',
      `TARGET ROLE: ${targetRole || 'target role'}\nMISSING SKILLS: ${JSON.stringify(missing.slice(0, 20))}\nMATCHED SKILLS: ${JSON.stringify(matched.slice(0, 20))}\nRESUME SUMMARY (first 800): ${resume.resume_text.slice(0, 800)}\n\nReturn JSON: { "priorities": [{ "skill": string (must appear in MISSING SKILLS), "priority": "critical|high|medium|low", "reason": string, "estimated_hours": number, "why_matters_for_role": string }] }`,
      { timeoutMs: 20000, temperature: 0.2 }
    )
    const priorities = Array.isArray(enrich.priorities) ? enrich.priorities.filter(p => missing.includes(p.skill)) : missing.slice(0, 10).map(s => ({ skill: s, priority: critical.includes(s) ? 'critical' : 'high', reason: 'Explicitly required by the target role.', estimated_hours: 40, why_matters_for_role: 'Listed in the job description.' }))
    return {
      engine_version: ENGINE_VERSION,
      target_role: targetRole,
      readiness_pct: readiness,
      matched_skills: matched,
      missing_skills: missing,
      critical_skills: critical,
      transferable_skills: transferable,
      emerging_skills: emerging,
      learning_priority: priorities,
      llm_used: !enrich._error,
    }
  },
}

// -------- Career Roadmap (LLM composes; every step tied to skill/cert names) --------
export const roadmapService = {
  async generate({ userId, resumeId, targetRole, timeline_months = 12, atsReportId = null }) {
    if (!targetRole) { const e = new Error('targetRole required'); e.code = 'TARGET_REQUIRED'; throw e }
    const resume = await loadResume(userId, resumeId)
    const gap = await careerGapService.analyze({ userId, resumeId, targetRole, atsReportId })
    const out = await llmJSON(
      'You build a structured career roadmap. Every step MUST reference a skill or certification name from the provided gap analysis. Never invent unrelated technologies. Return STRICT JSON.',
      `TARGET ROLE: ${targetRole}\nTIMELINE: ${timeline_months} months\nGAP: ${JSON.stringify({ matched: gap.matched_skills, missing: gap.missing_skills, critical: gap.critical_skills, readiness: gap.readiness_pct }).slice(0, 3000)}\nRESUME (first 4000): ${resume.resume_text.slice(0, 4000)}\n\nReturn JSON: { "current_position": string, "target_position": string, "required_skills": [strings], "learning_roadmap": [{ "phase": string, "weeks": number, "skills": [strings], "projects": [strings], "resources": [strings] }], "recommended_certifications": [{ "name": string, "why": string, "difficulty": "easy|medium|hard", "est_hours": number }], "recommended_projects": [{ "title": string, "skills_practiced": [strings], "est_weeks": number }], "estimated_timeline_months": number, "career_readiness_score": number }`,
      { timeoutMs: 30000, temperature: 0.35 }
    )
    return {
      engine_version: ENGINE_VERSION,
      target_role: targetRole,
      based_on_gap: { readiness_pct: gap.readiness_pct, critical_skills: gap.critical_skills.slice(0, 8) },
      ...out,
      llm_used: !out._error,
    }
  },
}

// -------- Salary Intelligence — configuration-driven ONLY, no fabrication --------
// system_config key: `salary_market_dataset` shape:
//   [{ role_pattern: regex_str, country: 'IN', currency: 'INR', level_bands: { junior: [min,max], mid: [min,max], senior: [min,max], lead: [min,max] }, source: 'user_uploaded', updated_at: iso }]
export const salaryService = {
  async estimate({ userId, resumeId, targetRole, level = 'mid', country = 'IN' }) {
    if (!targetRole) { const e = new Error('targetRole required'); e.code = 'TARGET_REQUIRED'; throw e }
    const dataset = await systemConfigService.get('salary_market_dataset', [])
    const rows = Array.isArray(dataset) ? dataset : []
    const match = rows.find(r => { try { return new RegExp(r.role_pattern, 'i').test(targetRole) && (!country || r.country === country) } catch { return false } })
    if (!match) return { engine_version: ENGINE_VERSION, target_role: targetRole, level, country, estimated: false, message: 'No verified market dataset for this role/country yet. Please contribute or wait for admin to add one.', dataset_source: null }
    const [minS, maxS] = (match.level_bands || {})[level] || match.level_bands?.mid || [null, null]
    return {
      engine_version: ENGINE_VERSION,
      target_role: targetRole,
      level, country,
      estimated: true,
      currency: match.currency || 'INR',
      market_range: { min: minS, max: maxS },
      band_source: match.source || 'admin_configured',
      updated_at: match.updated_at || null,
      confidence: match.confidence || 'medium',
      disclaimer: 'Estimated market range only. Not a guarantee. Sourced from configurable market dataset — not from live employer data.',
    }
  },
  async setDataset(dataset, { by = 'admin' } = {}) {
    if (!Array.isArray(dataset)) { const e = new Error('dataset must be array'); e.code = 'INVALID_DATASET'; throw e }
    await systemConfigService.set('salary_market_dataset', dataset, { by, note: 'salary_market_dataset updated' })
    return { ok: true, count: dataset.length }
  },
}

// -------- Certification recommender — dictionary + LLM ranking --------
export const certificationsService = {
  async recommend({ userId, resumeId, targetRole, atsReportId = null }) {
    const gap = await careerGapService.analyze({ userId, resumeId, targetRole, atsReportId })
    const out = await llmJSON(
      'You recommend real, well-known industry certifications. Never invent fictional certifications. Return STRICT JSON.',
      `TARGET ROLE: ${targetRole || 'not specified'}\nMISSING/CRITICAL SKILLS: ${JSON.stringify(gap.critical_skills.concat(gap.missing_skills.slice(0, 10)))}\n\nReturn JSON: { "items": [{ "name": string, "provider": string, "skills_covered": [strings], "priority": "critical|high|medium|low", "difficulty": "easy|medium|hard", "est_hours": number, "why_matters": string, "url_hint": string|null }] }`,
      { timeoutMs: 20000, temperature: 0.25 }
    )
    return { engine_version: ENGINE_VERSION, target_role: targetRole, items: out.items || [], llm_used: !out._error }
  },
}

// -------- Learning path — composition of roadmap + gap --------
export const learningService = {
  async plan({ userId, resumeId, targetRole, hours_per_week = 8, atsReportId = null }) {
    const gap = await careerGapService.analyze({ userId, resumeId, targetRole, atsReportId })
    const out = await llmJSON(
      'You build a prioritised learning plan. Use ONLY the skills provided in the gap analysis. Return STRICT JSON.',
      `TARGET ROLE: ${targetRole || 'target role'}\nGAP: ${JSON.stringify({ missing: gap.missing_skills, critical: gap.critical_skills, priorities: gap.learning_priority }).slice(0, 3000)}\nHOURS/WEEK AVAILABLE: ${hours_per_week}\n\nReturn JSON: { "buckets": [{ "priority": "critical|high|medium|low", "items": [{ "skill": string, "est_hours": number, "est_weeks": number, "resources": [strings], "impact": "high|medium|low" }] }], "total_hours": number, "total_weeks": number, "career_impact": string }`,
      { timeoutMs: 25000, temperature: 0.25 }
    )
    return { engine_version: ENGINE_VERSION, target_role: targetRole, gap_summary: { readiness_pct: gap.readiness_pct, critical: gap.critical_skills.slice(0, 6) }, ...out, llm_used: !out._error }
  },
}
