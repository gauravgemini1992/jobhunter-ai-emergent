'use client'
import { useEffect, useState, useCallback, useRef } from 'react'
import { Room, RoomHeader } from '@/packages/ui/os/Room'
import { useSearchParams, useRouter } from 'next/navigation'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { LoadingSkeleton } from '@/packages/ui/feedback/LoadingSkeleton'
import { EmptyState } from '@/packages/ui/feedback/EmptyState'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Search, MapPin, Star, StarOff, Bookmark, BookmarkCheck, Clock, TrendingUp, Zap, Filter, ArrowUpDown, Loader2, Save, Eye, FileEdit, AlertTriangle, Globe2, Wifi, ShieldCheck, Send, CheckCircle2 } from 'lucide-react'
import { toast } from 'sonner'
import { OpportunityIntelligenceDialog } from '@/packages/ui/intelligence/OpportunityIntelligenceDialog'
import { NovaEmptyState, NOVA_EMPTY_PRESETS } from '@/packages/ui/nova/NovaEmptyState'
import { NovaLoader } from '@/packages/ui/nova/NovaLoader'
import { LocationPicker, buildGlobalLocation, buildRemoteLocation } from '@/packages/ui/jobs/LocationPicker'
import { applyButtonLabel, isAppliedOrLater } from '@/packages/utils/application-status'

const PAGE_SIZES = [20, 50, 100]

// ROUND 8 — Global Location Engine: URL <-> normalized-location-object <->
// backend-query-params translation. Kept in one place so the three
// directions (hydrate from URL on load, serialize to URL after a search,
// serialize to the /api/jobs/search request) can't drift apart.
function locationFromSearchParams(sp) {
  const type = sp?.get('locType')
  if (!type) return null
  if (type === 'global') return buildGlobalLocation()
  if (type === 'remote') return buildRemoteLocation()
  const countryCode = sp.get('locCountryCode') || ''
  const countryName = sp.get('locCountryName') || ''
  if (!countryCode || !countryName) return null
  if (type === 'country') return { type: 'country', countryCode, countryName, displayName: countryName }
  const regionCode = sp.get('locRegionCode') || ''
  const regionName = sp.get('locRegionName') || ''
  if (type === 'region') {
    if (!regionCode || !regionName) return null
    return { type: 'region', countryCode, countryName, regionCode, regionName, displayName: `${regionName}, ${countryName}` }
  }
  if (type === 'city') {
    const cityName = sp.get('locCityName') || ''
    if (!cityName) return null
    return {
      type: 'city', countryCode, countryName,
      regionCode: regionCode || null, regionName: regionName || null, cityName,
      displayName: regionName ? `${cityName}, ${regionName}, ${countryName}` : `${cityName}, ${countryName}`,
    }
  }
  return null
}

function locationToUrlParams(loc) {
  const out = {}
  if (!loc) return out
  out.locType = loc.type
  if (loc.countryCode) out.locCountryCode = loc.countryCode
  if (loc.countryName) out.locCountryName = loc.countryName
  if (loc.regionCode) out.locRegionCode = loc.regionCode
  if (loc.regionName) out.locRegionName = loc.regionName
  if (loc.cityName) out.locCityName = loc.cityName
  return out
}

// The backend's `location` query param does double duty (see
// jobs.service.js applyFilters): it's both the free-text query sent to
// provider APIs AND a client-side substring safety-net filter against each
// returned job's own `location` field. So we send the single most-specific
// token — never the full comma-joined displayName — to avoid the safety-net
// filter zeroing out legitimate results (e.g. a job listed as "Bengaluru,
// India" would fail a substring check against "Bengaluru, Karnataka, India"
// but passes one against "Bengaluru").
function locationToRequestParams(loc) {
  if (!loc || loc.type === 'global') return { location: '', country: '', scope: loc?.type === 'global' ? 'global' : '' }
  if (loc.type === 'remote') return { location: '', country: '', scope: 'remote' }
  if (loc.type === 'country') return { location: loc.countryName, country: loc.countryCode, scope: 'country' }
  if (loc.type === 'region') return { location: loc.regionName, country: loc.countryCode, scope: 'region' }
  if (loc.type === 'city') return { location: loc.cityName, country: loc.countryCode, scope: 'city' }
  return { location: '', country: '', scope: '' }
}
// Step 5/6 (Application Command Center / External Career Portal Workspace) —
// button-state logic now lives in packages/utils/application-status.js,
// shared with the Opportunity Intelligence dialog so both entry points show
// identical labels for the same application_stage (jobs.service.js's
// search() attaches application_stage via the legacyJobKey enrichment).

