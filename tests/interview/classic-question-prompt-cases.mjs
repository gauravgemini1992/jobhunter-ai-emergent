// Fixed inputs for the "the classic question prompt is byte-for-byte what it was" check in question-generation-v2.mjs.
//
// This file is data only: it imports nothing from the service, so the very same list can be run against the ORIGINAL
// code (from git) and against the working tree, and the two answers compared. The recorded answers live in
// question-generation-v2.mjs. They were produced like this (the original is the last commit before engine v2, 6a7b9d8;
// 7754606, the production baseline, gives the same hashes):
//
//   git archive 6a7b9d8 | tar -x -C /tmp/original && ln -s "$PWD/node_modules" /tmp/original/node_modules
//   cp scripts/lib/at-alias-loader.mjs scripts/lib/register-at-alias.mjs /tmp/original/scripts/lib/
//   (in /tmp/original) node --import ./scripts/lib/register-at-alias.mjs -e "
//      const { buildCompetencyQuestionPrompt } = await import('./services/interview/question-generation.service.js')
//      const { CLASSIC_PROMPT_CASES, promptDigest } = await import('<this file>')
//      for (const c of CLASSIC_PROMPT_CASES) console.log(c.name, promptDigest(buildCompetencyQuestionPrompt(c.args)))"
//
// Change a case, and every recorded hash for it must be recomputed from the ORIGINAL code, never from the new code,
// otherwise the check proves nothing.
import { createHash } from 'node:crypto'

export const CLASSIC_COMPETENCY = {
  id: 'system_design', label: 'System design', description: 'Designs systems under real constraints.',
  goodEvidence: 'Names the constraints and trade-offs.', questionTypes: ['technical'],
}

const WITH_DEPTH = { ...CLASSIC_COMPETENCY, depth_guidance: 'Expect ownership of a multi-service design, capacity numbers and a rollback plan.' }

const PERSONA = { communicationStyle: 'warm but probing', interviewRound: 'onsite', technicalDepth: 'deep' }

const ROLE_PROFILE = {
  role: 'Senior Backend Engineer', company: 'Finlytics',
  seniority: { label: 'Senior', source: 'explicit_hint' },
  industry: { label: 'Fintech', source: 'jd_keywords' },
  role_family: { label: 'Engineering' },
  jd_skills: ['Kafka', 'PostgreSQL', 'Kubernetes', 'Java'],
}

// Written out by hand (every list the summary reads, even the empty ones) so it does not depend on the memory module at all.
const MEMORY = {
  claims: [{ text: 'Cut settlement latency by 77%' }],
  achievements: [{ text: 'Led the migration of 14 services to Kubernetes' }],
  metrics: [{ label: 'p99', value: 420, unit: 'ms', context: 'settlement API' }],
  projects: [{ name: 'Order tracking' }],
  companies: [{ name: 'Finlytics', role: 'Senior Backend Engineer' }, { name: 'ShopKart' }],
  responsibilities: [],
  leadership_examples: [],
  strengths: [{ text: 'Clear on trade-offs' }],
  weaknesses: [{ text: 'Skips the failure case unless asked' }],
  contradictions: [{ description: 'Said 14 services, later said 12' }],
  unanswered_items: [{ topic: 'Rollback plan', status: 'open' }, { topic: 'Cost of the migration', status: 'resolved' }],
  follow_up_opportunities: [{ reason: 'Ask how the retry storm was found', status: 'open' }],
  candidate_questions: [{ questionText: 'What does on-call look like?', status: 'unanswered' }],
  evidence: [],
  important_statements: [{ text: 'Prefers async batching' }],
}

