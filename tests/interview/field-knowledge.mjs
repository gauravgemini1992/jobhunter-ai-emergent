// Field knowledge packs: what the interviewer knows about PRESENT-DAY practice in each field.
//
// Why it exists: a language model asked for an interview question falls back on the most common way a field is talked
// about, which is often dated (an AngularJS controller question for a front-end role, Create React App for a React
// role, LIBOR for a finance role, Universal Analytics for a marketer). These tests pin the curated data (shape, depth
// bands, label mapping), the budgeted prompt block, and the dated-term check that lets the validator reject a question
// built on something that has been retired, removed or superseded.
import { createSuite } from './internal-avatar-test-kit.mjs'
import { ROLE_FAMILIES } from '../../services/interview/role-profile.js'
import { GENERIC_FAMILY_LABEL, DEPTH_TIERS } from '../../services/interview/competency-matrix.js'
import {
  FIELD_PACK_META, BANDS, FIELD_KEYS, SHARED_TERMS, bandForTier, familyKeyForLabel, getFieldPack, termsFor,
  fieldNotesFor, describeFieldNotes, findOutdatedTerms,
} from '../../services/interview/field-knowledge.js'

const t = createSuite('field-knowledge')
const ids = (text, opts) => findOutdatedTerms(text, opts).map((h) => h.id)
const FAMILY_LABELS = [...ROLE_FAMILIES.map((f) => f.family), GENERIC_FAMILY_LABEL]
const TIER_IDS = DEPTH_TIERS.map((d) => d.tier)
const TYPES = ['technical', 'scenario', 'behavioral', 'hr']

t.section('meta, keys and bands')
t.ok(/^\d{4}-\d{2}$/.test(FIELD_PACK_META.reviewed_on), 'reviewed_on is a year-month')
t.eq(FIELD_PACK_META.engine, 'curated', 'the packs are curated, not generated')
t.ok(typeof FIELD_PACK_META.note === 'string' && FIELD_PACK_META.note.length > 40, 'meta carries an honest note')
t.throws(() => { FIELD_PACK_META.engine = 'llm' }, 'meta is frozen')
t.eq([...BANDS], ['foundation', 'practitioner', 'expert', 'leader'], 'four depth bands')
t.eq(FIELD_KEYS.length, 12, 'twelve fields')
t.eq(new Set(FIELD_KEYS).size, 12, 'field keys are unique')
t.eq(TIER_IDS, ['entry', 'junior', 'mid', 'senior', 'lead', 'manager', 'director', 'vp_executive'], 'the depth tiers this module maps are still the engine tiers')

t.section('label mapping')
for (const f of ROLE_FAMILIES) {
  const key = familyKeyForLabel(f.family)
  t.ok(key !== 'general' && FIELD_KEYS.includes(key), `role family "${f.family}" has its own pack (${key})`)
  t.eq(getFieldPack(f.family).label, f.family, `pack label for "${f.family}" is the role-profile label`)
}
t.eq(familyKeyForLabel(GENERIC_FAMILY_LABEL), 'general', 'generic label maps to general')
t.eq(getFieldPack(GENERIC_FAMILY_LABEL).label, GENERIC_FAMILY_LABEL, 'general pack carries the generic label')
for (const k of FIELD_KEYS) t.eq(familyKeyForLabel(k), k, `key ${k} maps to itself`)
t.eq(familyKeyForLabel('data / ml'), 'data_ml', 'case-insensitive label')
t.eq(familyKeyForLabel('DATA/ML'), 'data_ml', 'spacing and slash are ignored')
t.eq(familyKeyForLabel('  Engineering  '), 'engineering', 'surrounding spaces are ignored')
t.eq(familyKeyForLabel('hr'), 'hr_people', 'hr alias')
t.eq(familyKeyForLabel('Customer Success'), 'customer_success', 'customer success alias')
t.eq(familyKeyForLabel('customer support'), 'customer_success', 'customer support alias')
for (const bad of [undefined, null, '', '   ', 'Underwater Basket Weaving', 42, {}, [], 'constructor', '__proto__', 'toString']) {
  t.eq(familyKeyForLabel(bad), 'general', `unknown family ${JSON.stringify(bad)} falls back to general`)
}
t.eq(getFieldPack(undefined).key, 'general', 'getFieldPack with nothing returns the general pack')

