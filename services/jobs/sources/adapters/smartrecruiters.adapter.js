// Sept 2026 — Directive #2 Step 3: SmartRecruiters adapter. ONE adapter
// serves every company on SmartRecruiters' public Posting API — pass a
// different `sourceIdentifier` (the company's `companyIdentifier`, e.g.
// "ServiceNow") and it works for any of them; no per-company code.
//
// API: https://developers.smartrecruiters.com/docs/job-postings-api — a
// public, no-auth, read-only JSON API SmartRecruiters itself documents for
// external job-board syndication (`security: [{}, ...]` in their own OpenAPI
// spec — genuinely open, not a private/partner-only endpoint). Verified live
// this round against 15 real companies (ServiceNow, Bosch Group, Avery
// Dennison, NielsenIQ, Nexthink, Experian, Xplor, Wise, Tipico, JYSK, Frasers
// Group, National Vision, Asbury Communities, Wynn Resorts, Radisson Hotel
// Group — see registry.json).
//
// Real API behaviors this adapter relies on (all confirmed live, not
// assumed; the Release 17 probes are 4 Nov 2026):
//  1. The list endpoint returns HTTP 200 with an empty `content: []` for
//     BOTH an invalid `companyIdentifier` and a valid-but-currently-empty
//     one — a 200 status alone never proves a company genuinely works;
//     registry.json entries are only added after independently confirming
//     `totalFound > 0` with a real job in the response.
//  2. The list endpoint carries no job description and no apply link — both
//     only exist behind a second, per-job DETAIL call. `limit` is capped by
//     SmartRecruiters itself at 100 per page; `offset` pages through the rest, and an offset beyond `totalFound`
//     answers with an empty page.
//  3. Every list item carries its own `releasedDate`, and the list is strictly NEWEST-FIRST by it (checked on 15
//     first pages and, on four companies, down to the last page, position 4,900). So the 60-day window can be
//     applied at list level -- no detail call is needed to know that a role is too old -- and paging can stop once
//     the boundary is behind us (after the order has been checked on what was actually seen and verified by
//     sentinel pages far down the list; see listing-window.js).
//
// WHAT RELEASE 16 DID, AND WHY IT CHANGED (Release 17): one list page (100 roles) and one detail call per role, so a
// role past position 100 was never stored and a stored role that slid past 100 looked absent and was closed. Now the
// whole in-window list is paged; a role we already store (same id, same title, date and location) costs no detail
// call; the detail calls we do make are limited by a per-company and a per-run budget, newest first, so a big
// backlog drains over the next runs; and the result says whether the whole in-window list was seen (meta.complete),
// which is what the closure rule needs to know.
import { toCanonicalJob } from '../canonical-job.js'
import { politeFetch, DeadlineExceededError } from '../http-retry.js' // Release 17: host limiter + 429/5xx retries (see http-retry.js)
import { mapLimit, DETAIL_FETCH_CONCURRENCY } from '../concurrency.js'
import { resolveMaxAgeDays, windowCutoffMs } from '../job-age-policy.js'
import {
  DAY_MS, smartrecruitersKnownMatches, knownDateMs, createWindowTracker, sentinelOffsets, lastPageOffset, resolveRunLimits,
} from '../listing-window.js'
// Nov 2026: only India, Australia, the UK and the UAE for now. A list entry carries a structured country code ("in", "us") beside the written
// place, so a role of another country costs no detail call. The rule arrives in ctx.regionConfig (the service passes it); with none given the
// adapter filters nothing, which keeps it usable and testable on its own. See job-region-policy.js.
import { classifyLocation, countryCodeAllowed } from '../job-region-policy.js'

// Bounded per-source timeout (Sept 2026 cron-timeout fix) -- see
// greenhouse.adapter.js's identical constant for the full explanation.
const FETCH_TIMEOUT_MS = Number(process.env.COMPANY_SOURCE_FETCH_TIMEOUT_MS) || 20_000
const LIST_PAGE_SIZE = 100 // SmartRecruiters' own documented server-side cap on `limit`
const SLACK_DAYS = 1.5 // dates are exact here; the slack only keeps a boundary role from being judged on a rounding
const MIN_PLAUSIBLE_MS = Date.UTC(2000, 0, 1) // earlier "dates" are zero-dates, never a posting date

/** The list item's own release date in ms, or null when it is missing / unreadable / implausible. */
const releasedMs = item => {
  const ms = item?.releasedDate ? Date.parse(item.releasedDate) : NaN
  return Number.isFinite(ms) && ms >= MIN_PLAUSIBLE_MS ? ms : null
}
const listIdOf = item => (item?.id !== undefined && item?.id !== null && String(item.id) !== '' ? String(item.id) : null)

