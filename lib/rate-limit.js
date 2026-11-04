// Simple in-memory sliding-window rate limiter (LRU).
// Production: swap this file's implementation for @upstash/ratelimit or Redis.
const buckets = new Map()
const MAX_KEYS = 5000

export function rateLimit({ key, limit, windowMs }) {
  const now = Date.now()
  const bucket = buckets.get(key) || { hits: [], hardLimit: limit }
  bucket.hits = bucket.hits.filter(t => now - t < windowMs)
  if (bucket.hits.length >= limit) {
    return { ok: false, retryAfterMs: windowMs - (now - bucket.hits[0]), remaining: 0 }
  }
  bucket.hits.push(now)
  buckets.set(key, bucket)
  // Eviction to keep memory bounded
  if (buckets.size > MAX_KEYS) { const first = buckets.keys().next().value; buckets.delete(first) }
  return { ok: true, remaining: limit - bucket.hits.length }
}

// Preset budgets (per user)
export const LIMITS = {
  ai_expensive: { limit: 10, windowMs: 60_000 },   // 10/min for LLM heavy calls
  ai_light:     { limit: 60, windowMs: 60_000 },   // 60/min for lighter calls
  upload:       { limit: 5,  windowMs: 60_000 },   // 5 uploads/min
  admin:        { limit: 120, windowMs: 60_000 },
  // Handing over everyone's details is heavier than any other admin page and is audited each time, so it has a tight bucket of its own.
  admin_export: { limit: 5, windowMs: 60_000 },
  // A signed-in person's own details (the welcome step and Settings): one read when the app opens, a write now and then.
  profile:      { limit: 90, windowMs: 60_000 },
  // The video interviewer's speech: each spoken line is fetched in a few short parts (so the first words start
  // sooner), plus a quick acknowledgement after every answer. That is several requests per turn, and they must
  // never be refused in the middle of a conversation, so they have their own, wider bucket instead of sharing the
  // 10-a-minute one meant for the heavy language-model calls. (Repeated lines are served from a cache, and the
  // number of lines one candidate can make is bounded by how fast the interview itself can move.)
  avatar_speech: { limit: 60, windowMs: 60_000 },
  // A NEW job search asks the job-board providers (they have quotas of their own). Paging, filters and repeats do not use this; only a search that
  // is counted against the plan does (see services/gating/job-search-guard.js). 30 a minute is far more than a person can type.
  job_search:   { limit: 30, windowMs: 60_000 },
}