t.section('bandForTier: engine tiers collapse into four bands')
const EXPECT_BAND = { entry: 'foundation', junior: 'foundation', mid: 'practitioner', senior: 'expert', lead: 'expert', manager: 'leader', director: 'leader', vp_executive: 'leader' }
for (const tier of TIER_IDS) t.eq(bandForTier(tier), EXPECT_BAND[tier], `tier ${tier}`)
TIER_IDS.forEach((tier, i) => t.eq(bandForTier(i), EXPECT_BAND[tier], `tier index ${i}`))
t.eq(bandForTier('Senior'), 'expert', 'case-insensitive')
t.eq(bandForTier('VP Executive'), 'leader', 'spaces become underscores')
t.eq(bandForTier('vp-executive'), 'leader', 'hyphens become underscores')
for (const bad of [undefined, null, '', 'wizard', -1, 99, 1.5, 'constructor', {}, []]) t.eq(bandForTier(bad), 'practitioner', `unknown tier ${JSON.stringify(bad)} is mid-level`)

t.section('pack shape: every field, every band')
const seenFocus = new Map()
for (const key of FIELD_KEYS) {
  const pack = getFieldPack(key)
  t.eq(pack.key, key, `${key}: key`)
  t.ok(typeof pack.label === 'string' && pack.label.length > 2, `${key}: label`)
  t.eq(Object.keys(pack.bands), [...BANDS], `${key}: bands in order`)
  const inPack = new Set()
  for (const band of BANDS) {
    const { focus, situations } = pack.bands[band]
    t.inRange(focus.length, 5, 7, `${key}/${band}: 5-7 focus areas`)
    t.inRange(situations.length, 3, 4, `${key}/${band}: 3-4 situations`)
    for (const [kind, list, max] of [['focus', focus, 125], ['situation', situations, 95]]) {
      for (const s of list) {
        const ok = typeof s === 'string' && s === s.trim() && s.length >= 12 && s.length <= max && !s.includes(';') && !/\s{2}/.test(s)
        t.ok(ok, `${key}/${band}: ${kind} line is clean and within ${max} chars`, JSON.stringify(s))
      }
      t.eq(new Set(list).size, list.length, `${key}/${band}: no repeated ${kind} line`)
    }
    for (const s of focus) {
      t.ok(!inPack.has(s), `${key}: "${s.slice(0, 40)}..." is not reused across bands`)
      inPack.add(s)
      t.ok(!seenFocus.has(s), `focus line is unique across fields (${key})`, seenFocus.get(s))
      seenFocus.set(s, key)
    }
  }
  t.inRange(pack.vocabulary.length, 20, 30, `${key}: 20-30 vocabulary terms`)
  t.eq(new Set(pack.vocabulary).size, pack.vocabulary.length, `${key}: vocabulary is unique`)
  t.ok(pack.vocabulary.every((v) => v === v.trim() && v.length >= 2 && v.length <= 60 && !/[;,]/.test(v)), `${key}: vocabulary items are short, trimmed and comma-free`)
  t.ok(Array.isArray(pack.terms), `${key}: terms is an array`)
  t.ok(Object.isFrozen(pack) && Object.isFrozen(pack.bands.expert) && Object.isFrozen(pack.vocabulary), `${key}: pack is frozen`)
}
t.throws(() => { getFieldPack('engineering').label = 'x' }, 'a pack cannot be changed by a caller')
t.throws(() => getFieldPack('engineering').vocabulary.push('x'), 'a pack list cannot be changed by a caller')

