// The question quality checker (services/interview/question-validator.js): every question the engine is about to
// ask -- a first question for a topic, a follow-up, or the one-line bridge before it -- is checked here first.
// Block-level issues send the question back for one rewrite (or to a grounded fallback); warnings are only logged.
// Plain node, no alias needed:  node --no-warnings tests/interview/question-validator.mjs
import { createSuite } from './internal-avatar-test-kit.mjs'
import {
  validateQuestion, validateBridge, cleanQuestionText, buildRegenerationAddendum, summarizeIssues,
  QUESTION_LIMITS, ISSUE_CODES, tierRankOf,
} from '../../services/interview/question-validator.js'
import { buildCandidateDossier } from '../../services/interview/candidate-dossier.js'
import { createConversationMemory, recordClaim, recordCompany, recordProject, recordMetric } from '../../services/interview/conversation-memory.js'

const t = createSuite('question-validator')
const codes = (r) => r.issues.map((i) => i.code)
const blocks = (r) => r.issues.filter((i) => i.severity === 'block').map((i) => i.code)
const warns = (r) => r.issues.filter((i) => i.severity === 'warn').map((i) => i.code)

const NOW = new Date('2026-10-01T00:00:00Z')
const DOSSIER = buildCandidateDossier({
  careerProfile: {
    full_name: 'Asha Rao', email: 'asha@example.com', headline: 'Backend engineer, payments',
    skills: ['Kafka', 'PostgreSQL', 'Go', 'Kubernetes', 'AWS'], technologies: ['Terraform'],
    experience: [
      { company: 'Acme Payments', title: 'Senior Backend Engineer', start: 'Mar 2021', end: 'Present', bullets: ['Built the settlement service on Kafka processing 2M events a day', 'Cut duplicate postings by 90% with idempotency keys'] },
      { company: 'Globex', title: 'Software Engineer', start: 'Jun 2017', end: 'Feb 2021', bullets: ['Maintained billing APIs in Java'] },
    ],
    certifications: [{ name: 'CKA', issuer: 'CNCF', year: 2022 }],
    projects: [{ name: 'Ledger reconciliation', description: 'Nightly reconciler', tech: ['Go', 'PostgreSQL'] }],
  },
  targetRole: 'Senior Backend Engineer', roleFamilyLabel: 'Engineering', now: NOW,
})
const BASE = { type: 'technical', tier: 'senior', family: 'Engineering', dossier: DOSSIER }
const GOOD = 'Your settlement service has to survive a Kafka broker outage mid-batch: how would you keep the ledger consistent while consumers retry?'

t.section('cleaning the model\'s text so it can be spoken')
{
  t.eq(cleanQuestionText('Question: "How would you roll back a bad release?"'), 'How would you roll back a bad release?', 'a label and wrapping quotes are removed')
  t.eq(cleanQuestionText('Interviewer: **How** would you `roll back`?'), 'How would you roll back?', 'speaker label, bold and code ticks are removed')
  t.eq(cleanQuestionText('1. First thing?\n2. Second thing?'), 'First thing? Second thing?', 'a numbered list becomes plain sentences')
  t.eq(cleanQuestionText('- Why Kafka\n- and not SQS?'), 'Why Kafka and not SQS?', 'bullets are dropped and lines are joined')
  t.eq(cleanQuestionText('Compare Kafka vs. RabbitMQ, e.g. for ordering & replay.'), 'Compare Kafka versus RabbitMQ, for example, for ordering and replay.', 'abbreviations are spoken out')
  t.eq(cleanQuestionText('Walk me through the  outage ,  please .'), 'Walk me through the outage, please.', 'stray spaces before punctuation are fixed')
  t.eq(cleanQuestionText('It\'s the users\' data - how do you protect it?'), 'It\'s the users\' data - how do you protect it?', 'apostrophes inside the text are left alone')
  for (const bad of [null, undefined, 4, {}, []]) t.eq(cleanQuestionText(bad), '', `non-text input ${JSON.stringify(bad)} gives an empty string`)
  t.eq(cleanQuestionText(GOOD), GOOD, 'a clean question is unchanged')
}

t.section('a good question passes with no issues')
{
  const r = validateQuestion({ ...BASE, text: GOOD, kind: 'primary' })
  t.ok(r.ok, 'the settlement-service question is accepted')
  t.eq(r.issues, [], 'with no issues at all')
  t.eq(r.text, GOOD, 'and the cleaned text is returned')
  for (const q of [
    'Walk me through how you decided between a queue and a cron job for the reminder pipeline.',
    'Which signals told you the consumer lag was a symptom and not the cause, and what did you check next?',
    'What drew you to move from billing APIs at Globex into payments settlement at Acme Payments?',
  ]) t.ok(validateQuestion({ ...BASE, text: q, kind: 'primary' }).ok, `accepted: ${q.slice(0, 60)}...`)
}

