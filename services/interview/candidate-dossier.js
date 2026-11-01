// The candidate dossier: what the interviewer knows about this person BEFORE asking anything.
//
// Question generation used to see only the target role, a keyword-guessed seniority and the job description. It
// never saw the candidate's years of experience, their past roles or what they actually work with, so a 12-year
// engineer and a 2-year engineer got the same kind of question. This module reads the structured profile the app
// already extracts from the résumé (roles, dates, tools, achievements), falls back to plain date parsing of the
// résumé text when that profile is missing, and produces:
//
//   * honest years of experience (overlaps counted once, education ignored, "Present" handled, years in THIS field
//     separated from total years, an inflated "stated" figure not believed over dated evidence),
//   * a depth tier calibrated to the person as well as the role title,
//   * a compact, privacy-safe text block for the question prompt.
//
// Pure functions, no I/O, no AI calls. Nothing personal (name, email, phone, links, location, school, date of
// birth, marital status ...) ever enters the dossier; see sanitizeForPrompt.
import { detectSections, extractSkills, normalize } from '../ats/engine/parser.js'
import { SECTION_PATTERNS } from '../ats/engine/dictionaries.js'
import { classifyRoleFamily } from './role-profile.js'
import { GENERIC_FAMILY_LABEL } from './competency-matrix.js'

const MIN_YEAR = 1970
const MAX_YEAR = 2100
const MAX_RANGE_MONTHS = 50 * 12
const MONTH_ABBR = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

// ---------------------------------------------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------------------------------------------
const MONTH_SRC = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)'
const PRESENT_SRC = '(?:present|current(?:ly)?|now|today|ongoing|continuing|date|till\\s*(?:date|now|today|present)|to\\s*(?:date|present|now)|until\\s*(?:date|now|today|present)|up\\s*to\\s*(?:date|present|now))'
const DATE_TOKEN_SRC = `(?:${MONTH_SRC}\\.?\\s*(?:['’]\\s?\\d{2}|,?\\s*\\d{4})|\\d{1,2}\\s*[/.\\-]\\s*\\d{4}|\\d{4}\\s*[/.\\-]\\s*\\d{1,2}(?!\\d)|\\d{4})`
const SEP_SRC = '(?:\\s*[-\\u2010-\\u2015\\u2212]\\s*|\\s+(?:to|until|till|through|thru)\\s+)'
const RANGE_SRC = `(?<![\\w])(${DATE_TOKEN_SRC})${SEP_SRC}(${DATE_TOKEN_SRC}|${PRESENT_SRC})(?![\\w])`
const PRESENT_RE = new RegExp(`^${PRESENT_SRC}$`, 'i')

function monthNumber(word) { return MONTH_ABBR.findIndex((m) => m.toLowerCase() === String(word).slice(0, 3).toLowerCase()) + 1 }
function validYear(y) { return Number.isInteger(y) && y >= MIN_YEAR && y <= MAX_YEAR }
function dateOf(year, month) { return validYear(year) && (month === null || (month >= 1 && month <= 12)) ? { year, month } : null }

/**
 * Parse one date as people write it on a résumé. Returns {year, month} (month null when only a year is given),
 * {present: true} for "Present" and its many synonyms, or null when it is not a usable employment date.
 */
export function parseDateToken(token) {
  if (typeof token !== 'string') return null
  const s = token.trim().replace(/[’‘]/g, "'").replace(/[.,;:]+$/, '').replace(/\s+/g, ' ')
  if (!s || s.length > 30) return null
  if (PRESENT_RE.test(s) && !/^date$/i.test(s)) return { present: true }
  let m = s.match(new RegExp(`^(${MONTH_SRC})\\.?,?\\s*(\\d{4})$`, 'i'))
  if (m) return dateOf(Number(m[2]), monthNumber(m[1]))
  m = s.match(new RegExp(`^(${MONTH_SRC})\\.?\\s*'\\s?(\\d{2})$`, 'i'))
  if (m) { const yy = Number(m[2]); return dateOf(yy <= 69 ? 2000 + yy : 1900 + yy, monthNumber(m[1])) }
  m = s.match(/^(\d{1,2})\s*[/.-]\s*(\d{4})$/)
  if (m) return dateOf(Number(m[2]), Number(m[1]))
  m = s.match(/^(\d{4})\s*[/.-]\s*(\d{1,2})$/)
  if (m) return dateOf(Number(m[1]), Number(m[2]))
  m = s.match(/^(\d{4})$/)
  if (m) return dateOf(Number(m[1]), null)
  return null
}

function utcIndex(date) { return date.getUTCFullYear() * 12 + date.getUTCMonth() }
function indexLabel(idx, yearOnly) {
  const year = Math.floor(idx / 12)
  return yearOnly ? String(year) : `${MONTH_ABBR[idx % 12]} ${year}`
}