t.section('the dated-term data itself')
const UNION = termsFor()
const LEVELS = new Set(['outdated', 'legacy'])
t.eq(new Set(UNION.map((x) => x.id)).size, UNION.length, 'term ids are unique across all fields')
t.ok(UNION.length >= 40, `at least 40 verified terms (${UNION.length})`)
for (const term of UNION) {
  const label = `term ${term.id}`
  t.ok(/^[a-z0-9_]+$/.test(term.id), `${label}: id shape`)
  t.ok(LEVELS.has(term.level), `${label}: level is outdated or legacy`)
  t.ok(term.pattern instanceof RegExp && term.pattern.flags.includes('i') && !/[gy]/.test(term.pattern.flags), `${label}: case-insensitive, stateless pattern`)
  t.ok(term.scan instanceof RegExp && term.scan.flags.includes('g'), `${label}: scan copy is global`)
  t.ok(term.requires === null || term.requires instanceof RegExp, `${label}: requires`)
  t.ok(term.unless === null || term.unless instanceof RegExp, `${label}: unless`)
  for (const f of ['instead_of', 'say_instead', 'note', 'example']) t.ok(typeof term[f] === 'string' && term[f].trim().length > 3, `${label}: ${f} present`)
  t.ok(term.note.length <= 220, `${label}: note stays short`, term.note.length)
  t.ok(/\b(?:19|20)\d\d\b|\bv?\d+(?:\.\d+)+\b|no longer|long ago|removed|retired|renamed|replaced|superseded|deprecated|sunset|moved to|survives only|ended/i.test(term.note), `${label}: the note says what changed (a year, a version, or a status word)`, term.note)
  t.ok(Object.isFrozen(term), `${label}: frozen`)
}
t.eq(SHARED_TERMS.map((x) => x.id), ['skype', 'twitter_x', 'privacy_shield'], 'shared terms')
t.ok(Object.isFrozen(SHARED_TERMS), 'shared terms are frozen')
t.ok(getFieldPack('engineering').terms.length >= 8, `engineering has 8+ own terms (${getFieldPack('engineering').terms.length})`)
t.ok(getFieldPack('data_ml').terms.length >= 8, `data / ML has 8+ own terms (${getFieldPack('data_ml').terms.length})`)
for (const key of FIELD_KEYS) t.ok(termsFor(key).length >= 3, `${key}: at least 3 terms apply (own + shared)`)
t.eq(termsFor('Sales').map((x) => x.id), termsFor('sales').map((x) => x.id), 'termsFor accepts a label or a key')
const copy = termsFor('sales'); copy.pop()
t.eq(termsFor('sales').length, copy.length + 1, 'termsFor returns a copy')
console.log('\n  dated terms per field (own + shared = total; outdated / legacy):')
for (const key of FIELD_KEYS) {
  const all = termsFor(key); const own = getFieldPack(key).terms.length
  console.log(`    ${key.padEnd(17)} ${String(own).padStart(2)} + ${all.length - own} = ${String(all.length).padStart(2)}   ${all.filter((x) => x.level === 'outdated').length} / ${all.filter((x) => x.level === 'legacy').length}`)
}
console.log(`    ${'all distinct'.padEnd(17)}         ${String(UNION.length).padStart(2)}   ${UNION.filter((x) => x.level === 'outdated').length} / ${UNION.filter((x) => x.level === 'legacy').length}`)

t.section('every term is caught by its own example, with or without a family')
for (const term of UNION) {
  const owners = FIELD_KEYS.filter((k) => getFieldPack(k).terms.includes(term))
  const family = owners[0] || 'general'
  const hit = findOutdatedTerms(term.example, { family }).find((h) => h.id === term.id)
  t.ok(!!hit, `${term.id}: caught in its own field (${family})`, term.example)
  t.ok(ids(term.example).includes(term.id), `${term.id}: caught with no family given`)
  t.ok(!!hit && hit.matched.length > 0 && term.example.toLowerCase().includes(hit.matched.toLowerCase()), `${term.id}: "matched" is the text found in the question`)
  t.ok(!!hit && hit.level === term.level && hit.say_instead === term.say_instead && hit.note === term.note, `${term.id}: the hit carries level, replacement and note`)
  t.eq(ids(term.say_instead, {}).includes(term.id), false, `${term.id}: the suggested replacement does not trigger the same term`)
}

