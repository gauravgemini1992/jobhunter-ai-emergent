// Simple in-process rate limiter. Sliding window, per (key, path).
// For a distributed setup swap to Redis — the API surface stays the same.
const buckets = new Map() // key -> { count, resetAt }

export function rateLimit(key, { limit = 30, windowMs = 60_000 } = {}) {
  const now = Date.now()
  const b = buckets.get(key)
  if (!b || b.resetAt < now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs })
    return { ok: true, remaining: limit - 1, resetAt: now + windowMs }
  }
  if (b.count >= limit) return { ok: false, remaining: 0, resetAt: b.resetAt, retryAfter: Math.max(1, Math.ceil((b.resetAt - now) / 1000)) }
  b.count++
  return { ok: true, remaining: limit - b.count, resetAt: b.resetAt }
}

export function clientIp(request) {
  const h = request.headers
  return (h.get('x-forwarded-for') || '').split(',')[0].trim() || h.get('x-real-ip') || 'unknown'
}

export function rateLimitHeaders(result) {
  const h = { 'X-RateLimit-Remaining': String(result.remaining), 'X-RateLimit-Reset': String(Math.floor(result.resetAt / 1000)) }
  if (!result.ok && result.retryAfter) h['Retry-After'] = String(result.retryAfter)
  return h
}

// Audit log helper — records admin actions in `admin_audit_log`.
import { getDb } from '@/repositories/mongo/mongo.client'
export async function auditLog({ userId, action, resource, details = {}, ip = null, userAgent = null }) {
  try {
    const db = await getDb()
    await db.collection('admin_audit_log').insertOne({
      id: crypto.randomUUID?.() || Math.random().toString(36).slice(2),
      userId, action, resource,
      details: JSON.parse(JSON.stringify(details).slice(0, 4000)),
      ip: ip ? ip.slice(0, 45) : null,
      userAgent: userAgent ? userAgent.slice(0, 500) : null,
      createdAt: new Date().toISOString(),
    })
  } catch {}
}
