// Per-section scoring — each canonical section returns
//   { name, score, strengths[], weaknesses[], missing[], recommendations[] }
// The engine uses the parsed section text (or the whole resume when a section
// wasn't detected) and returns diagnostic quality per area.
import { bullets, extractQuantifiedFacts, extractContact, extractSkills, extractCertifications, sentences, tokenize } from './parser.js'
import { ACTION_VERBS_STRONG, ACTION_VERBS_WEAK } from './dictionaries.js'

function clamp(n) { return Math.max(0, Math.min(100, Math.round(n))) }
function rec(title, reason, priority, impact) { return { title, reason, priority, impact } }

function score(strengths, weaknesses, missing) {
  const base = 60 + strengths.length * 8 - weaknesses.length * 5 - missing.length * 6
  return clamp(base)
}

// ---- Summary ----
function analyzeSummary(text) {
  if (!text?.trim()) return { name: 'Summary', score: 30, strengths: [], weaknesses: ['Summary section missing'], missing: ['Add a 2-4 sentence professional summary near the top'], recommendations: [rec('Add a Summary section', 'A punchy summary sets the recruiter narrative and helps ATS parsing.', 'high', 'high')] }
  const words = tokenize(text).length
  const sents = sentences(text).length
  const strengths = [], weaknesses = [], missing = []
  if (words >= 40 && words <= 120) strengths.push('Length is in the recruiter-friendly range (40-120 words)')
  else if (words < 40) weaknesses.push('Summary is too short')
  else weaknesses.push('Summary is too long — aim for 40-120 words')
  if (sents >= 2 && sents <= 5) strengths.push('Sentence count is well-paced')
  else weaknesses.push('Aim for 2-4 sentences')
  if (/\d+/.test(text)) strengths.push('Contains a quantified claim')
  else missing.push('Include a headline metric (years, impact, scale)')
  const recs = []
  if (words > 120) recs.push(rec('Tighten your summary', 'Recruiters spend 6-8 seconds here.', 'medium', 'medium'))
  if (!/\d/.test(text)) recs.push(rec('Add a quantified headline', 'Numbers create instant credibility.', 'medium', 'high'))
  return { name: 'Summary', score: score(strengths, weaknesses, missing), strengths, weaknesses, missing, recommendations: recs }
}

// ---- Experience ----
function analyzeExperienceSection(text) {
  if (!text?.trim()) return { name: 'Experience', score: 25, strengths: [], weaknesses: ['Experience section missing'], missing: ['Add employment history with dated bullet-based accomplishments'], recommendations: [rec('Add an Experience section', 'This is the most weighted section on any resume.', 'high', 'high')] }
  const bs = bullets(text)
  const quantified = extractQuantifiedFacts(text).length
  const strengths = [], weaknesses = [], missing = []
  const dateHits = (text.match(/\b(19|20)\d{2}\b/g) || []).length
  const strongLeads = bs.filter(b => ACTION_VERBS_STRONG.has((b.match(/^[a-zA-Z]+/) || [''])[0].toLowerCase())).length
  if (bs.length >= 8) strengths.push(`${bs.length} bullet points — good density`)
  else weaknesses.push(`Only ${bs.length} bullet points`)
  if (dateHits >= 4) strengths.push('Multiple date markers present')
  else weaknesses.push('Not enough date markers — add employment ranges')
  if (strongLeads / Math.max(1, bs.length) >= 0.6) strengths.push(`${strongLeads}/${bs.length} bullets start with strong verbs`)
  else weaknesses.push('Too few bullets start with strong action verbs')
  if (quantified / Math.max(1, bs.length) >= 0.4) strengths.push(`${quantified}/${bs.length} bullets are quantified`)
  else missing.push('Add metrics to at least half of your bullets')
  return { name: 'Experience', score: score(strengths, weaknesses, missing), strengths, weaknesses, missing, recommendations: [] }
}

// ---- Education ----
function analyzeEducationSection(text) {
  if (!text?.trim()) return { name: 'Education', score: 40, strengths: [], weaknesses: ['Education section missing'], missing: ['Add degree, institution and graduation year'], recommendations: [rec('Add an Education section', 'Most ATS templates expect it.', 'medium', 'medium')] }
  const hasDegree = /(bachelor|master|mba|phd|b\.?tech|m\.?tech|bs|ms|ba|diploma)/i.test(text)
  const hasYear = /(19|20)\d{2}/.test(text)
  const strengths = [], weaknesses = [], missing = []
  if (hasDegree) strengths.push('Degree keyword detected'); else weaknesses.push('No degree keyword detected')
  if (hasYear) strengths.push('Graduation year present'); else missing.push('Add graduation year')
  return { name: 'Education', score: score(strengths, weaknesses, missing), strengths, weaknesses, missing, recommendations: [] }
}

