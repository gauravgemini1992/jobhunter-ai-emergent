#!/usr/bin/env node
// Sept 2026 — Step 6 (External Career Portal Workspace) security +
// correctness regression suite.
//
// Same harness as tests/security/application-ownership.mjs (Step 5) — a
// fake in-memory Mongo injected via the real process-global cache
// repositories/mongo/mongo.client.js itself uses, exercising the REAL
// applicationsService, never a reimplementation. This suite is additive:
// it does not re-prove anything application-ownership.mjs already covers
// (basic ownership scoping, duplicate protection, mass-assignment on
// create()/applyToJob()) — it proves the NEW Step 6 surface specifically.
//
// Properties proven:
//   L) launchExternal() ownership — cross-user and forged-id denial, same
//      APP_NOT_FOUND shape as every other mutation (section 23 items 12-14).
//   U) URL safety — non-HTTPS and javascript:/data: URLs are never stored
//      by create()/applyToJob(), and launchExternal() refuses to "launch" an
//      application that somehow has no safe URL on file (sections 4/21,
//      section 23 items 15-16). launchExternal()'s signature takes no url
//      parameter at all, so there's no argument for a client to forge in
//      the first place — proven by showing an injected extra field is
//      simply ignored.
//   E) launchExternal() event/stage semantics — records a distinct
//      external_portal_opened event on EVERY call (not just the first),
//      advances stage to application_started only from saved/preparing and
//      only once, and never sets applied_at itself (opening the portal is
//      never conflated with actually applying — section 6).
//   P) the generic PATCH /applications/:id path (applicationsService.
//      update()) can no longer be used to overwrite url, job_key, stage,
//      status, applied_at, application_started_at, company, role, or
//      source — the exact mass-assignment gap this Step 6 audit found and
//      closed (section 21: "never trust... client application URL").
//      checklist — the one legitimate field — still works.
//   M) classifyApplicationMethod() — honest method classification, never
//      claims 'internal' for any current path (section 19).
//
// Run with: node tests/security/external-application-ownership.mjs

let failures = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) }
  else console.log(`ok — ${label}`)
}

// ---- Minimal in-memory Mongo fake — identical shape to application-ownership.mjs ----
class FakeCollection {
  constructor(name) { this.name = name; this.docs = []; this.uniqueIndexes = [] }
  async createIndex(keySpec, opts = {}) {
    if (opts.unique) this.uniqueIndexes.push({ fields: Object.keys(keySpec), sparse: !!opts.sparse })
    return opts.name || 'idx'
  }
  _matches(doc, query) {
    return Object.entries(query).every(([k, v]) => {
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        if ('$gte' in v) return doc[k] >= v.$gte
        if ('$lte' in v) return doc[k] <= v.$lte
        if ('$in' in v) return v.$in.includes(doc[k])
      }
      return doc[k] === v
    })
  }
  _assertUnique(doc) {
    for (const idx of this.uniqueIndexes) {
      const vals = idx.fields.map(f => doc[f])
      if (idx.sparse && vals.some(v => v == null)) continue
      const dup = this.docs.find(d => idx.fields.every((f, i) => d[f] === vals[i]))
      if (dup) { const e = new Error(`E11000 duplicate key error collection: test.${this.name} index: fake`); e.code = 11000; throw e }
    }
  }
  async insertOne(doc) { this._assertUnique(doc); this.docs.push(doc); return { insertedId: doc.id } }
  async findOne(query) { return this.docs.find(d => this._matches(d, query)) || null }
  async countDocuments(query = {}) { return this.docs.filter(d => this._matches(d, query)).length }
  find(query = {}) {
    let results = this.docs.filter(d => this._matches(d, query))
    const api = {
      sort(spec) { const [[k, dir]] = Object.entries(spec || {}); results = [...results].sort((a, b) => (a[k] > b[k] ? 1 : a[k] < b[k] ? -1 : 0) * (dir < 0 ? -1 : 1)); return api },
      limit(n) { if (n != null) results = results.slice(0, n); return api },
      project() { return api },
      async toArray() { return results.map(d => ({ ...d })) },
    }
    return api
  }
  async updateOne(query, update) {
    const doc = this.docs.find(d => this._matches(d, query))
    if (!doc) return { matchedCount: 0, modifiedCount: 0 }
    Object.assign(doc, update.$set || {})
    return { matchedCount: 1, modifiedCount: 1 }
  }
  async deleteOne(query) { const i = this.docs.findIndex(d => this._matches(d, query)); if (i === -1) return { deletedCount: 0 }; this.docs.splice(i, 1); return { deletedCount: 1 } }
  async deleteMany(query) { const before = this.docs.length; this.docs = this.docs.filter(d => !this._matches(d, query)); return { deletedCount: before - this.docs.length } }
}
class FakeDb {
  constructor() { this.cols = new Map() }
  collection(name) {
    if (!this.cols.has(name)) this.cols.set(name, new FakeCollection(name))
    return this.cols.get(name)
  }
}

