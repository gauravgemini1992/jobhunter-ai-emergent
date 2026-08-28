import { aiService } from '@/services/ai/ai.service'
import { unslugify, CATEGORY_META, findCompany, findCountry, ROLES, COMPANIES } from './taxonomy'

// Coerce every content field to a string — defense against LLM object hallucination.
function toStr(v) {
  if (v == null) return ''
  if (typeof v === 'string') return v
  if (Array.isArray(v)) return v.map(toStr).join(' ')
  if (typeof v === 'object') return v.text || v.value || JSON.stringify(v)
  return String(v)
}
function arrOfStr(v, max = 20) { if (!Array.isArray(v)) return []; return v.slice(0, max).map(toStr).filter(Boolean) }
function arrOfFAQ(v) { if (!Array.isArray(v)) return []; return v.slice(0, 12).map(f => ({ q: toStr(f.q || f.question), a: toStr(f.a || f.answer) })).filter(f => f.q && f.a) }

async function generateJson(system, user) {
  const p = aiService.provider()
  return p.generateJSON({ messages: [{ role: 'system', content: system }, { role: 'user', content: user }], temperature: 0.4 })
}

// -----------------------------
// Resume Examples — /resume-examples/[role]
// -----------------------------
export async function generateResumeExample({ role }) {
  const system = `You are a senior career writer for Not Cooked Jobs. Produce an ATS-optimized RESUME EXAMPLE guide for a target role. Return STRICT JSON. Every string must be plain text, never nested objects. Never fabricate specific person names — use placeholders like "Full Name".`
  const user = `ROLE: ${role}

Return JSON EXACTLY:
{
  "title": "Resume Example for ${role} (ATS-friendly)",
  "meta_description": "120-160 character SEO meta description",
  "intro": "180-250 word intro explaining what a great ${role} resume looks like in 2026 across India, UAE, US, UK",
  "summary_example": "3-4 sentence professional summary a ${role} could use (with brackets like [Company])",
  "key_skills": [12 relevant skills],
  "bullet_examples": [8 STAR-format resume bullets tailored to ${role} — each 20-30 words, quantified with placeholders like [X%] or [$Y]],
  "ats_keywords": [20 keywords a ${role} resume must contain to pass ATS],
  "experience_sections": [{"level":"Junior|Mid|Senior", "advice": "2-3 sentence tip on what to emphasize"}],
  "common_mistakes": [6 mistakes a ${role} makes on their resume],
  "template_structure": [8 ordered section names — header, summary, key skills, experience, projects, education, certifications, etc.],
  "faqs": [6 items — {q:"...", a:"120-180 word answer"}],
  "related_roles": [5 adjacent roles a ${role} could target next]
}`
  const raw = await generateJson(system, user)
  return {
    title: toStr(raw.title) || `${role} Resume Example`,
    meta_description: toStr(raw.meta_description),
    intro: toStr(raw.intro),
    summary_example: toStr(raw.summary_example),
    key_skills: arrOfStr(raw.key_skills, 20),
    bullet_examples: arrOfStr(raw.bullet_examples, 12),
    ats_keywords: arrOfStr(raw.ats_keywords, 30),
    experience_sections: (Array.isArray(raw.experience_sections) ? raw.experience_sections : []).slice(0, 6).map(x => ({ level: toStr(x.level), advice: toStr(x.advice) })),
    common_mistakes: arrOfStr(raw.common_mistakes, 10),
    template_structure: arrOfStr(raw.template_structure, 12),
    faqs: arrOfFAQ(raw.faqs),
    related_roles: arrOfStr(raw.related_roles, 8),
  }
}

// -----------------------------
// Interview Questions — /interview-questions/[role]
// -----------------------------
export async function generateInterviewGuide({ role, company = null }) {
  const context = company ? `${role} at ${company}` : role
  const system = `You are Not Cooked Jobs' Interview Intelligence Engine. Produce a real, high-quality INTERVIEW GUIDE. Return STRICT JSON. Never fabricate confidential company processes; state assumptions clearly.`
  const user = `TARGET: ${context}

Return JSON:
{
  "title": "Top ${company ? company + ' ' : ''}${role} Interview Questions & Answers",
  "meta_description": "120-160 chars",
  "intro": "200-280 words on interview process, rounds, difficulty for ${context}",
  "process_stages": [{"stage":"Screening|Technical|Case|Manager|Culture", "detail":"3-4 sentences"}],
  "behavioral_questions": [8 items — {q, expected: "what a strong answer includes", sample_answer: "STAR-format 80-120 word answer"}],
  "technical_questions": [8 items — {q, sample_answer, tip}],
  "case_or_role_specific": [4 items — {q, sample_answer, tip}],
  "deal_breakers": [5 mistakes that get you rejected],
  "tips": [6 preparation tips specific to ${context}],
  "faqs": [6 items — {q, a}]
}`
  const raw = await generateJson(system, user)
  const q = (arr) => (Array.isArray(arr) ? arr : []).slice(0, 12).map(x => ({
    q: toStr(x.q || x.question), sample_answer: toStr(x.sample_answer || x.a || x.answer),
    expected: toStr(x.expected || ''), tip: toStr(x.tip || ''),
  })).filter(x => x.q)
  return {
    title: toStr(raw.title) || `${role} Interview Questions`,
    meta_description: toStr(raw.meta_description),
    intro: toStr(raw.intro),
    process_stages: (Array.isArray(raw.process_stages) ? raw.process_stages : []).map(x => ({ stage: toStr(x.stage), detail: toStr(x.detail) })),
    behavioral_questions: q(raw.behavioral_questions),
    technical_questions: q(raw.technical_questions),
    case_or_role_specific: q(raw.case_or_role_specific),
    deal_breakers: arrOfStr(raw.deal_breakers, 10),
    tips: arrOfStr(raw.tips, 10),
    faqs: arrOfFAQ(raw.faqs),
  }
}

