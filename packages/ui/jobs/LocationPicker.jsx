'use client'
// Round 8 — Global Location Engine.
//
// Hierarchical location selector: Worldwide / Remote / Country / Region
// (state/province) / City. Deterministic, offline, client-side filtering —
// no AI, no LLM, no third-party geocoding API, no network request per
// keystroke. Countries + states/provinces are fetched ONCE (on first open)
// from our own /api/locations/meta and cached in module scope for the life
// of the page; every keystroke after that filters the already-fetched
// arrays in memory. Cities are fetched once PER SELECTED REGION (or per
// country, for the minority of countries with no subdivisions in the
// dataset) from /api/locations/cities, then likewise filtered client-side
// from that point on.
//
// Emits a normalized location object via onChange — see the `build*`
// helpers below for the exact shapes (global/remote/country/region/city).
import { useState, useRef, useEffect, useCallback, useMemo, forwardRef, useImperativeHandle } from 'react'
import { MapPin, Globe2, Wifi, ChevronLeft, Check, Loader2 } from 'lucide-react'
// Portal/popover architecture (Round 23 — Location dropdown UI fix): the
// dropdown used to be a plain `absolute` div nested inside the same
// GlassCard as the search bar. Every GlassCard applies `backdrop-filter`
// (see app/globals.css `.glass`), which creates its own CSS stacking
// context; since stacking-context order between siblings falls back to DOM
// order when neither has an explicit z-index, the later job-result
// GlassCards always painted OVER the dropdown no matter how high its
// z-index value was — no z-index number could fix that from inside the
// same stacking context. The real fix is to stop nesting the dropdown
// inside that stacking context at all: render it through a React portal
// (Radix Popover's Portal, already a dependency used elsewhere in this
// design system — see components/ui/popover.jsx) straight into
// document.body, positioned by Radix's own floating-ui-based anchoring
// against the trigger button. This also gets automatic viewport collision
// handling (flips above the input if there's no room below) for free.
import * as PopoverPrimitive from '@radix-ui/react-popover'

// Module-scope cache — shared across every LocationPicker instance for the
// life of the page. Countries/states never change during a session; cities
// are cached per country+region+query key so re-issuing the same lookup
// (re-opening a region, or re-typing a query already seen) is free.
let _metaPromise = null
const _citiesCache = new Map()

function fetchMeta() {
  if (!_metaPromise) {
    _metaPromise = fetch('/api/locations/meta').then(r => r.json()).catch(() => ({ countries: [], states: [] }))
  }
  return _metaPromise
}

function norm(s) { return String(s || '').trim().toLowerCase() }