// Turn a parsed start and end into a range, or null when the pair makes no sense. Year-only values use a mid-year
// convention (a year-only start is July, a year-only end is June) so "2016 - 2020" is 4 years, not 5.
function toRange(start, end, now) {
  if (!start || start.present || !end) return null
  const nowIdx = utcIndex(now)
  const endIsPresent = !!end.present
  const yearOnlyStart = start.month == null
  const yearOnlyEnd = !endIsPresent && end.month == null
  let startMonth = start.month ?? 7
  let endYear = endIsPresent ? now.getUTCFullYear() : end.year
  let endMonth = endIsPresent ? now.getUTCMonth() + 1 : (end.month ?? 6)
  if (yearOnlyStart && yearOnlyEnd && start.year === end.year) { startMonth = 7; endMonth = 12 }
  const startIdx = start.year * 12 + (startMonth - 1)
  let endIdx = endYear * 12 + (endMonth - 1)
  if (startIdx > nowIdx) return null
  const reachesToday = endIsPresent || endIdx >= nowIdx
  if (endIdx > nowIdx) endIdx = nowIdx
  if (endIdx < startIdx) return null
  const months = endIdx - startIdx + 1
  if (months > MAX_RANGE_MONTHS) return null
  return {
    startYear: Math.floor(startIdx / 12), startMonth: (startIdx % 12) + 1,
    endYear: Math.floor(endIdx / 12), endMonth: (endIdx % 12) + 1,
    months, isPresent: reachesToday, yearOnlyStart, yearOnlyEnd,
  }
}

const NON_EMPLOYMENT_SECTIONS = new Set(['education', 'certifications', 'achievements', 'publications', 'languages', 'volunteering', 'interests', 'projects', 'skills'])
const EDUCATION_LINE = /\b(?:b\.?\s?tech|m\.?\s?tech|b\.?\s?sc|m\.?\s?sc|bachelor(?:'?s)?\s+(?:of|in|degree)|master(?:'?s)?\s+(?:of|in|degree)|mba|ph\.?\s?d|doctorate|diploma|degree|university|college|institute of|polytechnic|high school|secondary school|school of|cbse|icse|hsc|ssc|gcse|a-levels?|b\.?\s?com|m\.?\s?com|bca|mca|iit|nit|iim|class\s+(?:x|xi|xii|10|11|12)|grade\s+(?:10|11|12)|b\.\s?e\b|m\.\s?e\b|b\.\s?s\b|m\.\s?s\b|b\.\s?a\b|m\.\s?a\b)(?![\w])/i
const JOB_WORD = /\b(?:engineer|developer|analyst|manager|director|lead|consultant|architect|scientist|designer|specialist|executive|officer|associate|administrator|coordinator|intern|assistant|professor|lecturer|researcher|technician|representative|head|vp|president|founder|co-founder|owner|supervisor|programmer|tester|planner|accountant|recruiter|strategist|advisor|adviser|operator|trainee|freelancer|contractor|partner)\b/i

function sectionOfLine(line) {
  const trimmed = line.trim()
  if (!trimmed || trimmed.length > 60 || /\d{4}/.test(trimmed)) return null
  for (const { key, re } of SECTION_PATTERNS) if (re.test(trimmed)) return key
  return null
}

/**
 * All dated employment ranges in résumé text, in the order they appear. Dates under education, certification,
 * project, award and similar headings are skipped, and so is any line that names a degree or a school without
 * also naming a job title. Each range: {startYear, startMonth, endYear, endMonth, months, isPresent, line, lineIndex}.
 */
export function extractExperienceRanges(text, now = new Date()) {
  if (typeof text !== 'string' || !text.trim()) return []
  const nowDate = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date()
  const lines = normalize(text).split('\n')
  const out = []
  let section = 'header'
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const heading = sectionOfLine(line)
    if (heading) { section = heading; continue }
    if (NON_EMPLOYMENT_SECTIONS.has(section)) continue
    if (EDUCATION_LINE.test(line) && !JOB_WORD.test(line)) continue
    const re = new RegExp(RANGE_SRC, 'gi')
    let m
    while ((m = re.exec(line)) !== null) {
      const range = toRange(parseDateToken(m[1]), parseDateToken(m[2]), nowDate)
      if (range) out.push({ ...range, line, lineIndex: i, matchStart: m.index, matchEnd: m.index + m[0].length })
    }
  }
  return out
}

/** Total months covered by the ranges, counting overlaps and back-to-back jobs once and ignoring gaps. */
export function mergeRangesToMonths(ranges) {
  if (!Array.isArray(ranges) || !ranges.length) return 0
  const spans = ranges
    .filter((r) => r && Number.isFinite(r.startYear) && Number.isFinite(r.endYear))
    .map((r) => [r.startYear * 12 + ((r.startMonth || 1) - 1), r.endYear * 12 + ((r.endMonth || 1) - 1)])
    .filter(([s, e]) => e >= s)
    .sort((a, b) => a[0] - b[0])
  let total = 0
  let curStart = null
  let curEnd = null
  for (const [s, e] of spans) {
    if (curStart === null) { curStart = s; curEnd = e; continue }
    if (s <= curEnd + 1) { if (e > curEnd) curEnd = e; continue }
    total += curEnd - curStart + 1
    curStart = s; curEnd = e
  }
  if (curStart !== null) total += curEnd - curStart + 1
  return total
}