t.section('questions that are fine are left alone')
const FINE = [
  'Which Angular features, such as signals and standalone components, do you reach for first?',
  'How do you configure react-router for nested routes and data loading?',
  'What type hints and tooling do you use on Python 3.12 services?',
  'Which cipher suites do you enable for TLS 1.3 and TLS 1.2?',
  'Which hash would you use for file integrity: SHA-256 or SHA-512, and why?',
  'Walk me through running a Node.js 22 service in production.',
  'Node 3 goes down in the cluster: what happens to quorum?',
  'How do you build a Vue 3 app with Pinia?',
  'Describe a Kafka cluster running in KRaft mode without ZooKeeper.',
  'How would you use ZooKeeper for leader election in a custom service?',
  'How do you measure conversions in Google Analytics 4?',
  'What does docker compose up do, and how is the docker-compose.yml laid out?',
  'How do you test an intranet app that still needs Edge IE mode?',
  'How is the Frechet Inception Distance (FID) used to compare image generators?',
  'Tell me about your volunteering at Bard College.',
  'How do you use tf.keras layers in TensorFlow 2?',
  'How do you compare the Responses API with other ways to build an agent?',
  'Which workflow rules do you set for approvals in HubSpot?',
  'Build a Salesforce Flow that routes inbound leads.',
  'How does Microsoft Entra ID conditional access work?',
  'How do you price a floating-rate loan off SOFR?',
  'How do you account for leases under IFRS 16?',
  'How do you file under the Income-tax Act, 2025 for tax year 2026-27?',
  'Which return would you prepare for AY 2025-26?',
  'How do you calculate gratuity under the Code on Social Security, 2020?',
  'How do you prepare for a PCI DSS v4.0.1 assessment?',
  'How do you map controls for ISO 27001:2022?',
  'Walk me through a month-end close.',
  'Tell me about a time you disagreed with a teammate.',
  'How do you build a dashboard in Looker Studio?',
  'How do you build a dashboard in Data Studio?',
  'How do you keep a team informed on X (formerly Twitter)?',
  // judgement calls and context guards that docs/interview-field-knowledge.md promises
  'How do you test a design system for WCAG 2.1 AA conformance?',
  'What would you check before running a new service on Python 3.9?',
  'How do you evaluate ChatGPT plugins against custom GPTs for a support workflow?',
  'How do you compute the tax for assessment year 2023-24 on a salary?',
  'Which tax year applies to a bonus paid in March 2026?',
  'How do you reconcile a domestic NEFT batch against an MT103 advice?',
  'How do you decide when a tiller is worth renting for a market garden?',
  'Which FID threshold do you use when screening synthetic image data?',
]
for (const q of FINE) t.eq(ids(q), [], `no flag: ${q.slice(0, 70)}`)

t.section('migration framing and the candidate vocabulary')
t.eq(ids('How would you migrate an AngularJS application to Angular?'), [], 'migrating off a dated tool is a good question')
t.eq(ids('Tell me about maintaining a legacy AngularJS codebase.'), [], 'saying it is legacy is fine')
t.eq(ids('How did you move off Python 2 without downtime?'), [], '"move off" counts as migration')
t.eq(ids('How do you plan an upgrade from Helm 2 to Helm 3?'), [], 'upgrade counts as migration')
t.eq(ids('How do you structure controllers in AngularJS? ' + 'Please answer in detail with specific examples from your own work. '.repeat(3) + 'Later we may talk about how you migrate data.'), ['angularjs'], 'a migration word far from the term does not exempt it')
t.eq(ids('How would you migrate AngularJS to Angular? ' + 'Please answer in detail with specific examples from your own work. '.repeat(3) + 'And what would you replace AngularJS routing with?'), [], 'every occurrence sits next to a migration word: not flagged')
t.eq(ids('How do you structure controllers in AngularJS? ' + 'Please answer in detail with specific examples from your own work. '.repeat(3) + 'Or how you migrate AngularJS later on.'), ['angularjs'], 'one un-framed occurrence is enough to flag, even when a later one is framed as a migration')
t.eq(ids('Why did you pick AngularJS for the admin app? ' + 'Please answer in detail with specific examples from your own work. '.repeat(3) + 'And how did you migrate AngularJS later on?'), ['angularjs'], 'an occurrence away from the migration word is still flagged')
const AJS = 'How do you structure controllers and scopes in AngularJS?'
t.eq(ids(AJS, { allowTerms: ['AngularJS', 'React'] }), [], 'the candidate uses AngularJS themselves: not flagged')
t.eq(ids(AJS, { allowTerms: ['Angular JS 1.8 migration'] }), [], 'spacing differences do not matter')
t.eq(ids(AJS, { allowTerms: ['Angular'] }), ['angularjs'], 'knowing Angular is not knowing AngularJS')
t.eq(ids(AJS, { allowTerms: [null, 1, 'ab', {}] }), ['angularjs'], 'junk allow entries are ignored')
t.eq(ids(AJS, { allowTerms: 'AngularJS' }), ['angularjs'], 'a non-array allowTerms is ignored')
const PY2 = 'How do unicode strings behave in Python 2.7?'
t.eq(ids(PY2, { allowTerms: ['Python'] }), ['python2'], 'listing Python does not allow Python 2')
t.eq(ids(PY2, { allowTerms: ['Python 3', 'Django'] }), ['python2'], 'listing Python 3 does not allow Python 2')
t.eq(ids(PY2, { allowTerms: ['Python 2.7'] }), [], 'listing Python 2.7 allows it')
t.eq(ids('How do you grow a following on Twitter?', { allowTerms: ['Twitter Inc.'] }), [], 'an employer name in the allow list stops the flag')
t.eq(ids('How would you tune a Node.js 14 service under load?', { allowTerms: ['Node.js 14 LTS'] }), [], 'a longer phrase containing the match allows it')
t.eq(ids('How would you tune a Node.js 14 service under load?', { allowTerms: ['Node.js 22'] }), ['node_eol'], 'a different version does not allow it')