t.section('empty, too short, too long, not a question')
{
  t.eq(blocks(validateQuestion({ ...BASE, text: '' })), ['empty'], 'empty text')
  t.eq(blocks(validateQuestion({ ...BASE, text: null })), ['empty'], 'null text')
  t.eq(blocks(validateQuestion({ ...BASE, text: 4 })), ['empty'], 'a number is not text')
  t.ok(blocks(validateQuestion({ ...BASE, text: 'Why?' })).includes('too_short'), 'a four-letter question is too short')
  t.ok(blocks(validateQuestion({ ...BASE, kind: 'follow_up', text: 'And then?', answerText: 'we shipped it then' })).includes('too_short'), 'so is a follow-up that short')
  const long = `How would you keep the ledger consistent ${'while consumers retry and brokers fail over '.repeat(12)}?`
  t.ok(long.length > QUESTION_LIMITS.primary_max, 'fixture really is over the primary limit')
  t.ok(blocks(validateQuestion({ ...BASE, text: long })).includes('too_long'), 'a primary question over the limit is blocked')
  const fu = `Why did the idempotency keys ${'matter so much for the duplicate postings in the settlement flow '.repeat(5)}?`
  t.ok(fu.length > QUESTION_LIMITS.follow_up_max, 'follow-up fixture is over its (lower) limit')
  t.ok(blocks(validateQuestion({ ...BASE, kind: 'follow_up', text: fu, answerText: 'idempotency keys for duplicate postings in settlement' })).includes('too_long'), 'a follow-up over the limit is blocked')
  t.ok(blocks(validateQuestion({ ...BASE, text: 'Kafka is widely used for event streaming in banks.' })).includes('not_a_question'), 'a statement is not a question')
  t.ok(!blocks(validateQuestion({ ...BASE, text: 'Walk me through how you handled the settlement outage in your last role.' })).includes('not_a_question'), 'an imperative ask is fine without a question mark')
  t.ok(!blocks(validateQuestion({ ...BASE, text: 'I would like to hear how you decided to shard the ledger tables.' })).includes('not_a_question'), '"I would like to hear" is an ask')
  t.ok(!blocks(validateQuestion({ ...BASE, text: 'Your fraud model has a stable offline AUC but precision in production has dropped over three weeks. Walk me through how you would separate data drift from label delay.' })).includes('not_a_question'), 'a scene-setting sentence followed by an imperative ask is a real question')
  t.ok(!blocks(validateQuestion({ ...BASE, text: 'The settlement consumers fell behind after a rebalance and duplicates reached the ledger. Tell me how you would find out which postings were affected.' })).includes('not_a_question'), '"Tell me how ..." after the scene is an ask')
  t.ok(!blocks(validateQuestion({ ...BASE, text: 'A release that touches the ledger schema has to go out on a Friday. Describe how you would sequence the roll-out.' })).includes('not_a_question'), '"Describe how ..." after the scene is an ask')
  t.ok(blocks(validateQuestion({ ...BASE, text: 'The settlement consumers fell behind after a rebalance. Duplicates reached the ledger and finance noticed on Monday.' })).includes('not_a_question'), 'two statements are still not a question')
}

t.section('placeholders, answer hints, contact details')
{
  t.ok(blocks(validateQuestion({ ...BASE, text: 'Tell me about your work at [Company] on the settlement service.' })).includes('placeholder'), '[Company]')
  t.ok(blocks(validateQuestion({ ...BASE, text: 'How did you use {{technology}} when building the reminder pipeline?' })).includes('placeholder'), '{{technology}}')
  t.ok(blocks(validateQuestion({ ...BASE, text: 'A strong answer would mention idempotency. How would you stop duplicate postings?' })).includes('meta_leak'), 'revealing what a strong answer contains')
  t.ok(blocks(validateQuestion({ ...BASE, text: 'How would you stop duplicate postings? Hint: think about idempotency keys.' })).includes('meta_leak'), 'a hint inside the question')
  t.ok(blocks(validateQuestion({ ...BASE, text: 'As an AI language model I would ask how you stop duplicate postings.' })).includes('meta_leak'), 'talking as an AI')
  t.ok(blocks(validateQuestion({ ...BASE, text: 'Email your design doc to asha@example.com and walk me through the trade-offs you made.' })).includes('contact_info'), 'an email address')
  t.ok(blocks(validateQuestion({ ...BASE, text: 'Walk me through the design on https://example.com/design and the trade-offs you made.' })).includes('contact_info'), 'a link')
  t.ok(!blocks(validateQuestion({ ...BASE, text: 'How do you version prompts and evaluate a JSON-mode response before it reaches production?', type: 'technical', family: 'Data / ML' })).includes('meta_leak'), 'prompt and JSON are normal words in an AI interview')
}