const JOB_DESCRIPTION = 'Build and run payment services that settle money every day. '.repeat(40) // longer than the 1500 characters the prompt keeps
const COMPANY_BRIEF = {
  _disclaimer: 'from public pages, verify before relying on it', interview_style: 'structured, two technical rounds',
  culture_pillars: ['ownership', 'customer first'], strengths_for_candidate: ['payments depth', 'Kafka'],
}
const PRIOR_QUESTIONS = Array.from({ length: 10 }, (_, i) => `Prior question number ${i + 1}: how did you handle case ${i + 1}?`) // only the last 8 are kept

export const CLASSIC_PROMPT_CASES = [
  { name: 'bare technical', args: { competency: CLASSIC_COMPETENCY, type: 'technical' } },
  { name: 'bare behavioral', args: { competency: CLASSIC_COMPETENCY, type: 'behavioral' } },
  { name: 'bare hr', args: { competency: CLASSIC_COMPETENCY, type: 'hr' } },
  { name: 'bare scenario', args: { competency: CLASSIC_COMPETENCY, type: 'scenario' } },
  { name: 'type the prompt does not know', args: { competency: CLASSIC_COMPETENCY, type: 'astrology' } },
  { name: 'no competency at all', args: { type: 'technical' } },
  { name: 'nothing at all', args: undefined },
  { name: 'persona', args: { competency: CLASSIC_COMPETENCY, type: 'technical', persona: PERSONA } },
  { name: 'role profile', args: { competency: CLASSIC_COMPETENCY, type: 'technical', roleProfile: ROLE_PROFILE } },
  { name: 'depth guidance', args: { competency: WITH_DEPTH, type: 'technical' } },
  { name: 'long job description', args: { competency: CLASSIC_COMPETENCY, type: 'technical', jobDescription: JOB_DESCRIPTION } },
  { name: 'company brief', args: { competency: CLASSIC_COMPETENCY, type: 'technical', companyBrief: COMPANY_BRIEF } },
  { name: 'company brief that failed', args: { competency: CLASSIC_COMPETENCY, type: 'technical', companyBrief: { _error: 'timeout' } } },
  { name: 'company brief with gaps', args: { competency: CLASSIC_COMPETENCY, type: 'technical', companyBrief: {} } },
  { name: 'memory of earlier answers', args: { competency: CLASSIC_COMPETENCY, type: 'technical', memory: MEMORY } },
  { name: 'ten earlier questions', args: { competency: CLASSIC_COMPETENCY, type: 'technical', priorQuestionTexts: PRIOR_QUESTIONS } },
  { name: 'hybrid round', args: { competency: CLASSIC_COMPETENCY, type: 'behavioral', allowHybridWith: ['scenario'] } },
  {
    name: 'everything at once',
    args: {
      competency: WITH_DEPTH, type: 'behavioral', persona: PERSONA, roleProfile: ROLE_PROFILE, jobDescription: JOB_DESCRIPTION,
      companyBrief: COMPANY_BRIEF, memory: MEMORY, priorQuestionTexts: PRIOR_QUESTIONS, allowHybridWith: ['scenario', 'hr'],
    },
  },
  // The engine v2 inputs are all there but empty: the prompt must be the classic one, so the original (which has never heard of
  // them and ignores them) gives the same hash as the "bare technical" case.
  {
    name: 'engine v2 inputs present but empty',
    args: { competency: CLASSIC_COMPETENCY, type: 'technical', dossierBlock: '', fieldNotesBlock: '', depthNote: '', bridgeRequest: null },
  },
  {
    name: 'engine v2 inputs absent, everything else given',
    args: { competency: WITH_DEPTH, type: 'behavioral', persona: PERSONA, roleProfile: ROLE_PROFILE, memory: MEMORY, dossierBlock: undefined, fieldNotesBlock: undefined, depthNote: undefined, bridgeRequest: undefined },
  },
]

// What is recorded for a prompt: the digest of both halves, plus their length so a failure says how far off it is.
export function promptDigest({ system, user }) {
  const sha = createHash('sha256').update(system).update('\u0000').update(user).digest('hex')
  return `${sha} ${system.length + user.length}`
}
