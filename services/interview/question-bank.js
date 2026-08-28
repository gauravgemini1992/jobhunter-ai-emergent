// v3.1.6 — Structured Question Bank.
// Deterministic seeds keyed by category + difficulty + optional role facet.
// The interview service will (a) sample from this bank AND (b) augment with
// LLM-generated, resume-personalised questions. Extending is a matter of
// adding entries below — no engine changes required.
import { QUESTION_CATEGORIES, DIFFICULTY_LEVELS } from './config'

// Minimal but real; grow over time. Each entry: { q, related_skill, expected_topics, competency }.
const BANK = {
  technical: {
    beginner: [
      { q: 'Explain the difference between a stack and a queue with a real-world example.', related_skill: 'Data Structures', expected_topics: ['LIFO', 'FIFO', 'use cases', 'time complexity'], competency: 'CS fundamentals' },
      { q: 'What is the difference between GET and POST HTTP methods?', related_skill: 'Web Fundamentals', expected_topics: ['idempotent', 'body', 'safe methods', 'cacheability'], competency: 'API basics' },
      { q: 'Describe how a hash map works and its average-case time complexity.', related_skill: 'Data Structures', expected_topics: ['hashing', 'collisions', 'O(1)', 'load factor'], competency: 'CS fundamentals' },
    ],
    intermediate: [
      { q: 'Design a rate limiter for a public API. What algorithm would you pick and why?', related_skill: 'System Design', expected_topics: ['token bucket', 'leaky bucket', 'sliding window', 'Redis', 'trade-offs'], competency: 'Scalable systems' },
      { q: 'How would you handle N+1 query issues in an ORM-backed service?', related_skill: 'Databases', expected_topics: ['eager loading', 'joins', 'batching', 'indexes'], competency: 'Query optimisation' },
      { q: 'Explain optimistic vs pessimistic locking. When would you choose each?', related_skill: 'Concurrency', expected_topics: ['contention', 'retry', 'transactions', 'consistency'], competency: 'Data integrity' },
    ],
    advanced: [
      { q: 'Walk me through the design of a globally distributed key-value store with strong consistency guarantees.', related_skill: 'Distributed Systems', expected_topics: ['consensus', 'Raft/Paxos', 'quorum', 'partitioning', 'CAP'], competency: 'Distributed systems' },
      { q: 'How would you diagnose a p99 latency spike that only appears in production, never staging?', related_skill: 'Observability', expected_topics: ['tracing', 'profiling', 'metrics', 'hypotheses', 'GC', 'noisy neighbour'], competency: 'Incident response' },
    ],
  },
  hr: {
    beginner: [
      { q: 'Tell me about yourself in under two minutes.', related_skill: 'Self-presentation', expected_topics: ['career arc', 'strengths', 'motivation', 'target role fit'], competency: 'Personal branding' },
      { q: 'Why are you looking to change roles right now?', related_skill: 'Motivation', expected_topics: ['growth', 'alignment', 'positive framing'], competency: 'Career narrative' },
    ],
    intermediate: [
      { q: 'What are your salary expectations for this role and how did you arrive at that number?', related_skill: 'Negotiation', expected_topics: ['market data', 'total comp', 'confidence', 'range'], competency: 'Negotiation' },
      { q: 'Where do you see yourself in three years and how does this role fit that plan?', related_skill: 'Career Planning', expected_topics: ['role trajectory', 'skills to acquire', 'alignment'], competency: 'Career vision' },
    ],
    advanced: [
      { q: 'You have two competing offers and both meet your salary bar. Walk me through your decision framework.', related_skill: 'Decision Making', expected_topics: ['weighted criteria', 'growth', 'risk', 'values'], competency: 'Judgement' },
    ],
  },
  behavioral: {
    beginner: [
      { q: 'Tell me about a time you had to learn a new skill quickly to deliver something.', related_skill: 'Learning Agility', expected_topics: ['STAR', 'timeline', 'method', 'result'], competency: 'Adaptability' },
      { q: 'Describe a time you disagreed with a teammate. How did you resolve it?', related_skill: 'Collaboration', expected_topics: ['disagreement', 'listen', 'align', 'outcome'], competency: 'Interpersonal' },
    ],
    intermediate: [
      { q: 'Tell me about a project that failed. What did you learn and what would you do differently?', related_skill: 'Ownership', expected_topics: ['STAR', 'accountability', 'lessons', 'measurable change'], competency: 'Learning from failure' },
      { q: 'Describe a time you had to influence a stakeholder without authority.', related_skill: 'Influence', expected_topics: ['stakeholder', 'evidence', 'communication', 'result'], competency: 'Influence' },
    ],
    advanced: [
      { q: 'Walk me through the highest-stakes decision you have made and how you handled the uncertainty.', related_skill: 'Judgement', expected_topics: ['options', 'data', 'trade-offs', 'outcome', 'reflection'], competency: 'Executive judgement' },
    ],
  },
  leadership: {
    intermediate: [
      { q: 'Tell me about a time you led a team through a change they resisted.', related_skill: 'Change Management', expected_topics: ['vision', 'empathy', 'communication', 'result'], competency: 'Change leadership' },
      { q: 'How do you set direction for a team when priorities are ambiguous?', related_skill: 'Strategic Thinking', expected_topics: ['principles', 'options', 'commit', 'measure'], competency: 'Strategic leadership' },
    ],
    advanced: [
      { q: 'Describe a moment you had to make an unpopular decision that turned out to be right. Walk me through the calculus.', related_skill: 'Executive Judgement', expected_topics: ['data', 'principles', 'stakeholders', 'outcome'], competency: 'Executive judgement' },
      { q: 'How do you develop the next layer of leaders below you?', related_skill: 'Coaching', expected_topics: ['stretch assignments', 'feedback', 'sponsorship', 'succession'], competency: 'People development' },
    ],
  },
  domain: {
    intermediate: [
      { q: 'What is the single biggest trend reshaping your domain in the next 24 months and why?', related_skill: 'Domain Expertise', expected_topics: ['trend', 'evidence', 'implication'], competency: 'Domain fluency' },
    ],
    advanced: [
      { q: 'Where do you think the current industry playbook in your domain is wrong, and what would you change?', related_skill: 'Contrarian Insight', expected_topics: ['counter-intuitive claim', 'evidence', 'implication', 'plan'], competency: 'Thought leadership' },
    ],
  },
  scenario: {
    intermediate: [
      { q: 'A senior stakeholder demands a feature that would break your architectural principles. How do you respond?', related_skill: 'Stakeholder Management', expected_topics: ['listen', 'principles', 'alternatives', 'escalation path'], competency: 'Judgement under pressure' },
      { q: 'You inherit a team where morale is very low. What is your first 30-day plan?', related_skill: 'Team Leadership', expected_topics: ['diagnosis', '1:1s', 'quick wins', 'clarity'], competency: 'Leadership onboarding' },
    ],
    advanced: [
      { q: 'A key product metric drops 20% overnight. Walk me through your first 24 hours.', related_skill: 'Incident Response', expected_topics: ['triage', 'hypotheses', 'communication', 'root cause', 'follow-up'], competency: 'Incident leadership' },
    ],
  },
  system_design: {
    intermediate: [
      { q: 'Design a URL shortener that must handle 100M shortens per day.', related_skill: 'System Design', expected_topics: ['scale', 'hashing', 'storage', 'cache', 'analytics'], competency: 'Scalable design' },
    ],
    advanced: [
      { q: 'Design a real-time collaborative document editor (Google Docs-like) end to end.', related_skill: 'System Design', expected_topics: ['CRDTs/OT', 'presence', 'persistence', 'conflict resolution', 'scale'], competency: 'Advanced system design' },
    ],
  },
  problem_solving: {
    intermediate: [
      { q: 'You are given a legacy codebase with no tests and a shipping deadline. Walk me through your approach.', related_skill: 'Pragmatic Engineering', expected_topics: ['risk', 'characterisation tests', 'boundaries', 'incremental'], competency: 'Pragmatic problem solving' },
    ],
    advanced: [
      { q: 'Two teams you support have conflicting roadmap needs. Walk me through how you resolve the conflict.', related_skill: 'Cross-functional Problem Solving', expected_topics: ['goals', 'trade-offs', 'framework', 'commitment'], competency: 'Prioritisation' },
    ],
  },
  communication: {
    intermediate: [
      { q: 'How would you explain a technical concept from your resume to a non-technical stakeholder?', related_skill: 'Communication', expected_topics: ['audience', 'analogy', 'value', 'clarity'], competency: 'Executive communication' },
    ],
    advanced: [
      { q: 'You have five minutes with the CEO. What do you say to unblock your biggest bottleneck?', related_skill: 'Executive Communication', expected_topics: ['ask', 'context', 'options', 'trade-offs', 'call to action'], competency: 'Executive presence' },
    ],
  },
  role_specific: {},
  follow_up: {},
}