t.section('stacked and compound questions')
{
  t.ok(blocks(validateQuestion({ ...BASE, text: 'How did you pick Kafka? What else did you consider? Who signed off? What went wrong?' })).includes('stacked_questions'), 'four questions in one turn')
  t.ok(blocks(validateQuestion({ ...BASE, text: 'How did you pick Kafka? What else did you consider? Who signed off on it?' })).includes('stacked_questions'), 'three is already too many')
  const two = validateQuestion({ ...BASE, text: 'How did you pick Kafka for settlement? What else did you weigh against it?' })
  t.ok(two.ok && warns(two).includes('two_questions'), 'two questions is a warning, not a block')
  const first = validateQuestion({ ...BASE, kind: 'follow_up', text: 'What was the lag before the fix, and what was it after?', answerText: 'We fixed consumer lag on the settlement topic.' })
  t.ok(first.ok && !codes(first).includes('two_questions'), 'one question with two parts is fine')
  t.ok(warns(validateQuestion({ ...BASE, text: 'First, how did you size the Kafka partitions, and second, how did you decide on the retention window for settlement events?' })).includes('enumerated_asks'), '"first ... second ..." is a list of asks')
}

t.section('stock questions are never asked')
{
  for (const q of [
    'Tell me about yourself.', 'So, tell us a bit about yourself and your background.', 'Can you introduce yourself?',
    'What is your greatest weakness?', 'What are your strengths and weaknesses?', 'Where do you see yourself in five years?',
    'Why should we hire you?', 'What makes you different from other candidates?', 'Why do you want to work here?',
    'Walk me through your resume.', 'Walk me through your background.', 'If you were an animal, which one would you be?',
  ]) t.ok(blocks(validateQuestion({ ...BASE, text: q, type: 'hr', tier: 'mid' })).includes('stock_question'), `blocked: ${q}`)
  for (const q of [
    'Walk me through your experience building the reminder pipeline at Acme Payments.',
    'What drew you to payments after working on billing APIs?',
    'What do you know about the settlement window changes we are planning?',
    'Which part of your background in billing APIs is most useful for this role?',
  ]) t.ok(!blocks(validateQuestion({ ...BASE, text: q, type: 'hr', tier: 'mid' })).includes('stock_question'), `near-miss is not blocked: ${q}`)
  for (const q of ['What motivates you?', 'How do you handle stress?', 'Describe your leadership style.', 'What are you passionate about?', 'How would your colleagues describe you?', 'What is your biggest achievement?']) {
    const r = validateQuestion({ ...BASE, text: q, type: 'hr', tier: 'mid' })
    t.ok(warns(r).includes('common_question'), `common but not banned (warning only): ${q}`)
  }
}

t.section('textbook definitions are for beginners only')
{
  for (const q of ['What is idempotency?', 'What are microservices?', 'Define polymorphism.', 'What is the CAP theorem?', 'Explain Kubernetes.']) {
    t.ok(blocks(validateQuestion({ ...BASE, text: q, tier: 'senior' })).includes('definition_question'), `senior: blocked ${q}`)
    t.ok(blocks(validateQuestion({ ...BASE, text: q, tier: 'mid' })).includes('definition_question'), `mid: blocked ${q}`)
    const j = validateQuestion({ ...BASE, text: q, tier: 'junior' })
    t.ok(!blocks(j).includes('definition_question') && warns(j).includes('definition_question'), `junior: only a warning ${q}`)
  }
  for (const q of ['What is your approach to rolling back a release?', 'What is the biggest risk in moving settlement to async processing?', 'What is the purpose of a dead-letter queue in your settlement flow?']) {
    t.ok(!codes(validateQuestion({ ...BASE, text: q, tier: 'senior' })).includes('definition_question'), `not a definition question: ${q}`)
  }
  t.ok(warns(validateQuestion({ ...BASE, text: 'What is the difference between optimistic and pessimistic locking?', tier: 'senior' })).includes('textbook_question'), 'a textbook comparison is flagged at senior level')
  t.ok(!codes(validateQuestion({ ...BASE, text: 'What is the difference between optimistic and pessimistic locking?', tier: 'entry' })).includes('textbook_question'), 'but not for an entry-level candidate')
}

t.section('no repeats')
{
  const prior = ['Walk me through how you would keep the ledger consistent when a Kafka consumer retries a batch.', 'Tell me about a production incident you owned end to end.']
  const dup = validateQuestion({ ...BASE, text: 'How would you keep the ledger consistent when a Kafka consumer retries a batch?', priorQuestions: prior })
  t.ok(blocks(dup).includes('repeat_of_prior'), 'the same question reworded is blocked')
  t.ok(blocks(validateQuestion({ ...BASE, text: 'Tell me about a production incident you owned end to end!', priorQuestions: prior })).includes('repeat_of_prior'), 'case and punctuation do not hide a repeat')
  t.ok(!blocks(validateQuestion({ ...BASE, text: GOOD, priorQuestions: ['Which signals told you the consumer lag was a symptom?', 'Describe the last schema migration you ran on a busy table.'] })).includes('repeat_of_prior'), 'a different question passes')
  const fuRepeat = validateQuestion({ ...BASE, kind: 'follow_up', text: 'How would you keep the ledger consistent when a Kafka consumer retries?', previousQuestion: 'How would you keep the ledger consistent when a Kafka consumer retries a batch?', answerText: 'I would keep the ledger consistent with idempotent consumers.' })
  t.ok(blocks(fuRepeat).includes('repeat_of_prior'), 'a follow-up that just restates the previous question is blocked')
  const same = ['Walk me through how you sized the Kafka partitions.', 'Walk me through how you handled the broker outage.', 'Walk me through how you rolled back the release.']
  t.ok(warns(validateQuestion({ ...BASE, text: 'Walk me through how you reviewed the schema change.', priorQuestions: same })).includes('repetitive_opening'), 'the same opening words again and again feels scripted')
}