t.section('scope: a field plus the shared terms')
const PSP = 'How do you lock down pods with a PodSecurityPolicy?'
t.eq(ids(PSP, { family: 'Engineering' }), ['pod_security_policy'], 'engineering sees it')
t.eq(ids(PSP, { family: 'Sales' }), [], 'sales does not check it')
t.eq(ids(PSP), ['pod_security_policy'], 'no family means every term is checked')
t.eq(ids(PSP, { family: 'Underwater Basket Weaving' }), [], 'an unknown family checks only shared terms')
for (const label of FAMILY_LABELS) t.eq(ids('We will do the call over Skype.', { family: label }), ['skype'], `Skype is flagged for ${label}`)
t.eq(ids('How do you route leads with Salesforce Process Builder?', { family: 'Sales' }), ['salesforce_automation'], 'sales')
t.eq(ids('How do you route leads with Salesforce Process Builder?', { family: 'Customer Success / Support' }), ['salesforce_automation'], 'customer success')
t.eq(ids('How do you route leads with Salesforce Process Builder?', { family: 'Design' }), [], 'design does not')
t.eq(ids('How is an MT103 routed?', { family: 'Finance' }), ['swift_mt'], 'finance checks SWIFT MT')
t.eq(ids('How is an MT103 routed for a domestic RTGS transfer?', { family: 'Finance' }), [], 'domestic wording is left alone')
t.eq(ids('Which PCI DSS 3.2.1 controls apply?', { family: 'Finance' }), ['pci_dss_3'], 'PCI DSS 3.x')
t.eq(ids('Which controls does PCI-DSS v3.2.1 require?', { family: 'finance' }), ['pci_dss_3'], 'PCI-DSS with a hyphen and v prefix; family given as a key')
t.eq(ids('How do you compute gratuity under the Payment of Gratuity Act?', { family: 'HR / People' }), ['labour_ss_acts'], 'India HR: social security Acts')
t.eq(ids('How do you compute gratuity under the Payment of Gratuity Act?', { family: 'Engineering' }), [], 'engineering does not check labour Acts')

t.section('ordering, shape and robustness of the result')
t.eq(ids('Do you post on Twitter? We will talk over Skype.'), ['skype', 'twitter_x'], 'outdated comes before legacy even when it is later in the text')
t.eq(ids('Compare Skype with Privacy Shield.'), ['skype', 'privacy_shield'], 'same level: order of appearance')
t.eq(ids('Compare Privacy Shield with Skype.'), ['privacy_shield', 'skype'], 'same level: order of appearance (reversed)')
t.eq(ids('Skype, skype and SKYPE again'), ['skype'], 'one hit per term')
t.eq(ids('skype'), ['skype'], 'case-insensitive')
const sample = findOutdatedTerms('We will do the call over Skype.')[0]
t.eq(Object.keys(sample), ['id', 'matched', 'say_instead', 'level', 'note'], 'hit shape and key order')
t.eq(sample.matched, 'Skype', 'matched is the text as written')
for (const bad of [undefined, null, 123, {}, [], '', '   ', '\n\t']) t.eq(findOutdatedTerms(bad), [], `non-text input ${JSON.stringify(bad)} gives nothing`)
t.eq(findOutdatedTerms('Skype', null), [{ id: 'skype', matched: 'Skype', say_instead: 'Microsoft Teams, Zoom or Google Meet', level: 'outdated', note: 'Microsoft retired Skype on 5 May 2025 and points users to Microsoft Teams.' }], 'null options are tolerated')
const t0 = performance.now()
findOutdatedTerms('node '.repeat(800))
findOutdatedTerms('a'.repeat(4000))
findOutdatedTerms('python 2 '.repeat(450))
findOutdatedTerms('tls 1 '.repeat(650), { family: 'Engineering' })
findOutdatedTerms(`${'x'.repeat(100000)} Skype`)
t.ok(performance.now() - t0 < 500, `pathological inputs stay fast (${Math.round(performance.now() - t0)} ms)`)
t.eq(ids(`${'x'.repeat(100000)} Skype`), [], 'only the first 4000 characters are read')

