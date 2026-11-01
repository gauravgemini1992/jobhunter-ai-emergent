// services/interview/question-fallbacks.js: the question the interview asks when the model's question is rejected twice
// or the model is unavailable. It is built from the candidate's own résumé (their employer, role, project, work
// claim or tools), so even the safety net is specific to the person -- and it is checked by the same question
// checker as everything else, so it can never be a stock question, never name an employer that is not on the
// résumé, and never leave the candidate stuck.
//
// What these tests pin:
//   - every competency x interview type x level x kind of résumé gets a question that passes the checker
//   - it uses what the résumé really says, and nothing it does not say
//   - the type's meaning is kept (technical is not behavioural, scenario is hypothetical, HR stays HR)
//   - it varies with the seed, never repeats a question already asked, and never throws
//   - follow-ups are built on the candidate's own words, and a point that is not in the answer is refused
import { createSuite } from './internal-avatar-test-kit.mjs'
import {
  FALLBACK_BASES, spokenLabel, cleanPhrase, coreAskOf, buildGroundedPrimary, buildGroundedFollowUp,
} from '../../services/interview/question-fallbacks.js'
import { validateQuestion } from '../../services/interview/question-validator.js'
import { buildCandidateDossier } from '../../services/interview/candidate-dossier.js'
import { COMPETENCY_LIBRARY, INTERVIEW_QUESTION_TYPES, getCompetency, lintQuestionTextForCategoryDrift } from '../../services/interview/competency-matrix.js'

const t = createSuite('question-fallbacks')
const NOW = new Date('2026-11-15T00:00:00Z')

// ---- fixtures: real dossiers built from realistic profiles ------------------------------------------------------
const PROFILE = {
  full_name: 'Priya Nair', seniority: 'senior', years_experience: 9,
  industries: ['Fintech', 'E-commerce'],
  skills: ['Distributed systems', 'API design'], technologies: ['Java', 'Kafka', 'PostgreSQL', 'Kubernetes'], tools: ['Terraform', 'Grafana'],
  experience: [
    { company: 'ShopKart', title: 'Software Engineer', start: 'Jul 2017', end: 'Feb 2021', bullets: ['Built the order-tracking service used by 2M customers', 'Reduced checkout errors by 35% by adding idempotency keys'] },
    { company: 'Finlytics', title: 'Senior Backend Engineer', start: 'Mar 2021', end: 'Present', bullets: ['Cut settlement API p99 latency from 1.8s to 420ms using async batching on Kafka', 'Led the migration of 14 services from VMs to Kubernetes', 'Mentored 4 engineers'] },
  ],
  certifications: [{ name: 'AWS Certified Solutions Architect', issuer: 'AWS', year: '2022' }],
  projects: [{ name: 'Ledger reconciliation engine', description: 'Nightly reconciliation of 40M rows', tech: ['Java', 'Spark'] }],
  achievements: ['Spot award for the 2023 payments launch'],
}
const dossierOf = (careerProfile, targetRole, roleFamilyLabel) => buildCandidateDossier({ careerProfile, resumeText: '', targetRole, roleFamilyLabel, now: NOW })

const RICH = dossierOf(PROFILE, 'Senior Backend Engineer', 'Engineering')
const ROLE_ONLY = dossierOf({ experience: [{ company: 'Finlytics', title: 'Senior Backend Engineer', start: 'Mar 2021', end: 'Present', bullets: [] }] }, 'Senior Backend Engineer', 'Engineering')
const BETWEEN = dossierOf({ experience: [{ company: 'OldCo', title: 'Account Manager', start: 'Jan 2020', end: 'Feb 2026', bullets: [] }] }, 'Account Manager', 'Sales')
const SWITCHER = dossierOf({ years_experience: 11, experience: [{ company: 'LogiCorp', title: 'Operations Manager', start: 'Jan 2016', end: 'May 2025', bullets: [] }, { company: 'DataCo', title: 'Data Analyst', start: 'Jun 2025', end: 'Present', bullets: [] }] }, 'Senior Data Analyst', 'Data / ML')
const STUDENT = dossierOf({ skills: ['Python', 'SQL'], projects: [{ name: 'Campus bus tracker', description: 'A live map of the college buses' }] }, 'Data Analyst', 'Data / ML')
const EMPTY = buildCandidateDossier({})
t.ok(RICH.has_data && ROLE_ONLY.has_data && BETWEEN.has_data && STUDENT.has_data, 'the fixtures have data')
t.ok(SWITCHER.field_switch === true, 'the career switcher fixture really is a field switch')
t.eq(BETWEEN.employment_status, 'between_roles', 'the between-roles fixture really is between roles')
t.ok(!EMPTY.has_data, 'the empty fixture has no data')