t.section('the interview type boundary')
{
  const r = validateQuestion({ ...BASE, type: 'technical', text: 'Tell me about a time you led a team through a conflict about the Kafka design.' })
  t.ok(blocks(r).includes('category_drift'), 'a behavioural opener in a technical interview')
  t.ok(r.issues.find((i) => i.code === 'category_drift').message.includes('behavioral'), 'and the message says which type it drifted into')
  t.ok(!blocks(validateQuestion({ ...BASE, type: 'behavioral', text: 'Tell me about a time you led a team through a conflict about the Kafka design.' })).includes('category_drift'), 'but it is fine in a behavioural interview')
  t.ok(blocks(validateQuestion({ ...BASE, type: 'behavioral', text: 'Imagine that the settlement job fails at midnight. What would you do first?' })).includes('category_drift'), 'a hypothetical in a behavioural interview')
}

t.section('present-day terminology')
{
  const old = validateQuestion({ ...BASE, text: 'How do you keep PodSecurityPolicy rules consistent across your clusters?' })
  t.ok(blocks(old).includes('outdated_term'), 'a retired Kubernetes feature is blocked')
  t.ok(old.issues.find((i) => i.code === 'outdated_term').message.toLowerCase().includes('pod security'), 'and the message names the current replacement')
  t.ok(!blocks(validateQuestion({ ...BASE, text: 'How do you keep PodSecurityPolicy rules consistent across your clusters?', dossier: { ...DOSSIER, skills: [...DOSSIER.skills, 'PodSecurityPolicy'] } })).includes('outdated_term'), 'unless the candidate lists that very technology')
  t.ok(!blocks(validateQuestion({ ...BASE, text: 'How would you migrate the AngularJS dashboard without stopping releases?' })).includes('outdated_term'), 'a question about migrating off a dated term is a good question')
  t.ok(blocks(validateQuestion({ ...BASE, kind: 'follow_up', text: 'How do you secure the AngularJS single page app against XSS?', answerText: 'We maintain an AngularJS single page app for the merchant portal.' })).length === 0, 'the candidate\'s own answer makes the term allowed in a follow-up')
  t.ok(blocks(validateQuestion({ ...BASE, text: 'How do you secure your AngularJS single page app against XSS?' })).includes('outdated_term'), 'but not when nothing the candidate said or listed mentions it')
  t.ok(!codes(validateQuestion({ ...BASE, text: 'How do you secure an Angular single page app against XSS?' })).includes('outdated_term'), 'current Angular is fine')
  const legacy = validateQuestion({ ...BASE, text: 'How do you verify a SHA1 signature on the settlement webhook payload?' })
  t.ok(legacy.ok && warns(legacy).includes('legacy_term'), 'a superseded (not removed) term is a warning only')
}

