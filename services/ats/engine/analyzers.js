// The 14 deterministic analyzers. Each is a pure function returning:
//   { code, name, value, weight, evidence[], signals, confidence, recommendations[] }
//
// All numeric scores are integers 0-100. `value` is the score.
// `weight` (0..1) is the analyzer's contribution to the overall ATS score.
// `confidence` (0..1) tells the aggregator how much to trust this analyzer.
import { ACTION_VERBS_STRONG, ACTION_VERBS_WEAK, BUZZWORDS, WEAK_PHRASES, SECTION_PATTERNS, SENIORITY_LEVELS, INDUSTRY_SIGNALS } from './dictionaries.js'
import { bullets, sentences, contentTokens, tokenize, extractContact, extractEmploymentDates, extractSkills, extractCertifications, extractQuantifiedFacts, detectSections, normalize, splitHintLines } from './parser.js'

function clamp(n, lo = 0, hi = 100) { return Math.max(lo, Math.min(hi, Math.round(n))) }
function pct(part, whole) { return whole > 0 ? (part / whole) * 100 : 0 }
function rec(title, reason, impact, priority, difficulty, estimated_gain, extra = {}) {
  return { title, reason, impact, priority, difficulty, estimated_gain, ...extra }
}

// ---------- 1. KEYWORD ANALYZER ----------
export function analyzeKeywords({ resumeText, jd }) {
  const resumeLower = normalize(resumeText).toLowerCase()
  const resumeTokens = new Set(contentTokens(resumeText))
  const jdSalient = jd?.top_keywords || []
  const jdSkills = (jd?.dict_skills || []).map(s => s.canon)

  // Two-phase match: (1) skill dictionary tokens (canonical), (2) top keywords tokens.
  const matched = new Set()
  const missing = new Set()
  for (const kw of jdSalient) {
    if (resumeTokens.has(kw.term)) matched.add(kw.term)
    else missing.add(kw.term)
  }
  // Boost for JD skills present.
  const skillMatched = jdSkills.filter(s => resumeLower.includes(s.toLowerCase()))
  const skillMissing = jdSkills.filter(s => !resumeLower.includes(s.toLowerCase()))

  const coveragePct = jdSalient.length ? pct(matched.size, jdSalient.length) : 0
  const skillCoveragePct = jdSkills.length ? pct(skillMatched.length, jdSkills.length) : 0

  // Overused keywords: any term repeated too often (density > 3%).
  const totalWords = tokenize(resumeText).length || 1
  const counts = new Map()
  for (const t of contentTokens(resumeText)) counts.set(t, (counts.get(t) || 0) + 1)
  const overused = [...counts.entries()].filter(([w, c]) => c > 6 && (c / totalWords) > 0.025).map(([w, c]) => ({ term: w, count: c, density_pct: Number((c / totalWords * 100).toFixed(2)) })).slice(0, 8)

  // Keyword placement heuristic: are matched keywords near the top (first 25% of doc)?
  const bodyLen = resumeText.length || 1
  const topBody = resumeText.slice(0, Math.floor(bodyLen * 0.25)).toLowerCase()
  const placementHits = [...matched].filter(t => topBody.includes(t)).length
  const placementPct = matched.size ? pct(placementHits, matched.size) : 0

  const hasJd = !!(jd && (jdSalient.length || jdSkills.length))
  const value = hasJd ? clamp(coveragePct * 0.55 + skillCoveragePct * 0.45) : 60 // neutral when JD absent
  const confidence = hasJd ? 0.95 : 0.35

  const recommendations = []
  const missingArr = Array.from(missing).slice(0, 12)
  if (hasJd && coveragePct < 60) recommendations.push(rec('Add high-value job description keywords', `Only ${Math.round(coveragePct)}% of the target JD's salient keywords appear on your resume.`, 'high', 'high', 'easy', Math.round((60 - coveragePct) * 0.25), { fix: `Weave these into your summary/skills/experience sections: ${missingArr.slice(0, 6).join(', ')}`, section: 'skills|experience' }))
  if (hasJd && skillMissing.length) recommendations.push(rec('Cover missing technical skills', `The JD calls out ${skillMissing.slice(0, 5).join(', ')} which are not present on your resume.`, 'high', 'high', 'medium', Math.min(20, skillMissing.length * 3), { fix: 'Add these to your skills section OR describe project experience with them under Experience.', section: 'skills' }))
  if (overused.length) recommendations.push(rec('Reduce keyword stuffing', 'Repeating the same term hurts ATS parsing and reads as filler to recruiters.', 'medium', 'medium', 'easy', 5, { fix: `Vary your language for: ${overused.map(o => o.term).join(', ')}` }))
  if (hasJd && placementPct < 50 && matched.size) recommendations.push(rec('Move key terms to the top of the resume', 'Recruiters and parsers weight the first 25% of the resume most heavily.', 'medium', 'medium', 'easy', 6, { fix: 'Introduce the top-3 matched keywords in your Summary section.' }))

  return {
    code: 'keyword_match', name: 'Keyword Match', value, weight: 0.16, confidence,
    signals: { coverage_pct: Math.round(coveragePct), skill_coverage_pct: Math.round(skillCoveragePct), placement_pct: Math.round(placementPct), matched_count: matched.size, missing_count: missing.size, jd_provided: hasJd },
    evidence: hasJd ? [`Matched ${matched.size} of ${jdSalient.length} JD salient terms (${Math.round(coveragePct)}%)`, `Skill coverage: ${skillMatched.length}/${jdSkills.length} (${Math.round(skillCoveragePct)}%)`, `Top-25% placement rate: ${Math.round(placementPct)}%`] : ['No job description provided — keyword score is neutral; add a JD for full analysis.'],
    recommendations,
    detail: { matched: Array.from(matched).slice(0, 40), missing: missingArr, skill_matched: skillMatched, skill_missing: skillMissing.slice(0, 20), overused, placement_pct: Math.round(placementPct) },
  }
}