const deepFreeze = (o) => { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); for (const v of Object.values(o)) deepFreeze(v) } return o }
const issuesOf = (r, opts) => validateQuestion({ text: r.text, kind: 'primary', ...opts }).issues
const codes = (issues) => issues.map((i) => i.code)
const lib = (id) => getCompetency(id)

// ---------------------------------------------------------------------------------------------------------------
t.section('saying a competency label out loud')
t.eq(spokenLabel('Ownership'), 'ownership', 'plain label')
t.eq(spokenLabel('Leadership & Influence'), 'leadership and influence', '& is spoken as "and"')
t.eq(spokenLabel('Data Analysis & SQL'), 'data analysis and SQL', 'an acronym keeps its capitals')
t.eq(spokenLabel('Experiment Design (A/B Testing)'), 'experiment design', 'a bracketed note is dropped')
t.eq(spokenLabel('Channel Expertise (SEO/Paid/Social/etc.)'), 'channel expertise', 'a bracketed list is dropped')
t.eq(spokenLabel('Program/Project Management'), 'program or project management', 'a slash between words is "or"')
t.eq(spokenLabel('P&L Ownership'), 'P&L ownership', 'P&L stays P&L')
t.eq(spokenLabel('ML Modeling'), 'ML modeling', 'ML stays upper case')
t.eq(spokenLabel('QBR & Executive Reporting'), 'QBR and executive reporting', 'QBR stays upper case')
t.eq(spokenLabel('Decision-Making Under Uncertainty'), 'decision-making under uncertainty', 'a hyphenated word stays hyphenated')
t.eq(spokenLabel('API Design'), 'API design', 'API')
t.eq(spokenLabel(''), '', 'empty')
t.eq(spokenLabel(null), '', 'null')
t.eq(spokenLabel(42), '', 'a number is not a label')
for (const [id, c] of Object.entries(COMPETENCY_LIBRARY)) {
  const s = spokenLabel(c.label)
  if (!s || /[()&/]/.test(s.replace('P&L', '')) || /\s{2,}/.test(s)) t.ok(false, `${id}: "${c.label}" is spoken as "${s}"`)
}
t.ok(true, 'every label in the competency library is spoken cleanly (no brackets, slashes or double spaces)')

// ---------------------------------------------------------------------------------------------------------------
t.section('cleaning a phrase taken from a résumé or an answer')
t.eq(cleanPhrase('  “Cut p99 latency by 40%.”  '), 'Cut p99 latency by 40%', 'wrapping quotes and the final full stop go')
t.eq(cleanPhrase('the "dedupe" table'), "the 'dedupe' table", 'inner double quotes become single quotes')
t.eq(cleanPhrase('line one\nline   two\t!'), 'line one line two', 'new lines and spaces collapse; a trailing mark goes')
t.eq(cleanPhrase('x'), '', 'one character is not a phrase')
t.eq(cleanPhrase(''), '', 'empty')
t.eq(cleanPhrase(null), '', 'null')
t.eq(cleanPhrase(7), '', 'a number')
t.eq(cleanPhrase('....'), '', 'only punctuation')
t.eq(cleanPhrase('12345'), '', 'digits only carry no meaning')
{
  const long = 'Cut settlement API p99 latency from 1.8s to 420ms using async batching on Kafka, and led the migration of 14 services from VMs to Kubernetes'
  const c = cleanPhrase(long, { max: 90 })
  t.ok(c.length <= 90 && c.length >= 40, `a long phrase is cut to fit (${c.length} characters)`)
  t.ok(long.startsWith(c), 'the cut is a clean beginning of the phrase')
  t.ok(!/[,;]$/.test(c) && !/\b(?:and|or|to|of|the|a|by|with|for|in|on|from|using)$/i.test(c), 'it does not end on a comma or a joining word')
  const noBreak = cleanPhrase('a'.repeat(200), { max: 60 })
  t.ok(noBreak.length <= 60, 'a phrase with no spaces is still cut')
  t.eq(cleanPhrase('Migrated the billing service and the reporting service and the notification service in one quarter', { max: 40 }).length <= 40, true, 'cut on a word boundary at the limit')
}

