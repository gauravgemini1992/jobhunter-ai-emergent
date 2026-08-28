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
    this.providers = [
      { p: adzunaProvider,   weight: 1.0, requiresKey: !process.env.ADZUNA_APP_KEY },
      { p: arbeitnowProvider, weight: 0.9, requiresKey: false },
      { p: remoteokProvider,  weight: 0.85, requiresKey: false },
      { p: remotiveProvider,  weight: 0.85, requiresKey: false },
      { p: themuseProvider,   weight: 0.8, requiresKey: false },
      { p: usajobsProvider,   weight: 0.7, requiresKey: false },
      { p: jobicyProvider,    weight: 0.8, requiresKey: false },
      { p: reedProvider,      weight: 0.7, requiresKey: !process.env.REED_API_KEY },
      { p: joobleProvider,    weight: 0.7, requiresKey: !process.env.JOOBLE_API_KEY },
    ]
    this.health = new Map() // provider name -> { ok, lastError, lastRunAt, latencyMs }
  }

  enabled() { return this.providers.filter(x => !x.requiresKey) }

  list() {
    return this.providers.map(({ p, weight, requiresKey }) => ({
      name: p.name,
      enabled: !requiresKey,
      requires_key: requiresKey,
      weight,
      health: this.health.get(p.name) || null,
    }))
  }

  async searchAll({ query, location, country, limit = 15, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
    const runners = this.enabled().map(({ p }) => {
      const started = Date.now()
      return withTimeout(p.search({ query, location, country, limit }), timeoutMs, p.name)
        .then(r => {
          this.health.set(p.name, { ok: r.ok, lastError: r.ok ? null : r.reason, lastRunAt: new Date().toISOString(), latencyMs: Date.now() - started, count: r.jobs?.length || 0 })
          return r
        })
    })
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
    return { jobs: finalJobs, results }
  }
}

export const providerRegistry = new ProviderRegistry()
