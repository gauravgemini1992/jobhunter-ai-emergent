// Sept 2026 — Directive #2 Step 3: Workday adapter. ONE adapter serves
// every company on Workday's public CXS job-board API — pass a registry
// entry's `tenant` + `wd_shard` + `site_name` (three fields Workday itself
// requires to address a given customer's board; no single slug is enough,
// unlike Greenhouse/Lever/Ashby) and it works for any of them; no
// per-company code.
//
// API: undocumented-but-public — this is the same JSON endpoint a real
// browser calls when a person visits any `*.myworkdayjobs.com` careers
// site (verified live, this round, against 15 real Fortune 500 tenants:
// Visa, Mastercard, Adobe, Cisco, HPE, CVS Health, Johnson & Johnson,
// Humana, Fiserv, Verizon, T-Mobile, U.S. Bank, General Motors, Nike,
// Ingram Micro — see registry.json). No auth, no scraping, no bypassing any
// employer protection: plain GET/POST requests, identical in shape to what a
// browser already does for every visitor to that career site.
//
// What the live API does (confirmed against the real tenants, not assumed; the Release 17 probes are 4 Nov 2026):
//  1. The list endpoint's own `limit` param hard-fails with HTTP 400 above
//     20 — LIST_PAGE_SIZE is fixed at Workday's own ceiling, not a choice.
//  2. The list endpoint alone carries no description, no employment type,
//     and only a day-coarse posted label ("Posted Today", "Posted 5 Days
//     Ago", ... "Posted 30+ Days Ago") — the exact date, the description and
//     the employment type only exist behind a second, per-job DETAIL call.
//  3. `total` is reported on the first page. An offset at or beyond it does NOT return an empty page: Workday
//     wraps around and answers with the FIRST page again (Visa, offset 840 of 837), so the end of the list is
//     found with `total`, never by waiting for an empty page.
//  4. The list is NEWEST-FIRST ONLY MOSTLY: Visa, Mastercard and CVS are in date order to the end, Adobe is not (its
//     second page has 47-day-old roles in front of yesterday's). See listing-window.js for how that is handled.
//  5. The list item carries the requisition id in bulletFields[0] (equal to the detail's jobReqId in every sample)
//     and shows "N Locations" for a multi-location role while the detail has the primary location.
//
// WHAT RELEASE 16 DID, AND WHY IT CHANGED (Release 17): at most 100 listings per company were read, so a role past
// position 100 was never stored, and a stored role that slid past 100 looked absent and was closed. Now the whole
// list is paged (sequentially: every request goes through the shared per-host limiter, see http-retry.js) until the
// 60-day boundary is behind us, a ceiling is hit, or the list ends; a role we already store (same id, same title and
// location) costs no detail call; the detail calls we do make are limited by a per-company and a per-run budget,
// newest first, so a big backlog drains over the next runs instead of hammering one employer; and the result says
// whether the whole in-window list was seen (meta.complete), which is what the closure rule needs to know.
import { toCanonicalJob } from '../canonical-job.js'
import { politeFetch, DeadlineExceededError, MIN_ATTEMPT_MS } from '../http-retry.js' // Release 17: shard limiter + 429/5xx retries (see http-retry.js)
import { mapLimit, DETAIL_FETCH_CONCURRENCY } from '../concurrency.js'
import { resolveMaxAgeDays, windowCutoffMs } from '../job-age-policy.js'
import {
  DAY_MS, parsePostedOn, workdayListingId, workdayKnownMatches, knownDateMs, createWindowTracker,
  sentinelOffsets, lastPageOffset, resolveRunLimits,
} from '../listing-window.js'
// Nov 2026: only India, Australia, the UK and the UAE for now. The list entry of a role already says where it is, so a role whose list entry names
// ONLY places outside those (verdict 'out') costs no detail call -- the detail calls are the expensive part of a Workday pull. A list entry the rule
// cannot judge ("2 Locations", an unreadable name) is NOT skipped: its detail has the real place and the service judges that. The rule arrives in
// ctx.regionConfig (the service passes it); with none given the adapter filters nothing, which keeps it usable and testable on its own.
import { classifyLocation } from '../job-region-policy.js'
// Release 25: for the big boards, ask Workday itself for the offered countries only (the same list filter a careers site has) instead of paging every
// role of the board and throwing the foreign ones away. Decided from the facets the first list answer carries; see workday-region-scope.js. Only when
// the service asks (ctx.workdayScope === true, COMPANY_SOURCE_WORKDAY_SCOPE); every doubt falls back to the unfiltered list, i.e. to Release 24.
import { planRegionScope, checkScopedTotal, checkFirstPage, contradictsEmpty } from '../workday-region-scope.js'

