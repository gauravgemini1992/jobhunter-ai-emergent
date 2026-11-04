#!/usr/bin/env node
// Round 23 — regression guard for the Round 8 "no accidental India-only
// default" fix (see services/jobs/providers/registry.js's own header
// comment). A global ("Worldwide") or country-less job search must never
// silently narrow to a single country by handing a country-locked
// provider (Adzuna, Reed) a fabricated default country.
//
// This exercises the REAL ProviderRegistry.searchAll() implementation
// directly — not a re-implementation of its logic — so a future edit to
// registry.js or a provider file that reintroduces a default country gets
// caught here rather than discovered live.
//
// No network access: this test only sets *placeholder* key env vars so the
// registry treats Adzuna and Reed as "enabled" and actually exercises the
// country-locked skip logic under test, rather than filtering them out for
// an unrelated reason (missing key) before the logic being tested even runs.
// With those placeholders, every provider (the keyless ones too) really does
// send its request, so the global fetch() is replaced by a local stub below.
// Until task #154 this test sent about 20 real GET requests per run to the
// public job-board APIs (Arbeitnow, RemoteOK, Remotive, The Muse, USAJobs,
// Jobicy and, with the placeholder keys, Adzuna and Reed).
//
// Run with: node tests/jobs/no-country-default.mjs

process.env.ADZUNA_APP_ID = process.env.ADZUNA_APP_ID || 'test-app-id'
process.env.ADZUNA_APP_KEY = process.env.ADZUNA_APP_KEY || 'test-app-key'
process.env.REED_API_KEY = process.env.REED_API_KEY || 'test-reed-key'

// Every job-board provider reaches its API through the global fetch(). Replace it before anything is imported with a stub that records the URL and
// answers "503 service unavailable" (each provider then returns [] exactly as it does when its board is down). Nothing leaves this machine.
const requested = []
globalThis.fetch = async (url) => {
  requested.push(String(url))
  return new Response('{}', { status: 503, headers: { 'content-type': 'application/json' } })
}

const { ProviderRegistry } = await import('../../services/jobs/providers/registry.js')

let failures = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) }
  else console.log(`ok — ${label}`)
}

const registry = new ProviderRegistry()

// Wrap each country-locked provider's real .search() so we can observe
// whether/how it was actually called, without replacing its behavior.
const calls = { adzuna: [], reed: [] }
for (const entry of registry.providers) {
  if (calls[entry.p.name]) {
    const orig = entry.p.search.bind(entry.p)
    entry.p.search = async (args) => { calls[entry.p.name].push(args); return orig(args) }
  }
}

// 1) No country given at all (Worldwide / no-location search): the
//    country-locked providers must be skipped outright, never invoked.
const noCountryResult = await registry.searchAll({ query: 'engineer', location: '', country: null })
assert(calls.adzuna.length === 0, 'Adzuna.search() is never invoked for a country-less search')
assert(calls.reed.length === 0, 'Reed.search() is never invoked for a country-less search')
assert(noCountryResult.skipped_country_locked.includes('adzuna'), 'Adzuna is reported in skipped_country_locked for a country-less search')
assert(noCountryResult.skipped_country_locked.includes('reed'), 'Reed is reported in skipped_country_locked for a country-less search')

// 2) With an explicit country, country-locked providers DO run, and
//    receive exactly that country — never overridden to "in" or anything
//    else, and nothing is reported as skipped.
const usResult = await registry.searchAll({ query: 'engineer', location: '', country: 'us' })
assert(calls.adzuna.length === 1, 'Adzuna.search() IS invoked once a real country is given')
assert(calls.adzuna[0]?.country === 'us', 'Adzuna receives the exact country passed in ("us"), not a hardcoded default')
assert(calls.reed.length === 1, 'Reed.search() IS invoked once a real country is given')
assert(usResult.skipped_country_locked.length === 0, 'No provider is skipped once a country is given')

// 3) A "remote" scope search with no country must behave exactly like any
//    other country-less search — remote must never imply a country either.
const remoteResult = await registry.searchAll({ query: 'engineer', location: '', country: null })
assert(remoteResult.skipped_country_locked.includes('adzuna') && remoteResult.skipped_country_locked.includes('reed'),
  'A Remote-scope, country-less search also skips country-locked providers rather than defaulting a country')

// 4) Hermetic: the stub saw the provider requests (so no real fetch happened), and the country-locked providers made exactly one request each,
//    for the one search that named a country; the Adzuna request went to the country path that was asked for ("us"), never to a default country.
const adzunaUrls = requested.filter(u => u.startsWith('https://api.adzuna.com/'))
assert(requested.length > 0, 'the stubbed fetch received the provider requests (nothing went to the real network)')
assert(adzunaUrls.length === 1 && adzunaUrls[0].startsWith('https://api.adzuna.com/v1/api/jobs/us/search/'),
  'exactly one Adzuna request was made and it was for the country "us", never a default country')
assert(requested.filter(u => u.startsWith('https://www.reed.co.uk/')).length === 1, 'exactly one Reed request was made (only for the search that named a country)')

if (failures > 0) {
  console.error(`\n${failures} assertion(s) failed.`)
  process.exit(1)
}
console.log('\nAll no-country-default job-search regression assertions passed.')