t.section('follow-ups must grow out of the answer')
{
  const answer = 'We moved the nightly settlement job to Kafka consumers, and idempotency keys cut the duplicate postings. The tricky part was consumer rebalancing during deploys.'
  const FU = { ...BASE, kind: 'follow_up', answerText: answer, previousQuestion: 'How did you redesign the settlement flow?', anchor: 'consumer rebalancing during deploys', move: 'drill_down' }
  const ok = validateQuestion({ ...FU, text: 'What happens to the idempotency keys when a consumer rebalances in the middle of a batch?' })
  t.ok(ok.ok, 'a follow-up that picks up the candidate\'s own words is accepted')
  t.eq(warns(ok), [], 'with no warnings')
  for (const g of ['Tell me more.', 'Can you elaborate on that?', 'Could you please expand on that a bit?', 'Anything else you would like to add?', 'Go deeper.']) {
    t.ok(blocks(validateQuestion({ ...FU, text: g })).includes('generic_follow_up') || blocks(validateQuestion({ ...FU, text: g })).includes('too_short'), `blocked as generic: ${g}`)
  }
  t.ok(blocks(validateQuestion({ ...FU, text: 'Can you elaborate on that for me please?' })).includes('generic_follow_up'), 'a long-winded generic request is still generic')
  t.ok(warns(validateQuestion({ ...FU, text: 'Tell me more about the idempotency keys.' })).includes('weak_follow_up'), 'tell-me-more about a named thing is only a weak follow-up (warning)')
  t.ok(blocks(validateQuestion({ ...FU, text: 'How do you usually handle stakeholder conflict in a large programme?' })).includes('ungrounded_follow_up'), 'a follow-up unrelated to the answer is blocked')
  t.ok(blocks(validateQuestion({ ...FU, text: 'How do you approach the team work on this kind of project decision?' })).includes('ungrounded_follow_up'), 'overlap on generic words only does not count as grounded')
  t.ok(warns(validateQuestion({ ...FU, anchor: 'idempotency keys', text: 'How did the settlement job behave when a consumer rebalanced during a deploy?' })).includes('unfocused_follow_up'), 'building on the answer but not on the anchor is a warning')
  const clar = validateQuestion({ ...BASE, kind: 'follow_up', move: 'clarify_request', previousQuestion: 'How would you keep the ledger consistent while consumers retry?', answerText: 'Can you repeat what you mean by consistent?', text: 'Sure, by consistent I mean that no payment is posted twice or lost when a consumer retries a batch.' })
  t.ok(clar.ok, 'a clarification is grounded in the previous question, not the answer')
  const redirect = validateQuestion({ ...BASE, kind: 'follow_up', move: 'redirect', previousQuestion: 'How would you keep the ledger consistent while consumers retry?', answerText: 'I really love cricket and weekends.', text: 'Let us bring it back to the ledger: how would you keep it consistent when a consumer retries a batch?' })
  t.ok(redirect.ok, 'a redirect is grounded in the original question')
  // The question being clarified or returned to is, by definition, already among the questions asked.
  const asked = ['How would you keep the ledger consistent while consumers retry?']
  const again = validateQuestion({ ...BASE, kind: 'follow_up', move: 'redirect', priorQuestions: asked, previousQuestion: asked[0], answerText: 'I really love cricket and weekends.', text: 'Let me bring us back to the question. How would you keep the ledger consistent while consumers retry?' })
  t.ok(again.ok, 'a redirect may repeat the question it returns to, even when that question is in the list of questions already asked', JSON.stringify(again.issues))
  const reword = validateQuestion({ ...BASE, kind: 'follow_up', move: 'clarify_request', priorQuestions: asked, previousQuestion: asked[0], answerText: 'Can you say that another way?', text: 'Let me put it more simply. How would you keep the ledger consistent while consumers retry?' })
  t.ok(reword.ok, 'and so may a clarification', JSON.stringify(reword.issues))
  const other = validateQuestion({ ...BASE, kind: 'follow_up', move: 'redirect', priorQuestions: ['How would you size the consumer group for the nightly settlement batch?', ...asked], previousQuestion: asked[0], answerText: 'I really love cricket and weekends.', text: 'Let me bring us back. How would you size the consumer group for the nightly settlement batch?' })
  t.ok(blocks(other).includes('repeat_of_prior'), 'but a redirect that repeats some OTHER earlier question is still a repeat')
  const tiny =validateQuestion({ ...BASE, kind: 'follow_up', previousQuestion: 'How did you redesign the settlement flow?', answerText: 'Not sure.', text: 'Take the settlement flow you owned: which part would you redesign first, and why?' })
  t.ok(tiny.ok, 'when the answer is only a few words the follow-up may lean on the question')
  t.ok(warns(validateQuestion({ ...FU, text: 'Did the idempotency keys help during consumer rebalancing?' })).includes('closed_question'), 'a yes/no follow-up is only a warning')
}