// ---------------------------------------------------------------------------------------------------------------
t.section('the question being restated')
t.eq(coreAskOf('Your payment ledger drifts after retries. How would you keep it consistent while consumers retry?'), 'How would you keep it consistent while consumers retry?', 'the last question is the core')
t.eq(coreAskOf('How did you redesign the settlement flow?'), 'How did you redesign the settlement flow?', 'one sentence stays as it is')
t.eq(coreAskOf('Walk me through how you handled the migration. What would you change now?'), 'What would you change now?', 'the last question wins')
t.eq(coreAskOf('Walk me through how you handled the migration.'), 'Walk me through how you handled the migration.', 'no question mark: the last sentence')
t.eq(coreAskOf('x'.repeat(400) + '?'), '', 'too long to restate')
t.eq(coreAskOf(''), '', 'empty')
t.eq(coreAskOf(null), '', 'null')

// ---------------------------------------------------------------------------------------------------------------
t.section('a first question from a full résumé')
{
  const comp = lib('scalability_and_performance')
  const base = { competency: comp, type: 'technical', tier: 'senior', dossier: RICH, role: 'Senior Backend Engineer', family: 'Engineering', seed: 'sess-1:2' }
  const r = buildGroundedPrimary(base)
  t.ok(r.ok, 'a question is produced', JSON.stringify(r.rejected))
  t.ok(FALLBACK_BASES.includes(r.basis), `its basis is a known one (${r.basis})`)
  t.eq(Object.keys(r), ['ok', 'text', 'basis', 'anchor', 'tried', 'rejected'], 'the result has a fixed shape')
  t.ok(r.text.length >= 60 && r.text.length <= 420, `a spoken length (${r.text.length} characters)`)
  t.eq((r.text.match(/\?/g) || []).length, 1, 'it asks exactly one question')
  const ctx = { type: 'technical', tier: 'senior', family: 'Engineering', dossier: RICH, allowTerms: ['Senior Backend Engineer'] }
  t.eq(issuesOf(r, ctx), [], 'the question checker finds nothing at all to say about it')
  const facts = ['Finlytics', 'ShopKart', 'Senior Backend Engineer', 'Ledger reconciliation engine', 'Cut settlement API', 'Led the migration', 'Reduced checkout errors', 'Built the order-tracking', 'Kafka', 'Java', 'PostgreSQL', 'Kubernetes', 'Terraform', 'Grafana', 'Spot award']
  t.ok(facts.some((f) => r.text.includes(f)), 'it uses something the résumé really says', r.text)
  t.ok(r.text.toLowerCase().includes('scalability and performance'), 'and it is about the competency being probed')
  t.eq(buildGroundedPrimary(base), r, 'the same seed gives exactly the same question')
  const texts = new Set(Array.from({ length: 16 }, (_, i) => buildGroundedPrimary({ ...base, seed: `sess-1:${i}` }).text))
  t.ok(texts.size >= 4, `different seeds give different questions (${texts.size} different of 16)`)
  const bases = new Set(Array.from({ length: 24 }, (_, i) => buildGroundedPrimary({ ...base, seed: `s:${i}` }).basis))
  t.ok(bases.size >= 3, `and lean on different parts of the résumé (${[...bases].join(', ')})`)
  const again = buildGroundedPrimary({ ...base, priorQuestions: [r.text] })
  t.ok(again.ok && again.text !== r.text, 'a question already asked is not asked again')
  const many = []
  for (let i = 0; i < 6; i += 1) { const x = buildGroundedPrimary({ ...base, priorQuestions: many }); many.push(x.text) }
  t.eq(new Set(many).size, 6, 'six in a row, each avoiding the earlier ones, are all different')
  const frozen = deepFreeze({ ...JSON.parse(JSON.stringify({ ...base, competency: comp, dossier: RICH })), priorQuestions: ['Walk me through how you sized the consumer group for the nightly batch.'] })
  let threw = false
  try { buildGroundedPrimary(frozen) } catch { threw = true }
  t.ok(!threw, 'it never changes the inputs it is given')
}