export const smartrecruitersAdapter = {
  platform: 'smartrecruiters',
  supportsKnownJobs: true, // the service passes ctx.knownJobs (roles we already store) and ctx.budget
  /** The `source` value every role of this company is stored under (the service needs it before it has a single job). */
  sourceKey({ company, sourceIdentifier }) { return `direct:smartrecruiters:${sourceIdentifier ?? company?.source_identifier}` },

  async fetchJobs({ sourceIdentifier, companyName, careersUrl, ctx }) {
    const base = `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(sourceIdentifier)}`
    const source = `direct:smartrecruiters:${sourceIdentifier}`

    const limits = ctx?.limits || resolveRunLimits()
    const nowFn = typeof ctx?.now === 'function' ? ctx.now : Date.now // the clock of the deadline checks (tests inject one)
    const nowMs = Number.isFinite(ctx?.nowMs) ? ctx.nowMs : nowFn()
    const days = ctx?.windowDays ?? resolveMaxAgeDays()
    const cutoffMs = windowCutoffMs(nowMs, days)
    const known = ctx?.knownJobs instanceof Map ? ctx.knownJobs : new Map()
    const budget = ctx?.budget || null // shared by every company of the run
    const deadlineAt = Number.isFinite(ctx?.deadlineAt) ? ctx.deadlineAt : Infinity
    const canAddNew = typeof ctx?.canAddNew === 'function' ? ctx.canAddNew : () => true // storage guard: false = no new roles
    const regionConfig = ctx?.regionConfig && ctx.regionConfig.enabled ? ctx.regionConfig : null // null = no region rule here
    // true = the list entry names a country that is not offered. The structured code decides first (it is the more reliable of the two); a missing or
    // unreadable code falls back to the written place, read the way the service reads it. A place the rule cannot judge is NOT skipped: its detail is read.
    // ctx.regionDropped (from the service, for THIS company): roles the service dropped after their detail call in the last 24 hours (the structured
    // code said "offered" but the written place could not be read). A dropped role is never stored, so without this memory the same roles would
    // be fetched again by every pull and eat the detail budgets.
    const otherCountryOf = item => {
      if (!regionConfig) return false
      const rememberedId = listIdOf(item)
      if (rememberedId !== null && ctx?.regionDropped?.has(rememberedId)) return true
      const loc = item?.location || {}
      const byCode = countryCodeAllowed(loc.country, regionConfig)
      if (byCode !== null) return byCode === false
      const text = loc.fullLocation || [loc.city, loc.region, loc.country].filter(Boolean).join(', ') || 'Not specified'
      return classifyLocation(text, regionConfig).verdict === 'out'
    }
    const maxListings = limits.smartrecruitersMaxListings
    const maxJobs = limits.smartrecruitersMaxJobs ?? Infinity
    let companyLeft = limits.smartrecruitersDetailBudget

    const tracker = createWindowTracker({ nowMs, days, slackDays: SLACK_DAYS, stopAfter: 3 })
    const jobs = []
    const seenIds = []
    const detailFailedIds = []
    const seenInRun = new Set() // a role that moved from one page to the next while we paged must not be handled twice
    const st = { listings: 0, pages: 0, fetched: 0, skipped: 0, failed: 0, deferred: 0, refused: 0, tooOld: 0, regionSkipped: 0, noDate: 0, truncated: null, complete: false, stoppedEarly: false, exhausted: false, sentinelPages: 0 }
    let deferred = false // the detail budget ran out in this pull: known roles are still seen (and touched), unknown ones wait for the next run

    async function listPage(offset) {
      const url = offset === 0 ? `${base}/postings?limit=${LIST_PAGE_SIZE}` : `${base}/postings?limit=${LIST_PAGE_SIZE}&offset=${offset}`
      const res = await politeFetch(url, { headers: { Accept: 'application/json' } }, FETCH_TIMEOUT_MS, ctx)
      if (!res.ok) throw new Error(`smartrecruiters:${sourceIdentifier} returned HTTP ${res.status}`)
      st.pages++
      return res.json()
    }

    /** One detail call; never throws. { ok, detail } | { ok: false, deadline? } */
    async function fetchDetail(item) {
      try {
        const dRes = await politeFetch(`${base}/postings/${encodeURIComponent(item.id)}`, { headers: { Accept: 'application/json' } }, FETCH_TIMEOUT_MS, ctx)
        if (!dRes.ok) return { ok: false }
        return { ok: true, detail: await dRes.json() }
      } catch (e) {
        return { ok: false, deadline: e instanceof DeadlineExceededError }
      }
    }

    /** Takes one detail call from the company's and the run's budget; returns why not, or null. */
    function grantDetail() {
      if (companyLeft <= 0) return 'detail_budget'
      if (budget && budget.take(1) < 1) return 'run_detail_budget'
      companyLeft--
      return null
    }

    // The mapping from a list item (+ its detail, when we have it) to a canonical job. Identical to Release 16, so a
    // role stored then is not "changed" now.
    const toJob = (item, d) => {
      const loc = d?.location || item.location || {}
      const sections = d?.jobAd?.sections || {}
      const description = [sections.jobDescription?.text, sections.qualifications?.text].filter(Boolean).join('\n\n')
      const locationParts = [loc.city, loc.region, loc.country].filter(Boolean)
      // `remote`/`hybrid` are SmartRecruiters' own structured booleans on
      // `location` -- trusted directly, exactly like Ashby's `isRemote`,
      // never a guess off the title/description text.
      const workplaceType = loc.remote ? 'remote' : (loc.hybrid ? 'hybrid' : (locationParts.length ? 'onsite' : undefined))
      const dept = item.department && typeof item.department === 'object' ? (item.department.label || item.department.name || null) : null
      return toCanonicalJob({
        title: d?.name || item.name,
        company: companyName,
        description,
        location: loc.fullLocation || locationParts.join(', ') || 'Not specified',
        workplaceType,
        // No clean, source-provided employment-type enum exists in this
        // shape (SmartRecruiters' `customField` array is per-company
        // configurable, not a standard field) -- 'unspecified' is honest,
        // never guessed.
        employmentType: undefined,
        source,
        sourceJobId: item.id,
        applicationUrl: d?.applyUrl || d?.postingUrl || null,
        companyCareersUrl: careersUrl || null,
        postedAt: item.releasedDate || d?.releasedDate || null,
        sourceMetadata: { platform: 'smartrecruiters', company_identifier: sourceIdentifier, department: dept, ref_number: d?.refNumber || null },
      })
    }

    // ---- one page of the list, in list order ----
    // Returns 'continue' | 'stop' (st.truncated says why).
    async function handlePage(items) {
      const plan = items.map(item => {
        const id = listIdOf(item)
        const ms = releasedMs(item)
        if (ms === null) st.noDate++
        const k = id !== null ? known.get(id) : undefined
        return {
          item, id, ms, k,
          old: ms !== null && Math.min(ms, nowMs) < cutoffMs, // the list itself says it is outside the window: never fetched, never stored
          matches: !!k && smartrecruitersKnownMatches(k, item),
          dup: id !== null && seenInRun.has(id),
          otherCountry: otherCountryOf(item), // Nov 2026: never fetched, stored or refreshed (only judged for an in-window role: see below)
        }
      })
      // 1. who needs a detail call? In list order (newest first), within the budgets. When the budget runs out the
      //    pull goes on in "deferred" mode (known roles are still seen, unknown ones are left for the next run) until
      //    a page without any role we store shows that the stored part of the list is behind us; the deadline and the
      //    ceiling on stored roles end the pull at once.
      let projected = jobs.length + seenIds.length // roles this pull will have stored or seen, for the old *_MAX_JOBS ceiling
      let cut = plan.length
      let stopReason = null
      let knownHere = 0
      const toFetch = []
      for (let i = 0; i < plan.length; i++) {
        const p = plan[i]
        if (p.dup || p.id === null) continue
        // An in-window role of another country counts as "something we account for" (like a stored role), so that in deferred mode a page of such
        // roles does not look like the end of the stored part of the list.
        if (p.k || (p.otherCountry && !p.old)) knownHere++
        if (p.old) continue
        if (p.otherCountry) continue // no detail call, no budget, nothing stored or refreshed
        if (p.matches) {
          if (projected >= maxJobs) { stopReason = 'max_jobs_ceiling'; cut = i; break }
          projected++
          continue
        }
        if (deferred) { p.deferred = true; continue }
        if (!p.k && !canAddNew()) { p.refused = true; continue } // storage guard: at the cap no NEW role is added (and none is fetched)
        if (projected >= maxJobs) { stopReason = 'max_jobs_ceiling'; cut = i; break }
        if (nowFn() >= deadlineAt) { stopReason = 'deadline'; cut = i; break }
        const why = grantDetail()
        if (why) { deferred = true; if (!st.truncated) st.truncated = why; p.deferred = true; continue }
        projected++
        toFetch.push(p)
      }
      // 2. the detail calls (bounded; each one is independently fault-tolerant: a failed call never fails the company)
      await mapLimit(toFetch, DETAIL_FETCH_CONCURRENCY, async p => { p.result = await fetchDetail(p.item) })
      if (toFetch.some(p => p.result?.deadline)) stopReason = stopReason || 'deadline'
      // 3. in list order: jobs, seen ids, and the dates the tracker watches
      for (let i = 0; i < cut; i++) {
        const p = plan[i]
        if (p.id === null) continue // no id: nothing to store it under
        st.listings++
        if (p.dup) continue
        seenInRun.add(p.id)
        tracker.observe(p.ms !== null ? { ms: p.ms } : {})
        if (p.old) { st.tooOld++; continue }
        if (p.otherCountry) { st.regionSkipped++; continue } // listed, in the window, in another country: the service counts it as on the board (meta.region_skipped)
        if (p.matches) { st.skipped++; seenIds.push(p.id); continue } // known and unchanged: no detail call
        if (p.deferred) { st.deferred++; continue }
        if (p.refused) { st.refused++; continue }
        const r = p.result
        if (r?.ok) { st.fetched++; jobs.push(toJob(p.item, r.detail)); continue }
        st.failed++
        if (p.k) { seenIds.push(p.id); continue } // a role we store, changed on the list, whose detail could not be read: keep the stored copy, keep it alive
        // a new role the list itself puts inside the window (or gives no date for): store what the list says, flagged
        const job = toJob(p.item, null)
        jobs.push(job)
        detailFailedIds.push(job.source_job_id)
      }
      if (stopReason) { st.truncated = stopReason; return 'stop' }
      if (deferred && knownHere === 0) return 'stop' // no role we store on this page: the stored part of the list is behind us
      return 'continue'
    }

    // ---- is the boundary really behind us? Sentinel pages far down the list (see listing-window.js) ----
    // The dates are in the list items themselves, so this costs list requests only, never a detail call.
    async function verifyTail(stopOffset, total) {
      const last = lastPageOffset(total, LIST_PAGE_SIZE)
      if (last === null || last <= stopOffset) return false // nothing left to sample; the main loop reaches the end by itself
      for (const off of sentinelOffsets({ stopOffset, lastOffset: last, pageSize: LIST_PAGE_SIZE })) {
        if (nowFn() >= deadlineAt) return false
        let page
        try { page = await listPage(off) } catch { return false }
        st.sentinelPages++
        const items = Array.isArray(page?.content) ? page.content : []
        if (!items.length) return false // shorter than its total says: not what we assumed
        for (const it of items) {
          const ms = releasedMs(it)
          if (ms === null || (nowMs - Math.min(ms, nowMs)) / DAY_MS <= days + SLACK_DAYS) return false // inside the window (or unreadable) this far down
          const kms = knownDateMs(known.get(listIdOf(it)))
          if (kms !== null && Math.min(kms, nowMs) >= cutoffMs) return false // we store an in-window role from here
        }
      }
      return true
    }

    // ---- the pull ----
    let total = 0
    for (let offset = 0; ; offset += LIST_PAGE_SIZE) {
      if (offset > 0 && nowFn() >= deadlineAt) { st.truncated = 'deadline'; break }
      if (offset >= maxListings) { st.truncated = 'listing_ceiling'; break }
      let page
      if (offset === 0) {
        page = await listPage(0) // a hard dependency, like every adapter's one required request: its failure fails the company
        total = Number(page?.totalFound) || 0
      } else {
        try { page = await listPage(offset) } catch (e) { st.truncated = e instanceof DeadlineExceededError ? 'deadline' : 'list_error'; break }
      }
      const items = Array.isArray(page?.content) ? page.content : []
      if (!items.length) { st.exhausted = true; break }
      if (offset > 0 && items.every(it => seenInRun.has(listIdOf(it)))) { st.truncated = 'list_repeat'; break } // the list is not advancing (offset ignored?): nothing new here, and no claim to have seen it all
      const verdict = await handlePage(items)
      if (verdict === 'stop') break
      if (items.length < LIST_PAGE_SIZE || (total > 0 && offset + LIST_PAGE_SIZE >= total)) { st.exhausted = true; break }
      if (tracker.stopCandidate) {
        if (await verifyTail(offset, total)) { st.stoppedEarly = true; break }
        tracker.distrust() // the order cannot be trusted on this list: scan on (to the end or the ceiling)
      }
    }
    st.complete = !st.truncated && (st.exhausted || st.stoppedEarly)

    return {
      jobs,
      meta: {
        complete: st.complete,
        listings_seen: st.listings,
        seen_ids: seenIds,
        detail_failed_ids: detailFailedIds,
        details_fetched: st.fetched,
        details_skipped: st.skipped,
        details_failed: st.failed,
        details_deferred: st.deferred,
        refused_storage_cap: st.refused,
        region_skipped: st.regionSkipped,
        listings_too_old: st.tooOld,
        stopped_early: st.stoppedEarly,
        ordered: tracker.ordered,
        list_pages: st.pages,
        sentinel_pages: st.sentinelPages,
        total_listed: total,
        unknown_dates: st.noDate,
        truncated_reason: st.truncated,
      },
    }
  },
}