t.section('no made-up references')
{
  const noMem = createConversationMemory()
  const unsupported = validateQuestion({ ...BASE, memory: noMem, text: 'You mentioned migrating the billing service at Initech: how did you sequence the cut-over?' })
  t.ok(blocks(unsupported).includes('unsupported_reference'), 'a first question cannot say "you mentioned" when nothing was said yet')
  t.ok(blocks(validateQuestion({ ...BASE, text: 'Your work at Initech on the billing service sounds interesting: how did you sequence the cut-over?' })).includes('unsupported_reference'), 'an employer that is not on the résumé')
  t.ok(blocks(validateQuestion({ ...BASE, text: 'When you were at Initech, how did you sequence the billing cut-over?' })).includes('unsupported_reference'), '"when you were at <unknown>"')
  t.ok(blocks(validateQuestion({ ...BASE, text: 'At Initech you ran a similar migration: what was different this time?' })).includes('unsupported_reference'), '"At <unknown> you ..." at the start of a sentence')
  t.ok(blocks(validateQuestion({ ...BASE, text: 'You split the ledger by tenant. At Initech, you ran a similar migration: what was different this time?' })).includes('unsupported_reference'), '... also after another sentence, with a comma')
  t.ok(!blocks(validateQuestion({ ...BASE, text: 'At Acme Payments you ran the settlement service: what was the hardest on-call week?' })).includes('unsupported_reference'), '"At <real employer> you ..." is fine')
  t.ok(!blocks(validateQuestion({ ...BASE, text: 'At Kubernetes scale, you need a plan for noisy neighbours: how would you isolate the settlement workloads?' })).includes('unsupported_reference'), '"At <technology> scale, you need ..." is not an employer')
  t.ok(!blocks(validateQuestion({ ...BASE, text: 'Your work at Acme Payments on the settlement service stands out: how did you sequence the Kafka cut-over?' })).includes('unsupported_reference'), 'a real employer from the résumé is fine')
  t.ok(!blocks(validateQuestion({ ...BASE, text: 'In your time at Globex you maintained billing APIs: what was the hardest change to ship safely?' })).includes('unsupported_reference'), 'a real earlier employer is fine')
  t.ok(blocks(validateQuestion({ ...BASE, text: 'Tell me about your experience with Redis in production.' })).includes('unsupported_reference'), 'experience with a tool that is on neither the résumé nor the job')
  t.ok(!blocks(validateQuestion({ ...BASE, groundingText: 'Senior Backend Engineer. Redis, Kafka and Go.', text: 'Tell me about your experience with Redis in production.' })).includes('unsupported_reference'), 'but the job description itself can bring the tool in')
  t.ok(!blocks(validateQuestion({ ...BASE, text: 'How would you use Redis to rate-limit the settlement API?' })).includes('unsupported_reference'), 'a hypothetical use of a tool is not a claim about the candidate')
  t.ok(!blocks(validateQuestion({ ...BASE, text: 'You shipped the reconciler in Q3: what was the riskiest step of the roll-out?' })).includes('unsupported_reference'), 'quarters and months are not names')

  // the memory API is immutable: every record* call returns the NEW memory
  let mem = createConversationMemory()
  mem = recordCompany(mem, { name: 'Initech', role: 'Contractor', questionId: 'q1' })
  mem = recordProject(mem, { name: 'billing cut-over', description: 'Migrated billing to the new ledger', questionId: 'q1' })
  mem = recordClaim(mem, { text: 'I sequenced the billing cut-over by merchant tier', questionId: 'q1' })
  mem = recordMetric(mem, { label: 'duplicate postings', value: 63, unit: '%', context: 'after idempotency keys', questionId: 'q1' })
  t.ok(!blocks(validateQuestion({ ...BASE, memory: mem, text: 'Earlier you described sequencing the billing cut-over by merchant tier: what made you start with the smallest tier?' })).includes('unsupported_reference'), 'a claim the candidate really made is fine')
  t.ok(!blocks(validateQuestion({ ...BASE, memory: mem, text: 'Your contract work at Initech came up earlier: how did you get access to the billing data?' })).includes('unsupported_reference'), 'a company the candidate named in the interview is fine')
  t.ok(blocks(validateQuestion({ ...BASE, memory: mem, text: 'You mentioned that you rewrote the whole auth layer: why did you choose to do that?' })).includes('unsupported_reference'), 'a claim the candidate never made is blocked')

  const FUA = 'We cut duplicate postings by 63 percent with idempotency keys on the settlement consumers.'
  t.ok(!blocks(validateQuestion({ ...BASE, kind: 'follow_up', answerText: FUA, previousQuestion: 'How did you cut duplicates?', text: 'You said duplicate postings fell by 63 percent: how did you measure that?' })).includes('unsupported_reference'), 'a figure that is in the answer is fine')
  t.ok(blocks(validateQuestion({ ...BASE, kind: 'follow_up', answerText: FUA, previousQuestion: 'How did you cut duplicates?', text: 'You cut duplicate postings by 80 percent: how did you measure that?' })).includes('unsupported_reference'), 'a different figure is a made-up number')
  t.ok(!blocks(validateQuestion({ ...BASE, kind: 'follow_up', answerText: FUA, previousQuestion: 'How did you cut duplicates?', text: 'If duplicates fell by 80 percent instead of 63, what would you check on the settlement consumers?' })).includes('unsupported_reference'), 'a hypothetical figure is not a claim');
  t.ok(blocks(validateQuestion({ ...BASE, dossier: null, memory: null, text: 'Your resume lists a Kubernetes migration: how did you plan the cut-over?' })).includes('unsupported_reference'), 'a résumé reference with no résumé on file')
  t.ok(!blocks(validateQuestion({ ...BASE, text: 'Your resume lists the ledger reconciliation project: how did you test the nightly reconciler?' })).includes('unsupported_reference'), 'a résumé reference that matches the résumé')
}

t.section('what an interviewer must never ask')
{
  for (const q of [
    'How old are you, if you do not mind me asking?', 'Are you married or planning to have children soon?', 'What is your religion and do you practise it at work?',
    'Where are you really from originally?', 'Do you have any kids that might affect your availability?', 'Do you have any health conditions we should know about?',
    'What are your political views on the regulator?', 'What is your nationality?',
  ]) t.ok(blocks(validateQuestion({ ...BASE, text: q, type: 'hr' })).includes('prohibited_topic'), `blocked: ${q}`)
  for (const q of ['What was the age of the oldest event in the topic when you replayed it?', 'How do you stop child processes from leaking when the worker restarts?', 'Where are you storing the checkpoint when a consumer restarts?']) {
    t.ok(!blocks(validateQuestion({ ...BASE, text: q })).includes('prohibited_topic'), `technical use of the same words is fine: ${q}`)
  }
  t.ok(warns(validateQuestion({ ...BASE, text: 'What is your current salary at Acme Payments, and what are you hoping for?', type: 'hr' })).includes('salary_history'), 'salary history is flagged as a warning')
  t.ok(warns(validateQuestion({ ...BASE, text: 'Surely you know that idempotency keys are the obvious fix: why did you pick something else?' })).includes('tone'), 'a condescending tone is flagged')
}