// ---------- 2. SKILL ANALYZER ----------
// Evidence-tiered skill gap classification (Phase 5). For every JD skill,
// classify it into one of:
//   - matched_strong   : present on the resume, mentioned 2+ times (real evidence)
//   - matched_weak     : present, but mentioned only once (thin evidence)
//   - transferable      : NOT named on the resume, but the candidate has other
//                          skills in the same category (e.g. missing "Vue" but
//                          has "React") -- a deterministic, same-category proxy
//                          for "other-experience-evidence." This is NOT the
//                          same as an AI-verified transferability judgment or
//                          a "would this be fabrication" call -- that requires
//                          generating and vetting actual resume content, which
//                          is Resume Intelligence's job (Phase 6), not ATS
//                          scoring's job. ATS's contribution is surfacing the
//                          tier so Phase 6 has real gap data to build on.
//   - genuinely_missing: not present, and no related-category evidence either.
// Required-vs-preferred (from jd.dict_skills[].tier, Phase 5) makes "critical"
// mean "the JD explicitly requires this," not just "high-value category."
export function analyzeSkills({ resumeText, jd }) {
  const resumeSkills = extractSkills(resumeText)
  const jdSkills = jd?.dict_skills || []
  const rMap = new Map(resumeSkills.map(s => [s.canon, s]))
  const jSet = new Set(jdSkills.map(s => s.canon))
  const resumeCatSet = new Set(resumeSkills.map(s => s.cat))

  const matchedStrong = []
  const matchedWeak = []
  const transferable = [] // strings, for UI backward-compat
  const transferableEvidence = [] // richer {skill, related_skills}, additive
  const genuinelyMissing = []

  for (const jSkill of jdSkills) {
    const have = rMap.get(jSkill.canon)
    if (have) {
      if (have.count >= 2) matchedStrong.push(jSkill.canon)
      else matchedWeak.push(jSkill.canon)
    } else if (resumeCatSet.has(jSkill.cat)) {
      transferable.push(jSkill.canon)
      transferableEvidence.push({ skill: jSkill.canon, related_skills: resumeSkills.filter(s => s.cat === jSkill.cat).map(s => s.canon).slice(0, 3) })
    } else {
      genuinelyMissing.push(jSkill.canon)
    }
  }

  const matched = [...matchedStrong, ...matchedWeak]
  const missing = [...transferable, ...genuinelyMissing] // backward-compat: "missing" = anything not directly matched
  const requiredMissing = jdSkills.filter(s => s.tier === 'required' && !rMap.has(s.canon)).map(s => s.canon)
  const critical = requiredMissing.length
    ? requiredMissing.slice(0, 8)
    : genuinelyMissing.filter(m => ['language', 'framework', 'cloud', 'database', 'ml'].includes(jdSkills.find(s => s.canon === m)?.cat)).slice(0, 8)
  const emerging = resumeSkills.filter(s => ['ml', 'cloud'].includes(s.cat) && !jSet.has(s.canon)).map(s => s.canon).slice(0, 6)

  const hasJd = !!(jd && jdSkills.length)
  // Weighted evidence score: full credit for strong matches, partial credit
  // for weak/transferable evidence, none for genuinely missing.
  const weightedScore = hasJd
    ? pct(matchedStrong.length * 1.0 + matchedWeak.length * 0.75 + transferable.length * 0.35, jdSkills.length)
    : (resumeSkills.length ? 60 : 30)
  const value = clamp(weightedScore)
  const confidence = hasJd ? 0.95 : 0.5

  const recommendations = []
  if (requiredMissing.length) recommendations.push(rec('Close required skill gaps', `The JD explicitly requires ${requiredMissing.slice(0, 4).join(', ')}, which your resume doesn't show.`, 'high', 'high', 'hard', Math.min(15, requiredMissing.length * 3), { fix: 'Add a project/course covering these, or explicitly describe relevant experience under Experience.', section: 'skills|experience' }))
  else if (critical.length) recommendations.push(rec('Close critical skill gaps', `The target role likely needs ${critical.slice(0, 4).join(', ')} which is missing from your resume.`, 'high', 'high', 'hard', Math.min(15, critical.length * 3), { fix: 'Either add a project/course covering these, or explicitly list what you’ve done with them under Experience.', section: 'skills|experience' }))
  if (transferableEvidence.length) recommendations.push(rec('Make transferable-skill evidence explicit', `You have related experience (e.g. ${transferableEvidence[0].related_skills[0] || 'a related skill'}) but the JD names ${transferableEvidence.slice(0, 3).map(t => t.skill).join(', ')} specifically, which isn't stated directly.`, 'medium', 'high', 'medium', Math.min(10, transferableEvidence.length * 2), { fix: 'If genuinely transferable, say so explicitly (e.g. "Vue — transferable from 3 years of React"). Never claim direct experience you don’t have.', section: 'skills' }))
  if (matchedWeak.length) recommendations.push(rec('Reinforce lightly-mentioned skills with proof', `${matchedWeak.length} matched skill(s) appear only once on your resume: ${matchedWeak.slice(0, 4).join(', ')}.`, 'medium', 'high', 'medium', 8, { fix: `Add a quantified bullet under Experience for each of: ${matchedWeak.slice(0, 4).join(', ')}` }))
  if (resumeSkills.length < 8) recommendations.push(rec('Expand your skills section', `We detected only ${resumeSkills.length} recognized skills.`, 'medium', 'medium', 'easy', 6, { fix: 'Group your skills into categories (Languages / Frameworks / Cloud / Tools) and list at least 3-5 in each.', section: 'skills' }))

  return {
    code: 'skill_match', name: 'Skill Match', value, weight: 0.15, confidence,
    signals: { resume_skill_count: resumeSkills.length, jd_skill_count: jdSkills.length, matched_strong_count: matchedStrong.length, matched_weak_count: matchedWeak.length, transferable_count: transferable.length, genuinely_missing_count: genuinelyMissing.length, required_missing_count: requiredMissing.length, match_pct: Math.round(weightedScore) },
    evidence: hasJd ? [
      `Strong evidence for ${matchedStrong.length}/${jdSkills.length} JD skills (mentioned multiple times)`,
      matchedWeak.length ? `${matchedWeak.length} skill(s) mentioned only once: ${matchedWeak.slice(0, 5).join(', ')}` : 'No weakly-evidenced matches',
      transferable.length ? `${transferable.length} skill(s) not named directly but supported by related experience: ${transferable.slice(0, 3).join(', ')}` : 'No related-skill (transferable) matches found',
      requiredMissing.length ? `Required and missing: ${requiredMissing.join(', ')}` : (genuinelyMissing.length ? `Genuinely missing: ${genuinelyMissing.slice(0, 5).join(', ')}` : 'No missing skills detected'),
    ] : [`Detected ${resumeSkills.length} technical skills on the resume.`],
    recommendations,
    detail: {
      matched, matched_strong: matchedStrong, matched_weak: matchedWeak,
      transferable, transferable_evidence: transferableEvidence,
      genuinely_missing: genuinelyMissing, missing: missing.slice(0, 30),
      critical_missing: critical, required_missing: requiredMissing,
      emerging, recommended: [...requiredMissing, ...genuinelyMissing].slice(0, 8),
      resume_skills_full: resumeSkills, match_pct: Math.round(weightedScore),
      // Resume Intelligence / Job-Specific Optimization phase, STEP B: every
      // JD skill's required/preferred/unspecified tier (parser.js already
      // computes this per skill but nothing downstream consumed it before —
      // gap-tiers.js looks skills up here by canon so it can label each gap
      // with its real JD importance instead of treating every keyword the
      // same way). Additive only; no existing field above changed shape.
      skill_importance: Object.fromEntries(jdSkills.map(s => [s.canon, s.tier || 'unspecified'])),
    },
  }
}

