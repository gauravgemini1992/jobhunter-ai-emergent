// LinkedIn Profile Analyzer — deterministic scoring + LLM prose optimisation.
// Consumes the same ATS engine analyzers (parser, dictionaries) so LinkedIn
// results stay consistent with the resume scoring model.
import { detectSections, extractSkills, extractContact, tokenize, bullets, topKeywords } from '@/services/ats/engine/parser'
import { ACTION_VERBS_STRONG, ACTION_VERBS_WEAK, BUZZWORDS } from '@/services/ats/engine/dictionaries'
import { aiService } from '@/services/ai/ai.service'
import { ENGINE_VERSION } from '@/services/ats/engine/version'

function clamp(n) { return Math.max(0, Math.min(100, Math.round(n))) }
function rec(title, reason, priority, impact, gain) { return { title, reason, priority, impact, estimated_gain: gain } }

function scoreHeadline(text) {
  const t = String(text || '').trim()
  const words = tokenize(t).length
  let s = 30, ev = [], recs = []
  if (words >= 6 && words <= 22) { s += 30; ev.push('Length is in the LinkedIn sweet spot (6-22 words)') } else recs.push(rec('Tighten your headline', 'LinkedIn shows only the first 220 characters; keep it 6-22 words.', 'high', 'high', 8))
  if (/[|·•,]/.test(t)) { s += 10; ev.push('Uses separators for scannable role tags') } else recs.push(rec('Add pipe separators', 'Use | or · between roles/skills to improve scanability.', 'medium', 'medium', 4))
  const skillsInHeadline = extractSkills(t).length
  if (skillsInHeadline >= 2) { s += 15; ev.push(`${skillsInHeadline} skills detected in headline`) } else recs.push(rec('Add 2-3 target keywords to headline', 'Recruiters search by keyword; the headline is highest-weighted in LinkedIn search.', 'high', 'high', 10))
  const buzz = [...BUZZWORDS].filter(b => t.toLowerCase().includes(b))
  if (buzz.length) { s -= Math.min(20, buzz.length * 4); recs.push(rec('Remove cliché words from headline', `Buzzwords “${buzz.slice(0, 3).join(', ')}” dilute SEO impact.`, 'medium', 'medium', 5)) }
  else ev.push('No cliché buzzwords detected')
  return { score: clamp(s), evidence: ev, recommendations: recs, signals: { words, buzz_count: buzz.length, skills_in_headline: skillsInHeadline } }
}

function scoreAbout(text) {
  const t = String(text || '').trim()
  const words = tokenize(t).length
  const bs = bullets(t)
  const quant = (t.match(/\d[\d,\.]*\s*(?:%|k|m|bn?|million|billion|users?|customers?|hours?|\$)+/gi) || []).length
  const strongLeads = bs.filter(b => ACTION_VERBS_STRONG.has((b.match(/^[a-zA-Z]+/) || [''])[0].toLowerCase())).length
  let s = 30, ev = [], recs = []
  if (words >= 120 && words <= 320) { s += 30; ev.push('Length is in the LinkedIn sweet spot (120-320 words)') } else if (words < 80) recs.push(rec('Expand your About section', 'Recruiters read the About block; aim for 120-320 words.', 'high', 'high', 8))
  if (bs.length >= 3) { s += 10; ev.push(`${bs.length} bullets in About improve skim readability`) } else recs.push(rec('Break your About into bullet points', 'Walls of text lose recruiter attention within 3 seconds.', 'medium', 'high', 6))
  if (quant) { s += 10; ev.push(`${quant} quantified claims`) } else recs.push(rec('Add quantified achievements', 'Numbers make you memorable and searchable.', 'high', 'high', 10))
  if (strongLeads / Math.max(1, bs.length) > 0.5) { s += 10; ev.push('Bullets lead with strong action verbs') }
  if (t.toLowerCase().includes('open to') || t.toLowerCase().includes('reach out')) { s += 5; ev.push('Explicit call-to-action detected') } else recs.push(rec('Add an explicit call-to-action', 'End with “Open to X” or “Reach out about Y”.', 'medium', 'medium', 4))
  return { score: clamp(s), evidence: ev, recommendations: recs, signals: { words, bullets: bs.length, quantified: quant, strong_leads: strongLeads } }
}