// ---------------------------------------------------------------------------------------------------------------
// Experience bands and depth calibration
// ---------------------------------------------------------------------------------------------------------------
const BANDS = [
  { tier: 'entry', from: 0, to: 1 },
  { tier: 'junior', from: 1, to: 3 },
  { tier: 'mid', from: 3, to: 6 },
  { tier: 'senior', from: 6, to: 10 },
  { tier: 'lead', from: 10, to: Infinity },
]
const TIER_RANK = { entry: 0, junior: 1, mid: 2, senior: 3, lead: 4, manager: 5, director: 6, vp_executive: 7 }
const MANAGEMENT_TIERS = new Set(['manager', 'director', 'vp_executive'])
const TIER_LABEL = { entry: 'entry-level', junior: 'junior', mid: 'mid-level', senior: 'senior', lead: 'lead', manager: 'manager', director: 'director', vp_executive: 'executive' }

/** Experience band for a number of years: <1 entry, 1-3 junior, 3-6 mid, 6-10 senior, 10+ lead. */
export function tierFromYears(years) {
  if (typeof years !== 'number' || !Number.isFinite(years) || years < 0) return null
  return BANDS.find((b) => years >= b.from && years < b.to).tier
}

function bandInfo(years) {
  const i = BANDS.findIndex((b) => years >= b.from && years < b.to)
  const b = BANDS[i]
  const upperHalf = b.to !== Infinity && (years - b.from) / (b.to - b.from) > 0.5
  return { rank: i, upperHalf }
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const r1 = (n) => Math.round(n * 10) / 10

/**
 * Pitch the question depth to the person as well as the title.
 *  - Management roles keep their tier (years do not turn a Manager interview into a junior one).
 *  - A candidate who meets or exceeds the role is asked halfway between the two (rounded up).
 *  - A candidate below the role is asked at their own band, or the next band up when they are in its upper half,
 *    never above the role: demanding but answerable.
 *  - Technical and scenario rounds use the years in THIS field; behavioral and HR rounds use total years.
 * Returns {tier, years_used, years_tier, role_tier, basis, note}.
 */
export function calibrateDepth({ roleTier, dossier, type } = {}) {
  const roleKnown = typeof roleTier === 'string' && roleTier in TIER_RANK
  const fieldRound = type === 'technical' || type === 'scenario'
  const usable = dossier && dossier.has_data
  const total = usable ? num(dossier.total_years) : null
  const relevant = usable ? num(dossier.relevant_years) : null
  const years = fieldRound ? (relevant ?? total) : (total ?? relevant)
  const base = { years_used: years, years_tier: tierFromYears(years), role_tier: roleKnown ? roleTier : null }

  if (roleKnown && MANAGEMENT_TIERS.has(roleTier)) {
    return { ...base, tier: roleTier, basis: 'management_role', note: `Management role (${roleTier}): depth follows the role, not years of experience.` }
  }
  if (years === null) {
    return { ...base, tier: roleKnown ? roleTier : 'mid', basis: 'role_only', note: `No usable experience data, so questions follow the role level (${roleKnown ? roleTier : 'mid'}).` }
  }
  const { rank: plain, upperHalf } = bandInfo(years)
  const yearsLabel = `${r1(years)} year${r1(years) === 1 ? '' : 's'}${fieldRound ? ' in this field' : ' in total'}`
  if (!roleKnown) {
    const tier = BANDS[plain].tier
    return { ...base, tier, basis: 'years_only', note: `Role level unknown; ${yearsLabel} puts the candidate in the ${TIER_LABEL[tier]} band.` }
  }
  const roleRank = TIER_RANK[roleTier]
  let rank
  let how
  if (plain >= roleRank) {
    rank = roleRank + Math.ceil((plain - roleRank) / 2)
    how = rank === roleRank
      ? `the role is ${TIER_LABEL[roleTier]} and ${yearsLabel} fit it: ${TIER_LABEL[roleTier]} depth.`
      : `the role is ${TIER_LABEL[roleTier]} but ${yearsLabel} is ${TIER_LABEL[BANDS[plain].tier]}-band experience: pitched halfway up, at ${TIER_LABEL[BANDS[rank].tier]} depth.`
  } else {
    rank = Math.min(roleRank, plain + (upperHalf ? 1 : 0))
    how = `the role is ${TIER_LABEL[roleTier]} but ${yearsLabel} is ${TIER_LABEL[BANDS[plain].tier]}-band experience${upperHalf ? ' (upper half)' : ''}: pitched at ${TIER_LABEL[BANDS[rank].tier]} depth so questions are demanding but answerable.`
  }
  const tier = BANDS[Math.min(rank, BANDS.length - 1)].tier
  return { ...base, tier, basis: 'years_and_role', note: `Depth calibration: ${how}` }
}

// ---------------------------------------------------------------------------------------------------------------
// Sanitising text that goes into a prompt
// ---------------------------------------------------------------------------------------------------------------
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F​-‏‪-‮⁠-⁤﻿]/g
const EMAIL_RE = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g
const URL_RE = /(?:https?:\/\/|www\.)[^\s<>()"']+|\b(?:linkedin|github|gitlab|twitter|x|facebook|instagram)\.com\/[^\s<>()"']*/gi
const PHONE_RE = /(?<![\w])\+?\(?\d[\d\s().-]{6,}\d(?![\w])/g

/**
 * Make résumé text safe to place in a prompt: no emails, phone numbers or links, no control or invisible
 * characters, no chat-template or XML-style markers, collapsed whitespace, optional length cap. Résumé text is
 * untrusted data; the prompt also frames it as data, this just removes the obvious ways to abuse it.
 */
export function sanitizeForPrompt(value, { maxLen = 400 } = {}) {
  if (typeof value !== 'string') return ''
  let s = value.replace(CONTROL_CHARS, '')
  s = s.replace(/<\|[^>]{0,40}\|>/g, ' ')
  s = s.replace(/<\/?\s*[a-z][a-z0-9_-]{0,30}(?:\s[^<>]{0,60})?>/gi, ' ')
  s = s.replace(/`{3,}[a-z]*/gi, ' ')
  s = s.replace(EMAIL_RE, ' ').replace(URL_RE, ' ')
  s = s.replace(PHONE_RE, (m) => ((m.match(/\d/g) || []).length >= 9 ? ' ' : m))
  s = s.replace(/\s+/g, ' ').trim()
  if (s.length > maxLen) {
    const cut = s.slice(0, Math.max(1, maxLen - 1))
    const at = cut.lastIndexOf(' ')
    s = `${(at > maxLen * 0.6 ? cut.slice(0, at) : cut).replace(/[\s,;:.\-–]+$/, '')}…`
  }
  return s
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
function nameScrubber(names) {
  const tokens = [...new Set(names.flatMap((n) => String(n || '').split(/[\s,]+/)).map((t) => t.replace(/[^\p{L}'-]/gu, '')).filter((t) => t.length >= 3))]
  if (!tokens.length) return (s) => s
  const re = new RegExp(`(?<![\\p{L}\\p{N}])(?:${tokens.map(escapeRe).join('|')})(?![\\p{L}\\p{N}])`, 'giu')
  return (s) => s.replace(re, ' ').replace(/\s+/g, ' ').trim()
}

// ---------------------------------------------------------------------------------------------------------------
// Reading the candidate
// ---------------------------------------------------------------------------------------------------------------
const isObject = (v) => v && typeof v === 'object' && !Array.isArray(v)
const asArray = (v) => (Array.isArray(v) ? v : [])
const asText = (v) => (typeof v === 'string' ? v : (typeof v === 'number' ? String(v) : ''))

function toYears(v) {
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 && v <= 60 ? v : null
  if (typeof v === 'string') { const m = v.match(/(\d{1,2}(?:\.\d)?)/); if (m) { const n = Number(m[1]); return n >= 0 && n <= 60 ? n : null } }
  return null
}

function statedYearsFromText(text) {
  const t = normalize(text)
  const patterns = [
    /(\d{1,2}(?:\.\d)?)\s*\+?\s*(?:years?|yrs?)(?:'s?)?(?![A-Za-z])(?:\s+of)?(?:\s+[\w/&-]+){0,6}?\s+experience/i,
    /experience\s*(?:of|:|-)?\s*(?:over|more than|around|about)?\s*(\d{1,2}(?:\.\d)?)\s*\+?\s*(?:years?|yrs?)(?![A-Za-z])/i,
  ]
  for (const re of patterns) {
    const m = t.match(re)
    if (m) { const n = Number(m[1]); if (n >= 0.5 && n <= 45) return n }
  }
  return null
}

const PROTECTED_LINE = /\b(?:date of birth|d\.?\s?o\.?\s?b\.?|born(?: on)?|marital status|nationality|citizenship|religion|caste|gender|sex|age|father'?s? name|mother'?s? name|spouse|passport(?: no\.?| number)?|visa status|blood group|height|weight)\s*:/i
const CONTACT_LINE = new RegExp(`${EMAIL_RE.source}|${URL_RE.source}|(?<![\\w])\\+?\\(?\\d[\\d\\s().-]{8,}\\d(?![\\w])`, 'i')

function cleanLabel(s, scrub, maxLen = 80) {
  return scrub(sanitizeForPrompt(asText(s), { maxLen })).replace(/^[\s•\-*·|,:;(]+|[\s•\-*·|,:;(]+$/g, '').trim()
}

function splitTitleCompany(raw, scrub) {
  const s = String(raw || '').replace(/^[\s•\-*·|,:;]+|[\s•\-*·|,:;(]+$/g, '').trim()
  if (!s) return { title: null, company: null }
  const atMatch = s.match(/^(.+?)\s+(?:at|@)\s+(.+)$/i)
  if (atMatch) return { title: cleanLabel(atMatch[1], scrub) || null, company: cleanLabel(atMatch[2].split(/\s*[|,]\s*/)[0], scrub) || null }
  const parts = s.split(/\s*(?:\||·|•|—|–|,|\s-\s)\s*/).map((p) => p.trim()).filter(Boolean)
  if (parts.length === 0) return { title: null, company: null }
  if (parts.length === 1) return JOB_WORD.test(parts[0]) ? { title: cleanLabel(parts[0], scrub) || null, company: null } : { title: null, company: cleanLabel(parts[0], scrub) || null }
  const [a, b] = parts
  const swap = !JOB_WORD.test(a) && JOB_WORD.test(b)
  return { title: cleanLabel(swap ? b : a, scrub) || null, company: cleanLabel(swap ? a : b, scrub) || null }
}

// Items listed under a SKILLS heading: "Languages: Java, Go | Tools: Docker, Terraform" -> Java, Go, Docker, Terraform.
function skillsFromSection(text) {
  const block = detectSections(text).skills || ''
  if (!block) return []
  return block.split('\n')
    .map((l) => l.replace(/^\s*[•\-*·]\s*/, '').replace(/^[^:,;|]{1,30}:\s*/, ''))
    .flatMap((l) => l.split(/\s*[,;|•·/]\s*/))
    .map((s) => s.trim())
    .filter((s) => s.length >= 2 && s.length <= 30 && s.split(' ').length <= 4)
}

// Certifications: only what sits under a CERTIFICATIONS heading, or a line that says "certified"/"certification".
// (A job title such as "Scrum Master" is not a certification.)
function certificationsFromText(text) {
  const fromSection = (detectSections(text).certifications || '').split('\n').map((l) => l.replace(/^\s*[•\-*·]\s*/, '').trim()).filter((l) => l.length >= 4 && l.length <= 100)
  if (fromSection.length) return fromSection
  return text.split('\n').map((l) => l.replace(/^\s*[•\-*·]\s*/, '').trim()).filter((l) => /\bcertified\b|\bcertification\b/i.test(l) && l.length <= 100 && !RANGE_LIKE.test(l))
}
const RANGE_LIKE = new RegExp(RANGE_SRC, 'i')

function resolveTargetFamilies(roleFamilyLabel, targetRole) {
  const label = typeof roleFamilyLabel === 'string' ? roleFamilyLabel.trim() : ''
  // Cross-functional families draw on experience from many fields: every year counts.
  const LENIENT = new Set([GENERIC_FAMILY_LABEL, 'Executive / Leadership', 'Operations', 'HR / People', 'Customer Success / Support'])
  if (label) return LENIENT.has(label) ? null : new Set([label])
  const guess = classifyRoleFamily(asText(targetRole))
  if (!guess) return null
  return LENIENT.has(guess.family) ? null : new Set(guess.candidates.filter((f) => !LENIENT.has(f)))
}

function roleIsRelevant(title, targetFamilies) {
  if (!targetFamilies) return true
  const guess = classifyRoleFamily(asText(title))
  if (!guess) return true // a title that matches no family gets the benefit of the doubt
  return guess.candidates.some((f) => targetFamilies.has(f))
}

const STRONG_VERB = /^(?:led|built|cut|reduced|increased|migrated|designed|launched|scaled|improved|automated|delivered|owned|drove|saved|grew|shipped|architected|implemented|optimi[sz]ed|introduced|created|developed|managed|negotiated|closed|won)\b/i
function achievementScore(text, recency) {
  let score = recency
  if (/\d/.test(text)) score += 1
  if (/%|\bx\b|\d\s?(?:ms|s|k|m|bn|mn|cr|lakh|million|billion|users?|customers?|requests?|rps|qps|teams?|services?|engineers?|reports?|clients?)\b|[$₹€£]\s?\d/i.test(text)) score += 2
  if (/%/.test(text)) score += 1
  if (STRONG_VERB.test(text.trim())) score += 1
  if (text.length >= 40) score += 1
  return score
}

function pickAchievements(candidates, scrub) {
  const seen = new Set()
  const scored = []
  for (const { text, recency } of candidates) {
    const clean = scrub(sanitizeForPrompt(asText(text), { maxLen: 180 })).replace(/^[\s•\-*·]+/, '').trim()
    if (clean.length < 20 || !/\d/.test(clean)) continue
    const key = clean.toLowerCase().slice(0, 60)
    if (seen.has(key)) continue
    seen.add(key)
    scored.push({ clean, score: achievementScore(clean, recency) })
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, 6).map((s) => s.clean)
}

function uniqueStrings(list, limit, scrub, maxLen = 40) {
  const seen = new Set()
  const out = []
  for (const item of list) {
    const raw = isObject(item) ? (item.name ?? item.title ?? '') : item
    const s = cleanLabel(raw, scrub, maxLen)
    if (!s) continue
    const key = s.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(s)
    if (out.length >= limit) break
  }
  return out
}

function emptyDossier() {
  return {
    has_data: false, source: 'none', total_years: null, stated_years: null, years_confidence: 'none', relevant_years: null,
    experience_tier: null, roles: [], current_employer: null, current_title: null, employment_status: 'unknown',
    months_since_last_role: null, field_switch: false, longest_tenure_months: null, leadership_signals: false,
    skills: [], achievements: [], projects: [], certifications: [], industries: [], declared_seniority: null,
  }
}

// Roles from the structured career profile.
function rolesFromProfile(profile, now, scrub) {
  const roles = []
  for (const e of asArray(profile?.experience)) {
    if (!isObject(e)) continue
    const title = cleanLabel(e.title, scrub) || null
    const company = cleanLabel(e.company, scrub) || null
    if (!title && !company) continue
    const startTok = parseDateToken(asText(e.start))
    const endBlank = !asText(e.end).trim()
    const endTok = endBlank ? null : parseDateToken(asText(e.end))
    roles.push({
      title, company, startTok, endTok, endBlank,
      bullets: asArray(e.bullets).map(asText).filter(Boolean),
      range: null,
    })
  }
  // A role with a start date and no end date is "still there" only for the most recent such role.
  const openEnded = roles.filter((r) => r.startTok && !r.startTok.present && r.endBlank)
  if (openEnded.length) {
    const latest = openEnded.reduce((a, b) => ((a.startTok.year * 12 + (a.startTok.month || 7)) >= (b.startTok.year * 12 + (b.startTok.month || 7)) ? a : b))
    latest.endTok = { present: true }
  }
  for (const r of roles) r.range = toRange(r.startTok, r.endTok, now)
  return roles
}

// Roles from résumé text: one role per dated range, title and company taken from the text around the dates.
function rolesFromText(text, ranges, scrub) {
  const lines = normalize(text).split('\n')
  const roles = []
  const byLine = new Map()
  for (const range of ranges) {
    const line = lines[range.lineIndex] || ''
    let head = (line.slice(0, range.matchStart) + ' ' + line.slice(range.matchEnd)).replace(/\s+/g, ' ')
    head = head.replace(/[|,;:–—-]+\s*$/, '').trim()
    if (head.replace(/[^\p{L}]/gu, '').length < 3) {
      for (let back = range.lineIndex - 1; back >= Math.max(0, range.lineIndex - 2); back--) {
        const prev = (lines[back] || '').trim()
        if (prev && !/^[•\-*·]/.test(prev) && !sectionOfLine(prev)) { head = prev; break }
      }
    }
    const { title, company } = splitTitleCompany(head, scrub)
    const role = { title, company, range, bullets: [], startTok: null, endTok: null }
    roles.push(role)
    if (!byLine.has(range.lineIndex)) byLine.set(range.lineIndex, role)
  }
  // Attach bullet lines to the role whose dated line they follow.
  let current = null
  for (let i = 0; i < lines.length; i++) {
    if (byLine.has(i)) { current = byLine.get(i); continue }
    if (sectionOfLine(lines[i])) { current = null; continue }
    if (current && /^\s*[•\-*·]\s+/.test(lines[i])) current.bullets.push(lines[i].replace(/^\s*[•\-*·]\s+/, '').trim())
  }
  return roles
}

function formatRoleDate(range, which) {
  if (!range) return null
  if (which === 'end' && range.isPresent) return 'Present'
  const idx = which === 'start' ? range.startYear * 12 + (range.startMonth - 1) : range.endYear * 12 + (range.endMonth - 1)
  return indexLabel(idx, which === 'start' ? range.yearOnlyStart : range.yearOnlyEnd)
}

/**
 * Build the dossier. Inputs: the structured career profile (may be null), the raw résumé text (may be empty), the
 * target role and its role-family label, and `now` (injectable for tests). Never throws; with nothing to read it
 * returns an empty dossier with has_data false.
 */
export function buildCandidateDossier({ careerProfile, resumeText, targetRole, roleFamilyLabel, now = new Date() } = {}) {
  try {
    return buildUnsafe({ careerProfile, resumeText, targetRole, roleFamilyLabel, now })
  } catch {
    return emptyDossier()
  }
}

function buildUnsafe({ careerProfile, resumeText, targetRole, roleFamilyLabel, now }) {
  const nowDate = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date()
  const profile = isObject(careerProfile) ? careerProfile : null
  const rawText = typeof resumeText === 'string' ? resumeText : ''

  // Résumé text: drop contact and protected-attribute lines before reading anything from it.
  const textLines = normalize(rawText).split('\n')
  const nameGuess = textLines.slice(0, 4).map((l) => l.trim()).find((l) => /^[\p{L}][\p{L}.'-]*(?:\s+[\p{L}][\p{L}.'-]*){1,3}$/u.test(l) && !sectionOfLine(l) && !JOB_WORD.test(l))
  const scrub = nameScrubber([profile?.full_name, profile?.name, nameGuess])
  const safeText = textLines.filter((l) => !PROTECTED_LINE.test(l) && !CONTACT_LINE.test(l)).join('\n')

  const targetFamilies = resolveTargetFamilies(roleFamilyLabel, targetRole)

  // 1. Roles: the structured profile first, résumé text as the fallback.
  let roles = profile ? rolesFromProfile(profile, nowDate, scrub) : []
  let source = roles.length ? 'structured_profile' : 'none'
  let textRanges = []
  if (!roles.length && safeText.trim().length >= 20) {
    textRanges = extractExperienceRanges(safeText, nowDate)
    roles = rolesFromText(safeText, textRanges, scrub)
    if (roles.length) source = 'resume_text'
  }
  for (const r of roles) r.relevant = roleIsRelevant(r.title, targetFamilies)

  // 2. Years.
  const dated = roles.filter((r) => r.range)
  const undated = roles.filter((r) => !r.range)
  const statedFromProfile = toYears(profile?.years_experience)
  const stated = statedFromProfile ?? (safeText ? statedYearsFromText(safeText) : null)
  const datedYears = dated.length ? mergeRangesToMonths(dated.map((r) => r.range)) / 12 : null
  let total = null
  let confidence = 'none'
  if (datedYears === null) {
    if (stated !== null) { total = stated; confidence = 'stated' }
  } else if (stated !== null && undated.length > 0 && stated > datedYears && stated <= datedYears + undated.length * 8) {
    total = stated; confidence = 'mixed' // the stated figure covers the roles with no dates
  } else {
    total = datedYears; confidence = 'dated'
  }

  let relevant = null
  if (total !== null) {
    if (!roles.length || roles.every((r) => r.relevant)) relevant = total
    else {
      const relevantDated = dated.filter((r) => r.relevant)
      const datedRelevantYears = relevantDated.length ? mergeRangesToMonths(relevantDated.map((r) => r.range)) / 12 : 0
      const undatedYears = Math.max(0, total - (datedYears ?? 0))
      const undatedShare = undated.length ? undated.filter((r) => r.relevant).length / undated.length : 0
      relevant = Math.min(total, datedRelevantYears + undatedYears * undatedShare)
    }
  }

  // 3. Where they are now.
  const sorted = [...roles].sort((a, b) => {
    if (!!a.range !== !!b.range) return a.range ? -1 : 1
    if (!a.range) return 0
    if (a.range.isPresent !== b.range.isPresent) return a.range.isPresent ? -1 : 1
    const ae = a.range.endYear * 12 + a.range.endMonth
    const be = b.range.endYear * 12 + b.range.endMonth
    return be - ae || (b.range.startYear * 12 + b.range.startMonth) - (a.range.startYear * 12 + a.range.startMonth)
  })
  const currentRole = sorted.find((r) => r.range?.isPresent) || null
  const lastDated = sorted.find((r) => r.range) || null
  let employmentStatus = 'unknown'
  let monthsSinceLast = null
  if (currentRole) employmentStatus = 'employed'
  else if (lastDated) {
    employmentStatus = 'between_roles'
    monthsSinceLast = Math.max(0, utcIndex(nowDate) - (lastDated.range.endYear * 12 + lastDated.range.endMonth - 1))
  }

  // 4. Skills, achievements and the rest.
  let skillSources = [...asArray(profile?.technologies), ...asArray(profile?.tools), ...asArray(profile?.skills)]
  if (!skillSources.length && safeText) {
    // the résumé's own skills section first (it names tools the built-in dictionary may not know), then the dictionary
    skillSources = [...skillsFromSection(safeText), ...extractSkills(safeText).sort((a, b) => b.count - a.count).map((s) => s.canon)]
  }
  const skills = uniqueStrings(skillSources, 30, scrub)

  const achievementCandidates = []
  sorted.forEach((r, idx) => {
    const recency = idx === 0 ? 2 : idx === 1 ? 1 : 0
    for (const b of r.bullets) achievementCandidates.push({ text: b, recency })
  })
  for (const a of asArray(profile?.achievements)) achievementCandidates.push({ text: asText(isObject(a) ? (a.description || a.name) : a), recency: 0 })
  const achievements = pickAchievements(achievementCandidates, scrub)

  const projects = uniqueStrings(asArray(profile?.projects), 5, scrub, 80)
  let certifications = uniqueStrings(asArray(profile?.certifications), 6, scrub, 80)
  if (!certifications.length && safeText) certifications = uniqueStrings(certificationsFromText(safeText), 6, scrub, 80)
  const industries = uniqueStrings(asArray(profile?.industries), 4, scrub, 40)

  const hasLeadership = roles.some((r) => /\b(?:lead|manager|head|director|principal|staff|architect)\b/i.test(r.title || '') || r.bullets.some((b) => /\b(?:led|managed|mentored|supervised|coached|hired|headed)\b/i.test(b)))
  const longest = dated.length ? Math.max(...dated.map((r) => r.range.months)) : null

  const hasData = roles.length > 0 || total !== null || skills.length > 0 || achievements.length > 0
  if (!hasData) return emptyDossier()
  if (source === 'none') source = profile ? 'structured_profile' : 'resume_text'

  const totalR = total === null ? null : r1(total)
  const relevantR = relevant === null ? null : (relevant === total ? totalR : r1(relevant))
  return {
    has_data: true,
    source,
    total_years: totalR,
    stated_years: stated === null ? null : stated,
    years_confidence: confidence,
    relevant_years: relevantR,
    experience_tier: tierFromYears(totalR),
    roles: sorted.slice(0, 8).map((r) => ({
      title: r.title, company: r.company,
      start: formatRoleDate(r.range, 'start'), end: formatRoleDate(r.range, 'end'),
      months: r.range ? r.range.months : null, is_current: !!r.range?.isPresent, relevant: r.relevant,
    })),
    current_employer: currentRole?.company ?? null,
    current_title: currentRole?.title ?? null,
    employment_status: employmentStatus,
    months_since_last_role: monthsSinceLast,
    field_switch: totalR !== null && relevantR !== null && totalR - relevantR >= 3 && relevantR < totalR * 0.5,
    longest_tenure_months: longest,
    leadership_signals: hasLeadership,
    skills, achievements, projects, certifications, industries,
    declared_seniority: cleanLabel(profile?.seniority, scrub, 20) || null,
  }
}

// ---------------------------------------------------------------------------------------------------------------
// The block that goes into the prompt
// ---------------------------------------------------------------------------------------------------------------
const MAX_BLOCK_CHARS = 1600
function duration(months) {
  if (!Number.isFinite(months) || months <= 0) return ''
  const y = Math.floor(months / 12)
  const m = months % 12
  return [y ? `${y}y` : '', m ? `${m}m` : ''].filter(Boolean).join(' ')
}
const roleLabel = (r) => [r.title, r.company ? `at ${r.company}` : ''].filter(Boolean).join(' ')

/**
 * A compact, privacy-safe description of the candidate for the question prompt (at most 1,600 characters).
 * Returns '' when there is nothing to say.
 */
export function describeDossier(dossier) {
  if (!dossier || !dossier.has_data) return ''
  const S = (v, n) => sanitizeForPrompt(asText(v), { maxLen: n })
  const build = ({ previous, skills, achievements, extras }) => {
    const lines = ['CANDIDATE BACKGROUND (from their résumé; use it naturally and never read it back or recite it as a list):']
    if (num(dossier.total_years) !== null) {
      let l = `- Experience: about ${dossier.total_years} years in total`
      if (num(dossier.relevant_years) !== null && dossier.relevant_years !== dossier.total_years) l += ` (about ${dossier.relevant_years} in this field)`
      if (dossier.experience_tier) l += `; ${TIER_LABEL[dossier.experience_tier] || dossier.experience_tier} band`
      if (dossier.years_confidence === 'stated') l += ' (as stated on the résumé; no dates to confirm it)'
      lines.push(l)
    }
    const roles = asArray(dossier.roles)
    const current = roles.find((r) => r.is_current)
    if (current) lines.push(`- Now: ${S(roleLabel(current), 100)}${current.start ? `, since ${S(current.start, 12)}` : ''}${current.months ? ` (${duration(current.months)})` : ''}`)
    else if (dossier.employment_status === 'between_roles' && roles[0]) {
      lines.push(`- Not currently employed: last role ${S(roleLabel(roles[0]), 100)}${roles[0].end ? `, ended ${S(roles[0].end, 12)}` : ''}${num(dossier.months_since_last_role) !== null ? ` (about ${dossier.months_since_last_role} months ago)` : ''}`)
    }
    const before = roles.filter((r) => r !== current).slice(0, previous)
    if (before.length) lines.push(`- Before that: ${before.map((r) => `${S(roleLabel(r), 80)}${r.start ? ` (${S(r.start, 12)} to ${S(r.end || '', 12)}${r.months ? `, ${duration(r.months)}` : ''})` : ''}`).join('; ')}`)
    if (dossier.field_switch) lines.push('- Career move: most of those years are in a different field; ask about the transition, not only the new field.')
    if (dossier.leadership_signals) lines.push('- Has led or mentored people, according to the résumé.')
    const sk = asArray(dossier.skills).slice(0, skills).map((s) => S(s, 30)).filter(Boolean)
    if (sk.length) lines.push(`- Works with: ${sk.join(', ')}`)
    const ach = asArray(dossier.achievements).slice(0, achievements).map((a) => `"${S(a, 150)}"`).filter((a) => a.length > 2)
    if (ach.length) lines.push(`- Résumé claims worth probing: ${ach.join('; ')}`)
    if (extras) {
      const bits = []
      const pr = asArray(dossier.projects).slice(0, 3).map((p) => S(p, 60)).filter(Boolean)
      const ce = asArray(dossier.certifications).slice(0, 3).map((c) => S(c, 60)).filter(Boolean)
      const ind = asArray(dossier.industries).slice(0, 3).map((i) => S(i, 30)).filter(Boolean)
      if (pr.length) bits.push(`Projects: ${pr.join(', ')}`)
      if (ce.length) bits.push(`Certifications: ${ce.join(', ')}`)
      if (ind.length) bits.push(`Industries: ${ind.join(', ')}`)
      if (bits.length) lines.push(`- ${bits.join('. ')}`)
    }
    return lines.join('\n')
  }
  // Fit the cap by dropping the least valuable detail first.
  for (const shape of [
    { previous: 4, skills: 14, achievements: 3, extras: true },
    { previous: 3, skills: 12, achievements: 3, extras: false },
    { previous: 2, skills: 10, achievements: 2, extras: false },
    { previous: 1, skills: 8, achievements: 2, extras: false },
    { previous: 1, skills: 6, achievements: 1, extras: false },
  ]) {
    const block = build(shape)
    if (block.length <= MAX_BLOCK_CHARS) return block
  }
  return `${build({ previous: 1, skills: 6, achievements: 1, extras: false }).slice(0, MAX_BLOCK_CHARS - 1)}…`
}