// ---------- 2b. RESPONSIBILITIES ANALYZER (Phase 5, new) ----------
// Compares the JD's stated responsibilities/duties against resume bullets via
// deterministic token overlap. Distinct from keyword/skill matching: this
// checks whether the candidate's actual accomplishment bullets demonstrate
// doing the things the role asks for, not just naming the right nouns.
export function analyzeResponsibilities({ resumeText, jd }) {
  const respLines = jd?.responsibilities_hint ? splitHintLines(jd.responsibilities_hint) : []
  if (!respLines.length) {
    return {
      code: 'responsibilities_match', name: 'Responsibilities Match', value: 60, weight: 0.06, confidence: 0.3,
      signals: { jd_provided: !!jd, responsibilities_found: 0 },
      evidence: [jd ? 'No explicit "Responsibilities" section detected in the JD — score is neutral.' : 'No job description provided — responsibilities score is neutral.'],
      recommendations: [], detail: {},
    }
  }
  const resumeBulletTokens = bullets(resumeText).map(b => new Set(contentTokens(b)))
  const covered = []
  const uncovered = []
  for (const line of respLines) {
    const lineTokens = new Set(contentTokens(line).filter(t => t.length > 2))
    if (!lineTokens.size) continue
    let bestOverlap = 0
    for (const bTokens of resumeBulletTokens) {
      const shared = [...lineTokens].filter(t => bTokens.has(t)).length
      const overlapPct = shared / lineTokens.size
      if (overlapPct > bestOverlap) bestOverlap = overlapPct
    }
    if (bestOverlap >= 0.35) covered.push({ responsibility: line, overlap_pct: Math.round(bestOverlap * 100) })
    else uncovered.push(line)
  }
  const total = covered.length + uncovered.length
  const coveragePct = total ? pct(covered.length, total) : 60
  const value = clamp(coveragePct)

  const recommendations = []
  if (uncovered.length) recommendations.push(rec('Show evidence for uncovered responsibilities', `${uncovered.length} of ${total} JD responsibilities have no clearly matching resume bullet.`, 'high', 'high', 'medium', Math.min(15, uncovered.length * 3), { fix: `Add or reword a bullet that demonstrates: ${uncovered.slice(0, 3).join(' | ')}`, section: 'experience' }))

  return {
    code: 'responsibilities_match', name: 'Responsibilities Match', value, weight: 0.06, confidence: 0.75,
    signals: { jd_provided: true, responsibilities_found: total, covered_count: covered.length, uncovered_count: uncovered.length, coverage_pct: Math.round(coveragePct) },
    evidence: [`${covered.length}/${total} JD responsibilities have matching resume evidence (${Math.round(coveragePct)}%)`, uncovered.length ? `Uncovered: ${uncovered.slice(0, 3).join(' | ')}` : 'All stated responsibilities have some resume evidence'],
    recommendations,
    detail: { covered, uncovered: uncovered.slice(0, 15) },
  }
}

// ---------- 2c. SENIORITY ALIGNMENT ANALYZER (Phase 5, new) ----------
// Promotes seniority from a buried sub-signal inside Experience (Phase 2
// audit finding) into its own explainable, evidence-backed dimension:
// compares the candidate's highest attained title-level (or a years-based
// estimate when no title keywords are found) against the seniority level the
// JD itself appears to be written for.
export function highestSeniorityLevel(text) {
  let best = null
  for (const lvl of SENIORITY_LEVELS) {
    for (const kw of lvl.keywords) {
      const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const re = new RegExp(`\\b${escaped}\\b`, 'i')
      if (re.test(text)) { if (best === null || lvl.level > best) best = lvl.level; break }
    }
  }
  return best
}
function yearsToLevelEstimate(years) {
  if (!years || years <= 0) return 1
  if (years < 2) return 1
  if (years < 5) return 2
  if (years < 8) return 3
  if (years < 12) return 4
  return 5
}
export function levelLabel(level) { return SENIORITY_LEVELS.find(l => l.level === level)?.label || 'Unknown' }

// Exported (Phase 7) so non-ATS callers (e.g. services/interview/role-profile.js)
// can classify freeform text against the same generic industry vocabularies
// analyzeIndustryRelevance uses, without duplicating the hit-counting logic.
// Behavior-preserving extraction: analyzeIndustryRelevance below now calls
// this instead of inlining the same computation.
export function classifyIndustry(text) {
  const t = normalize(text || '').toLowerCase()
  if (!t) return null
  const industryHits = INDUSTRY_SIGNALS.map(ind => ({ industry: ind.industry, hits: ind.terms.filter(term => t.includes(term)).length, terms: ind.terms }))
    .sort((a, b) => b.hits - a.hits)
  const best = industryHits[0]
  if (!best || best.hits === 0) return null
  return { industry: best.industry, hits: best.hits, matched_terms: best.terms.filter(term => t.includes(term)), candidates: industryHits.slice(0, 3).map(({ industry, hits }) => ({ industry, hits })) }
}