function scoreExperience(text) {
  const t = String(text || '').trim()
  const bs = bullets(t)
  const strong = bs.filter(b => ACTION_VERBS_STRONG.has((b.match(/^[a-zA-Z]+/) || [''])[0].toLowerCase())).length
  const quant = (t.match(/\d[\d,\.]*\s*(?:%|k|m|bn?|users?|orders?|hours?|\$)+/gi) || []).length
  const s = clamp(30 + (bs.length >= 8 ? 25 : bs.length * 3) + (strong >= 6 ? 25 : strong * 3) + (quant >= 4 ? 20 : quant * 4))
  return { score: s, evidence: [`${bs.length} bullets, ${strong} strong verbs, ${quant} quantified`], recommendations: [], signals: { bullets: bs.length, strong_verbs: strong, quantified: quant } }
}

export const linkedinService = {
  async analyze({ userId, url = null, profileText, targetTitle = null, targetJd = null }) {
    const text = String(profileText || '').trim()
    if (!text) { const e = new Error('profileText required'); e.code = 'PROFILE_REQUIRED'; throw e }
    const sections = detectSections(text)
    const headline = sections['summary'] || text.split('\n').slice(0, 2).join(' ').slice(0, 200)
    const about = sections['summary'] || sections['about'] || ''
    const experience = sections['experience'] || ''
    const contact = extractContact(text)
    const skills = extractSkills(text)
    const jdKeys = targetJd ? topKeywords(targetJd, { limit: 20 }).map(k => k.term) : []
    const kwCoverage = jdKeys.length ? jdKeys.filter(k => text.toLowerCase().includes(k)).length / jdKeys.length : null

    const H = scoreHeadline(headline)
    const A = scoreAbout(about)
    const E = scoreExperience(experience)
    const seo = clamp((H.score * 0.4) + (skills.length >= 12 ? 35 : skills.length * 3) + (kwCoverage != null ? kwCoverage * 25 : 15))
    const recruiter = clamp((H.score * 0.35) + (A.score * 0.35) + (E.score * 0.30))
    const atsCompatibility = clamp(50 + (contact.email ? 15 : 0) + (skills.length >= 8 ? 20 : skills.length * 2) + (about ? 15 : 0))
    const linkedinScore = clamp((H.score * 0.30) + (A.score * 0.30) + (E.score * 0.25) + (seo * 0.15))

    // LLM: optimized headline + about only. Never invents facts.
    let prose = { optimized_headline: null, optimized_about: null, _llm: false }
    try {
      const p = aiService.provider()
      const started = Date.now()
      const out = await Promise.race([
        p.generateJSON({ messages: [
          { role: 'system', content: 'You optimise LinkedIn profiles. Never invent employers, roles or facts. Return STRICT JSON.' },
          { role: 'user', content: `TARGET ROLE: ${targetTitle || 'not specified'}
PROFILE (first 4000 chars):
${text.slice(0, 4000)}
${targetJd ? `TARGET JD (first 1500):\n${targetJd.slice(0, 1500)}` : ''}

Return JSON: { "optimized_headline": string (max 220 chars), "optimized_about": string (120-320 words with 3-4 bullets and a CTA), "recommended_skills": [strings 5-10], "networking_suggestions": [strings 3-5] }` }
        ], temperature: 0.4 }),
        new Promise((_, rj) => setTimeout(() => rj(new Error('linkedin_llm_timeout')), 20000))
      ])
      prose = { ...out, _llm: true, _llm_ms: Date.now() - started, _llm_provider: p.name }
    } catch (e) { prose._llm_error = e.message }

    const priorityFixes = [...H.recommendations, ...A.recommendations, ...E.recommendations].sort((a, b) => ({ high: 3, medium: 2, low: 1 }[b.priority] || 0) - ({ high: 3, medium: 2, low: 1 }[a.priority] || 0))

    return {
      engine_version: ENGINE_VERSION,
      analyzed_at: new Date().toISOString(),
      url: url || null,
      scores: { linkedin: linkedinScore, recruiter: recruiter, ats_compatibility: atsCompatibility, seo: seo, headline: H.score, about: A.score, experience: E.score },
      sections: { headline: { score: H.score, evidence: H.evidence, signals: H.signals }, about: { score: A.score, evidence: A.evidence, signals: A.signals }, experience: { score: E.score, evidence: E.evidence } },
      keyword_coverage: kwCoverage != null ? Math.round(kwCoverage * 100) : null,
      skills_detected: skills.map(s => s.canon),
      contact,
      priority_fixes: priorityFixes,
      recommended_skills: prose.recommended_skills || [],
      networking_suggestions: prose.networking_suggestions || [],
      optimized_headline: prose.optimized_headline || null,
      optimized_about: prose.optimized_about || null,
      llm_used: prose._llm,
    }
  },
}