// ---------------------------------------------------------------------------------------------------------------
t.section('the interview type keeps its meaning')
{
  const pick = { technical: 'system_design_architecture', behavioral: 'ownership', hr: 'career_motivation', scenario: 'production_incident_response' }
  for (const type of INTERVIEW_QUESTION_TYPES) {
    const comp = lib(pick[type])
    let drift = 0
    let invalid = 0
    for (let i = 0; i < 24; i += 1) {
      for (const dossier of [RICH, ROLE_ONLY, EMPTY]) {
        const r = buildGroundedPrimary({ competency: comp, type, tier: 'senior', dossier, role: 'Senior Backend Engineer', family: 'Engineering', seed: `k:${i}` })
        if (!r.ok) { invalid += 1; continue }
        if (lintQuestionTextForCategoryDrift(r.text, type).suspicious) drift += 1
      }
    }
    t.eq([type, invalid, drift], [type, 0, 0], `${type}: 72 questions, all produced and none drifting into another type`)
  }
  const sc = buildGroundedPrimary({ competency: lib('production_incident_response'), type: 'scenario', tier: 'senior', dossier: RICH, role: 'Senior Backend Engineer', family: 'Engineering', seed: 'x' })
  t.ok(/\b(?:imagine|suppose)\b/i.test(sc.text), 'a scenario question is a hypothetical')
  t.ok(/\bwhy\b/i.test(sc.text), 'and asks for the reasoning')
  const tech = buildGroundedPrimary({ competency: lib('api_design'), type: 'technical', tier: 'senior', dossier: RICH, seed: 'x' })
  t.ok(!/\b(?:imagine|suppose|tell me about a time|describe a time)\b/i.test(tech.text), 'a technical question is neither a hypothetical nor a "tell me about a time"')
  const beh = buildGroundedPrimary({ competency: lib('conflict_resolution'), type: 'behavioral', tier: 'mid', dossier: RICH, seed: 'x' })
  t.ok(!/\b(?:imagine|suppose|what would you do if)\b/i.test(beh.text), 'a behavioural question is about something that really happened, not a hypothetical')
  t.ok(/\b(?:situation|when|which|what is)\b/i.test(beh.text), 'and asks about a real situation')
}

// ---------------------------------------------------------------------------------------------------------------
t.section('the level of the candidate sets the scope')
{
  const comp = lib('database_design')
  const ask = (tier, seed = 'lv') => buildGroundedPrimary({ competency: comp, type: 'technical', tier, dossier: ROLE_ONLY, seed }).text
  const seeds = ['a', 'b', 'c', 'd', 'e', 'f']
  for (const tier of ['manager', 'director', 'vp_executive']) {
    t.ok(seeds.every((s) => /\byour (?:teams?|people)\b/i.test(ask(tier, s))), `${tier}: asks about how their team handled it`)
  }
  for (const tier of ['entry', 'junior']) {
    t.ok(seeds.every((s) => /\b(?:your part|what exactly did you do|what was your)\b/i.test(ask(tier, s))), `${tier}: asks what they did themselves`)
    t.ok(seeds.every((s) => !/\b(?:trade-?off|disagreed|your team)\b/i.test(ask(tier, s))), `${tier}: does not ask for trade-offs or leadership`)
  }
  t.ok(seeds.every((s) => /\b(?:trade-?off|weigh|options|other options)\b/i.test(ask('senior', s))), 'senior: asks for the trade-off and the reasoning')
  t.ok(seeds.every((s) => /\b(?:disagree|defend|argument|settle)/i.test(ask('lead', s))), 'lead: asks about a call others disagreed on')
  t.ok(ask('entry') !== ask('senior') && ask('senior') !== ask('manager'), 'each level gets different wording')
}