export function analyzeSeniorityAlignment({ resumeText, jd, sectionsIdx }) {
  const lower = resumeText.toLowerCase()
  const dates = extractEmploymentDates(sectionsIdx?.experience || resumeText)
  const yearsTotal = Number((dates.reduce((s, r) => s + r.months, 0) / 12).toFixed(1))

  const keywordLevel = highestSeniorityLevel(lower)
  const candidateLevel = keywordLevel || yearsToLevelEstimate(yearsTotal)
  const candidateSource = keywordLevel ? 'title/keyword evidence on the resume' : `an estimate from ~${yearsTotal} years of experience (no explicit seniority title found)`

  const jdText = (jd?.normalized || '').toLowerCase()
  const jdLevel = jdText ? highestSeniorityLevel(jdText) : null

  if (!jd || !jdLevel) {
    return {
      code: 'seniority_alignment', name: 'Seniority Alignment', value: 60, weight: 0.05, confidence: 0.3,
      signals: { jd_provided: !!jd, candidate_level: candidateLevel, candidate_level_label: levelLabel(candidateLevel), jd_level: null },
      evidence: [jd ? 'No clear seniority level detected in the JD text — score is neutral.' : 'No job description provided — seniority score is neutral.', `Candidate's own inferred level: ${levelLabel(candidateLevel)} (from ${candidateSource}).`],
      recommendations: [], detail: {},
    }
  }

  const diff = Math.abs(candidateLevel - jdLevel)
  const value = clamp(100 - diff * 25)
  const recommendations = []
  if (diff >= 2 && candidateLevel < jdLevel) recommendations.push(rec('Bridge the seniority gap', `The JD reads as ${levelLabel(jdLevel)}-level, but your resume reads as ${levelLabel(candidateLevel)}-level.`, 'high', 'high', 'hard', 10, { fix: 'Emphasize scope, ownership, and leadership signals your experience actually demonstrates, rather than inflating your title.', section: 'experience|summary' }))
  else if (diff >= 2 && candidateLevel > jdLevel) recommendations.push(rec('Address overqualification framing', `The JD reads as ${levelLabel(jdLevel)}-level, but your resume reads as ${levelLabel(candidateLevel)}-level. Recruiters may worry about retention or expect a mismatch in expectations.`, 'medium', 'medium', 'medium', 6, { fix: 'If genuinely interested at this level, say so explicitly in your Summary (e.g. reason for seeking this scope).', section: 'summary' }))

  return {
    code: 'seniority_alignment', name: 'Seniority Alignment', value, weight: 0.05, confidence: 0.7,
    signals: { jd_provided: true, candidate_level: candidateLevel, candidate_level_label: levelLabel(candidateLevel), jd_level: jdLevel, jd_level_label: levelLabel(jdLevel), level_diff: diff },
    evidence: [`Candidate level: ${levelLabel(candidateLevel)} (from ${candidateSource})`, `JD appears written for: ${levelLabel(jdLevel)}-level`, diff === 0 ? 'Levels align exactly' : `${diff} level(s) apart`],
    recommendations,
    detail: { candidate_level: candidateLevel, jd_level: jdLevel, level_diff: diff, years_total: yearsTotal },
  }
}

// ---------- 3. EXPERIENCE ANALYZER ----------
export function analyzeExperience({ resumeText, jd, sectionsIdx }) {
  const dates = extractEmploymentDates(sectionsIdx?.experience || resumeText)
  const months = dates.reduce((s, r) => s + r.months, 0)
  const yearsTotal = Number((months / 12).toFixed(1))
  const jobsCount = dates.length
  const avgTenureYears = jobsCount ? Number((yearsTotal / jobsCount).toFixed(1)) : 0
  const shortStints = dates.filter(r => r.months < 12).length
  const stability = jobsCount ? clamp(100 - (shortStints / jobsCount) * 60) : 50
  // Career progression: keyword "senior/lead/manager/head/director/vp" appearing after "junior/intern"
  const lower = resumeText.toLowerCase()
  const seniorCount = (lower.match(/\b(senior|lead|principal|staff|manager|director|head of|vp|chief)\b/g) || []).length
  const juniorCount = (lower.match(/\b(intern|junior|graduate|trainee|associate)\b/g) || []).length
  const progression = seniorCount > juniorCount ? clamp(70 + Math.min(20, seniorCount * 5)) : (seniorCount > 0 ? 65 : (juniorCount > 0 ? 45 : 55))

  // Leadership signals — verbs.
  const leadershipVerbs = ['led','managed','mentored','coached','directed','headed','owned','spearheaded','supervised','oversaw']
  const leadershipHits = leadershipVerbs.reduce((s, v) => s + (lower.match(new RegExp(`\\b${v}\\b`, 'g'))?.length || 0), 0)
  const leadership = clamp(Math.min(100, leadershipHits * 10 + (seniorCount ? 20 : 0)))

  const jdYears = jd?.years_required || null
  let roleAlignment = 60
  if (jdYears && yearsTotal) {
    if (yearsTotal >= jdYears) roleAlignment = 90 + Math.min(10, (yearsTotal - jdYears))
    else roleAlignment = clamp(50 + (yearsTotal / jdYears) * 40)
  }

  const value = clamp((stability * 0.25) + (progression * 0.30) + (leadership * 0.15) + (roleAlignment * 0.30))
  const confidence = jobsCount ? 0.9 : 0.4

  const recommendations = []
  if (shortStints >= 2 && jobsCount >= 3) recommendations.push(rec('Address short tenures proactively', `You have ${shortStints} role(s) under 12 months. Recruiters flag this.`, 'medium', 'medium', 'medium', 5, { fix: 'Add a short context line under each short stint (contract, acquisition, restructure) or emphasize deliverables to offset stint length.' }))
  if (leadership < 40 && yearsTotal >= 4) recommendations.push(rec('Highlight leadership scope', 'With 4+ years of experience, recruiters expect visible leadership signals.', 'medium', 'high', 'medium', 6, { fix: 'Add bullets that describe team size, mentorship, or cross-functional influence.' }))
  if (jdYears && yearsTotal < jdYears) recommendations.push(rec('Bridge the years-of-experience gap', `The JD asks for ${jdYears}+ years; you have ~${yearsTotal}.`, 'high', 'high', 'hard', 8, { fix: 'Emphasize adjacent experience, side projects, or high-impact deliverables that offset raw years.' }))

  return {
    code: 'experience_match', name: 'Experience Analysis', value, weight: 0.14, confidence,
    signals: { years_total: yearsTotal, jobs_count: jobsCount, avg_tenure_years: avgTenureYears, short_stints: shortStints, senior_signals: seniorCount, junior_signals: juniorCount, leadership_hits: leadershipHits, jd_years_required: jdYears, role_alignment_pct: Math.round(roleAlignment) },
    evidence: [`Total experience: ~${yearsTotal} years across ${jobsCount} roles`, `Avg tenure: ${avgTenureYears} years`, `${leadershipHits} leadership signals detected`, jdYears ? `JD asks for ${jdYears}+ years — alignment ${Math.round(roleAlignment)}%` : null].filter(Boolean),
    recommendations,
    detail: { years_total: yearsTotal, jobs_count: jobsCount, ranges: dates, progression, leadership, stability, role_alignment: Math.round(roleAlignment) },
  }
}