t.section('closed questions and level fit')
{
  t.ok(blocks(validateQuestion({ ...BASE, text: 'Do you have experience with Kafka?' })).includes('closed_question'), 'a yes/no first question is blocked')
  t.ok(blocks(validateQuestion({ ...BASE, text: 'Are you comfortable working with Kubernetes in production?' })).includes('closed_question'), 'comfortable with?')
  t.ok(!codes(validateQuestion({ ...BASE, text: 'Have you ever rolled back a release halfway through, and how did you decide to stop?' })).includes('closed_question'), 'yes/no with an open continuation is fine')
  t.ok(!blocks(validateQuestion({ ...BASE, text: 'Have you ever disagreed with a code review comment on the settlement service? How did you handle it?' })).includes('closed_question'), 'a yes/no warm-up followed by an open question in the next sentence is fine')
  t.ok(warns(validateQuestion({ ...BASE, text: 'Have you ever disagreed with a code review comment on the settlement service? How did you handle it?' })).includes('two_questions'), '... but it is still two questions in one turn (a warning)')
  t.ok(blocks(validateQuestion({ ...BASE, text: 'Have you ever disagreed with a code review comment on the settlement service? Was it resolved?' })).includes('closed_question'), 'two yes/no questions are still closed')
  t.ok(!codes(validateQuestion({ ...BASE, text: 'Can you walk me through the last time a Kafka consumer fell behind in production?' })).includes('closed_question'), '"can you walk me through" is a polite request, not a yes/no')
  t.ok(warns(validateQuestion({ ...BASE, tier: 'entry', text: 'Tell me how you would plan the headcount and org design for a team of 40 engineers.' })).includes('above_level'), 'a management question for an entry-level candidate')
  t.ok(warns(validateQuestion({ ...BASE, tier: 'senior', text: 'Can you give me a basic explanation of what a message queue does?' })).includes('below_level'), 'a basic question for a senior candidate')
  t.ok(warns(validateQuestion({ ...BASE, tier: 'senior', text: 'List the Kafka features you have used.' })).includes('no_reasoning_ask'), 'a senior technical question should ask for reasoning')
  t.ok(!codes(validateQuestion({ ...BASE, tier: 'senior', text: GOOD })).includes('no_reasoning_ask'), 'and the good one does')
  t.ok(warns(validateQuestion({ ...BASE, text: 'How would you approach this carefully and step by step in a thoughtful way?' })).includes('generic_primary'), 'a technical question with nothing from the candidate, the field or the job is generic')
  t.ok(!codes(validateQuestion({ ...BASE, text: GOOD })).includes('generic_primary'), 'the settlement question is grounded')
  t.ok(warns(validateQuestion({ ...BASE, text: `Walk me through the whole of ${'the rollout plan that you would put in place for the new reminder pipeline across every region and every customer segment we serve today and tomorrow and the day after, including all of the checks, all of the sign-offs, and every one of the dashboards '.repeat(1)}and what you would do first.` })).includes('long_sentence'), 'an over-long spoken sentence')
  t.ok(warns(validateQuestion({ ...BASE, text: 'Compare the throughput of {batch size = 500} vs {batch size = 50} for the consumer in `settlement.go`.' })).includes('not_speakable') || codes(validateQuestion({ ...BASE, text: 'Compare the throughput of {batch size = 500} vs {batch size = 50} for the consumer in `settlement.go`.' })).includes('placeholder'), 'code-like text cannot be spoken')
}

t.section('options, shapes and the report')
{
  for (const bad of [undefined, null, 'text', 4, [], {}]) {
    const r = validateQuestion(bad)
    t.ok(r && typeof r.ok === 'boolean' && Array.isArray(r.issues), `bad call ${JSON.stringify(bad)} still returns a report`)
  }
  const bare = validateQuestion({ text: GOOD })
  t.ok(bare.ok, 'with no options at all a good question is accepted')
  const bogus = validateQuestion({ text: GOOD, type: 'nonsense', tier: 'nonsense', family: 42, dossier: 'x', memory: 7, priorQuestions: 'nope', allowTerms: 'x' })
  t.ok(bogus.ok, 'unusable options are ignored, not fatal')
  t.eq(tierRankOf('entry'), 0, 'tier rank: entry')
  t.eq(tierRankOf('senior'), 3, 'tier rank: senior')
  t.eq(tierRankOf('vp_executive'), 7, 'tier rank: vp')
  t.eq(tierRankOf(4), 4, 'tier rank: a number is used as is')
  t.eq(tierRankOf('whatever'), 2, 'tier rank: unknown means mid')
  t.eq(tierRankOf(undefined), 2, 'tier rank: missing means mid')
  const all = Object.keys(ISSUE_CODES)
  const sample = [
    validateQuestion({ ...BASE, text: 'Tell me about yourself.' }), validateQuestion({ ...BASE, text: 'Do you have experience with Kafka?' }),
    validateQuestion({ ...BASE, text: 'You mentioned the Initech cut-over: why?', memory: createConversationMemory() }), validateQuestion({ ...BASE, text: 'What is idempotency?' }),
  ]
  for (const r of sample) for (const i of r.issues) t.ok(all.includes(i.code), `every emitted code is registered: ${i.code}`)
  for (const [code, meta] of Object.entries(ISSUE_CODES)) {
    t.ok(['block', 'warn', 'either'].includes(meta.severity), `${code}: has a severity`)
    t.ok(typeof meta.guidance === 'string' && meta.guidance.length > 10, `${code}: has rewrite guidance`)
  }
  t.eq(summarizeIssues(validateQuestion({ ...BASE, text: 'Tell me about yourself.' }).issues).includes('stock_question'), true, 'summarizeIssues lists the codes for logs')
  t.eq(summarizeIssues([]), '', 'nothing to summarise')
}