function _pickN(arr, n) { return (arr || []).slice(0, n) }

// Retrieve seeded questions for a given filter.
export function bankQuery({ category = null, difficulty = null, limit = 20, related_skill = null } = {}) {
  const cats = category ? [category] : QUESTION_CATEGORIES
  const diffs = difficulty ? [difficulty] : DIFFICULTY_LEVELS
  const items = []
  for (const c of cats) {
    const byDiff = BANK[c] || {}
    for (const d of diffs) {
      for (const q of _pickN(byDiff[d], 50)) {
        if (related_skill && !(q.related_skill || '').toLowerCase().includes(related_skill.toLowerCase())) continue
        items.push({ ...q, category: c, difficulty: d })
        if (items.length >= limit) return { items, total: items.length }
      }
    }
  }
  return { items, total: items.length }
}

export function bankCatalog() {
  const out = []
  for (const c of QUESTION_CATEGORIES) {
    const byDiff = BANK[c] || {}
    for (const d of DIFFICULTY_LEVELS) {
      const count = (byDiff[d] || []).length
      if (count) out.push({ category: c, difficulty: d, count })
    }
  }
  return { categories: QUESTION_CATEGORIES, difficulties: DIFFICULTY_LEVELS, distribution: out, total_seeded: out.reduce((s, r) => s + r.count, 0) }
}