// ---------- 4. EDUCATION ANALYZER ----------
export function analyzeEducation({ resumeText, sectionsIdx }) {
  const eduText = sectionsIdx?.education || ''
  const lower = (eduText || resumeText).toLowerCase()
  const hasDegree = /\b(bachelor|bachelors|ba|bs|b\.?e|b\.?tech|master|masters|mba|ms|m\.?tech|phd|doctorate|associate|diploma)\b/.test(lower)
  const hasTop = /\b(iit|iim|nit|bits|mit|stanford|harvard|yale|princeton|oxford|cambridge|uc berkeley|ucb|carnegie|caltech|imperial|iiit)\b/.test(lower)
  const hasGpa = /\bgpa\s*[:\-]?\s*\d/.test(lower) || /\bcgpa\s*[:\-]?\s*\d/.test(lower)
  const years = (lower.match(/\b(19|20)\d{2}\b/g) || []).length
  const certs = extractCertifications(resumeText)

  let value = 40
  if (hasDegree) value += 30
  if (hasTop) value += 10
  if (hasGpa) value += 5
  if (certs.length) value += Math.min(15, certs.length * 4)
  value = clamp(value)

  const recommendations = []
  if (!hasDegree) recommendations.push(rec('Add education details', 'Your resume is missing standard education info most ATS parsers look for.', 'medium', 'medium', 'easy', 6, { fix: 'Add degree, institution, and graduation year.', section: 'education' }))
  if (!certs.length) recommendations.push(rec('Consider industry certifications', 'Certifications boost keyword coverage and recruiter confidence.', 'low', 'medium', 'medium', 4, { fix: 'AWS/Azure/GCP, PMP, Scrum, or role-specific credentials work well.', section: 'certifications' }))

  return {
    code: 'education_match', name: 'Education & Credentials', value, weight: 0.06, confidence: 0.8,
    signals: { has_degree: hasDegree, has_top_school: hasTop, has_gpa: hasGpa, year_mentions: years, certification_count: certs.length },
    evidence: [hasDegree ? 'Degree detected' : 'No degree keyword detected', hasTop ? 'Top-tier institution mentioned' : null, certs.length ? `Certifications detected: ${certs.slice(0, 4).join(', ')}` : 'No certifications detected'].filter(Boolean),
    recommendations,
    detail: { certifications: certs, has_degree: hasDegree, has_top_school: hasTop, has_gpa: hasGpa },
  }
}

// ---------- 5. FORMATTING ANALYZER ----------
export function analyzeFormatting({ resumeText }) {
  const lines = resumeText.split('\n')
  const nonEmpty = lines.filter(l => l.trim())
  const bulletsCount = bullets(resumeText).length
  const wordCount = tokenize(resumeText).length
  const contact = extractContact(resumeText)
  const sectionsDetected = new Set(Object.keys(detectSections(resumeText)).filter(k => k !== 'header'))
  const oddChars = (resumeText.match(/[\uFFFD\u25AA-\u25B4\u2610-\u2611]/g) || []).length
  const longLines = nonEmpty.filter(l => l.length > 180).length
  const tabs = (resumeText.match(/\t/g) || []).length
  const inconsistentBullets = /[\u2022]/.test(resumeText) && /^[-*]/m.test(resumeText)
  const inconsistentDates = /(\d{4})-(\d{4})/.test(resumeText) && /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i.test(resumeText)

  let value = 60
  if (contact.email) value += 5
  if (contact.phone) value += 5
  if (contact.linkedin) value += 4
  if (sectionsDetected.size >= 4) value += 8
  if (bulletsCount >= 10) value += 6
  if (wordCount >= 300 && wordCount <= 900) value += 6
  else if (wordCount > 1200) value -= 8
  else if (wordCount < 200) value -= 10
  if (oddChars > 0) value -= Math.min(10, oddChars * 2)
  if (longLines > 6) value -= 6
  if (tabs > 20) value -= 4
  if (inconsistentBullets) value -= 5
  if (inconsistentDates) value -= 3
  value = clamp(value)

  const recommendations = []
  if (!contact.email) recommendations.push(rec('Add an email address', 'ATS parsers expect a discoverable email in the header.', 'high', 'high', 'easy', 6, { section: 'header' }))
  if (!contact.phone) recommendations.push(rec('Add a phone number', 'A phone number in the header improves recruiter reachability.', 'medium', 'medium', 'easy', 4, { section: 'header' }))
  if (!contact.linkedin) recommendations.push(rec('Add a LinkedIn URL', 'Most ATS scans expect a LinkedIn link to enrich the profile.', 'medium', 'medium', 'easy', 3, { section: 'header' }))
  if (sectionsDetected.size < 4) recommendations.push(rec('Use canonical section headings', `Only ${sectionsDetected.size} standard sections detected. ATS parsers need clear headings.`, 'high', 'high', 'easy', 8, { fix: 'Use headings named exactly: Summary, Experience, Education, Skills.' }))
  if (bulletsCount < 8) recommendations.push(rec('Use more bullet points', 'Recruiters skim; walls of text lose attention.', 'medium', 'medium', 'easy', 5))
  if (oddChars > 0) recommendations.push(rec('Remove non-ASCII decorative symbols', 'Special symbols often break ATS parsers.', 'medium', 'medium', 'easy', 4))
  if (wordCount > 1200) recommendations.push(rec('Trim the resume length', `Your resume is ${wordCount} words — aim for 400–800.`, 'medium', 'medium', 'medium', 5))
  if (inconsistentBullets) recommendations.push(rec('Use one bullet style throughout', 'Mixing • with - or * confuses ATS parsers.', 'low', 'low', 'easy', 2))

  return {
    code: 'formatting', name: 'Formatting', value, weight: 0.08, confidence: 0.9,
    signals: { word_count: wordCount, bullets_count: bulletsCount, contact_email: !!contact.email, contact_phone: !!contact.phone, contact_linkedin: !!contact.linkedin, sections_detected: sectionsDetected.size, odd_chars: oddChars, long_lines: longLines, tabs, inconsistent_bullets: inconsistentBullets, inconsistent_dates: inconsistentDates },
    evidence: [`${sectionsDetected.size} recognized sections`, `${bulletsCount} bullet points`, `${wordCount} words`, `Contact: email=${!!contact.email}, phone=${!!contact.phone}, linkedin=${!!contact.linkedin}`],
    recommendations,
    detail: { contact, sections_detected: [...sectionsDetected], issues: { odd_chars: oddChars, long_lines: longLines, tabs, inconsistent_bullets: inconsistentBullets, inconsistent_dates: inconsistentDates } },
  }
}

