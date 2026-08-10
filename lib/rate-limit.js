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
}