t.section('the pack text itself never uses a dated term')
for (const key of FIELD_KEYS) {
  const pack = getFieldPack(key)
  const strings = [...pack.vocabulary, ...BANDS.flatMap((b) => [...pack.bands[b].focus, ...pack.bands[b].situations])]
  for (const s of strings) {
    const hits = ids(s)
    t.ok(hits.length === 0, `${key}: no dated term in "${s.slice(0, 50)}"`, hits.join(','))
  }
}

t.section('fieldNotesFor: shape, caps and determinism')
const base = fieldNotesFor({ family: 'Engineering', tier: 'senior', competencyLabel: 'System design and architecture', type: 'technical' })
t.eq(Object.keys(base), ['family_key', 'family_label', 'band', 'focus_areas', 'situations', 'vocabulary', 'avoid'], 'notes shape and key order')
t.eq([base.family_key, base.family_label, base.band], ['engineering', 'Engineering', 'expert'], 'family and band resolved')
t.eq([base.focus_areas.length, base.situations.length, base.vocabulary.length, base.avoid.length], [6, 3, 24, 6], 'technical caps: 6 focus, 3 situations, 24 vocabulary, 6 avoid')
t.eq(Object.keys(base.avoid[0]), ['instead_of', 'say', 'note', 'level'], 'avoid item shape and key order')
t.eq(JSON.stringify(fieldNotesFor({ family: 'Engineering', tier: 'senior', competencyLabel: 'System design and architecture', type: 'technical' })), JSON.stringify(base), 'deterministic')
const scen = fieldNotesFor({ family: 'Engineering', tier: 'senior', type: 'scenario' })
t.eq([scen.focus_areas.length, scen.situations.length, scen.vocabulary.length, scen.avoid.length], [5, 4, 24, 6], 'scenario caps')
const beh = fieldNotesFor({ family: 'Engineering', tier: 'senior', type: 'behavioral' })
t.eq([beh.focus_areas.length, beh.situations.length, beh.vocabulary.length, beh.avoid.length], [3, 4, 12, 3], 'behavioral caps')
const hr = fieldNotesFor({ family: 'Engineering', tier: 'senior', type: 'hr' })
t.eq([hr.focus_areas.length, hr.situations.length, hr.vocabulary.length, hr.avoid.length], [3, 4, 10, 2], 'hr caps')
t.eq(fieldNotesFor({ family: 'Engineering', tier: 'senior', type: 'constructor' }).focus_areas.length, 6, 'an unknown type uses the technical caps')
base.focus_areas.push('mutated'); base.avoid.pop()
t.ok(!fieldNotesFor({ family: 'Engineering', tier: 'senior', competencyLabel: 'System design and architecture', type: 'technical' }).focus_areas.includes('mutated'), 'callers get copies: changing one result does not change the next')
for (const bad of [undefined, null, 'engineering', 7, [], {}]) {
  const n = fieldNotesFor(bad)
  t.eq([n.family_key, n.band], ['general', 'practitioner'], `fieldNotesFor(${JSON.stringify(bad)}) falls back to general mid-level`)
}
t.eq(fieldNotesFor({ family: 'data_ml', tier: 0 }).family_label, 'Data / ML', 'family key and numeric tier are accepted')