// -----------------------------
// Career Roadmap — /career-roadmap/[role]
// -----------------------------
export async function generateCareerRoadmapContent({ role }) {
  const system = `You are Not Cooked Jobs' Career Roadmap Engine. Produce a public career-progression guide. Return STRICT JSON. Realistic timelines for India, UAE, US, UK, EU.`
  const user = `ROLE: ${role}

Return JSON:
{
  "title": "How to become a ${role} — Career Roadmap 2026",
  "meta_description": "120-160 chars",
  "intro": "200-260 words",
  "stages": [
    { "level": "Junior (0-2 yrs)", "skills": [8 skills], "tools": [6 tools], "outcomes": [4 outcomes], "typical_salary_inr": "e.g. ₹6–12 LPA" },
    { "level": "Mid (2-5 yrs)", "skills": [8], "tools": [6], "outcomes": [4], "typical_salary_inr": "..." },
    { "level": "Senior (5-8 yrs)", "skills": [8], "tools": [6], "outcomes": [4], "typical_salary_inr": "..." },
    { "level": "Lead / Manager (8+ yrs)", "skills": [8], "tools": [6], "outcomes": [4], "typical_salary_inr": "..." }
  ],
  "learning_resources": [{"kind":"Course|Book|YouTube|Cert", "name":"...", "why":"1 sentence"}],
  "certifications": [{"name": "...", "provider":"...", "why":"1 sentence"}],
  "lateral_moves": [5 adjacent roles],
  "tips": [6],
  "faqs": [6 items — {q,a}]
}`
  const raw = await generateJson(system, user)
  const stages = (Array.isArray(raw.stages) ? raw.stages : []).slice(0, 6).map(s => ({
    level: toStr(s.level), skills: arrOfStr(s.skills, 12), tools: arrOfStr(s.tools, 12),
    outcomes: arrOfStr(s.outcomes, 8), typical_salary_inr: toStr(s.typical_salary_inr),
  }))
  return {
    title: toStr(raw.title) || `${role} Career Roadmap`,
    meta_description: toStr(raw.meta_description),
    intro: toStr(raw.intro),
    stages,
    learning_resources: (Array.isArray(raw.learning_resources) ? raw.learning_resources : []).map(x => ({ kind: toStr(x.kind), name: toStr(x.name), why: toStr(x.why) })).slice(0, 15),
    certifications: (Array.isArray(raw.certifications) ? raw.certifications : []).map(x => ({ name: toStr(x.name), provider: toStr(x.provider), why: toStr(x.why) })).slice(0, 15),
    lateral_moves: arrOfStr(raw.lateral_moves, 8),
    tips: arrOfStr(raw.tips, 10),
    faqs: arrOfFAQ(raw.faqs),
  }
}

