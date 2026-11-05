// Provider registry — single point of truth for all job sources.
// Each provider exposes: { name, search(), enabled?, requiresKey? }
// The registry runs providers in parallel with per-provider timeout + retry.
import { adzunaProvider } from './adzuna.provider.js'
import { arbeitnowProvider } from './arbeitnow.provider.js'
import { remoteokProvider } from './remoteok.provider.js'
import { remotiveProvider } from './remotive.provider.js'
import { themuseProvider } from './themuse.provider.js'
import { usajobsProvider } from './usajobs.provider.js'
import { jobicyProvider } from './jobicy.provider.js'
import { reedProvider } from './reed.provider.js'
import { joobleProvider } from './jooble.provider.js'
// Nov 2026: a board that cannot return a role of an allowed region is not asked at all (see job-region-policy.js providerCanServe()).
import { providerCanServe, resolveRegionConfig } from '../sources/job-region-policy.js'

const DEFAULT_TIMEOUT_MS = 8000

function withTimeout(promise, ms, name) {
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve({ ok: false, name, reason: 'timeout', jobs: [] }), ms)
    Promise.resolve(promise)
      .then((jobs) => { clearTimeout(t); resolve({ ok: true, name, jobs: Array.isArray(jobs) ? jobs : [] }) })
      .catch((err) => { clearTimeout(t); resolve({ ok: false, name, reason: err?.message || 'error', jobs: [] }) })
  })
}

export class ProviderRegistry {
  constructor() {
    // ROUND 8 — `countryLocked: true` marks a provider whose API literally
    // cannot be queried without a specific country (Adzuna requires one in
    // its URL path; Reed only ever indexes UK jobs). These are skipped
    // entirely for a Worldwide search and for a Remote search that has no
    // country attached — there is no honest country value to give them, and
    // faking one would silently narrow a "no restriction" search to
    // whatever country we picked. See fetchProviders() in jobs.service.js.
    this.providers = [
      { p: adzunaProvider,   weight: 1.0, requiresKey: !process.env.ADZUNA_APP_KEY, countryLocked: true },
      { p: arbeitnowProvider, weight: 0.9, requiresKey: false },
      { p: remoteokProvider,  weight: 0.85, requiresKey: false },
      { p: remotiveProvider,  weight: 0.85, requiresKey: false },
      { p: themuseProvider,   weight: 0.8, requiresKey: false },
      { p: usajobsProvider,   weight: 0.7, requiresKey: false },
      { p: jobicyProvider,    weight: 0.8, requiresKey: false },
      { p: reedProvider,      weight: 0.7, requiresKey: !process.env.REED_API_KEY, countryLocked: true },
      { p: joobleProvider,    weight: 0.7, requiresKey: !process.env.JOOBLE_API_KEY },
    ]
    this.health = new Map() // provider name -> { ok, lastError, lastRunAt, latencyMs }
  }

  enabled() { return this.providers.filter(x => !x.requiresKey) }

  list() {
    return this.providers.map(({ p, weight, requiresKey, countryLocked }) => ({
      name: p.name,
      enabled: !requiresKey,
      requires_key: requiresKey,
      country_locked: !!countryLocked,
      weight,
      health: this.health.get(p.name) || null,
    }))
  }

  async searchAll({ query, location, country, limit = 15, timeoutMs = DEFAULT_TIMEOUT_MS, regionConfig = resolveRegionConfig() } = {}) {
    // Nov 2026: only India, Australia, the UK and the UAE for now. A board whose roles can only be of another country (USAJOBS: US federal jobs,
    // Arbeitnow: Germany) is not asked at all: the region rule would drop every role it returned, and Arbeitnow's 5.6 MB answer is parsed afresh
    // on every search that misses the cache. Reported in skipped_region.
    const served = this.enabled().filter(({ p }) => providerCanServe(p.name, regionConfig))
    const skippedRegion = this.enabled().filter(({ p }) => !providerCanServe(p.name, regionConfig)).map(({ p }) => p.name)
    // ROUND 8: a country-locked provider (Adzuna, Reed) is skipped outright
    // when there's no country to give it — running it anyway would mean
    // either it errors out (harmless but wasteful) or, worse, some future
    // provider change defaults to a specific country and silently narrows
    // what the user asked to be an unrestricted/global search.
    const runnable = served.filter(({ countryLocked }) => !countryLocked || !!country)
    const skipped = served.filter(({ countryLocked }) => countryLocked && !country).map(({ p }) => p.name)
    const runners = runnable.map(({ p }) => {
      const started = Date.now()
      return withTimeout(p.search({ query, location, country, limit }), timeoutMs, p.name)
        .then(r => {
          this.health.set(p.name, { ok: r.ok, lastError: r.ok ? null : r.reason, lastRunAt: new Date().toISOString(), latencyMs: Date.now() - started, count: r.jobs?.length || 0 })
          return r
        })
    })
    for (const name of skipped) this.health.set(name, { ok: false, lastError: 'skipped: no country for a country-locked provider', lastRunAt: new Date().toISOString(), latencyMs: 0, count: 0 })
    for (const name of skippedRegion) this.health.set(name, { ok: false, lastError: 'skipped: this board has no roles in the countries offered', lastRunAt: new Date().toISOString(), latencyMs: 0, count: 0 })
    const results = await Promise.all(runners)
    // Flatten + dedupe by (source:external_id) with title/company fallback
    const seen = new Set(); const jobs = []
    for (const r of results) for (const j of (r.jobs || [])) {
      const k = `${j.source}:${j.external_id || j.url || (j.title + '|' + j.company)}`.toLowerCase()
      if (!seen.has(k)) { seen.add(k); jobs.push(j) }
    }
    // Global de-dupe across sources by very similar title+company
    const globalSeen = new Set(); const finalJobs = []
    for (const j of jobs) {
      const gk = `${(j.title || '').toLowerCase().replace(/\s+/g, ' ').trim()}::${(j.company || '').toLowerCase().trim()}::${(j.location || '').toLowerCase().split(',')[0].trim()}`
      if (globalSeen.has(gk)) continue
      globalSeen.add(gk); finalJobs.push(j)
    }
    return { jobs: finalJobs, results, skipped_country_locked: skipped, skipped_region: skippedRegion }
  }
}

export const providerRegistry = new ProviderRegistry()