t.section('fieldNotesFor: depth differs by band and the competency lifts matching lines')
for (const key of FIELD_KEYS) {
  const lo = fieldNotesFor({ family: key, tier: 'entry' })
  const hi = fieldNotesFor({ family: key, tier: 'director' })
  t.eq([lo.band, hi.band], ['foundation', 'leader'], `${key}: entry is foundation, director is leader`)
  t.ok(lo.focus_areas.every((f) => !hi.focus_areas.includes(f)), `${key}: an entry-level and a director-level interview get different focus areas`)
  t.ok(lo.situations.every((s) => !hi.situations.includes(s)), `${key}: ... and different situations`)
}
const sec = fieldNotesFor({ family: 'Engineering', tier: 'senior', competencyLabel: 'Security and supply chain risk' })
t.ok(/security/i.test(sec.focus_areas[0]), 'engineering "security" competency puts the security line first', sec.focus_areas[0])
const llm = fieldNotesFor({ family: 'Data / ML', tier: 'senior', competencyLabel: 'LLM retrieval and evaluation' })
t.ok(/LLM|evaluation/i.test(llm.focus_areas[0]), 'data / ML "LLM" competency puts the LLM or evaluation line first', llm.focus_areas[0])
const ctl = fieldNotesFor({ family: 'Finance', tier: 'mid', competencyLabel: 'Internal controls' })
t.ok(/controls/i.test(ctl.focus_areas[0]), 'finance "internal controls" competency puts the controls line first', ctl.focus_areas[0])
const plain = fieldNotesFor({ family: 'Engineering', tier: 'senior' })
t.eq([...sec.focus_areas].sort(), [...plain.focus_areas].sort(), 'the competency only reorders: the same six focus lines remain')
t.eq(fieldNotesFor({ family: 'Engineering', tier: 'senior', competencyLabel: 'zzzz qqqq' }).focus_areas, plain.focus_areas, 'a competency that matches nothing keeps the authored order')
t.ok(!/march/i.test(JSON.stringify(fieldNotesFor({ family: 'Engineering', tier: 'senior', competencyLabel: 'Architecture' }).avoid[0])), 'word-start matching: "arch" does not pull in a note that merely says March')

t.section('fieldNotesFor: the avoid list')
for (const key of FIELD_KEYS) {
  const { avoid } = fieldNotesFor({ family: key, tier: 'senior' })
  const levels = avoid.map((a) => a.level)
  t.eq([...levels].sort((a, b) => (a === 'outdated' ? 0 : 1) - (b === 'outdated' ? 0 : 1)), levels, `${key}: outdated lines come before legacy lines`)
  t.ok(avoid.length >= 3, `${key}: at least 3 dated phrasings to avoid`)
  t.ok(avoid.every((a) => a.instead_of && a.say && a.note && LEVELS.has(a.level)), `${key}: avoid items are complete`)
}
t.eq(fieldNotesFor({ family: 'Executive / Leadership', tier: 'vp_executive' }).avoid.map((a) => a.level), ['outdated', 'outdated', 'legacy'], 'executive: only the shared terms, serious ones first')
t.eq(fieldNotesFor({ family: 'Engineering', tier: 'mid' }).avoid[0].instead_of, 'Python 2', 'engineering: the most likely slip comes first')