process.env.MONGO_URL = 'mongodb://fake-for-external-application-ownership-test/'
const GLOBAL_KEY = '__jobhunter_mongo__'
const fakeDb = new FakeDb()
fakeDb.collection('applications').uniqueIndexes.push({ fields: ['userId', 'job_key'], sparse: true })
global[GLOBAL_KEY] = { client: null, db: fakeDb, indexed: true }

const { applicationsService } = await import('../../services/applications/applications.service.js')
const { isSafeExternalUrl } = await import('../../services/applications/url-safety.js')
const { classifyApplicationMethod } = await import('../../services/applications/config.js')

async function run() {
  // ============== U: URL safety — pure function ==============
  assert(isSafeExternalUrl('https://boards.greenhouse.io/nimbus/jobs/42') === true, 'U1: a normal https URL is safe')
  assert(isSafeExternalUrl('http://boards.greenhouse.io/nimbus/jobs/42') === false, 'U2: plain http (no TLS) is rejected — https only')
  assert(isSafeExternalUrl('javascript:alert(document.cookie)') === false, 'U3: javascript: scheme is rejected')
  assert(isSafeExternalUrl('data:text/html,<script>alert(1)</script>') === false, 'U4: data: scheme is rejected')
  assert(isSafeExternalUrl('file:///etc/passwd') === false, 'U5: file: scheme is rejected')
  assert(isSafeExternalUrl('   ') === false, 'U6: whitespace-only is rejected')
  assert(isSafeExternalUrl(null) === false && isSafeExternalUrl(undefined) === false, 'U7: null/undefined are rejected, never throw')
  assert(isSafeExternalUrl('not a url at all') === false, 'U8: malformed strings are rejected, never throw')

  // ============== U: URL safety enforced at write time ==============
  const safeApply = await applicationsService.applyToJob({ userId: 'user_url', job: { source: 'greenhouse', external_id: 'safe-1', url: 'https://boards.greenhouse.io/nimbus/jobs/1' } })
  assert(safeApply.application.url === 'https://boards.greenhouse.io/nimbus/jobs/1', 'U9: a safe https URL is stored as-is')

  const unsafeApply = await applicationsService.applyToJob({ userId: 'user_url', job: { source: 'greenhouse', external_id: 'unsafe-1', url: 'javascript:alert(1)' } })
  assert(unsafeApply.application.url === null, 'U10: applyToJob() never persists a javascript: URL — silently dropped to null, not stored')

  const unsafeApply2 = await applicationsService.applyToJob({ userId: 'user_url', job: { source: 'greenhouse', external_id: 'unsafe-2', url: 'data:text/html,evil' } })
  assert(unsafeApply2.application.url === null, 'U11: applyToJob() never persists a data: URL either')

  const manualUnsafe = await applicationsService.create('user_url', { company: 'Manual Co', url: 'javascript:alert(1)' })
  assert(manualUnsafe.url === null, 'U12: the manual create() path is equally protected, not just applyToJob()')

  // ============== L/U: launchExternal() ownership + URL enforcement ==============
  const launchApp = await applicationsService.applyToJob({ userId: 'user_l', job: { source: 'lever', external_id: 'launch-1', title: 'Platform Engineer', company: 'Fern', url: 'https://jobs.lever.co/fern/launch-1' } })
  const appId = launchApp.application.id

  let crossLaunchErr = null
  try { await applicationsService.launchExternal({ id: appId, userId: 'user_mallory' }) } catch (e) { crossLaunchErr = e }
  assert(crossLaunchErr?.code === 'APP_NOT_FOUND', 'L1: launchExternal() from a different user is denied with APP_NOT_FOUND')

  let forgedIdErr = null
  try { await applicationsService.launchExternal({ id: 'totally-made-up-id', userId: 'user_l' }) } catch (e) { forgedIdErr = e }
  assert(forgedIdErr?.code === 'APP_NOT_FOUND', 'L2: a forged/nonexistent application id gets the SAME APP_NOT_FOUND — no existence leak')

  // launchExternal()'s real signature is {id, userId} — there is no url
  // parameter to forge. Proven here by passing one anyway and confirming
  // it changes nothing: the method never reads it, it always re-derives
  // the URL from the stored record. Uses ITS OWN application (not `appId`)
  // because a real launch has real side effects (stage advance) — reusing
  // `appId` here would corrupt the "before any launch" baseline the E
  // section below depends on.
  const l3App = await applicationsService.applyToJob({ userId: 'user_l', job: { source: 'lever', external_id: 'launch-l3', title: 'L3 Probe', company: 'Fern', url: 'https://jobs.lever.co/fern/launch-l3' } })
  const launchWithInjectedUrl = await applicationsService.launchExternal({ id: l3App.application.id, userId: 'user_l', url: 'https://evil.example/phish' })
  assert(launchWithInjectedUrl.url === 'https://jobs.lever.co/fern/launch-l3', 'L3: launchExternal() ignores an injected url argument entirely — always uses the stored, canonical URL')

  const noUrlApp = await applicationsService.create('user_l', { company: 'No URL Co' })
  let noUrlErr = null
  try { await applicationsService.launchExternal({ id: noUrlApp.id, userId: 'user_l' }) } catch (e) { noUrlErr = e }
  assert(noUrlErr?.code === 'NO_SAFE_URL', 'L4: launchExternal() refuses to launch an application with no URL on file, with a distinct error code (not a silent no-op)')

  // ============== E: launchExternal() event + stage semantics ==============
  const beforeLaunch = await applicationsService.get(appId, 'user_l')
  assert(beforeLaunch.stage === 'preparing', 'E1: sanity — the application starts in "preparing" before any launch')

  const firstLaunch = await applicationsService.launchExternal({ id: appId, userId: 'user_l' })
  assert(firstLaunch.application.stage === 'application_started', 'E2: the first launch advances the stage to application_started')
  assert(!!firstLaunch.application.application_started_at, 'E3: the first launch stamps application_started_at')
  assert(!firstLaunch.application.applied_at, 'E4: launchExternal() never sets applied_at itself — opening the portal is honestly not applying')

  const { timelineService } = await import('../../services/applications/timeline.service.js')
  const timelineAfterFirst = await timelineService.list({ applicationId: appId, userId: 'user_l', limit: 50 })
  const portalEventsAfterFirst = timelineAfterFirst.filter(e => e.type === 'external_portal_opened')
  assert(portalEventsAfterFirst.length === 1, 'E5: exactly one external_portal_opened event exists after the first launch')

  const secondLaunch = await applicationsService.launchExternal({ id: appId, userId: 'user_l' })
  assert(secondLaunch.application.stage === 'application_started', 'E6: a second launch does not change the stage (already past preparing)')
  assert(secondLaunch.application.application_started_at === firstLaunch.application.application_started_at, 'E7: a second launch never overwrites the original application_started_at timestamp')

  const timelineAfterSecond = await timelineService.list({ applicationId: appId, userId: 'user_l', limit: 50 })
  const portalEventsAfterSecond = timelineAfterSecond.filter(e => e.type === 'external_portal_opened')
  assert(portalEventsAfterSecond.length === 2, 'E8: a SECOND external_portal_opened event is recorded on the second launch — every real launch is logged, not just the first')

  const markedApplied = await applicationsService.changeStage({ id: appId, userId: 'user_l', stage: 'applied' })
  const timelineAfterApplied = await timelineService.list({ applicationId: appId, userId: 'user_l', limit: 50 })
  assert(timelineAfterApplied.some(e => e.type === 'marked_applied'), 'E9: explicitly confirming Applied records a distinct marked_applied event')
  assert(markedApplied.application_started_at === firstLaunch.application.application_started_at, 'E10: application_started_at survives all the way through to Applied, untouched')

  // ============== P: generic update() no longer a mass-assignment backdoor ==============
  const victim = await applicationsService.applyToJob({ userId: 'user_p', job: { source: 'ashby', external_id: 'patch-1', title: 'Designer', company: 'Real Co', url: 'https://jobs.ashbyhq.com/real/patch-1' } })
  const victimId = victim.application.id

  const patched = await applicationsService.update(victimId, 'user_p', {
    url: 'https://evil.example/phish',
    job_key: 'forged:key',
    stage: 'applied',
    status: 'applied',
    applied_at: '2000-01-01T00:00:00.000Z',
    application_started_at: '2000-01-01T00:00:00.000Z',
    company: 'Not Real Co',
    role: 'Forged Role',
    source: 'forged_source',
  })
  assert(patched.url === 'https://jobs.ashbyhq.com/real/patch-1', 'P1: generic PATCH can no longer overwrite url')
  assert(patched.job_key !== 'forged:key', 'P2: generic PATCH can no longer overwrite job_key')
  assert(patched.stage === 'preparing', 'P3: generic PATCH can no longer set stage directly — must go through changeStage()')
  assert(!patched.applied_at, 'P4: generic PATCH can no longer fabricate applied_at')
  assert(!patched.application_started_at, 'P5: generic PATCH can no longer fabricate application_started_at')
  assert(patched.company === 'Real Co', 'P6: generic PATCH can no longer overwrite company')
  assert(patched.role === 'Designer', 'P7: generic PATCH can no longer overwrite role')
  assert(patched.source === 'ashby', 'P8: generic PATCH can no longer overwrite source')

  const checklistPatch = await applicationsService.update(victimId, 'user_p', { checklist: [{ id: 'x', label: 'Do the thing', done: true }] })
  assert(Array.isArray(checklistPatch.checklist) && checklistPatch.checklist[0].done === true, 'P9: checklist — the one legitimate generic-PATCH field — still works')

  const nonArrayChecklist = await applicationsService.update(victimId, 'user_p', { checklist: 'not-an-array' })
  assert(Array.isArray(nonArrayChecklist.checklist), 'P10: a non-array checklist value is rejected, leaving the previous real checklist in place')

  let crossPatchErr = null
  const other = await applicationsService.create('user_q', { company: 'Other Co' })
  const crossPatch = await applicationsService.update(other.id, 'user_p', { checklist: [{ id: 'x', done: true }] })
  assert(crossPatch === null, 'P11: generic PATCH from a different user affects nothing and returns null')

  // ============== M: application_method classification ==============
  assert(classifyApplicationMethod({ url: 'https://boards.greenhouse.io/x/1' }) === 'external_portal', 'M1: a real https URL classifies as external_portal')
  assert(classifyApplicationMethod({ url: null }) === 'other_supported', 'M2: no URL classifies as other_supported, never internal')
  assert(classifyApplicationMethod({}) === 'other_supported', 'M3: empty input classifies as other_supported, never throws')
  assert(victim.application.application_method === 'external_portal', 'M4: a real applyToJob() with a safe URL is actually classified external_portal end to end')
  assert(manualUnsafe.application_method === 'other_supported', 'M5: create() with a URL that gets stripped for safety is classified by what was ACTUALLY stored (other_supported), not the rejected input')

  if (failures > 0) {
    console.error(`\n${failures} assertion(s) failed.`)
    process.exit(1)
  }
  console.log('\nAll external-application-ownership assertions passed.')
}

run().catch(e => { console.error('Test run crashed:', e); process.exit(1) })