// ---------- 6. GRAMMAR ANALYZER ----------
export function analyzeGrammar({ resumeText }) {
  const sents = sentences(resumeText)
  const bulletsArr = bullets(resumeText)
  const passiveHits = sents.filter(s => /\b(?:was|were|been|being|is|are|been)\s+\w+ed\b/i.test(s)).length
  const passivePct = sents.length ? passiveHits / sents.length * 100 : 0
  const buzzHits = []
  const lower = resumeText.toLowerCase()
  for (const b of BUZZWORDS) { if (lower.includes(b)) buzzHits.push(b) }
  const weakPhraseHits = []
  for (const w of WEAK_PHRASES) if (w.re.test(resumeText)) weakPhraseHits.push({ pattern: w.re.source, replacement: w.replacement })
  // Simple double-space, double-period, uneven punctuation.
  const doubleSpaces = (resumeText.match(/ {2,}/g) || []).length
  const doublePeriods = (resumeText.match(/\.\./g) || []).length
  const runOnBullets = bulletsArr.filter(b => b.split(/\s+/).length > 40).length
  const orphanFragments = bulletsArr.filter(b => b.length < 8).length

  let value = 90
  value -= Math.min(30, Math.round(passivePct * 0.8))
  value -= Math.min(15, buzzHits.length * 2)
  value -= Math.min(15, weakPhraseHits.length * 2)
  value -= Math.min(10, doubleSpaces > 5 ? 5 : 0)
  value -= Math.min(10, doublePeriods > 0 ? 4 : 0)
  value -= Math.min(10, runOnBullets * 3)
  value = clamp(value)

  const recommendations = []
  if (passivePct > 15) recommendations.push(rec('Replace passive voice with active voice', `${Math.round(passivePct)}% of sentences read as passive.`, 'medium', 'high', 'easy', 6, { fix: 'Rewrite “was responsible for X” as “Led X”.' }))
  if (buzzHits.length) recommendations.push(rec('Remove cliché buzzwords', 'These phrases add no signal and often trigger recruiter eye-rolls.', 'medium', 'medium', 'easy', 4, { fix: `Remove or replace: ${buzzHits.slice(0, 6).join(', ')}` }))
  if (weakPhraseHits.length) recommendations.push(rec('Strengthen weak phrasing', 'Phrases like “responsible for” or “helped with” dilute impact.', 'medium', 'high', 'easy', 5, { fix: weakPhraseHits.slice(0, 3).map(w => `Replace “${w.pattern.replace(/\\b/g, '')}” → “${w.replacement}”`).join(' · ') }))
  if (runOnBullets > 0) recommendations.push(rec('Break up run-on bullets', `${runOnBullets} bullet(s) exceed 40 words. Recruiters skim.`, 'low', 'medium', 'easy', 3))

  return {
    code: 'grammar', name: 'Grammar & Writing', value, weight: 0.07, confidence: 0.75,
    signals: { passive_pct: Math.round(passivePct), buzzword_count: buzzHits.length, weak_phrase_count: weakPhraseHits.length, double_spaces: doubleSpaces, double_periods: doublePeriods, run_on_bullets: runOnBullets, orphan_fragments: orphanFragments },
    evidence: [`Passive voice used in ${Math.round(passivePct)}% of sentences`, buzzHits.length ? `Buzzwords: ${buzzHits.slice(0, 5).join(', ')}` : 'No buzzwords detected', weakPhraseHits.length ? `${weakPhraseHits.length} weak phrases detected` : 'Weak phrases: none'],
    recommendations,
    detail: { passive_pct: Math.round(passivePct), buzzwords: buzzHits.slice(0, 10), weak_phrases: weakPhraseHits.slice(0, 10) },
  }
}

// ---------- 7. READABILITY ANALYZER (Flesch approx) ----------
export function analyzeReadability({ resumeText }) {
  const sents = sentences(resumeText)
  const words = tokenize(resumeText)
  const wordCount = words.length
  const sentCount = Math.max(1, sents.length)
  const syllables = words.reduce((s, w) => s + Math.max(1, (w.match(/[aeiouy]+/g) || []).length), 0)
  const asl = wordCount / sentCount
  const asw = syllables / Math.max(1, wordCount)
  // Flesch Reading Ease approximation.
  const flesch = 206.835 - 1.015 * asl - 84.6 * asw
  // Map 30–80 to 0–100 with 60–70 as the sweet spot for professional writing.
  let value = 50
  if (flesch >= 60 && flesch <= 75) value = 90
  else if (flesch >= 50 && flesch < 60) value = 75
  else if (flesch > 75 && flesch <= 85) value = 78
  else if (flesch >= 40 && flesch < 50) value = 60
  else if (flesch < 40) value = 40
  else if (flesch > 85) value = 55
  value = clamp(value)

  const recommendations = []
  if (flesch < 40) recommendations.push(rec('Simplify sentences', `Reading ease is ${Math.round(flesch)} — too dense.`, 'medium', 'medium', 'easy', 6, { fix: 'Break long sentences (>30 words) and swap jargon for plain verbs.' }))
  if (flesch > 85) recommendations.push(rec('Add more professional depth', `Reading ease is ${Math.round(flesch)} — too casual for a professional resume.`, 'low', 'low', 'medium', 3))

  return {
    code: 'readability', name: 'Readability', value, weight: 0.05, confidence: 0.75,
    signals: { flesch: Math.round(flesch), avg_sentence_length: Number(asl.toFixed(1)), avg_syllables_per_word: Number(asw.toFixed(2)), word_count: wordCount, sentence_count: sentCount },
    evidence: [`Flesch Reading Ease: ${Math.round(flesch)}`, `Average sentence length: ${asl.toFixed(1)} words`, `Sentences: ${sentCount} / Words: ${wordCount}`],
    recommendations,
    detail: { flesch: Math.round(flesch), asl: Number(asl.toFixed(1)), asw: Number(asw.toFixed(2)) },
  }
}

