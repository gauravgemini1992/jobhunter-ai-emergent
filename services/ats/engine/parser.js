// Resume + JD parser. Pure functions, no I/O.
import { SECTION_PATTERNS, SKILL_INDEX, SKILL_TAXONOMY, STOPWORDS, CERTIFICATION_HINTS } from './dictionaries.js'

export function normalize(text) {
  return String(text || '').replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ').replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[ \t]+/g, ' ').trim()
}

export function tokenize(text) {
  return normalize(text).toLowerCase().split(/[^a-z0-9+#.]+/i).filter(w => w && w.length > 1)
}

export function contentTokens(text) { return tokenize(text).filter(t => !STOPWORDS.has(t)) }

export function sentences(text) {
  return normalize(text).split(/(?<=[.!?])\s+(?=[A-Z])/).map(s => s.trim()).filter(Boolean)
}

export function bullets(text) {
  const lines = normalize(text).split('\n').map(l => l.trim())
  return lines.filter(l => /^[\u2022\-\*⁃]\s+/.test(l)).map(l => l.replace(/^[\u2022\-\*⁃]\s+/, ''))
}

// Detect line-level section boundaries. Returns { summary: '...', experience: '...', ... }.
export function detectSections(text) {
  const norm = normalize(text)
  const lines = norm.split('\n')
  const sections = {}
  let currentKey = 'header'
  sections[currentKey] = []
  for (const raw of lines) {
    const line = raw.trim()
    let matched = null
    for (const { key, re } of SECTION_PATTERNS) {
      if (re.test(line) && line.length <= 60) { matched = key; break }
    }
    if (matched) {
      currentKey = matched
      if (!sections[currentKey]) sections[currentKey] = []
    } else {
      if (!sections[currentKey]) sections[currentKey] = []
      sections[currentKey].push(raw)
    }
  }
  const out = {}
  for (const k of Object.keys(sections)) out[k] = sections[k].join('\n').trim()
  return out
}

// Extract contact fields.
export function extractContact(text) {
  const email = (text.match(/[\w.+-]+@[\w-]+\.[\w.-]+/) || [null])[0]
  const phone = (text.match(/(?<![a-z0-9])(\+?\d[\d\s\-().]{7,}\d)(?![a-z0-9])/i) || [null])[0]
  const linkedin = (text.match(/(?:https?:\/\/)?(?:www\.)?linkedin\.com\/[^\s)]+/i) || [null])[0]
  const github = (text.match(/(?:https?:\/\/)?(?:www\.)?github\.com\/[^\s)]+/i) || [null])[0]
  const portfolio = (text.match(/(?:https?:\/\/)?(?!(?:www\.)?(?:linkedin|github)\.com)[a-z0-9-]+\.[a-z]{2,}(?:\/[^\s)]*)?/i) || [null])[0]
  return { email, phone, linkedin, github, portfolio }
}

