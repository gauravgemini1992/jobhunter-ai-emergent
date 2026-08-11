// Cache warmup service. Hits jobsService.search() for a curated set of
// popular queries so first-visit users always land on fresh, pre-computed data.
// Called from POST /api/cron/warm-jobs-cache which is protected by a shared
// bearer token (CRON_SECRET env). Meant to be invoked by any external scheduler
// (cron-job.org, GitHub Actions, Emergent scheduled job) every hour.
import { jobsService } from '@/services/jobs/jobs.service'
import { log } from '@/lib/logger'

// Popular searches to keep hot. Country biases India by default but Adzuna
// gracefully returns global results. Keep list small — hourly * N calls * 3
// providers each = provider quota.
const DEFAULT_WARMUP_QUERIES = [
  { query: 'product manager',          location: '', country: 'in' },
  { query: 'software engineer',        location: '', country: 'in' },
  { query: 'customer success manager', location: '', country: 'in' },
  { query: 'data scientist',           location: '', country: 'in' },
  { query: 'marketing manager',        location: '', country: 'in' },
  { query: 'account executive',        location: '', country: 'in' },
  { query: 'devops engineer',          location: '', country: 'in' },
  { query: 'ux designer',              location: '', country: 'in' },
  { query: '',                          location: 'bangalore', country: 'in' },
  { query: '',                          location: 'mumbai',    country: 'in' },
]

export class CacheWarmupService {
  async warmJobs({ userId = 'cron-system', queries = DEFAULT_WARMUP_QUERIES } = {}) {
    const results = []
    const startedAt = Date.now()
    for (const q of queries) {
      const t0 = Date.now()
      try {
        const r = await jobsService.search({
          userId,
          query: q.query,
          location: q.location,
          country: q.country || 'in',
          limit: 40,
          forceRefresh: true,
        })
        results.push({
          query: q.query || '(empty)',
          location: q.location || '(any)',
          jobs: r.items?.length || 0,
          ms: Date.now() - t0,
          ok: true,
        })
      } catch (e) {
        log.error('cache_warmup.query_failed', { query: q, error: e.message })
        results.push({ query: q.query, location: q.location, ok: false, error: e.message.slice(0, 200), ms: Date.now() - t0 })
      }
      // Small breathing gap so we don't hammer providers if quota is tight
      await new Promise(r => setTimeout(r, 200))
    }
    const totalMs = Date.now() - startedAt
    const okCount = results.filter(r => r.ok).length
    log.info('cache_warmup.complete', { queries: queries.length, ok: okCount, totalMs })
    return {
      ok: true,
      warmed: okCount,
      failed: queries.length - okCount,
      duration_ms: totalMs,
      results,
      generated_at: new Date().toISOString(),
    }
  }
}

export const cacheWarmupService = new CacheWarmupService()