// Bounded per-source timeout (Sept 2026 cron-timeout fix) -- see
// greenhouse.adapter.js's identical constant for the full explanation.
const FETCH_TIMEOUT_MS = Number(process.env.COMPANY_SOURCE_FETCH_TIMEOUT_MS) || 20_000
// Release 25: the ONE extra request the filter costs (the filtered first page) is optional -- when it fails, the board is read the old way -- so it gets half that
// time and a single attempt: a tenant whose filtered answer hangs costs at most half a timeout (not two full ones, the helper retries a timeout once), and a 429 or 503
// on it costs no retries and no shard-wide cooldown beyond the one the host's complaint always causes (the helper's own retries are for the requests the pull cannot do without).
const SCOPE_FETCH_TIMEOUT_MS = Math.max(1, Math.round(FETCH_TIMEOUT_MS / 2))
const SCOPE_FETCH_POLICY = Object.freeze({ retries: 0 })
const LIST_PAGE_SIZE = 20 // Workday's own hard ceiling -- a higher `limit` gets HTTP 400, not just truncation
const SLACK_DAYS = 1.5 // the label and the dates are day-coarse and computed on Workday's side

export const workdayAdapter = {
  platform: 'workday',
  supportsKnownJobs: true, // the service passes ctx.knownJobs (roles we already store) and ctx.budget
  /** The `source` value every role of this company is stored under (the service needs it before it has a single job). */
  sourceKey({ company }) { return `direct:workday:${company?.tenant}/${company?.site_name}` },

  async fetchJobs({ companyName, careersUrl, company, ctx }) {
    const tenant = company?.tenant
    const wdShard = company?.wd_shard
    const siteName = company?.site_name
    if (!tenant || !wdShard || !siteName) {
      throw new Error(`workday adapter requires "tenant", "wd_shard" and "site_name" in the registry entry for "${companyName}"`)
    }
    const base = `https://${tenant}.${wdShard}.myworkdayjobs.com/wday/cxs/${tenant}/${siteName}`
    const source = `direct:workday:${tenant}/${siteName}`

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
    const outOfRegion = text => !!regionConfig && classifyLocation(text, regionConfig).verdict === 'out'
    // ctx.regionDropped (from the service, for THIS company): roles the service dropped after their detail call in the last 24 hours (a list entry
    // such as "2 Locations" cannot be judged, so the detail was read, and the real place was another country). They are not fetched again: without
    // this memory the same roles would eat the detail budgets of every pull, for ever, because a dropped role is never stored.
    const rememberedDrop = id => !!regionConfig && id !== null && !!ctx?.regionDropped?.has(id)
    // Release 29: ctx.oldRoles (from the service, for THIS company): roles an earlier pull of this process fetched and found OLDER than the window. Such a role is
    // never stored, so without this memory every hourly pull would pay its detail call again, and it is the roles on the page where the list crosses the window
    // line (a page is fetched as a whole) and every old role of a list whose order cannot be trusted that were paid for again and again (old-role-cache.js).
    // Returns { ms, title } only while the remembered date is still outside the window AND the list still agrees with it: same title, and a day label that fits
    // the date (a re-posted role shows a younger label, so it is fetched again). Anything else returns null: the role is handled as an unknown one.
    // The memory is an optimization: whatever goes wrong inside it, the role is simply handled as an unknown one (a detail call), never a failed company.
    const rememberedOld = (id, item, label) => {
      if (id === null || typeof ctx?.oldRoles?.get !== 'function') return null
      try {
        const r = ctx.oldRoles.get(id)
        if (!r || !Number.isFinite(r.ms) || Math.min(r.ms, nowMs) >= cutoffMs) return null
        const asStored = { title: r.title, posted_at: new Date(r.ms).toISOString(), detail_ok: true, date_unknown: false }
        return workdayKnownMatches(asStored, item, nowMs, label) ? r : null
      } catch { return null }
    }
    // ...and the way in: a detail call that shows a role to be older than the window. The title kept is the one the LIST shows, because that is what the next
    // pull compares it with. Nothing is kept for a role without an id or a readable date, or one inside the window.
    const rememberOld = (id, ms, title) => {
      if (id === null || !Number.isFinite(ms) || typeof ctx?.oldRoles?.add !== 'function') return
      try { if (Math.min(ms, nowMs) < cutoffMs) ctx.oldRoles.add(id, ms, title) } catch { /* see above: never a reason to fail a pull */ }
    }
    const maxListings = limits.workdayMaxListings
    const maxJobs = limits.workdayMaxJobs ?? Infinity
    let companyLeft = limits.workdayDetailBudget

    const tracker = createWindowTracker({ nowMs, days, slackDays: SLACK_DAYS, stopAfter: 3 })
    const jobs = []
    const seenIds = []
    const detailFailedIds = []
    const seenInRun = new Set() // a role that moved from one page to the next while we paged must not be handled twice
    const st = { listings: 0, pages: 0, fetched: 0, skipped: 0, failed: 0, deferred: 0, refused: 0, tooOldKnown: 0, oldSkipped: 0, oldSpotChecks: 0, regionSkipped: 0, unknownLabels: 0, truncated: null, complete: false, stoppedEarly: false, exhausted: false, sentinelPages: 0 }
    let deferred = false // the detail budget ran out in this pull: known roles are still seen (and touched), unknown ones wait for the next run
    // Release 25: the list filter every list request carries once the first answer has been read ({} = none, the whole board, as before), and what became of
    // the decision (meta.scope; undefined when the service did not ask for a filter)
    let scopeFacets = null
    let scopeInfo = null

    async function listPage(offset, timeoutMs = FETCH_TIMEOUT_MS, policy = undefined) {
      const res = await politeFetch(`${base}/jobs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ appliedFacets: scopeFacets || {}, limit: LIST_PAGE_SIZE, offset, searchText: '' }),
      }, timeoutMs, ctx, policy)
      if (!res.ok) {
        const err = new Error(`workday:${tenant}/${siteName} returned HTTP ${res.status}`)
        err.status = res.status
        throw err
      }
      st.pages++
      return res.json()
    }

    /**
     * Release 25: the first list answer (the whole board, unfiltered) carries the groups the careers site's own filter offers. If the service asked
     * for it and the plan is sound, ask again for the first page with the offered countries ticked: the filtered `total` only exists on that answer,
     * and every later page (and sentinel page) carries the same filter. Returns the page and total to go on with. Anything doubtful goes on with the
     * unfiltered first page already in hand (meta.scope says why); this can never fail the company. `empty: true` = the board has no role of ours.
     * The filtered answer is believed only when it passes four checks: its total is in the range the ticked values allow, it is not empty, it holds
     * every role of the unfiltered first page that the region rule places in our countries, and (for "no role of ours") the unfiltered first page
     * holds none -- the counts of the facets alone are never trusted with a board.
     */
    async function applyScope(page0, total0) {
      const keep = { page: page0, total: total0 }
      if (ctx?.workdayScope !== true) return keep
      const off = reason => { scopeFacets = null; scopeInfo = { applied: false, reason }; return keep }
      let plan
      try { plan = planRegionScope(page0?.facets, { regionConfig, unscopedTotal: total0, pageSize: LIST_PAGE_SIZE }) } catch { return off('planner_error') }
      if (!plan.scope) return off(plan.reason)
      if (plan.empty) {
        if (contradictsEmpty({ items: page0?.jobPostings, regionConfig })) return off('empty_contradicted') // the list names a place of ours: the counts are not the whole story
        scopeInfo = { applied: true, empty: true, mode: plan.mode, facet: plan.facet, unscoped_total: total0 }
        return { ...keep, empty: true }
      }
      scopeFacets = plan.appliedFacets
      let scoped
      try { scoped = await listPage(0, SCOPE_FETCH_TIMEOUT_MS, SCOPE_FETCH_POLICY) } catch (e) {
        // Why it failed. The deadline when the helper refused to start it, and also when it was started with next to no time left and ran into the deadline
        // (the helper cuts a request's timeout to what is left): then it is the run's clock, not the tenant, that ended it. An answer with a status says what it says.
        const reason = e instanceof DeadlineExceededError ? 'scope_deadline'
          : e?.status === 400 || e?.status === 422 ? 'scope_rejected'
            : !e?.status && nowFn() >= deadlineAt - MIN_ATTEMPT_MS ? 'scope_deadline'
              : 'scope_request_failed'
        return off(reason)
      }
      const scopedTotal = Number(scoped?.total) || 0
      const verdict = checkScopedTotal({ plan, scopedTotal })
      if (!verdict.ok) return off(verdict.reason)
      const scopedItems = scoped?.jobPostings
      if (!Array.isArray(scopedItems) || scopedItems.length === 0) return off('scoped_page_empty') // a total with no roles behind it: not an answer to go on with
      const agreement = checkFirstPage({ unscopedItems: page0?.jobPostings, scopedItems, regionConfig })
      if (!agreement.ok) return off(agreement.reason)
      scopeInfo = { applied: true, mode: plan.mode, facet: plan.facet, ids: plan.ids.length, scoped_total: scopedTotal, unscoped_total: total0 }
      return { page: scoped, total: scopedTotal }
    }

    /** One detail call; never throws. { ok, detail } | { ok: false, deadline? } */
    async function fetchDetail(item) {
      try {
        const dRes = await politeFetch(`${base}${item.externalPath}`, { headers: { Accept: 'application/json' } }, FETCH_TIMEOUT_MS, ctx)
        if (!dRes.ok) return { ok: false }
        const dJson = await dRes.json()
        return dJson?.jobPostingInfo ? { ok: true, detail: dJson.jobPostingInfo } : { ok: false }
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

    const startMsOf = d => {
      const ms = d?.startDate ? Date.parse(d.startDate) : NaN
      return Number.isFinite(ms) && ms >= Date.UTC(2000, 0, 1) ? ms : null
    }
    const toJob = (p, d) => {
      const postedAt = startMsOf(d) !== null ? new Date(d.startDate).toISOString() : null
      return toCanonicalJob({
        title: d?.title || p.title,
        company: companyName,
        description: d?.jobDescription || '',
        location: d?.location || p.locationsText || 'Not specified',
        // Workday's public CXS response never exposes a clean remote/hybrid/
        // onsite enum in this shape -- 'unspecified' (toCanonicalJob's
        // default for `undefined`) is the honest value here, never a guess
        // off the location string.
        workplaceType: undefined,
        employmentType: (d?.timeType || '').toLowerCase() || undefined,
        source,
        sourceJobId: d?.jobReqId || p.bulletFields?.[0] || p.externalPath,
        // externalUrl (from the detail call) IS the canonical public apply
        // link when available; the careers_url+externalPath fallback below
        // is independently verified (live HTTP 200, Release 14) to resolve
        // to the exact same public job page even without the detail call.
        applicationUrl: d?.externalUrl || (careersUrl ? `${careersUrl}${p.externalPath}` : null),
        companyCareersUrl: careersUrl || null,
        postedAt,
        sourceMetadata: { platform: 'workday', tenant, wd_shard: wdShard, site_name: siteName, job_req_id: d?.jobReqId || null },
      })
    }

    // ---- one page of the list, in list order ----
    // Returns 'continue' | 'stop' (st.truncated says why).
    async function handlePage(items) {
      const plan = items.map(item => {
        const id = workdayListingId(item)
        const label = parsePostedOn(item.postedOn)
        if (!label) st.unknownLabels++
        const k = id !== null ? known.get(id) : undefined
        const dup = id !== null && seenInRun.has(id)
        const otherCountry = outOfRegion(item?.locationsText) || rememberedDrop(id)
        return { item, id, label, k, matches: !!k && workdayKnownMatches(k, item, nowMs, label), dup, otherCountry, old: !k && !dup && !otherCountry ? rememberedOld(id, item, label) : null }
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
        if (p.dup) continue
        // Nov 2026: a role of another country costs nothing: no detail call, no budget, not stored, not refreshed (a stored copy stops being re-seen,
        // is closed after two complete pulls and deleted by the retention sweep). It counts as "something we account for" here, so that in deferred
        // mode a page of such roles does not look like the end of the stored part of the list.
        if (p.otherCountry) { knownHere++; continue }
        if (p.k) knownHere++
        if (p.matches) {
          const ms = knownDateMs(p.k)
          if (ms !== null && Math.min(ms, nowMs) < cutoffMs) { p.aged = true; continue } // aged out of the window: left alone, not counted
          if (projected >= maxJobs) { stopReason = 'max_jobs_ceiling'; cut = i; break }
          projected++
          continue
        }
        if (p.old) continue // Release 29: remembered as older than the window: no detail call, no budget (step 3 counts it and gives the tracker its date)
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
        st.listings++
        if (p.dup) continue
        if (p.id !== null) seenInRun.add(p.id)
        if (p.otherCountry) { // never stored; the service counts it as listed (meta.region_skipped)
          st.regionSkipped++
          // What the window tracker may learn from a role we do not fetch. A date we HOLD (a stored copy) is exact evidence. A day-level label
          // ("Posted 3 Days Ago") still says "this part of the list is recent" (and, out of order, "the list is not in date order"). But
          // "Posted 30+ Days Ago", or no label, says nothing exact -- and no role of another country is ever fetched to give it a real date.
          // Observing it anyway would reset the run of old roles the tracker is counting, so in a list that is mostly other countries the
          // early stop at the 60-day line could never fire: every hourly pull would page the whole list and fetch the detail of every old role
          // of ours (those are never stored, so they stay "unknown" for ever). Such a role is left out of the tracker: neither for nor against.
          const storedMs = p.k ? knownDateMs(p.k) : null
          if (storedMs !== null) tracker.observe({ ms: storedMs })
          else if (p.label && !p.label.older) tracker.observe({ label: p.label })
          continue
        }
        if (p.old) { st.oldSkipped++; tracker.observe({ ms: p.old.ms }); continue } // Release 29: older than the window, found so by an earlier pull: its exact date is all the tracker needs
        if (p.aged) { st.tooOldKnown++; tracker.observe({ ms: knownDateMs(p.k) }); continue }
        if (p.matches) { // known and unchanged: no detail call
          const ms = knownDateMs(p.k)
          st.skipped++
          seenIds.push(p.id)
          tracker.observe(ms !== null ? { ms } : { label: p.label })
          continue
        }
        if (p.deferred) { st.deferred++; tracker.observe({ label: p.label }); continue }
        if (p.refused) { st.refused++; tracker.observe({ label: p.label }); continue }
        const r = p.result
        if (r?.ok) {
          const d = r.detail
          st.fetched++
          jobs.push(toJob(p.item, d))
          const ms = startMsOf(d)
          rememberOld(p.id, ms, p.item.title) // Release 29: the service will drop it as too old and never store it; the next pull must not pay for it again
          tracker.observe(ms !== null ? { ms } : { label: p.label })
          continue
        }
        st.failed++
        if (p.k) { // a role we store, changed on the list, whose detail could not be read: keep the stored copy, keep it alive
          if (p.id !== null) seenIds.push(p.id)
          tracker.observe(knownDateMs(p.k) !== null ? { ms: knownDateMs(p.k) } : { label: p.label })
        } else if (!p.label || !p.label.older) { // a new role the list puts inside the window, or gives no readable label for (Release 16 stored those too): store what the list says, flagged
          const job = toJob(p.item, null)
          jobs.push(job)
          detailFailedIds.push(job.source_job_id)
          tracker.observe(p.label ? { label: p.label } : {})
        } else { // "30+" and no detail: we cannot tell whether it is inside the window (it may be a year old) -- next run
          tracker.observe({})
        }
      }
      if (stopReason) { st.truncated = stopReason; return 'stop' }
      if (deferred && knownHere === 0) return 'stop' // no role we store on this page: the stored part of the list is behind us
      return 'continue'
    }

    // ---- is the boundary really behind us? Sentinel pages far down the list (see listing-window.js) ----
    async function verifyTail(stopOffset, total, firstId) {
      const last = lastPageOffset(total, LIST_PAGE_SIZE)
      if (last === null || last <= stopOffset) return false // nothing left to sample; the main loop reaches the end by itself
      for (const off of sentinelOffsets({ stopOffset, lastOffset: last, pageSize: LIST_PAGE_SIZE })) {
        if (nowFn() >= deadlineAt) return false
        let page
        try { page = await listPage(off) } catch { return false }
        st.sentinelPages++
        const items = Array.isArray(page?.jobPostings) ? page.jobPostings : []
        if (!items.length || workdayListingId(items[0]) === firstId) return false // empty or wrapped to the start: the list is not what its total says
        for (const it of items) {
          const label = parsePostedOn(it.postedOn)
          if (!label || !label.older) return false // a role labelled under 30 days this far down: the order is broken
          const k = known.get(workdayListingId(it))
          const kms = knownDateMs(k)
          if (kms !== null && Math.min(kms, nowMs) >= cutoffMs) return false // we store an in-window role from here
        }
        // the first one on the page is the newest if the page is in date order: it must be outside the window
        const first = items[0]
        let ms = knownDateMs(known.get(workdayListingId(first)))
        if (ms === null) { const o = rememberedOld(workdayListingId(first), first, parsePostedOn(first.postedOn)); if (o) { ms = o.ms; st.oldSpotChecks++ } } // Release 29: an earlier pull found it older than the window: no detail call
        if (ms === null) {
          const why = grantDetail()
          if (why) return false
          const r = await fetchDetail(first)
          if (!r.ok) return false
          ms = startMsOf(r.detail)
          rememberOld(workdayListingId(first), ms, first.title) // Release 29: a spot-check role never comes back as a job, so only here can it be learned
        }
        if (ms === null || (nowMs - Math.min(ms, nowMs)) / DAY_MS <= days + SLACK_DAYS) return false
      }
      return true
    }

    // ---- the pull ----
    let total = 0
    let firstId = null
    for (let offset = 0; ; offset += LIST_PAGE_SIZE) {
      if (offset > 0 && nowFn() >= deadlineAt) { st.truncated = 'deadline'; break }
      if (offset >= maxListings) { st.truncated = 'listing_ceiling'; break }
      let page
      if (offset === 0) {
        page = await listPage(0) // a hard dependency, like every adapter's one required request: its failure fails the company
        total = Number(page?.total) || 0
        const scoped = await applyScope(page, total)
        if (scoped.empty) { st.regionSkipped = total; st.exhausted = true; break } // Release 25: every country the board lists is foreign: it is listed, left out, and complete
        page = scoped.page
        total = scoped.total
      } else {
        try { page = await listPage(offset) } catch (e) { st.truncated = e instanceof DeadlineExceededError ? 'deadline' : 'list_error'; break }
      }
      const items = Array.isArray(page?.jobPostings) ? page.jobPostings : []
      if (offset === 0) firstId = items.length ? workdayListingId(items[0]) : null
      else if (items.length && workdayListingId(items[0]) === firstId) { st.exhausted = true; break } // wrapped around: past the end
      if (!items.length) { st.exhausted = true; break }
      if (offset > 0 && items.every(it => seenInRun.has(workdayListingId(it)))) { st.truncated = 'list_repeat'; break } // the list is not advancing (offset ignored?): nothing new here, and no claim to have seen it all
      const verdict = await handlePage(items)
      if (verdict === 'stop') break
      if (items.length < LIST_PAGE_SIZE || (total > 0 && offset + LIST_PAGE_SIZE >= total)) { st.exhausted = true; break }
      if (tracker.stopCandidate) {
        if (await verifyTail(offset, total, firstId)) { st.stoppedEarly = true; break }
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
        known_too_old: st.tooOldKnown,
        details_old_skipped: st.oldSkipped + st.oldSpotChecks, // Release 29: detail calls NOT paid because an earlier pull had found the role older than the window (listed roles and spot-check pages)
        old_from_memory: st.oldSkipped, // Release 29: the listed roles among them: the service counts them in the board's size and in its too-old figure, as when they were fetched and dropped
        stopped_early: st.stoppedEarly,
        ordered: tracker.ordered,
        list_pages: st.pages,
        sentinel_pages: st.sentinelPages,
        total_listed: total,
        unknown_labels: st.unknownLabels,
        truncated_reason: st.truncated,
        ...(scopeInfo ? { scope: scopeInfo } : {}), // Release 25: { applied: true, mode, facet, ids, scoped_total, unscoped_total } | { applied: true, empty: true, ... } | { applied: false, reason }
      },
    }
  },
}