// ---------- 8. ACTION VERB ANALYZER ----------
export function analyzeActionVerbs({ resumeText }) {
  const bs = bullets(resumeText)
  let strong = 0, weak = 0, noVerbLead = 0
  const weakBullets = []
  for (const b of bs) {
    const firstWord = (b.match(/^[a-zA-Z]+/) || [''])[0].toLowerCase()
    if (!firstWord) continue
    if (ACTION_VERBS_STRONG.has(firstWord)) strong++
    else if (ACTION_VERBS_WEAK.has(firstWord)) { weak++; weakBullets.push({ bullet: b, weak_verb: firstWord }) }
    else noVerbLead++
  }
  const total = Math.max(1, bs.length)
  const strongPct = pct(strong, total)
  const value = clamp(strongPct * 0.85 + (100 - pct(weak + noVerbLead, total)) * 0.15)
  const recommendations = []
  if (strongPct < 60 && total >= 6) recommendations.push(rec('Lead every bullet with a strong action verb', `Only ${Math.round(strongPct)}% of bullets start with a strong verb.`, 'high', 'high', 'easy', Math.round((60 - strongPct) * 0.15), { fix: 'Try: led, built, launched, drove, architected, shipped, reduced, increased.' }))
  if (weak) recommendations.push(rec('Replace weak verbs', `${weak} bullet(s) start with “helped/assisted/worked” etc.`, 'medium', 'high', 'easy', 4, { fix: weakBullets.slice(0, 3).map(w => `“${w.weak_verb}…” → use a strong verb like “led/built/drove”`).join(' · ') }))
  return {
    code: 'action_verbs', name: 'Action Verbs', value, weight: 0.06, confidence: 0.85,
    signals: { bullets_total: total, strong_count: strong, weak_count: weak, no_verb_lead: noVerbLead, strong_pct: Math.round(strongPct) },
    evidence: [`${strong}/${total} bullets lead with a strong action verb (${Math.round(strongPct)}%)`, weak ? `${weak} weak lead-in verbs` : 'No weak lead-in verbs'],
    recommendations,
    detail: { strong_pct: Math.round(strongPct), weak_bullets: weakBullets.slice(0, 8) },
  }
}

// ---------- 9. COMPLETENESS ANALYZER ----------
export function analyzeCompleteness({ resumeText, sectionsIdx }) {
  const detected = new Set(Object.keys(sectionsIdx || detectSections(resumeText)).filter(k => (sectionsIdx || detectSections(resumeText))[k]?.trim()))
  const contact = extractContact(resumeText)
  const expectedCore = ['summary', 'experience', 'education', 'skills']
  const expectedNice = ['projects', 'certifications', 'achievements']
  const coreHits = expectedCore.filter(s => detected.has(s)).length
  const niceHits = expectedNice.filter(s => detected.has(s)).length
  const contactPoints = [contact.email, contact.phone, contact.linkedin].filter(Boolean).length
  let value = 40 + coreHits * 12 + niceHits * 4 + contactPoints * 2
  value = clamp(value)

  const missing = expectedCore.filter(s => !detected.has(s))
  const recommendations = []
  if (missing.length) recommendations.push(rec('Add missing core sections', `Missing: ${missing.join(', ')}`, 'high', 'high', 'easy', missing.length * 5, { section: missing.join('|') }))
  if (!detected.has('projects') && !detected.has('experience')) recommendations.push(rec('Add a Projects section', 'Projects section is powerful for early-career candidates or role-switchers.', 'medium', 'medium', 'medium', 6, { section: 'projects' }))

  return {
    code: 'completeness', name: 'Resume Completeness', value, weight: 0.06, confidence: 0.9,
    signals: { core_sections_present: coreHits, optional_sections_present: niceHits, contact_points: contactPoints, missing_core: missing },
    evidence: [`Core sections present: ${coreHits}/${expectedCore.length}`, `Optional sections present: ${niceHits}/${expectedNice.length}`, `Contact fields present: ${contactPoints}/3`],
    recommendations,
    detail: { detected: [...detected], missing_core: missing, contact_points: contactPoints },
  }
}

// ---------- 10. ACHIEVEMENT ANALYZER ----------
export function analyzeAchievements({ resumeText }) {
  const bs = bullets(resumeText)
  const quantified = extractQuantifiedFacts(resumeText)
  const quantPct = pct(quantified.length, Math.max(1, bs.length))
  const strongImpactWords = ['increased','reduced','improved','saved','generated','delivered','launched','shipped','scaled','grew','automated','optimized','captured','won','secured','accelerated','achieved']
  const lower = resumeText.toLowerCase()
  const impactVerbCount = strongImpactWords.reduce((s, v) => s + (lower.match(new RegExp(`\\b${v}\\b`, 'g'))?.length || 0), 0)
  const value = clamp(quantPct * 0.7 + Math.min(30, impactVerbCount * 3))
  const recommendations = []
  if (bs.length && quantPct < 50) recommendations.push(rec('Quantify more of your accomplishments', `Only ${Math.round(quantPct)}% of your bullets include a number or metric.`, 'high', 'high', 'medium', Math.round((60 - quantPct) * 0.3), { fix: 'Add specifics: %, $, users, hours saved, latency reduced, revenue delivered.' }))
  if (impactVerbCount < 5 && bs.length >= 6) recommendations.push(rec('Use more impact verbs', 'Verbs like “increased/reduced/launched” directly signal business value.', 'medium', 'high', 'easy', 5))
  return {
    code: 'achievements', name: 'Achievements & Impact', value, weight: 0.08, confidence: 0.85,
    signals: { bullets_total: bs.length, quantified_bullets: quantified.length, quantified_pct: Math.round(quantPct), impact_verb_count: impactVerbCount },
    evidence: [`${quantified.length}/${bs.length} bullets are quantified (${Math.round(quantPct)}%)`, `${impactVerbCount} impact verbs detected`],
    recommendations,
    detail: { top_quantified: quantified.slice(0, 8), impact_verb_count: impactVerbCount, quantified_pct: Math.round(quantPct) },
  }
}