// ---------------------------------------------------------------------------------------------------------------
t.section('what the résumé says decides what the question leans on')
{
  const comp = lib('ownership')
  const run = (dossier, extra = {}) => Array.from({ length: 24 }, (_, i) => buildGroundedPrimary({ competency: comp, type: 'behavioral', tier: 'mid', dossier, seed: `d:${i}`, ...extra }))
  const rolesOnly = run(ROLE_ONLY)
  t.ok(rolesOnly.every((r) => r.ok), 'a résumé with only a role still gives a question every time')
  t.ok(rolesOnly.some((r) => r.basis === 'role' && r.text.includes('Finlytics') && r.text.includes('Senior Backend Engineer')), 'and it uses that role and employer')
  t.ok(rolesOnly.every((r) => !/undefined|null|\[object/.test(r.text)), 'with no stray "undefined" or "null"')

  const between = run(BETWEEN)
  const betweenRole = between.find((r) => r.basis === 'role')
  t.ok(betweenRole && /\b(?:most recent|last)\b/i.test(betweenRole.text) && betweenRole.text.includes('OldCo'), 'someone between jobs is asked about their most recent role, in the past tense', betweenRole?.text)
  t.ok(between.every((r) => !/\b(?:currently|right now|at the moment) (?:work|employ)/i.test(r.text)), 'and never as if they still work there')

  const sw = run(SWITCHER, { role: 'Senior Data Analyst' })
  const swQ = sw.find((r) => r.basis === 'field_switch')
  t.ok(swQ && /different field/i.test(swQ.text) && /carr(?:y|ies) over/i.test(swQ.text), 'a career switcher is asked what carries over from the other field', swQ?.text)

  const stu = run(STUDENT, { tier: 'entry' })
  t.ok(stu.some((r) => r.basis === 'project' && r.text.includes('Campus bus tracker')), 'a student is asked about their project by name')
  t.ok(stu.every((r) => !/\b(?:your|the) .{0,40} role at\b/i.test(r.text)), 'and not about a job they never had')

  const noData = run(EMPTY, { role: 'Senior Backend Engineer' })
  t.ok(noData.every((r) => r.ok), 'with no résumé at all there is still a question')
  t.ok(noData.every((r) => r.basis === 'competency' || r.basis === 'early_career'), 'built on the competency alone')
  t.ok(noData.some((r) => r.text.includes('Senior Backend Engineer')), 'and the job being applied for')
  const none = run(EMPTY)
  t.ok(none.every((r) => r.ok && !/undefined|null|\[object|\{|\}/.test(r.text)), 'no résumé and no job title: still clean')

  const bad = buildCandidateDossier({ careerProfile: { experience: [{ company: 'Initech', title: 'Engineer', start: 'Jan 2020', end: 'Present', bullets: ['Reach me at jane.doe@example.com or +1 415 555 0100 to discuss', 'Saved [TBD] hours per week'] }] }, targetRole: 'Engineer', roleFamilyLabel: 'Engineering', now: NOW })
  const hostile = Array.from({ length: 20 }, (_, i) => buildGroundedPrimary({ competency: comp, type: 'behavioral', tier: 'mid', dossier: bad, seed: `h:${i}` }))
  t.ok(hostile.every((r) => r.ok), 'a résumé line that is unfit to read aloud never blocks the question')
  t.ok(hostile.every((r) => !/@|555|TBD/.test(r.text)), 'and is never read aloud')

  const longTitle = { ...ROLE_ONLY, roles: [{ ...ROLE_ONLY.roles[0], title: 'Senior Principal Staff Distinguished Backend Platform Reliability Infrastructure Engineer '.repeat(3), company: 'Finlytics Global Holdings International Limited Partnership '.repeat(3) }], current_title: 'x', current_employer: 'Finlytics' }
  const lt = buildGroundedPrimary({ competency: comp, type: 'behavioral', tier: 'mid', dossier: longTitle, seed: 'long' })
  t.ok(lt.ok && lt.text.length <= 420, 'very long titles still give a question that fits', `${lt.text.length}`)
  t.ok(lt.text.split(/(?<=[.?!])\s+/).every((s) => s.split(/\s+/).length <= 40), 'in short enough sentences to follow when spoken')
}

// ---------------------------------------------------------------------------------------------------------------
t.section('HR questions stay HR, and are kind about a gap in work')
{
  const hr = ['career_motivation', 'role_transition_reasoning', 'compensation_and_logistics_fit', 'culture_and_values_fit', 'long_term_career_trajectory', 'availability_and_notice_period']
  for (const id of hr) {
    const outs = []
    for (const dossier of [RICH, BETWEEN, SWITCHER, EMPTY]) {
      for (let i = 0; i < 6; i += 1) outs.push(buildGroundedPrimary({ competency: lib(id), type: 'hr', tier: 'senior', dossier, role: 'Senior Backend Engineer', seed: `${id}:${i}` }))
    }
    t.ok(outs.every((r) => r.ok), `${id}: always a question`)
    t.ok(outs.every((r) => !/\b(?:tell me about a time|design a|write a|algorithm|architecture)\b/i.test(r.text)), `${id}: no behavioural or technical wording`)
    t.ok(outs.every((r) => !/\b(?:current|previous|last) (?:salary|pay|ctc|compensation)\b/i.test(r.text)), `${id}: never asks for pay history`)
    t.ok(new Set(outs.map((r) => r.text)).size >= 3, `${id}: more than one wording`)
  }
  const tr = buildGroundedPrimary({ competency: lib('role_transition_reasoning'), type: 'hr', tier: 'mid', dossier: BETWEEN, role: 'Account Manager', seed: 'b' })
  t.ok(!/\b(?:why (?:are|did) you (?:leav|quit)|why you left)\b/i.test(tr.text), 'someone between jobs is not asked why they left')
  t.ok(!/\bleaving\b/i.test(tr.text), 'nor about "leaving"')
  const unknown = buildGroundedPrimary({ competency: { id: 'x', label: 'Relocation Readiness' }, type: 'hr', tier: 'mid', dossier: EMPTY, seed: 'u' })
  t.ok(unknown.ok && unknown.text.toLowerCase().includes('relocation readiness'), 'an HR topic the library does not know is still asked about by name')
}

// ---------------------------------------------------------------------------------------------------------------
t.section('the sweep: every competency x type x level x kind of résumé gives a question that passes')
{
  const TIERS = ['entry', 'mid', 'senior', 'manager']
  const DOSSIERS = { empty: EMPTY, role_only: ROLE_ONLY, rich: RICH, between: BETWEEN, switcher: SWITCHER, student: STUDENT }
  let cases = 0
  const failed = []
  const noisy = []
  const allowedWarn = new Set(['above_level'])
  for (const [id, c] of Object.entries(COMPETENCY_LIBRARY)) {
    for (const type of c.questionTypes.filter((q) => INTERVIEW_QUESTION_TYPES.includes(q))) {
      for (const tier of TIERS) {
        for (const [dName, dossier] of Object.entries(DOSSIERS)) {
          for (const role of ['', 'Senior Backend Engineer']) {
            cases += 1
            const seed = `${id}:${tier}:${dName}`
            const r = buildGroundedPrimary({ competency: lib(id), type, tier, dossier, role, family: 'Engineering', seed })
            if (!r.ok) { failed.push(`${id}/${type}/${tier}/${dName}/${role ? 'role' : 'norole'}: not ok ${JSON.stringify(r.rejected).slice(0, 200)}`); continue }
            const issues = issuesOf(r, { type, tier, family: 'Engineering', dossier, allowTerms: role ? [role] : [] })
            const blocks = issues.filter((i) => i.severity === 'block')
            if (blocks.length) { failed.push(`${id}/${type}/${tier}/${dName}: ${codes(blocks).join(',')}: ${r.text}`); continue }
            const warns = issues.filter((i) => !allowedWarn.has(i.code) && !(i.code === 'generic_primary' && !dossier.has_data && !role))
            if (warns.length) noisy.push(`${id}/${type}/${tier}/${dName}/${role ? 'role' : 'norole'}: ${codes(warns).join(',')}: ${r.text}`)
            if (r.text.length > 420 || (r.text.match(/\?/g) || []).length !== 1 || /undefined|null|NaN|\[object|\{|\}/.test(r.text)) failed.push(`${id}/${type}/${tier}/${dName}: malformed: ${r.text}`)
          }
        }
      }
    }
  }
  t.ok(cases > 3000, `${cases} cases swept`)
  t.eq(failed.slice(0, 8), [], `every case produced a question that passes the checker (${failed.length} did not)`)
  t.eq(noisy.slice(0, 8), [], `and none of them has even a warning (${noisy.length} did)`)
}

// ---------------------------------------------------------------------------------------------------------------
t.section('bad input never throws, and never gives a half-question')
{
  const comp = lib('ownership')
  for (const bad of [undefined, null, {}, 5, 'x', [], { competency: 5 }, { competency: comp }, { competency: comp, type: 'nonsense' }, { competency: { label: '' }, type: 'behavioral' }, { competency: comp, type: 'behavioral', dossier: 'text', priorQuestions: 'x', tier: {}, seed: {} }]) {
    let r
    try { r = buildGroundedPrimary(bad) } catch (e) { r = { threw: String(e) } }
    t.ok(!r.threw, `buildGroundedPrimary(${JSON.stringify(bad)?.slice(0, 40)}) does not throw`)
    if (!r.ok) t.eq([r.ok, r.text, r.basis], [false, '', 'none'], '... and a failure is empty, never half a question')
  }
  const junk = buildGroundedPrimary({ competency: comp, type: 'behavioral', dossier: { has_data: true, roles: 'x', skills: 7, projects: [null, 4, {}], achievements: [{}, 3, ''] }, tier: 'mid', seed: 1 })
  t.ok(junk.ok, 'a malformed dossier is treated as having nothing usable')
}

// ---------------------------------------------------------------------------------------------------------------
t.section('follow-ups are built on the candidate\'s own words')
{
  const ANSWER = 'We hit duplicate settlements after consumer rebalances during deploys, so I added idempotency keys at the ledger write and cut the retry storm by 40%. The dedupe table in Postgres was the part I owned. I chose Kafka over RabbitMQ because we needed replay.'
  const PREV = 'How did you redesign the settlement flow?'
  const base = { type: 'technical', tier: 'senior', family: 'Engineering', dossier: RICH, answerText: ANSWER, previousQuestion: PREV, priorQuestions: [PREV], seed: 'f:1' }
  const cases = [
    ['drill_down', 'idempotency keys at the ledger write', 'claim'],
    ['drill_down', 'cut the retry storm by 40%', 'metric'],
    ['challenge', 'chose Kafka over RabbitMQ', 'decision'],
    ['probe_gap', 'how the dedupe table is cleaned up', 'gap'],
    ['clarify_conflict', 'the dedupe table in Postgres', 'conflict'],
  ]
  for (const [move, anchor, kind] of cases) {
    const r = buildGroundedFollowUp({ ...base, move, hook: { kind, anchor } })
    t.ok(r.ok, `${move} on "${anchor}": a follow-up is produced`, JSON.stringify(r.rejected))
    t.eq(Object.keys(r), ['ok', 'text', 'basis', 'anchor', 'tried', 'rejected'], `${move}: the same result shape`)
    t.eq(r.basis, move, `${move}: the basis is the move`)
    t.eq((r.text.match(/\?/g) || []).length, 1, `${move}: exactly one question`)
    const stems = anchor.toLowerCase().split(/\W+/).filter((w) => w.length >= 5)
    t.ok(stems.some((w) => r.text.toLowerCase().includes(w)), `${move}: it names the point (${stems.join(', ')})`, r.text)
    const v = validateQuestion({ text: r.text, kind: 'follow_up', move, anchor, ...base })
    t.eq(v.issues, [], `${move}: the question checker finds nothing to say`)
    const texts = new Set(Array.from({ length: 12 }, (_, i) => buildGroundedFollowUp({ ...base, move, hook: { kind, anchor }, seed: `f:${i}` }).text))
    t.ok(texts.size >= 2, `${move}: more than one wording across seeds (${texts.size})`)
    t.eq(buildGroundedFollowUp({ ...base, move, hook: { kind, anchor } }), r, `${move}: the same seed gives the same question`)
  }
  const gap = buildGroundedFollowUp({ ...base, move: 'probe_gap', hook: { kind: 'gap', anchor: 'how the dedupe table is cleaned up' } })
  t.ok(!/[“”"]/.test(gap.text), 'a gap is not put in quotes, because the candidate never said it')
  t.ok(/\byou didn't say much about\b|\bdidn't come up much\b|\bone thing i'd like to understand better\b/i.test(gap.text), 'it says plainly that the answer left this out')
  const claim = buildGroundedFollowUp({ ...base, move: 'drill_down', hook: { kind: 'claim', anchor: 'idempotency keys at the ledger write' } })
  t.ok(claim.text.includes('mentioned idempotency keys at the ledger write'), 'a point the candidate made is said back in their own words')
  const clause = buildGroundedFollowUp({ ...base, move: 'drill_down', hook: { kind: 'result', anchor: 'cut the retry storm by 40%' } })
  t.ok(clause.text.includes('said you cut the retry storm by 40%'), 'something they did is said back as "you ..."')
  const swapped = buildGroundedFollowUp({ ...base, move: 'challenge', hook: { kind: 'decision', anchor: 'we chose Kafka over RabbitMQ' } })
  t.ok(swapped.ok && swapped.text.includes('said you chose Kafka over RabbitMQ') && !/\bwe chose\b/.test(swapped.text), '"we ..." becomes "you ..."')
  const adjective = buildGroundedFollowUp({ ...base, move: 'drill_down', hook: { kind: 'claim', anchor: 'the dedupe table in Postgres' } })
  t.ok(adjective.text.includes('mentioned the dedupe table in Postgres'), 'a noun phrase is "mentioned", never "you ..."')

  const anchorOnly = buildGroundedFollowUp({ ...base, move: 'challenge', anchor: 'chose Kafka over RabbitMQ' })
  t.ok(anchorOnly.ok, 'an anchor on its own (no hook object) works too')
  const dirty = buildGroundedFollowUp({ ...base, move: 'drill_down', anchor: '  “idempotency keys at the ledger write.”  ' })
  t.ok(dirty.ok && dirty.text.includes('idempotency keys at the ledger write') && !/[“”"]/.test(dirty.text), 'a quoted anchor with a full stop is cleaned')
  const huge = buildGroundedFollowUp({ ...base, move: 'drill_down', anchor: `idempotency keys at the ledger write ${'and then we kept going '.repeat(20)}` })
  t.ok(huge.ok && huge.text.length <= 300, 'a very long anchor is cut to fit', `${huge.text.length}`)

  const made = buildGroundedFollowUp({ ...base, move: 'drill_down', hook: { kind: 'claim', anchor: 'the Redis cache layer' } })
  t.eq([made.ok, made.text, made.basis], [false, '', 'none'], 'a point that is not in the answer is refused, never invented')
  t.ok(made.rejected.length > 0 && made.tried > 0, 'and the log says what was tried')
  const gapAlone = buildGroundedFollowUp({ ...base, move: 'probe_gap', hook: { kind: 'gap', anchor: 'monitoring after the rollout' } })
  t.eq([gapAlone.ok, gapAlone.text], [false, ''], 'a gap that shares nothing with the answer is refused when there is no point of the answer to tie it to')
  const gapTied = buildGroundedFollowUp({ ...base, move: 'probe_gap', hook: { kind: 'gap', anchor: 'monitoring after the rollout' }, contextAnchor: 'the dedupe table in Postgres' })
  t.ok(gapTied.ok && gapTied.text.includes('mentioned the dedupe table in Postgres') && gapTied.text.includes('monitoring after the rollout'), 'tied to a point the candidate did make, the same gap is asked', gapTied.text)
  t.eq(validateQuestion({ text: gapTied.text, kind: 'follow_up', move: 'probe_gap', anchor: 'monitoring after the rollout', ...base }).issues, [], 'and the question checker has nothing to say about it')
  const noAnchor = buildGroundedFollowUp({ ...base, move: 'drill_down' })
  t.eq([noAnchor.ok, noAnchor.basis], [false, 'no_anchor'], 'a probing follow-up with nothing to probe is refused')
  const unknownMove = buildGroundedFollowUp({ ...base, move: 'banana', hook: { kind: 'claim', anchor: 'idempotency keys at the ledger write' } })
  t.ok(unknownMove.ok && unknownMove.basis === 'drill_down', 'an unknown move digs deeper')
  const noMove = buildGroundedFollowUp({ ...base, hook: { kind: 'claim', anchor: 'idempotency keys at the ledger write' } })
  t.ok(noMove.ok && noMove.basis === 'drill_down', 'so does no move')
}

t.section('clarifying and bringing the candidate back')
{
  const PREV = 'Your payment ledger drifts after consumer retries. How would you keep it consistent while consumers retry?'
  const base = { type: 'technical', tier: 'senior', family: 'Engineering', dossier: RICH, previousQuestion: PREV, priorQuestions: [PREV], seed: 'c:1' }
  const clar = buildGroundedFollowUp({ ...base, move: 'clarify_request', answerText: 'Sorry, what do you mean by consistent?' })
  t.ok(clar.ok, 'a clarification is produced even though the question it repeats is in the list of questions already asked', JSON.stringify(clar.rejected))
  t.eq(clar.basis, 'clarify_request', 'its basis is the move')
  t.ok(clar.text.includes('How would you keep it consistent while consumers retry?'), 'it restates the question')
  t.ok(/\b(?:another way|more simply|differently|put it)\b/i.test(clar.text), 'and says that it is saying it another way')
  t.ok(!/\bwhat do you mean\b/i.test(clar.text), 'without repeating the candidate back to themselves')
  const red = buildGroundedFollowUp({ ...base, move: 'redirect', answerText: 'I really love cricket and long weekends.' })
  t.ok(red.ok && red.basis === 'redirect', 'a redirect is produced')
  t.ok(red.text.includes('How would you keep it consistent while consumers retry?') && /\b(?:back|return)\b/i.test(red.text), 'it brings the candidate back to the same question')
  t.ok(!/cricket|weekend/i.test(red.text), 'and does not mention the off-topic answer')
  const seen = new Set(Array.from({ length: 12 }, (_, i) => buildGroundedFollowUp({ ...base, move: 'redirect', answerText: 'hmm', seed: `r:${i}` }).text))
  t.ok(seen.size >= 2, 'more than one wording')
  const wide = buildGroundedFollowUp({ ...base, move: 'clarify_request', previousQuestion: `Here is the context. ${'word '.repeat(52)}word word?`, priorQuestions: [], answerText: 'what?' })
  t.ok(wide.ok ? wide.text.length <= 300 : wide.rejected.length > 0, 'a long question is restated within the follow-up length, or refused')
  const none = buildGroundedFollowUp({ ...base, move: 'redirect', previousQuestion: '', answerText: 'hmm' })
  t.eq([none.ok, none.basis], [false, 'no_question'], 'with no question to return to there is nothing to say')
}

t.section('follow-ups: bad input never throws')
for (const bad of [undefined, null, {}, 3, 'x', [], { move: 'drill_down' }, { move: 'drill_down', anchor: 5, answerText: {}, previousQuestion: [] }, { move: 'redirect', previousQuestion: 5 }]) {
  let r
  try { r = buildGroundedFollowUp(bad) } catch (e) { r = { threw: String(e) } }
  t.ok(!r.threw, `buildGroundedFollowUp(${JSON.stringify(bad)?.slice(0, 40)}) does not throw`)
  t.ok(r.ok === false && r.text === '' && typeof r.basis === 'string', '... and gives a clean refusal')
}

t.finish()