const SORTS = [
  { code: 'best_match',      label: 'Best Match' },
  { code: 'newest',          label: 'Newest' },
  { code: 'oldest',          label: 'Oldest' },
  { code: 'highest_salary',  label: 'Highest Salary' },
  { code: 'lowest_salary',   label: 'Lowest Salary' },
  { code: 'company_name',    label: 'Company (A–Z)' },
]

export default function JobsPage() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const [q, setQ] = useState(searchParams?.get('q') || '')
  const [loc, setLoc] = useState(() => locationFromSearchParams(searchParams))
  const [sort, setSort] = useState(searchParams?.get('sort') || 'best_match')
  const [pageSize, setPageSize] = useState(Number(searchParams?.get('page_size')) || 20)
  const [page, setPage] = useState(1)
  const [items, setItems] = useState([])         // accumulated across pages (infinite scroll)
  const [pagination, setPagination] = useState(null)
  const [meta, setMeta] = useState(null)
  const [loading, setLoading] = useState(false)
  const [searchError, setSearchError] = useState(null)
  const [filters, setFilters] = useState({})
  const [showFilters, setShowFilters] = useState(false)
  const [oppJob, setOppJob] = useState(null)
  const [savedSearches, setSavedSearches] = useState([])
  const [recentlyViewed, setRecentlyViewed] = useState([])
  const sentinelRef = useRef(null)
  const locationPickerRef = useRef(null)

  // Keep the address bar in sync with the current search — a page refresh
  // must reproduce the same location, not silently reset to "Anywhere"
  // (Round 8 spec item 15).
  const updateUrl = useCallback(({ q: qq, loc: ll, sort: ss, pageSize: pp }) => {
    const sp = new URLSearchParams()
    if (qq) sp.set('q', qq)
    const locParams = locationToUrlParams(ll)
    for (const [k, v] of Object.entries(locParams)) sp.set(k, v)
    if (ss && ss !== 'best_match') sp.set('sort', ss)
    if (pp && pp !== 20) sp.set('page_size', String(pp))
    const qs = sp.toString()
    router.replace(`/jobs${qs ? `?${qs}` : ''}`, { scroll: false })
  }, [router])

  // `locOverride` lets a caller change the location AND search in one go
  // (e.g. the empty-state "Search Worldwide"/"Search Remote" buttons) without
  // hitting React's async-state-update timing: `setLoc(x)` followed by
  // `search()` in the same handler would still read the OLD `loc` from this
  // closure, since state updates aren't visible until the next render. Any
  // override is also written back into state so the LocationPicker's
  // displayed value stays in sync with what was actually searched.
  const search = useCallback(async ({ resetPage = true, locOverride, qOverride, filtersOverride, sortOverride, pageSizeOverride } = {}) => {
    setLoading(true); setSearchError(null)
    const nextPage = resetPage ? 1 : page + 1
    const effectiveLoc = locOverride !== undefined ? locOverride : loc
    const effectiveQ = qOverride !== undefined ? qOverride : q
    const effectiveFilters = filtersOverride !== undefined ? filtersOverride : filters
    const effectiveSort = sortOverride !== undefined ? sortOverride : sort
    const effectivePageSize = pageSizeOverride !== undefined ? pageSizeOverride : pageSize
    if (locOverride !== undefined) setLoc(locOverride)
    if (qOverride !== undefined) setQ(qOverride)
    if (filtersOverride !== undefined) setFilters(filtersOverride)
    if (sortOverride !== undefined) setSort(sortOverride)
    if (pageSizeOverride !== undefined) setPageSize(pageSizeOverride)
    const { location: locQ, country, scope } = locationToRequestParams(effectiveLoc)
    const params = new URLSearchParams({ q: effectiveQ, location: locQ, page: String(nextPage), page_size: String(effectivePageSize), sort: effectiveSort })
    if (country) params.set('country', country)
    if (scope) params.set('scope', scope)
    for (const [k, v] of Object.entries(effectiveFilters)) if (v) params.set(k, String(v))
    try {
      const r = await fetch(`/api/jobs/search?${params}`)
      const d = await r.json().catch(() => null)
      if (!r.ok || !d) throw new Error(d?.error || `Search failed (${r.status})`)
      setPagination(d.pagination); setMeta(d._meta)
      setItems(resetPage ? (d.items || []) : [...items, ...(d.items || [])])
      setPage(nextPage)
      if (resetPage) updateUrl({ q: effectiveQ, loc: effectiveLoc, sort: effectiveSort, pageSize: effectivePageSize })
    } catch (e) {
      setSearchError(e.message || 'Network error — please try again.')
      toast.error(e.message || 'Search failed')
    } finally { setLoading(false) }
  }, [q, loc, page, pageSize, sort, filters, items, updateUrl])

  useEffect(() => { search({ resetPage: true }); loadSaved(); loadRecent() /* eslint-disable-next-line */ }, [])

  // Infinite scroll sentinel
  useEffect(() => {
    if (!sentinelRef.current || !pagination?.has_next || loading) return
    const io = new IntersectionObserver((entries) => {
      if (entries[0].isIntersecting) search({ resetPage: false })
    }, { rootMargin: '400px' })
    io.observe(sentinelRef.current)
    return () => io.disconnect()
  }, [pagination, loading, search])

  async function loadSaved() { const r = await fetch('/api/jobs/saved-searches'); if (r.ok) setSavedSearches((await r.json()).items || []) }
  async function loadRecent() { const r = await fetch('/api/jobs/recently-viewed'); if (r.ok) setRecentlyViewed((await r.json()).items || []) }

  async function toggleFavorite(job) {
    const r = await fetch('/api/jobs/favorites/toggle', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(job) })
    const d = await r.json()
    if (d.ok) {
      setItems(items.map(i => i.external_id === job.external_id ? { ...i, is_favorite: d.favorited } : i))
      toast.success(d.favorited ? 'Added to favorites' : 'Removed from favorites')
    }
  }

  async function saveCurrentSearch() {
    if (!q && !loc) { toast.error('Enter a query or location first'); return }
    // Persist both a human-readable `location` string (for the saved-search
    // chip label) and the full normalized object as `locData` so restoring
    // this saved search can reconstruct the exact hierarchical selection
    // rather than falling back to raw free text.
    const r = await fetch('/api/jobs/saved-searches', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: q, location: loc?.displayName || '', locData: loc || null, filters, sort }) })
    if (r.ok) { toast.success('Search saved'); loadSaved() }
  }

  // Step 5 (Application Command Center) — Core Product Rule: clicking Apply
  // (or a job's title, which is the same entrypoint) must NEVER immediately
  // redirect to the external employer portal. It creates/reopens the in-app
  // application record via applicationsService.applyToJob() and navigates
  // into the Application Workspace — the portal itself only ever opens from
  // there, as an explicit "Open Employer Application" action the user takes
  // knowingly. `job` already carries application_id/application_stage from
  // the search enrichment when one exists, but applyToJob() re-checks
  // job_key server-side regardless (never trusts client state for the
  // duplicate-protection decision), so this is always safe to call again.
  const [applying, setApplying] = useState(null) // external_id of the job currently being opened, for a disabled/loading state
  async function openJob(job) {
    fetch('/api/jobs/recently-viewed', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(job) }).then(loadRecent).catch(() => {})
    setApplying(job.external_id)
    try {
      const r = await fetch('/api/applications/apply', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ job }) })
      const d = await r.json().catch(() => null)
      if (!r.ok || !d?.application?.id) throw new Error(d?.error || `Could not open this application (${r.status})`)
      router.push(`/applications/${d.application.id}`)
    } catch (e) {
      toast.error(e.message || 'Could not open this application')
    } finally {
      setApplying(null)
    }
  }

  // ROUND 6 — JOB → RESUME WORKFLOW: hand the JD off to Resume Intelligence
  // via sessionStorage (a JD can be far longer than a URL query string
  // safely allows) and deep-link into /ats, which auto-runs the existing
  // deep ATS analysis pipeline against the user's master resume. This is
  // the same /api/ats/analyze + Studio JD-variant flow already used for
  // manually-pasted JDs — nothing new is computed, only newly reachable
  // from a job listing.
  //
  // Job search results only carry the JD as `description_html` (confirmed
  // via a live /api/jobs/search call during Round 6 testing — there is no
  // plain-text `description`/`description_text` field on these items).
  // Strip it to plain text before handing it to the ATS/Studio pipeline,
  // which expects prose, not markup.
  function stripHtml(html) {
    if (!html) return ''
    try {
      const doc = new DOMParser().parseFromString(html, 'text/html')
      return (doc.body.textContent || '').replace(/\n{3,}/g, '\n\n').trim()
    } catch { return html.replace(/<[^>]+>/g, ' ').trim() }
  }

  function optimizeResumeForJob(job) {
    const jobDescription = stripHtml(job.description_html) || job.description || job.description_text || ''
    if (!jobDescription) toast.message('This listing has no job description text — you can still paste one manually on the next screen.')
    try {
      sessionStorage.setItem('ncj:optimize-for-job', JSON.stringify({
        jobDescription,
        jobTitle: job.title, company: job.company, url: job.url || null,
        source: job.source || 'jobs_search', externalId: job.external_id,
      }))
    } catch { /* sessionStorage unavailable (private mode etc) — /ats still works manually */ }
    router.push('/ats?optimize=1')
  }

  return (
    <Room tone="jobs">
      <RoomHeader
        chapterN="08"
        chapterTitle="Opportunities"
        title="The best roles,"
        emphasis="matched to you."
        narrator={items.length ? `${items.length} matches loaded${meta?.source ? ` \u00b7 ${meta.source}` : ''}` : 'Search live opportunities \u2014 filtered by fit, remoteness, salary and stack.'}
        tone="gold"
      />
      <div data-nova-tour="jobs-matches" className="space-y-6">
      {/* Search bar */}
      <GlassCard className="p-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <Input value={q} onChange={e => setQ(e.target.value)} onKeyDown={e => e.key === 'Enter' && search({ resetPage: true })} placeholder="Job title, skill or company" className="pl-10 h-11 rounded-2xl" aria-label="Search query" />
          </div>
          <div className="min-w-[220px]">
            <LocationPicker ref={locationPickerRef} value={loc} onChange={setLoc} />
          </div>
          <Button onClick={() => search({ resetPage: true })} disabled={loading} className="h-11 rounded-2xl bg-purple-500 hover:bg-purple-600 gap-2">{loading && <Loader2 className="w-4 h-4 animate-spin" />}Search</Button>
          <Button variant="outline" className="h-11 rounded-2xl gap-2" onClick={() => setShowFilters(!showFilters)}><Filter className="w-4 h-4" />Filters</Button>
          <Button variant="outline" className="h-11 rounded-2xl gap-2" onClick={saveCurrentSearch}><Save className="w-4 h-4" />Save Search</Button>
        </div>
        {showFilters && (
          <div className="mt-4 pt-4 border-t border-border/40 grid grid-cols-2 md:grid-cols-4 gap-3">
            <Input placeholder="Company" value={filters.company || ''} onChange={e => setFilters({ ...filters, company: e.target.value })} className="h-10 rounded-xl" />
            <select value={filters.remote || ''} onChange={e => setFilters({ ...filters, remote: e.target.value })} className="h-10 rounded-xl bg-secondary/60 border border-border/60 px-3 text-sm">
              <option value="">Any workstyle</option>
              <option value="true">Remote only</option>
            </select>
            <select value={filters.hybrid || ''} onChange={e => setFilters({ ...filters, hybrid: e.target.value })} className="h-10 rounded-xl bg-secondary/60 border border-border/60 px-3 text-sm">
              <option value="">Any</option>
              <option value="true">Hybrid only</option>
            </select>
            <select value={filters.posted_within_days || ''} onChange={e => setFilters({ ...filters, posted_within_days: e.target.value })} className="h-10 rounded-xl bg-secondary/60 border border-border/60 px-3 text-sm">
              <option value="">Any date</option>
              <option value="1">Last 24h</option>
              <option value="3">Last 3 days</option>
              <option value="7">Last 7 days</option>
              <option value="30">Last 30 days</option>
            </select>
            <Input type="number" placeholder="Min salary" value={filters.min_salary || ''} onChange={e => setFilters({ ...filters, min_salary: e.target.value })} className="h-10 rounded-xl" />
            <Input placeholder="Job type (e.g., permanent)" value={filters.job_type || ''} onChange={e => setFilters({ ...filters, job_type: e.target.value })} className="h-10 rounded-xl" />
            <Button size="sm" onClick={() => search({ resetPage: true })} className="h-10 rounded-xl bg-purple-500 hover:bg-purple-600 md:col-span-2">Apply filters</Button>
          </div>
        )}
      </GlassCard>

      {/* Provider-availability banner — honest disclosure, never faked. A
          country-locked provider (Adzuna, Reed) is skipped rather than
          queried with a made-up country whenever the current search has no
          real country attached (Worldwide, Remote, or no location chosen). */}
      {!loading && meta?.skipped_providers?.length > 0 && (
        <div className="flex items-start gap-2 px-4 py-2.5 rounded-2xl bg-amber-500/10 border border-amber-500/25 text-xs text-amber-200">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>
            <span className="font-semibold">{meta.skipped_providers.join(', ')}</span> {meta.skipped_providers.length === 1 ? 'requires' : 'require'} a specific country and {meta.skipped_providers.length === 1 ? 'was' : 'were'} skipped for this search — pick a country to include {meta.skipped_providers.length === 1 ? 'it' : 'them'}.
          </span>
        </div>
      )}

      {/* Explicit searching state — never leave the user staring at a button
          that appears to do nothing (Round 8 spec item 18). */}
      {loading && (
        <div className="flex items-center gap-1.5 text-xs text-muted-foreground px-1">
          <Loader2 className="w-3 h-3 animate-spin" />Searching{loc?.displayName ? ` ${loc.displayName}` : ''}…
        </div>
      )}

      {/* Stats + sort + page size */}
      {pagination && (
        <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          <div className="px-3 py-1.5 rounded-full bg-secondary/60"><span className="font-semibold text-foreground">{pagination.total_found}</span> jobs found</div>
          <div className="px-3 py-1.5 rounded-full bg-secondary/60">Page <span className="font-semibold text-foreground">{pagination.page}</span> of {pagination.total_pages}</div>
          <div className="px-3 py-1.5 rounded-full bg-secondary/60 gap-1 inline-flex items-center"><Clock className="w-3 h-3" />{meta?.search_time_ms}ms {meta?.cache === 'hit' && <Badge className="ml-1 bg-emerald-500/15 text-emerald-300 border-emerald-500/30 text-[10px]">cached</Badge>}</div>
          <div className="ml-auto flex items-center gap-2">
            <label className="inline-flex items-center gap-1.5"><ArrowUpDown className="w-3 h-3" />Sort:
              <select value={sort} onChange={e => search({ resetPage: true, sortOverride: e.target.value })} className="h-8 rounded-lg bg-secondary/60 border border-border/60 px-2 text-xs">
                {SORTS.map(s => <option key={s.code} value={s.code}>{s.label}</option>)}
              </select>
            </label>
            <label className="inline-flex items-center gap-1.5">Per page:
              <select value={pageSize} onChange={e => search({ resetPage: true, pageSizeOverride: Number(e.target.value) })} className="h-8 rounded-lg bg-secondary/60 border border-border/60 px-2 text-xs">
                {PAGE_SIZES.map(s => <option key={s} value={s}>{s}</option>)}
              </select>
            </label>
          </div>
        </div>
      )}

      {/* Saved searches + recently viewed strip */}
      {(savedSearches.length > 0 || recentlyViewed.length > 0) && (
        <div className="grid md:grid-cols-2 gap-4">
          {savedSearches.length > 0 && (
            <GlassCard className="p-4">
              <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2 inline-flex items-center gap-1.5"><Save className="w-3 h-3" />Saved searches</div>
              <div className="flex flex-wrap gap-2">
                {savedSearches.slice(0, 8).map(s => (
                  <button key={s.id} onClick={() => {
                    // Prefer the full normalized object (Round 8+ saved searches). A
                    // saved search from before this round only has a free-text
                    // `location` string with no type/country info — rather than
                    // guessing a country/city split for it (which could silently
                    // send the wrong scope to providers), fall back to no location
                    // restriction and tell the user why.
                    if (!s.locData && s.location) toast.message(`This saved search predates the new location picker — reselect "${s.location}" manually.`)
                    search({ resetPage: true, qOverride: s.query || '', locOverride: s.locData || null, filtersOverride: s.filters || {}, sortOverride: s.sort || 'best_match' })
                  }} className="text-xs px-3 py-1.5 rounded-full bg-secondary/60 hover:bg-purple-500/15 hover:text-purple-300 transition">{s.name}</button>
                ))}
              </div>
            </GlassCard>
          )}
          {recentlyViewed.length > 0 && (
            <GlassCard className="p-4">
              <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2 inline-flex items-center gap-1.5"><Eye className="w-3 h-3" />Recently viewed</div>
              <div className="space-y-1.5">
                {/* Step 6 audit fix: this used to be a raw <a href={r.url}
                    target="_blank"> straight to the employer's site — a
                    direct-external-navigation path that completely bypassed
                    the Application Command Center (no application record,
                    no tracking, exactly the "click -> disappear into
                    LinkedIn" behavior Step 5/6 exist to remove). Every one
                    of these jobs already went through openJob() to get here
                    (that's what records a "view" at all), so reusing
                    openJob() just reopens the same in-app application and
                    lands back in its Workspace — never opens r.url directly. */}
                {recentlyViewed.slice(0, 4).map(r => (
                  <button key={r.external_id} onClick={() => openJob(r)} disabled={applying === r.external_id} className="w-full text-left text-xs flex items-center gap-2 hover:text-purple-300 truncate disabled:opacity-60">
                    {applying === r.external_id ? <Loader2 className="w-3 h-3 shrink-0 animate-spin" /> : <Eye className="w-3 h-3 shrink-0" />}
                    <span className="truncate"><span className="font-medium">{r.title}</span> · {r.company}</span>
                  </button>
                ))}
              </div>
            </GlassCard>
          )}
        </div>
      )}

      {/* Results */}
      {loading && items.length === 0 ? <NovaLoader context="jobs" /> :
        searchError ? (
          <NovaEmptyState
            icon={AlertTriangle}
            title="Couldn't reach job providers."
            why={searchError}
            whatNext="This is usually a network hiccup or a provider timing out — try again, or broaden your search to Worldwide while it clears up."
            tone="cyan"
          />
        ) :
        // A real search completed (we have a pagination object) and came back
        // empty — this is the location-aware empty state from Round 8 spec
        // item 17, distinct from "never searched yet" below.
        items.length === 0 && pagination ? (
          <div className="space-y-4">
            <NovaEmptyState
              icon={loc?.type === 'remote' ? Wifi : loc?.type === 'global' || !loc ? Globe2 : MapPin}
              title={
                loc?.type === 'global' ? 'No jobs found worldwide.' :
                loc?.type === 'remote' ? 'No jobs found for remote roles.' :
                loc?.displayName ? `No jobs found for ${loc.displayName}.` :
                'No jobs found.'
              }
              why={meta?.region?.notice || "Try a broader location, clear some filters, or search without a location restriction — the same query often surfaces more matches Worldwide or Remote."}
              tone="cyan"
            />
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button variant="outline" className="h-10 rounded-xl gap-2" onClick={() => locationPickerRef.current?.open()}><MapPin className="w-3.5 h-3.5" />Change location</Button>
              <Button variant="outline" className="h-10 rounded-xl gap-2" onClick={() => search({ resetPage: true, locOverride: buildGlobalLocation() })}><Globe2 className="w-3.5 h-3.5" />Search Worldwide</Button>
              <Button variant="outline" className="h-10 rounded-xl gap-2" onClick={() => search({ resetPage: true, locOverride: buildRemoteLocation() })}><Wifi className="w-3.5 h-3.5" />Search Remote</Button>
            </div>
          </div>
        ) :
        items.length === 0 ? <NovaEmptyState {...NOVA_EMPTY_PRESETS.no_jobs} /> :
        <div className="space-y-3">
          {items.map((j) => (
            <GlassCard key={`${j.source}::${j.external_id}`} className="p-5 hover:border-purple-500/40 transition">
              <div className="flex items-start justify-between gap-4">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 mb-1 flex-wrap">
                    <button onClick={() => openJob(j)} className="font-semibold hover:text-purple-300 text-left">{j.title}</button>
                    {j.badges?.map(b => (
                      <Badge key={b.code} className={b.code === 'hiring_fast' ? 'bg-orange-500/15 text-orange-300 border-orange-500/30 text-[10px]' : b.code === 'official_source_verified' ? 'bg-sky-500/15 text-sky-300 border-sky-500/30 text-[10px]' : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30 text-[10px]'}>
                        {b.code === 'hiring_fast' ? <Zap className="w-3 h-3 mr-1" /> : b.code === 'official_source_verified' ? <ShieldCheck className="w-3 h-3 mr-1" /> : null}
                        {b.label}
                      </Badge>
                    ))}
                  </div>
                  <div className="text-xs text-muted-foreground flex items-center gap-3 flex-wrap">
                    <span>{j.company}</span>
                    {j.location && <span className="inline-flex items-center gap-1"><MapPin className="w-3 h-3" />{j.location}</span>}
                    {typeof j.posted_age_days === 'number' && <span title={j.posted_date_estimated ? 'The company gave no posting date. This is when we first listed the role.' : undefined}>• {j.posted_date_estimated ? 'first listed ' : ''}{j.posted_age_days}d ago</span>}
                    {j.salary_min && <span>• {j.salary_min}–{j.salary_max || '?'}</span>}
                    <span>• via {j.source}</span>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <div className={`px-2.5 py-1 rounded-full text-xs font-semibold ${j.match >= 70 ? 'bg-emerald-500/15 text-emerald-300' : j.match >= 55 ? 'bg-purple-500/15 text-purple-300' : 'bg-amber-500/15 text-amber-300'}`}>{j.match}% match</div>
                  <button onClick={() => toggleFavorite(j)} aria-label={j.is_favorite ? 'Remove favorite' : 'Add favorite'} className="w-9 h-9 rounded-xl bg-secondary/60 hover:bg-yellow-500/20 grid place-items-center">{j.is_favorite ? <Star className="w-4 h-4 text-yellow-400 fill-yellow-400" /> : <StarOff className="w-4 h-4" />}</button>
                  {/* Step 5 (Application Command Center) — the Apply entrypoint. Never
                      opens job.url directly; always goes through openJob() so an
                      in-app application record exists before anything external
                      does. Label reflects application_stage from the search
                      enrichment so a job already applied to never re-offers a bare
                      "Apply" that would look like starting over. */}
                  {/* Step 6 section 15: an already-applied job shows both an
                      "Applied" status badge AND a still-clickable "Open
                      Application" button (never a bare re-offered "Apply",
                      and never disabled — the Workspace stays reachable for
                      follow-up/notes/status changes after applying). */}
                  {isAppliedOrLater(j.application_stage) && (
                    <Badge className="h-9 px-3 rounded-xl bg-emerald-500/15 text-emerald-300 border-emerald-500/30 inline-flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5" />Applied</Badge>
                  )}
                  <Button size="sm" onClick={() => openJob(j)} disabled={applying === j.external_id} className="h-9 rounded-xl bg-purple-500 hover:bg-purple-600 text-white gap-1.5">
                    {applying === j.external_id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                    {applyButtonLabel(j.application_stage)}
                  </Button>
                  <Button size="sm" onClick={() => setOppJob(j)} className="h-9 rounded-xl bg-purple-500/20 hover:bg-purple-500/30 text-purple-300 gap-1.5"><TrendingUp className="w-3.5 h-3.5" />AI Analyse</Button>
                  <Button size="sm" onClick={() => optimizeResumeForJob(j)} className="h-9 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 gap-1.5"><FileEdit className="w-3.5 h-3.5" />Optimize Resume for This Job</Button>
                </div>
              </div>
            </GlassCard>
          ))}
          {/* Infinite-scroll sentinel + Load More fallback */}
          {pagination?.has_next && (
            <div ref={sentinelRef} className="text-center py-6">
              <Button onClick={() => search({ resetPage: false })} disabled={loading} variant="outline" className="rounded-2xl gap-2">{loading ? <><Loader2 className="w-4 h-4 animate-spin" />Loading…</> : 'Load more'}</Button>
            </div>
          )}
        </div>
      }

      <OpportunityIntelligenceDialog open={!!oppJob} onOpenChange={() => setOppJob(null)} job={oppJob} />
      </div>
    </Room>
  )
}