t.section('describeFieldNotes: the prompt block')
const HEADER = /^FIELD NOTES \(present-day practice for a (?:junior|mid-level|senior|leadership-level) .+ interview\):$/
const FOOTER = 'Background only: do not recite, list or quote these.'
const REP_TIER = { foundation: 'junior', practitioner: 'mid', expert: 'senior', leader: 'manager' }
const PHRASE = { foundation: 'junior', practitioner: 'mid-level', expert: 'senior', leader: 'leadership-level' }
let longest = 0
for (const key of FIELD_KEYS) {
  for (const band of BANDS) {
    for (const type of TYPES) {
      const notes = fieldNotesFor({ family: key, tier: REP_TIER[band], type, competencyLabel: 'Ownership and delivery' })
      const text = describeFieldNotes(notes, { type })
      const lines = text.split('\n')
      longest = Math.max(longest, text.length)
      t.ok(text.length <= 1000, `${key}/${band}/${type}: within 1000 characters`, text.length)
      t.ok(text.length >= 300, `${key}/${band}/${type}: carries real content (${text.length} characters)`)
      t.ok(HEADER.test(lines[0]) && lines[0].includes(PHRASE[band]) && lines[0].includes(notes.family_label), `${key}/${band}/${type}: header names the depth and the field`, lines[0])
      t.eq(lines[lines.length - 1], FOOTER, `${key}/${band}/${type}: ends with the footer`)
      const real = lines.find((l) => l.startsWith('Real work at this level: '))
      const sit = lines.find((l) => l.startsWith('Situations to draw on: '))
      t.ok(!!real && real.slice(25).split('; ').length >= (type === 'behavioral' || type === 'hr' ? 1 : 3), `${key}/${band}/${type}: focus areas present`, real)
      t.ok(!!sit && sit.slice(23).split('; ').length >= 2, `${key}/${band}/${type}: situations present`, sit)
      t.ok(!/[\u0000-\u0009\u000b-\u001f\u007f]/.test(text) && !/\n\n/.test(text) && !/ {2}/.test(text), `${key}/${band}/${type}: no control characters, blank lines or double spaces`)
      t.ok(lines.every((l) => l.length <= 1000 && l === l.trimEnd()), `${key}/${band}/${type}: tidy lines`)
    }
  }
}
console.log(`  longest prompt block: ${longest} characters`)
const techText = describeFieldNotes(fieldNotesFor({ family: 'Engineering', tier: 'senior', type: 'technical' }), { type: 'technical' })
t.eq(techText, describeFieldNotes(fieldNotesFor({ family: 'Engineering', tier: 'senior', type: 'technical' }), { type: 'technical' }), 'deterministic')
t.ok(/Dated phrasing to avoid: say "[^"]+" not "Python 2"/.test(techText), 'the avoid line says what to say instead of what', techText)
const count = (text, prefix) => (text.split('\n').find((l) => l.startsWith(prefix)) || '').slice(prefix.length).split(prefix.includes('vocabulary') ? ', ' : '; ').filter(Boolean).length
const behText = describeFieldNotes(fieldNotesFor({ family: 'Sales', tier: 'mid', type: 'behavioral' }), { type: 'behavioral' })
t.ok(count(behText, 'Situations to draw on: ') >= count(behText, 'Real work at this level: '), 'a behavioural question favours situations over focus areas', behText)
t.ok(count(techText, 'Real work at this level: ') > count(techText, 'Situations to draw on: '), 'a technical question favours focus areas over situations', techText)
t.eq(describeFieldNotes(null), '', 'null notes give an empty block')
t.eq(describeFieldNotes(undefined), '', 'missing notes give an empty block')
t.eq(describeFieldNotes('text'), '', 'non-object notes give an empty block')
t.eq(describeFieldNotes({}), '', 'empty notes give an empty block')
t.eq(describeFieldNotes({ focus_areas: [], situations: [], vocabulary: [], avoid: [] }), '', 'notes with only empty lists give an empty block')
const huge = { family_label: 'Engineering', band: 'expert', focus_areas: Array.from({ length: 60 }, (_, i) => `focus line number ${i} that is deliberately rather long so the budget has to cut`), situations: ['a situation'], vocabulary: ['a', 'bb'], avoid: [] }
const hugeText = describeFieldNotes(huge)
t.ok(hugeText.length <= 1000 && hugeText.endsWith(FOOTER), 'oversized notes are cut to the budget and still end cleanly', hugeText.length)
t.ok(!hugeText.includes('focus line number 59'), 'only what fits is included')
const monster = describeFieldNotes({ family_label: 'Engineering', band: 'expert', focus_areas: ['x'.repeat(3000)] })
t.ok(monster.length <= 1000 && !monster.includes('Real work'), 'a single line longer than the budget is dropped, not truncated mid-word')
t.eq(describeFieldNotes({ family_label: '  ', band: 'weird', focus_areas: [' one ', '', null, 'two  words'] }).split('\n').slice(0, 2), ['FIELD NOTES (present-day practice for a weird General / Specialist interview):', 'Real work at this level: one; two words'], 'blank entries are skipped and whitespace is tidied')
t.eq(describeFieldNotes({ band: 'expert', family_label: 'Design', focus_areas: ['one'] }).split('\n')[0], 'FIELD NOTES (present-day practice for a senior Design interview):', 'band keys are shown as plain words')

t.section('a whole path: field notes feed the check')
const csNotes = fieldNotesFor({ family: 'Customer Success / Support', tier: 'manager', competencyLabel: 'Escalation management', type: 'technical' })
t.ok(/escalat/i.test(csNotes.focus_areas[0]), 'customer success manager: the escalation line comes first', csNotes.focus_areas[0])
const csText = describeFieldNotes(csNotes, { type: 'technical' })
t.ok(csText.length <= 1000 && csText.includes('leadership-level Customer Success / Support interview'), 'customer success manager block is within budget and names the field', csText)
for (const a of csNotes.avoid) t.eq(ids(a.say, { family: 'Customer Success / Support' }), [], `the advised replacement "${a.say.slice(0, 30)}" is itself clean`)

t.finish()