// ---------- 11. ROLE RELEVANCE ANALYZER ----------
export function analyzeRoleRelevance({ resumeText, jd, resumeMeta }) {
  const targetTitle = (resumeMeta?.job_title || jd?.title || '').toLowerCase()
  const lower = resumeText.toLowerCase()
  const titleTokens = targetTitle.split(/\s+/).filter(t => t.length > 2 && !['and', 'the', 'for', 'with'].includes(t))
  const titleHits = titleTokens.filter(t => lower.includes(t)).length
  const titleCoverage = titleTokens.length ? pct(titleHits, titleTokens.length) : 0
  const domainCoverage = (jd?.dict_skills || []).length ? pct((jd.dict_skills || []).filter(s => lower.includes(s.canon.toLowerCase())).length, jd.dict_skills.length) : 40
  const value = clamp(titleCoverage * 0.4 + domainCoverage * 0.6)
  return {
    code: 'role_relevance', name: 'Role Relevance', value, weight: 0.06, confidence: targetTitle ? 0.8 : 0.4,
    signals: { title_coverage_pct: Math.round(titleCoverage), domain_coverage_pct: Math.round(domainCoverage), target_title: targetTitle || null },
    evidence: targetTitle ? [`Title-token coverage: ${Math.round(titleCoverage)}%`, `Domain-skill coverage: ${Math.round(domainCoverage)}%`] : ['No target title provided — role relevance uses domain-skill coverage only.'],
    recommendations: value < 60 ? [rec('Restate the target role in your Summary', 'Recruiters and ATS scan the top of the resume for role fit signals.', 'medium', 'high', 'easy', 6, { fix: `Include phrases matching “${targetTitle || 'the target role'}” in your Summary and headline.`, section: 'summary' })] : [],
    detail: { title_coverage_pct: Math.round(titleCoverage), domain_coverage_pct: Math.round(domainCoverage) },
  }
}

// ---------- 12. INDUSTRY RELEVANCE ANALYZER ----------
// Phase 5: previously this was a duplicate of the keyword-overlap analyzer
// (same math, narrower keyword set) with no actual industry concept behind
// it. Now it classifies which of ~10 broad, role-agnostic industries the JD
// most resembles (by signature-term hit count) and scores whether the resume
// speaks that same industry's language -- falling back to the old generic
// keyword-overlap behavior only when the JD doesn't clearly read as any
// particular industry (so a JD too generic to classify doesn't get a
// misleading label).
export function analyzeIndustryRelevance({ resumeText, jd }) {
  const jdText = normalize(jd?.normalized || '').toLowerCase()
  const resumeLower = normalize(resumeText).toLowerCase()
  if (!jdText) return { code: 'industry_relevance', name: 'Industry Relevance', value: 60, weight: 0.04, confidence: 0.3, signals: { jd_provided: false }, evidence: ['No JD provided — industry score is neutral.'], recommendations: [], detail: {} }

  const classified = classifyIndustry(jdText)
  const best = classified ? { industry: classified.industry, hits: classified.hits, terms: INDUSTRY_SIGNALS.find(i => i.industry === classified.industry)?.terms || [] } : null
  const industryHits = classified?.candidates?.map(c => ({ industry: c.industry, hits: c.hits })) || []

  if (!best || best.hits < 2) {
    // JD doesn't clearly read as any specific industry — fall back to the
    // prior generic keyword-overlap behavior rather than force a label.
    const jdKw = new Set((jd.top_keywords || []).slice(0, 30).map(k => k.term))
    const matched = [...jdKw].filter(t => resumeLower.includes(t)).length
    const value = clamp(pct(matched, jdKw.size || 1))
    return {
      code: 'industry_relevance', name: 'Industry Relevance', value, weight: 0.04, confidence: 0.5,
      signals: { jd_provided: true, industry_classified: false, jd_keyword_count: jdKw.size, matched_count: matched },
      evidence: [`No distinct industry vocabulary detected in the JD — falling back to general keyword overlap (${matched}/${jdKw.size} JD keywords present).`],
      recommendations: value < 60 ? [rec('Bring industry-specific keywords into your resume', 'Your resume lacks recognizable industry keywords from the JD.', 'medium', 'high', 'easy', 6)] : [],
      detail: { matched_count: matched, jd_keyword_count: jdKw.size },
    }
  }

  const resumeHits = best.terms.filter(t => resumeLower.includes(t))
  const value = clamp(pct(resumeHits.length, best.terms.length))
  const recommendations = value < 60 ? [rec("Speak the target industry's language", `The JD reads as ${best.industry}, but your resume only uses ${resumeHits.length}/${best.terms.length} of that industry's common terms.`, 'medium', 'high', 'medium', 6, { fix: `Where genuinely true of your background, incorporate terms like: ${best.terms.filter(t => !resumeHits.includes(t)).slice(0, 5).join(', ')}` })] : []

  return {
    code: 'industry_relevance', name: 'Industry Relevance', value, weight: 0.04, confidence: 0.75,
    signals: { jd_provided: true, industry_classified: true, classified_industry: best.industry, industry_term_hits: best.hits, resume_term_matches: resumeHits.length, industry_term_total: best.terms.length },
    evidence: [`JD classified as ${best.industry} (${best.hits} signature terms found in the JD)`, `Resume uses ${resumeHits.length}/${best.terms.length} of that industry's common terms`],
    recommendations,
    detail: { classified_industry: best.industry, resume_term_matches: resumeHits, industry_candidates: industryHits.slice(0, 3).map(({ industry, hits }) => ({ industry, hits })) },
  }
}

// ---------- 13. RECRUITER READINESS ANALYZER ----------
export function analyzeRecruiterReadiness({ scores }) {
  // Composite of the most recruiter-visible signals.
  const s = scores
  const value = clamp(
    (s.action_verbs?.value || 0) * 0.2 +
    (s.achievements?.value || 0) * 0.25 +
    (s.formatting?.value || 0) * 0.15 +
    (s.grammar?.value || 0) * 0.15 +
    (s.completeness?.value || 0) * 0.10 +
    (s.role_relevance?.value || 0) * 0.15
  )
  return {
    code: 'recruiter_readiness', name: 'Recruiter Readiness', value, weight: 0.05, confidence: 0.9,
    signals: { composite: true },
    evidence: ['Composite of action verbs, achievements, formatting, grammar, completeness, and role relevance.'],
    recommendations: [],
    detail: {},
  }
}