// -----------------------------
// Salary Guide — /salary/[role]-[country]
// -----------------------------
export async function generateSalaryGuide({ role, country }) {
  const c = findCountry(country) || { code: 'in', label: 'India', currency: 'INR', symbol: '₹' }
  const system = `You are Not Cooked Jobs' Salary Intelligence Engine. Produce a public SALARY GUIDE. Return STRICT JSON. Use ranges, not exact numbers. Cite that data is 2025-2026 industry-reported.`
  const user = `ROLE: ${role}
COUNTRY: ${c.label} (${c.currency})

Return JSON:
{
  "title": "${role} Salary in ${c.label} 2026 — Ranges, Levels, Trends",
  "meta_description": "120-160 chars",
  "intro": "200-260 words on the ${role} salary landscape in ${c.label}",
  "ranges": [
    { "level": "Junior (0-2 yrs)", "low": "${c.symbol}...", "median": "${c.symbol}...", "high": "${c.symbol}...", "note": "1 line" },
    { "level": "Mid (2-5 yrs)", "low":"...", "median":"...", "high":"...", "note":"..." },
    { "level": "Senior (5-8 yrs)", "low":"...", "median":"...", "high":"...", "note":"..." },
    { "level": "Lead+ (8+ yrs)", "low":"...", "median":"...", "high":"...", "note":"..." }
  ],
  "by_company_tier": [
    { "tier": "FAANG / Big Tech", "median":"${c.symbol}...", "note":"1 line" },
    { "tier": "Unicorn Startup",  "median":"...", "note":"..." },
    { "tier": "IT Services",      "median":"...", "note":"..." },
    { "tier": "Consulting",       "median":"...", "note":"..." }
  ],
  "factors_that_boost_pay": [8 factors],
  "negotiation_tips": [8 tips],
  "faqs": [6 items — {q,a}]
}`
  const raw = await generateJson(system, user)
  return {
    title: toStr(raw.title) || `${role} Salary in ${c.label}`,
    meta_description: toStr(raw.meta_description),
    country: c,
    intro: toStr(raw.intro),
    ranges: (Array.isArray(raw.ranges) ? raw.ranges : []).map(r => ({ level: toStr(r.level), low: toStr(r.low), median: toStr(r.median), high: toStr(r.high), note: toStr(r.note) })).slice(0, 8),
    by_company_tier: (Array.isArray(raw.by_company_tier) ? raw.by_company_tier : []).map(t => ({ tier: toStr(t.tier), median: toStr(t.median), note: toStr(t.note) })).slice(0, 10),
    factors_that_boost_pay: arrOfStr(raw.factors_that_boost_pay, 12),
    negotiation_tips: arrOfStr(raw.negotiation_tips, 12),
    faqs: arrOfFAQ(raw.faqs),
  }
}

// -----------------------------
// Company Intelligence — /company/[slug]
// -----------------------------
export async function generateCompanyGuide({ slug }) {
  const co = findCompany(slug)
  if (!co) return null
  const system = `You are Not Cooked Jobs' Company Intelligence Engine. Produce a factual, non-defamatory company guide for candidates. Return STRICT JSON. Base facts on publicly available information; use ranges and clear qualifiers when uncertain.`
  const user = `COMPANY: ${co.name} (${co.hq}, ${co.industry})

Return JSON:
{
  "title": "${co.name} Careers 2026 — Hiring, Interviews, Salaries, Resume Tips",
  "meta_description": "120-160 chars",
  "intro": "220-300 words on ${co.name}'s business, scale, culture at a high level",
  "hiring_trends": [6 bullet trends],
  "tech_stack": [12 typical tools/languages/frameworks used],
  "popular_roles": [10 role names commonly open at ${co.name}],
  "interview_process": [{"stage":"...", "detail":"3-4 sentences"}, ... 4-6 stages],
  "salary_snapshot": {
    "junior":"...", "mid":"...", "senior":"...", "principal":"...", "note":"1 line qualifier"
  },
  "resume_tips": [8 things a resume must show to get interviewed at ${co.name}],
  "interview_tips": [8 preparation tips],
  "why_you_might_love_it": [5 items],
  "watchouts": [5 items],
  "faqs": [6 items — {q,a}]
}`
  const raw = await generateJson(system, user)
  return {
    company: co,
    title: toStr(raw.title) || `${co.name} Careers`,
    meta_description: toStr(raw.meta_description),
    intro: toStr(raw.intro),
    hiring_trends: arrOfStr(raw.hiring_trends, 12),
    tech_stack: arrOfStr(raw.tech_stack, 20),
    popular_roles: arrOfStr(raw.popular_roles, 15),
    interview_process: (Array.isArray(raw.interview_process) ? raw.interview_process : []).map(x => ({ stage: toStr(x.stage), detail: toStr(x.detail) })).slice(0, 8),
    salary_snapshot: {
      junior: toStr(raw.salary_snapshot?.junior),
      mid: toStr(raw.salary_snapshot?.mid),
      senior: toStr(raw.salary_snapshot?.senior),
      principal: toStr(raw.salary_snapshot?.principal),
      note: toStr(raw.salary_snapshot?.note),
    },
    resume_tips: arrOfStr(raw.resume_tips, 12),
    interview_tips: arrOfStr(raw.interview_tips, 12),
    why_you_might_love_it: arrOfStr(raw.why_you_might_love_it, 8),
    watchouts: arrOfStr(raw.watchouts, 8),
    faqs: arrOfFAQ(raw.faqs),
  }
}

// Router: single entry point for the SEO service to call.
export async function generateForCategory({ category, slug }) {
  if (category === 'resume-examples') return generateResumeExample({ role: unslugify(slug) })
  if (category === 'interview-questions') return generateInterviewGuide({ role: unslugify(slug) })
  if (category === 'career-roadmap') return generateCareerRoadmapContent({ role: unslugify(slug) })
  if (category === 'salary') {
    const { splitSalarySlug } = await import('./taxonomy')
    const parts = splitSalarySlug(slug); if (!parts) throw new Error('Invalid salary slug')
    return generateSalaryGuide({ role: unslugify(parts.roleSlug), country: parts.country })
  }
  if (category === 'company') return generateCompanyGuide({ slug })
  throw new Error(`Unknown category: ${category}`)
}