// Extract dated employment ranges. Returns rough month counts.
export function extractEmploymentDates(text) {
  const monthMap = { jan:1,feb:2,mar:3,apr:4,may:5,jun:6,jul:7,aug:8,sep:9,sept:9,oct:10,nov:11,dec:12 }
  const re = /(?:(jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*\s+)?(\d{4})\s*[\u2013\u2014\-to]+\s*(?:(jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*\s+)?(\d{4}|present|current|now)/gi
  const ranges = []
  let m
  while ((m = re.exec(text)) !== null) {
    const startMonth = m[1] ? (monthMap[m[1].toLowerCase()] || 1) : 1
    const startYear  = Number(m[2])
    const isPresent  = /present|current|now/i.test(m[4])
    const endYear    = isPresent ? new Date().getFullYear() : Number(m[4])
    const endMonth   = isPresent ? new Date().getMonth() + 1 : (m[3] ? (monthMap[m[3].toLowerCase()] || 12) : 12)
    if (Number.isFinite(startYear) && Number.isFinite(endYear) && endYear >= startYear && endYear - startYear < 60) {
      const months = (endYear - startYear) * 12 + (endMonth - startMonth) + 1
      ranges.push({ startYear, startMonth, endYear, endMonth, months, isPresent })
    }
  }
  return ranges
}

// Extract skills mentioned in the text using the skill dictionary.
export function extractSkills(text) {
  const lower = normalize(text).toLowerCase()
  const found = new Map()
  for (const s of SKILL_TAXONOMY) {
    for (const alias of s.aliases) {
      // Word boundary but allow +/#/. inside (C++, C#, .NET)
      const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const re = new RegExp(`(?:^|[^a-z0-9+#.])${escaped}(?=$|[^a-z0-9+#.])`, 'i')
      if (re.test(lower)) {
        const prev = found.get(s.canon) || { canon: s.canon, cat: s.cat, count: 0, aliases: new Set() }
        prev.count += (lower.match(new RegExp(escaped, 'gi')) || []).length
        prev.aliases.add(alias)
        found.set(s.canon, prev)
      }
    }
  }
  return Array.from(found.values()).map(f => ({ ...f, aliases: Array.from(f.aliases) }))
}

// Extract certifications hinted in the text.
export function extractCertifications(text) {
  const lower = normalize(text).toLowerCase()
  const found = []
  for (const hint of CERTIFICATION_HINTS) {
    if (lower.includes(hint)) found.push(hint)
  }
  return found
}

// Extract quantified facts (e.g., "reduced latency by 30%", "grew revenue $2M").
export function extractQuantifiedFacts(text) {
  const facts = []
  for (const b of bullets(text)) {
    const metric = b.match(/(\d[\d,\.]*\s*(?:%|k|m|bn?|million|billion|users?|customers?|hours?|minutes?|seconds?|ms|rps|qps|ops|orders?|leads?|reqs?|requests?|dollars?|\$)+)/i)
    if (metric) facts.push({ bullet: b, metric: metric[0] })
  }
  return facts
}

// Extract the top TF-IDF-ish keywords from text (per-doc, no corpus). Suitable
// for finding the salient nouns of a JD.
export function topKeywords(text, { limit = 30, minLen = 3 } = {}) {
  const toks = contentTokens(text).filter(t => t.length >= minLen && !/^\d+$/.test(t))
  const counts = new Map()
  for (const t of toks) counts.set(t, (counts.get(t) || 0) + 1)
  // De-boost extremely common resume words.
  const commonResume = new Set(['team','company','role','job','work','role','experience','years','skills','across','various','multiple','include','including','ability','strong','good','excellent'])
  const scored = Array.from(counts.entries()).filter(([w]) => !commonResume.has(w))
  scored.sort((a, b) => b[1] - a[1])
  return scored.slice(0, limit).map(([w, c]) => ({ term: w, count: c }))
}

// Extract the block of text following a section-like header (e.g. "Required
// Qualifications:", "Responsibilities:") up through the next blank line.
//
// NOTE: prior to Phase 5 this used `[^\n]{0,600}` after the header match,
// which only ever captured the remainder of the *same line* as the header --
// for the extremely common JD shape where the header is its own line and the
// actual list follows on subsequent lines (e.g. "Required Qualifications:\n-
// 5+ years Python\n- AWS experience"), that pattern captured an empty or
// near-empty string every time. Fixed here to walk forward from the header to
// the next blank line (or a length cap), which actually captures the list.
function extractHintBlock(text, headerRe, { maxLen = 2000 } = {}) {
  const m = text.match(headerRe)
  if (!m) return ''
  const start = m.index + m[0].length
  const rest = text.slice(start, start + maxLen)
  const blankLine = rest.match(/\n[ \t]*\n/)
  const block = blankLine ? rest.slice(0, blankLine.index) : rest
  return block.trim()
}

// Split an extracted hint block into individual line-level statements
// (bullets or plain lines), stripping bullet markers.
export function splitHintLines(block) {
  return String(block || '')
    .split('\n')
    .map(l => l.replace(/^[•\-\*⁃]\s*/, '').trim())
    .filter(l => l.length > 3)
}

// Detect JD-required skills using both dictionary + top-keywords fallback.
export function parseJobDescription(jdText) {
  const norm = normalize(jdText || '')
  const dictSkills = extractSkills(norm)
  const kws = topKeywords(norm, { limit: 40 })
  const priority = extractHintBlock(norm, /(?:required|must[- ]have|essential)(?:\s+qualifications|\s+skills)?\s*:?/i)
  const preferred = extractHintBlock(norm, /(?:nice[- ]to[- ]have|preferred(?:\s+qualifications)?|bonus|plus)\s*:?/i)
  const responsibilities = extractHintBlock(norm, /(?:responsibilities|what you.?ll do|key duties|day.?to.?day|role overview)\s*:?/i, { maxLen: 2500 })
  const yearsMatch = norm.match(/(\d+)\s*\+?\s*(?:years|yrs)\b/i)
  const yearsRequired = yearsMatch ? Number(yearsMatch[1]) : null

  // Tier each dictionary skill as required / preferred / unspecified using the
  // hint blocks above -- previously this data was extracted (required_hint /
  // preferred_hint) but never actually consumed by any analyzer, so every JD
  // skill was implicitly treated as equally "required."
  const requiredCanon = new Set(extractSkills(priority).map(s => s.canon))
  const preferredCanon = new Set(extractSkills(preferred).map(s => s.canon))
  const dictSkillsTiered = dictSkills.map(s => ({
    ...s,
    tier: requiredCanon.has(s.canon) ? 'required' : (preferredCanon.has(s.canon) ? 'preferred' : 'unspecified'),
  }))

  return {
    normalized: norm,
    dict_skills: dictSkillsTiered,
    top_keywords: kws,
    required_hint: priority.trim(),
    preferred_hint: preferred.trim(),
    responsibilities_hint: responsibilities.trim(),
    years_required: yearsRequired,
  }
}

export function contentHash(str) {
  // Simple djb2 hash; only used for caching keys along with sha256 elsewhere.
  let h = 5381; for (let i = 0; i < str.length; i++) h = ((h << 5) + h) + str.charCodeAt(i)
  return (h >>> 0).toString(36)
}