// ---- Skills ----
function analyzeSkillsSection(text) {
  if (!text?.trim()) return { name: 'Skills', score: 30, strengths: [], weaknesses: ['Skills section missing'], missing: ['Add a Skills section grouped by category'], recommendations: [rec('Add a Skills section', 'Improves keyword parsing and skim readability.', 'high', 'high')] }
  const skills = extractSkills(text)
  const strengths = [], weaknesses = [], missing = []
  if (skills.length >= 12) strengths.push(`${skills.length} dictionary skills detected`)
  else if (skills.length >= 6) strengths.push(`${skills.length} skills detected`)
  else weaknesses.push(`Only ${skills.length} skills detected`)
  const cats = new Set(skills.map(s => s.cat))
  if (cats.size >= 3) strengths.push(`Covers ${cats.size} skill categories`)
  else missing.push('Group skills into categories (Languages / Frameworks / Cloud / Tools)')
  return { name: 'Skills', score: score(strengths, weaknesses, missing), strengths, weaknesses, missing, recommendations: [] }
}

// ---- Projects ----
function analyzeProjectsSection(text) {
  if (!text?.trim()) return { name: 'Projects', score: 55, strengths: [], weaknesses: [], missing: ['Optional — a Projects section boosts junior/switching profiles'], recommendations: [] }
  const bs = bullets(text)
  const links = (text.match(/https?:\/\/\S+/g) || []).length
  const strengths = [], weaknesses = [], missing = []
  if (bs.length >= 3) strengths.push(`${bs.length} project bullets`)
  else weaknesses.push('Too few project bullets')
  if (links >= 1) strengths.push('Includes at least one live/demo link')
  else missing.push('Add a live demo or GitHub link to each project')
  return { name: 'Projects', score: score(strengths, weaknesses, missing), strengths, weaknesses, missing, recommendations: [] }
}

// ---- Certifications ----
function analyzeCertificationsSection(text) {
  if (!text?.trim()) return { name: 'Certifications', score: 55, strengths: [], weaknesses: [], missing: ['Optional — add if you hold industry credentials'], recommendations: [] }
  const certs = extractCertifications(text)
  const strengths = [], weaknesses = [], missing = []
  if (certs.length) strengths.push(`Recognized credentials: ${certs.slice(0, 4).join(', ')}`); else weaknesses.push('No recognized credentials detected in this section')
  return { name: 'Certifications', score: score(strengths, weaknesses, missing), strengths, weaknesses, missing, recommendations: [] }
}

// ---- Achievements ----
function analyzeAchievementsSection(text) {
  if (!text?.trim()) return { name: 'Achievements', score: 50, strengths: [], weaknesses: [], missing: ['Optional but powerful — add awards, patents, top-N metrics'], recommendations: [] }
  const bs = bullets(text)
  const quantified = extractQuantifiedFacts(text).length
  const strengths = [], weaknesses = [], missing = []
  if (bs.length >= 2) strengths.push(`${bs.length} achievement bullets`); else weaknesses.push('Too few achievement bullets')
  if (quantified) strengths.push(`${quantified} quantified achievements`); else missing.push('Quantify awards or accomplishments where possible')
  return { name: 'Achievements', score: score(strengths, weaknesses, missing), strengths, weaknesses, missing, recommendations: [] }
}

// ---- Languages ----
function analyzeLanguagesSection(text) {
  if (!text?.trim()) return { name: 'Languages', score: 60, strengths: [], weaknesses: [], missing: ['Optional — add if multilingual'], recommendations: [] }
  return { name: 'Languages', score: 80, strengths: ['Languages section present'], weaknesses: [], missing: [], recommendations: [] }
}

export function analyzeAllSections(sectionsIdx) {
  return {
    summary:        analyzeSummary(sectionsIdx.summary || ''),
    experience:     analyzeExperienceSection(sectionsIdx.experience || ''),
    education:      analyzeEducationSection(sectionsIdx.education || ''),
    skills:         analyzeSkillsSection(sectionsIdx.skills || ''),
    projects:       analyzeProjectsSection(sectionsIdx.projects || ''),
    certifications: analyzeCertificationsSection(sectionsIdx.certifications || ''),
    achievements:   analyzeAchievementsSection(sectionsIdx.achievements || ''),
    languages:      analyzeLanguagesSection(sectionsIdx.languages || ''),
  }
}