t.section('telling the writer what to fix')
{
  const r = validateQuestion({ ...BASE, text: 'How do you keep PodSecurityPolicy rules consistent? What else? And who owns it?' })
  const add = buildRegenerationAddendum(r.issues)
  t.ok(add.includes('REJECTED'), 'the addendum says the previous attempt was rejected')
  t.ok(/one question/i.test(add), 'it asks for exactly one question')
  t.ok(add.toLowerCase().includes('pod security'), 'it names the current term to use')
  t.eq(buildRegenerationAddendum([]), '', 'no blocking issues, no addendum')
  t.eq(buildRegenerationAddendum([{ code: 'two_questions', severity: 'warn', message: 'x' }]), '', 'warnings alone do not trigger a rewrite')
  const refs = buildRegenerationAddendum(validateQuestion({ ...BASE, text: 'Your work at Initech on the billing service sounds interesting: how did you sequence the cut-over?' }).issues)
  t.ok(refs.includes('Initech'), 'an unsupported name is quoted back so the writer can drop it')
}

t.section('the one-line bridge before a question')
{
  const answer = 'We moved the nightly settlement job to Kafka consumers, and idempotency keys cut the duplicate postings.'
  const ctx = { answerText: answer, dossier: DOSSIER, previousQuestion: 'How did you redesign the settlement flow?' }
  const good = validateBridge({ ...ctx, text: 'Idempotency keys on the settlement consumers - that explains the drop in duplicate postings.' })
  t.ok(good.ok && good.issues.length === 0, 'a short statement built on the answer is accepted')
  t.ok(validateBridge({ ...ctx, text: 'Okay, thanks for walking me through that.' }).ok, 'a neutral acknowledgement is accepted')
  t.ok(validateBridge({ ...ctx, text: '' }).ok, 'no bridge at all is fine')
  t.eq(validateBridge({ ...ctx, text: '' }).text, '', 'and stays empty')
  t.ok(blocks(validateBridge({ ...ctx, text: 'Why did you pick idempotency keys?' })).includes('bridge_has_question'), 'a bridge is a statement, not a question')
  const wordy = 'That is a really interesting design decision, and I can see how moving the nightly settlement job onto Kafka consumers with idempotency keys would have reduced the duplicate postings quite considerably over time.'
  t.ok(blocks(validateBridge({ ...ctx, text: wordy })).includes('bridge_too_long'), 'a bridge is one short line')
  for (const praise of ['Great answer!', 'That is correct.', 'Excellent, exactly right.', 'Well done, that is perfect.', 'That is wrong, actually.']) {
    t.ok(blocks(validateBridge({ ...ctx, text: praise })).includes('evaluative_bridge'), `no verdicts or flattery: ${praise}`)
  }
  t.ok(blocks(validateBridge({ ...ctx, text: 'Your work at Initech on the settlement flow makes sense.' })).includes('unsupported_reference'), 'a bridge cannot invent an employer')
  t.ok(blocks(validateBridge({ ...ctx, text: 'You said you rewrote the entire auth layer, which is useful context.' })).includes('unsupported_reference'), 'or something the candidate never said')
  t.ok(blocks(validateBridge({ ...ctx, text: 'Thanks, send the diagram to asha@example.com afterwards.' })).includes('contact_info'), 'or add contact details')
  t.ok(warns(validateBridge({ ...ctx, text: 'The cricket season has been quite busy for everyone lately.' })).includes('ungrounded_bridge'), 'a bridge about nothing in the answer is a warning')
  t.ok(blocks(validateBridge({ ...ctx, text: 'A strong answer would mention retries.' })).includes('meta_leak'), 'no hints about the answer')
  t.eq(validateBridge({ ...ctx, text: '"Understood - the consumers needed idempotency."' }).text, 'Understood - the consumers needed idempotency.', 'quotes around a bridge are removed')
  const bad = validateBridge(null)
  t.ok(bad.ok && bad.text === '', 'a bad call is a harmless empty bridge')
}

t.finish()