// Mirrors locationsService's three-tier ranking (see that file for why):
// whole-name prefix match, then any-word-starts-with match, then plain
// substring match last. Fixes "Can" surfacing Canada correctly but then
// immediately trailing it with American Samoa / Central African Republic /
// Dominican Republic / Vatican City (all of which only match "can" mid-word)
// — found live during Round 8 acceptance testing.
function wordStarts(name, query) {
  return norm(name).split(/[\s()'-]+/).some(w => w.startsWith(query))
}
function rankByQuery(items, query, nameOf) {
  if (!query) return items
  const starts = [], wordStart = [], rest = []
  for (const item of items) {
    const n = norm(nameOf(item))
    if (n.startsWith(query)) starts.push(item)
    else if (wordStarts(nameOf(item), query)) wordStart.push(item)
    else rest.push(item)
  }
  return [...starts, ...wordStart, ...rest]
}

// A region can have far more cities than the initial unfiltered page (e.g.
// Maharashtra has 574; the browse-without-typing load is capped at 200 for
// payload size). Filtering that fixed 200-row slice client-side means a
// city past that cutoff (Mumbai is #341 in Maharashtra, alphabetically)
// could never be found no matter what the user typed — a real bug caught in
// live testing. The fix: once there's a query, re-ask the SAME deterministic
// backend endpoint with that query (it searches the full scoped city list,
// prefix matches first) instead of only ever filtering the first 200. This
// is debounced (not fired on every keystroke) and cached per query string,
// so it stays well inside the "no network call per keystroke" constraint —
// it's a handful of calls to our own free in-memory endpoint per city
// search, not one per character typed, and never an external/paid API.
async function fetchCitiesFor(countryCode, stateCode, q = '') {
  const nq = norm(q)
  const key = `${countryCode}::${stateCode || ''}::${nq}`
  if (_citiesCache.has(key)) return _citiesCache.get(key)
  const params = new URLSearchParams({ countryCode, limit: nq ? '50' : '200' })
  if (stateCode) params.set('stateCode', stateCode)
  if (nq) params.set('q', q)
  const items = await fetch(`/api/locations/cities?${params}`).then(r => r.json()).then(d => d.items || []).catch(() => [])
  _citiesCache.set(key, items)
  return items
}

export function buildGlobalLocation() { return { type: 'global', displayName: 'Worldwide' } }
export function buildRemoteLocation() { return { type: 'remote', displayName: 'Remote' } }
export function buildCountryLocation(country) {
  return { type: 'country', countryCode: country.code, countryName: country.name, displayName: country.name }
}
export function buildRegionLocation(country, region) {
  return {
    type: 'region', countryCode: country.code, countryName: country.name,
    regionCode: region.code, regionName: region.name,
    displayName: `${region.name}, ${country.name}`,
  }
}
export function buildCityLocation(country, region, city) {
  return {
    type: 'city', countryCode: country.code, countryName: country.name,
    regionCode: region?.code || null, regionName: region?.name || null,
    cityName: city.name,
    displayName: region ? `${city.name}, ${region.name}, ${country.name}` : `${city.name}, ${country.name}`,
  }
}

const ROOT_OPTIONS = [
  { kind: 'global', label: 'Worldwide', icon: Globe2 },
  { kind: 'remote', label: 'Remote', icon: Wifi },
]

export const LocationPicker = forwardRef(function LocationPicker({ value, onChange, className = '' }, ref) {
  const [open, setOpen] = useState(false)
  const [step, setStep] = useState('root') // root | region | city
  const [query, setQuery] = useState('')
  const [highlighted, setHighlighted] = useState(0)
  const [meta, setMeta] = useState(null) // { countries, states }
  const [country, setCountry] = useState(null) // selected country object (during navigation)
  const [region, setRegion] = useState(null)   // selected region object
  const [cities, setCities] = useState([])
  const [citiesLoading, setCitiesLoading] = useState(false)
  const rootRef = useRef(null)
  const inputRef = useRef(null)
  const listRef = useRef(null)

  // Imperative handle so a parent (e.g. the Jobs page empty-state "Change
  // location" button) can open this picker without prop-drilling an `open`
  // boolean down into it.
  useImperativeHandle(ref, () => ({
    open: () => setOpen(true),
    close: () => setOpen(false),
  }), [])

  // Lazy-load meta on first open only (not on mount) so a page with many
  // LocationPickers, or one the user never touches, costs zero network.
  useEffect(() => {
    if (open && !meta) fetchMeta().then(setMeta)
  }, [open, meta])

  // Outside-click / focus-outside dismissal is handled by Radix's Popover
  // Content (via its DismissableLayer) below — it correctly recognizes
  // clicks inside the portaled content as "inside" even though the content
  // no longer lives under rootRef in the DOM tree, which a manual
  // rootRef.contains() check could not do once the panel is portaled.

  useEffect(() => { if (open) setTimeout(() => inputRef.current?.focus(), 0) }, [open, step])
  useEffect(() => { setHighlighted(0) }, [query, step])

  const statesForCountry = useCallback((cc) => (meta?.states || []).filter(s => s.countryCode === cc), [meta])

  // City search, backed by the real server-side query (see fetchCitiesFor
  // above for why this can't just filter a fixed local slice). Runs once
  // immediately when the city step opens (query is '' at that point — a
  // cache hit after the very first load of a region), then debounced 200ms
  // per query change so typing doesn't fire a request per keystroke. The
  // `cancelled` guard drops a slow, superseded response so fast typing can
  // never have an older query's results clobber a newer one.
  useEffect(() => {
    if (step !== 'city' || !country) return
    const q = query.trim()
    const cc = country.code, sc = region?.code || null
    let cancelled = false
    setCitiesLoading(true)
    const t = setTimeout(() => {
      fetchCitiesFor(cc, sc, q).then(list => {
        if (cancelled) return
        setCities(list)
        setCitiesLoading(false)
      })
    }, q ? 200 : 0)
    return () => { cancelled = true; clearTimeout(t) }
  }, [step, country, region, query])

  // ---- Derive the currently-visible option list ----
  const options = useMemo(() => {
    const q = norm(query)
    if (step === 'root') {
      const roots = q ? ROOT_OPTIONS.filter(r => r.label.toLowerCase().includes(q)) : ROOT_OPTIONS
      const countries = (meta?.countries || [])
      // Three-tier ranking: whole-name prefix ("Can" -> Canada) before a
      // word-start match before a plain substring match, so a short query
      // doesn't bury the obvious answer under names that merely contain it
      // mid-word (American Samoa, Central African Republic, ... for "Can").
      const filtered = q ? countries.filter(c => norm(c.name).includes(q)) : countries
      const ordered = rankByQuery(filtered, q, c => c.name)
      return [
        ...roots.map(r => ({ kind: r.kind, label: r.label, icon: r.icon })),
        ...ordered.map(c => ({ kind: 'country', label: c.name, data: c })),
      ]
    }
    if (step === 'region') {
      const regions = statesForCountry(country.code)
      const filtered = q ? regions.filter(r => norm(r.name).includes(q)) : regions
      const ordered = rankByQuery(filtered, q, r => r.name)
      const opts = ordered.map(r => ({ kind: 'region', label: r.name, data: r }))
      // Always offer "All of <Country>" so the user isn't forced to pick a region.
      return [{ kind: 'country-only', label: `All of ${country.name}`, data: country }, ...opts]
    }
    // step === 'city'
    const filtered = q ? cities.filter(c => norm(c.name).includes(q)) : cities
    const label = region ? `All of ${region.name}` : `All of ${country.name}`
    return [{ kind: region ? 'region-only' : 'country-only', label, data: region || country }, ...filtered.map(c => ({ kind: 'city', label: c.name, data: c }))]
  }, [step, query, meta, country, region, cities, statesForCountry])

  function selectCountry(c) {
    setCountry(c); setRegion(null); setQuery('')
    const regions = statesForCountry(c.code)
    if (regions.length === 0) {
      // No subdivisions for this country in the dataset — go straight to
      // country-wide city search rather than showing an empty region step.
      // The city-search effect above fetches once it sees step === 'city'.
      setStep('city')
    } else {
      setStep('region')
    }
  }
  function selectRegion(r) {
    setRegion(r); setQuery(''); setStep('city')
    // The city-search effect above fetches once it sees step === 'city'.
  }
  function commit(loc) { onChange(loc); setOpen(false); setStep('root'); setQuery(''); setCountry(null); setRegion(null) }

  function choose(opt) {
    if (!opt) return
    if (opt.kind === 'global') return commit(buildGlobalLocation())
    if (opt.kind === 'remote') return commit(buildRemoteLocation())
    if (opt.kind === 'country') return selectCountry(opt.data)
    if (opt.kind === 'region') return selectRegion(opt.data)
    if (opt.kind === 'country-only') return commit(buildCountryLocation(opt.data))
    if (opt.kind === 'region-only') return commit(buildRegionLocation(country, opt.data))
    if (opt.kind === 'city') return commit(buildCityLocation(country, region, opt.data))
  }

  function goBack() {
    if (step === 'city') {
      if (region) { setRegion(null); setStep('region'); setQuery(''); return }
      setStep('root'); setCountry(null); setQuery(''); return
    }
    if (step === 'region') { setStep('root'); setCountry(null); setQuery(''); return }
  }

  function onKeyDown(e) {
    if (e.key === 'ArrowDown') { e.preventDefault(); setHighlighted(h => Math.min(h + 1, options.length - 1)); scrollHighlightedIntoView() }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHighlighted(h => Math.max(h - 1, 0)); scrollHighlightedIntoView() }
    else if (e.key === 'Enter') { e.preventDefault(); choose(options[highlighted]) }
    else if (e.key === 'Escape') { e.preventDefault(); setOpen(false) }
    else if (e.key === 'Backspace' && !query && step !== 'root') { goBack() }
    else if (e.key === 'Tab') { setOpen(false) }
  }
  function scrollHighlightedIntoView() {
    requestAnimationFrame(() => {
      const el = listRef.current?.querySelector(`[data-idx="${highlighted}"]`)
      el?.scrollIntoView({ block: 'nearest' })
    })
  }

  const displayText = value?.displayName || ''
  const IconFor = value?.type === 'global' ? Globe2 : value?.type === 'remote' ? Wifi : MapPin

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
      <div ref={rootRef} className={`relative ${className}`}>
        <PopoverPrimitive.Trigger asChild>
          <button
            type="button"
            aria-haspopup="listbox"
            aria-expanded={open}
            className="w-full h-11 pl-10 pr-3 rounded-2xl bg-secondary/60 border border-border/60 text-sm text-left flex items-center gap-2 relative focus:outline-none focus:ring-2 focus:ring-purple-500/60"
          >
            <IconFor className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <span className={displayText ? '' : 'text-muted-foreground'}>{displayText || 'Anywhere'}</span>
          </button>
        </PopoverPrimitive.Trigger>
      </div>

      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          align="start"
          sideOffset={8}
          collisionPadding={12}
          avoidCollisions
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => e.preventDefault()}
          className="z-50 w-[var(--radix-popover-trigger-width)] min-w-[280px] max-w-[420px] max-h-[var(--radix-popover-content-available-height)] rounded-2xl border border-border/60 bg-[#141428] shadow-2xl overflow-hidden flex flex-col"
          role="listbox"
        >
          <div className="p-2 border-b border-border/40 flex items-center gap-1.5 shrink-0">
            {step !== 'root' && (
              <button type="button" onClick={goBack} aria-label="Back" className="shrink-0 w-8 h-8 rounded-lg hover:bg-secondary/60 grid place-items-center focus:outline-none focus:ring-2 focus:ring-purple-500/60">
                <ChevronLeft className="w-4 h-4" />
              </button>
            )}
            <div className="flex-1 min-w-0">
              {step !== 'root' && (
                <div className="text-[10px] uppercase tracking-wider text-muted-foreground px-1 truncate">
                  {step === 'region' ? country?.name : (region ? `${country?.name} → ${region.name}` : country?.name)}
                </div>
              )}
              <input
                ref={inputRef}
                value={query}
                onChange={e => setQuery(e.target.value)}
                onKeyDown={onKeyDown}
                placeholder={step === 'root' ? 'Search country, or Worldwide / Remote' : step === 'region' ? 'Search state / province' : 'Search city'}
                aria-label="Search location"
                className="w-full bg-transparent px-1 py-1 text-sm focus:outline-none"
              />
            </div>
          </div>

          <div ref={listRef} className="max-h-[50vh] sm:max-h-72 overflow-y-auto overscroll-contain py-1">
            {step === 'city' && citiesLoading && (
              <div className="px-3 py-3 text-xs text-muted-foreground flex items-center gap-2"><Loader2 className="w-3.5 h-3.5 animate-spin" />Loading cities…</div>
            )}
            {options.length === 0 && !citiesLoading && (
              <div className="px-3 py-3 text-xs text-muted-foreground">No matches.</div>
            )}
            {options.map((opt, idx) => {
              const Icon = opt.icon || (opt.kind === 'country' ? Globe2 : MapPin)
              const isSelected = value && (
                (opt.kind === 'global' && value.type === 'global') ||
                (opt.kind === 'remote' && value.type === 'remote') ||
                (opt.kind === 'country-only' && value.type === 'country' && value.countryCode === opt.data.code) ||
                (opt.kind === 'region-only' && value.type === 'region' && value.regionCode === opt.data.code) ||
                (opt.kind === 'city' && value.type === 'city' && value.cityName === opt.data.name)
              )
              return (
                <button
                  type="button"
                  key={`${opt.kind}-${opt.label}-${idx}`}
                  data-idx={idx}
                  onMouseEnter={() => setHighlighted(idx)}
                  onClick={() => choose(opt)}
                  role="option"
                  aria-selected={highlighted === idx}
                  className={`w-full text-left px-3 py-2 text-sm flex items-center gap-2 ${highlighted === idx ? 'bg-purple-500/20 text-purple-200' : 'hover:bg-secondary/50'}`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0 text-muted-foreground" />
                  <span className="truncate flex-1">{opt.label}</span>
                  {isSelected && <Check className="w-3.5 h-3.5 shrink-0 text-emerald-400" />}
                </button>
              )
            })}
          </div>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  )
})

LocationPicker.displayName = 'LocationPicker'
