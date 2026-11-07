// Release 25 -- "only India, Australia, the UK and the UAE" asked of the EMPLOYER'S OWN list, for the big Workday boards.
//
// THE PROBLEM. The region rule (job-region-policy.js) keeps only the roles of the offered countries, but a Workday board is paged in full
// first: 20 roles per request, newest first, whatever their country, and only then are the roles of other countries thrown away. The 30
// biggest boards are paged this way every hour and they are mostly American (Visa 827 roles of which about 180 are ours, Verizon 1,263 of which about 75,
// T-Mobile 2,441 of which none, NVIDIA 2,000+ of which about 420): about 69% of everything listed is thrown away, and those requests are
// about 90% of the worker time of a pull. The pull then runs into its deadline, ~110 of 183 companies are not started in the hour, and the
// big boards that are cut short ("partial") can never close a role that has left.
//
// THE FIX. Ask Workday itself for the countries we offer. A careers site has a "Country" / "Location" filter; ticking a box sends the same
// list request with `appliedFacets: { <facet parameter>: [<value ids>] }` and the answer holds only those roles, newest first, with its own
// `total`. The first list answer (unfiltered, as always) carries `facets`: the groups the careers site's filter offers, with every value's
// own id and role count. This file reads that answer and decides WHICH values to tick. It is pure (no network, no clock, no environment):
// the adapter makes the requests, this decides, the service says whether it is switched on.
//
// WHICH VALUES. Every value's name is judged by the region rule itself (classifyLocation), so there is one list of places in the code base:
//   * a COUNTRY facet (a group whose parameter or name says "country") if the tenant has one: its values ARE countries ("India", "United
//     Kingdom"), so the choice is exact and short (2-6 ids on the 15 boards that have one). A group that lists nothing but other countries
//     means the board has no role of ours (T-Mobile: "United States" only), but only when its counts add up to the WHOLE board (a role that no
//     country counts could be ours): the adapter then stops after the first page and the board is reported as listed-and-skipped.
//   * otherwise the tenant's SITE facet (`locations`, `Location`, `primaryLocation`): "Bengaluru, India", "London, United Kingdom", ... --
//     every site the rule places in our countries, every site it cannot read, and "Remote"-type sites (the rule keeps roles with no place).
//   * never a state, region or hierarchy facet: their meaning differs from tenant to tenant (NVIDIA's `locationHierarchy1` holds countries,
//     Humana's holds "Work Style").
// Values the rule cannot read ("unknown") are INCLUDED, so a site named by an office code never hides a role we would have kept; the service
// still judges every role it stores, exactly as before. Only values the rule positively places elsewhere are left out.
//
// WHEN NOT TO. Anything doubtful means "no scope": the board is paged unfiltered, exactly as in Release 24 (never a board stored short):
//   rule_off        the region rule is off (JOB_REGIONS=ALL): nothing to ask for
//   no_facets       the first answer carries no facet groups
//   no_group        no usable country or site group (or none with a value the rule can place)
//   unreadable_values the chosen group holds entries this reader cannot use (no id, no name, children of their own): the ticked set could be incomplete
//   no_counts       a chosen value has no role count: the answer cannot be checked
//   too_many_ids    more than MAX_SCOPE_IDS values would be ticked (CVS Health: 972 of 4,994 sites); a request that size is not what a browser sends
//   no_gain         the filter would not save at least MIN_PAGES_SAVED requests, or would still list more than MAX_SCOPE_SHARE of the board
//   empty_unverified every country is foreign but the countries do not account for the whole board (< EMPTY_COVERAGE of its total)
// and, once the filtered first page has been asked, the checks of the ANSWER (the adapter makes the request, these judge it):
//   checkScopedTotal  scoped_total_zero, scope_not_applied (the filter was ignored), scoped_total_low
//   checkFirstPage    first_page_mismatch: a role of the unfiltered first page that the rule places in one of our countries is not on the filtered one
//   contradictsEmpty  empty_contradicted: the unfiltered first page of a board "with no role of ours" names a place the rule reads as ours
// the adapter adds scope_rejected / scope_request_failed / scope_deadline (Workday refused, did not answer, or the run's deadline came first) and scoped_page_empty.
import { classifyLocation } from './job-region-policy.js'
import { workdayListingId } from './listing-window.js'

export const MAX_SCOPE_IDS = 250 // facet values one request may carry (the largest ticked set among the filtered boards of the 33 tenants seen is 68, Hewlett Packard Enterprise; CVS Health's 972 is paged in full)
export const MIN_PAGES_SAVED = 3 // the filter must save at least this many list requests (it costs one: the filtered first page)
export const MAX_SCOPE_SHARE = 0.75 // ...and must leave out at least a quarter of the board
export const EMPTY_COVERAGE = 1 // "no role of ours" is only believed when the country counts add up to the whole board (a role no country counts could be ours)
export const SCOPE_TOTAL_SLACK = { min: 10, ratio: 0.05 } // the facet counts and the filtered total are read a few seconds apart
const DEFAULT_PAGE_SIZE = 20 // Workday's own ceiling for `limit`

const COUNTRY_GROUP = /countr/i // LocationCountry, Location_Country, Country, Country_and_Jurisdiction, "Country/Territory", ...
const SITE_GROUP = /^(locations?|primarylocation)$/i // `locations` ("Locations", "Sites", "City"), `Location`, `primaryLocation` -- a SITE per value
const MAX_PARAM_LENGTH = 80
const MAX_ID_LENGTH = 100

/** COMPANY_SOURCE_WORKDAY_SCOPE: on unless it says off / 0 / false / no. */
export function resolveWorkdayScopeSwitch(env = process.env) {
  const raw = String(env?.COMPANY_SOURCE_WORKDAY_SCOPE ?? '').trim().toLowerCase()
  return !['off', '0', 'false', 'no'].includes(raw)
}

const isValue = v => !!v && typeof v === 'object' && !Array.isArray(v.values) && typeof v.id === 'string' && v.id !== '' && v.id.length <= MAX_ID_LENGTH && typeof v.descriptor === 'string'
// a child group (some tenants wrap their groups in a container without a name, `locationMainGroup`, whose own `values` are groups): a `values` array and no id of its own
const isChildGroup = v => !!v && typeof v === 'object' && Array.isArray(v.values) && typeof v.id !== 'string'
const countOf = v => (v.count === null || v.count === undefined || v.count === '' ? null : (Number.isFinite(Number(v.count)) && Number(v.count) >= 0 ? Number(v.count) : null))

/**
 * Every facet group of a list answer, at any depth, flattened to { param, descriptor, depth, order, dropped, values: [{ id, descriptor, count }] }.
 * A group is an object with a `facetParameter` and a `values` array; its selectable values are the entries that carry an `id` and no
 * children of their own. An entry that is neither a selectable value nor a child group (no usable id or name, children of its own, not an
 * object at all) is never guessed at: it is left out of `values` and counted in `dropped`, so that the planner can tell a group it read in full
 * from one it only partly understood (a ticked set built from the part could miss roles).
 */
export function listFacetGroups(facets) {
  const groups = []
  let order = 0
  const walk = (nodes, depth) => {
    if (!Array.isArray(nodes) || depth > 8) return
    for (const node of nodes) {
      if (!node || typeof node !== 'object' || !Array.isArray(node.values)) continue
      if (typeof node.facetParameter === 'string' && node.facetParameter !== '' && node.facetParameter.length <= MAX_PARAM_LENGTH) {
        groups.push({
          param: node.facetParameter,
          descriptor: typeof node.descriptor === 'string' ? node.descriptor : '',
          depth,
          order: order++,
          dropped: node.values.filter(v => !isValue(v) && !isChildGroup(v)).length,
          values: node.values.filter(isValue).map(v => ({ id: v.id, descriptor: v.descriptor, count: countOf(v) })),
        })
      }
      walk(node.values, depth + 1)
    }
  }
  walk(facets, 0)
  return groups
}

const no = (reason, detail) => ({ scope: false, reason, ...(detail ? { detail } : {}) })

/** One group read through the region rule: which values to tick, and what they add up to. */
function readGroup(group, regionConfig) {
  const tally = { in: 0, unknown: 0, unplaced: 0, out: 0 }
  const ids = []
  const seen = new Set()
  let listed = 0
  let largest = 0
  let covered = 0 // the roles every value of the group counts (the whole group, whatever the verdict)
  let countless = false
  for (const v of group.values) {
    const verdict = classifyLocation(v.descriptor, regionConfig).verdict
    tally[verdict] = (tally[verdict] || 0) + 1
    if (v.count !== null) covered += v.count
    const tick = verdict === 'in' || verdict === 'unknown' || (verdict === 'unplaced' && regionConfig.keepUnplaced)
    if (!tick || seen.has(v.id)) continue
    seen.add(v.id)
    ids.push(v.id)
    if (v.count === null) { countless = true; continue }
    listed += v.count
    if (v.count > largest) largest = v.count
  }
  // a group is only worth reading when the rule could place at least one of its values (otherwise every name is "unknown" and nothing is known)
  const placed = tally.in + tally.out + tally.unplaced
  return { group, ids, tally, listed, largest, covered, countless, placed }
}

/**
 * Which facet values should a Workday list be asked for? `facets` is the `facets` of the first (unfiltered) list answer, `unscopedTotal` its
 * `total`, `regionConfig` the service's region rule (job-region-policy.js resolveRegionConfig). Returns
 *   { scope: true, mode: 'country' | 'locations', facet, ids, appliedFacets, listed, largest, group_values, verdicts }
 *       listed = the roles the ticked values count (an upper bound of the filtered total: a role in two ticked sites is counted twice),
 *       largest = the biggest single value (a lower bound: Workday ORs the values of one group)
 *   { scope: true, empty: true, mode: 'country', facet, covered, verdicts }   every country the board lists is foreign: nothing to ask for
 *   { scope: false, reason }                                                  ask nothing (see the list at the top)
 * Never throws for odd input; the caller still wraps it, because "scope" must never be able to fail a company.
 */
export function planRegionScope(facets, { regionConfig, unscopedTotal, pageSize = DEFAULT_PAGE_SIZE, maxIds = MAX_SCOPE_IDS } = {}) {
  if (!regionConfig || regionConfig.enabled !== true) return no('rule_off')
  const groups = listFacetGroups(facets).filter(g => g.values.length > 0)
  if (!groups.length) return no('no_facets')
  const total = Number(unscopedTotal)
  const shallowFirst = (a, b) => a.depth - b.depth || a.order - b.order

  // gain: the filtered list has to be clearly shorter, or the extra request (the filtered first page) and the change of behaviour are not worth it
  const gainOf = read => {
    if (!(total > 0)) return false
    const pagesNow = Math.ceil(total / pageSize)
    const pagesThen = Math.ceil(read.listed / pageSize)
    return read.listed <= total * MAX_SCOPE_SHARE && pagesNow - pagesThen - 1 >= MIN_PAGES_SAVED
  }

  // The first group the region rule can read decides, whatever comes of it: a country facet first (its value IS the country), else the site
  // facet. A group in which the rule can place nothing (every name "unknown") is skipped; a group that fails a check below is NOT replaced by
  // another one (a doubtful board is paged unfiltered, as in Release 24, never half-filtered by a second guess).
  const countryGroups = groups.filter(g => COUNTRY_GROUP.test(g.param) || COUNTRY_GROUP.test(g.descriptor)).sort(shallowFirst)
  const siteGroups = groups.filter(g => SITE_GROUP.test(g.param)).sort(shallowFirst)
  const candidates = [...countryGroups.map(g => ['country', g]), ...siteGroups.map(g => ['locations', g])]
  for (const [mode, g] of candidates) {
    const read = readGroup(g, regionConfig)
    if (!read.placed) continue
    if (g.dropped > 0) return no('unreadable_values', `${g.dropped} entries`) // a part of the group was not understood: neither a ticked set nor "no role of ours" can be trusted
    const base = { mode, facet: g.param, group_values: g.values.length, verdicts: read.tally }
    if (!read.ids.length) {
      // every value is positively foreign: no role of ours -- believed only when the values account for the WHOLE board (a role that no value
      // counts, one with no country, could be ours). On a board over Workday's 2,000-role ceiling `total` is the ceiling, not the board: the
      // counts of the values are then the only measure there is, and a role no value counts cannot be seen (documented limit).
      if (total > 0 && read.covered >= total * EMPTY_COVERAGE) return { scope: true, empty: true, ...base, covered: read.covered }
      return no('empty_unverified')
    }
    if (read.countless) return no('no_counts')
    if (read.ids.length > maxIds) return no('too_many_ids', `${read.ids.length} values`)
    if (!gainOf(read)) return no('no_gain')
    return { scope: true, empty: false, ...base, ids: read.ids, appliedFacets: { [g.param]: read.ids }, listed: read.listed, largest: read.largest }
  }
  return no('no_group')
}

/**
 * Is the filtered answer believable? `scopedTotal` is the `total` of the filtered first page. -> { ok: true } | { ok: false, reason }.
 * Workday ORs the values of one group, so the filtered total is at least the biggest ticked value and at most the sum of them (the facet
 * counts are read a few seconds earlier: a little slack). Zero, or no total at all, cannot be checked; a total above what the ticked values
 * count means the filter was ignored (the whole board came back); a total below the biggest value means it was not the filter we asked for.
 */
export function checkScopedTotal({ plan, scopedTotal }) {
  if (!plan || plan.scope !== true || plan.empty) return { ok: false, reason: 'no_plan' }
  const t = Number(scopedTotal)
  if (!(t > 0)) return { ok: false, reason: 'scoped_total_zero' }
  const slack = Math.max(SCOPE_TOTAL_SLACK.min, Math.ceil(plan.listed * SCOPE_TOTAL_SLACK.ratio))
  if (t > plan.listed + slack) return { ok: false, reason: 'scope_not_applied' }
  if (t < plan.largest - slack) return { ok: false, reason: 'scoped_total_low' }
  return { ok: true }
}

/**
 * The entries of a list page whose place the region rule reads as one of our countries (verdict 'in'), as their ids (null for an entry that has
 * no id at all: it is still a role of ours, it just cannot be looked for). A role of "N Locations", one with no place, and one whose place the
 * rule cannot read are never among them: only an entry that plainly names a place of ours counts.
 */
function entriesInRegion(items, regionConfig) {
  if (!Array.isArray(items) || !regionConfig || regionConfig.enabled !== true) return []
  const ids = []
  for (const item of items) {
    const text = item && typeof item === 'object' ? item.locationsText : null
    if (typeof text !== 'string' || text.trim() === '') continue
    if (classifyLocation(text, regionConfig).verdict === 'in') ids.push(workdayListingId(item))
  }
  return ids
}

/**
 * Does the unfiltered first page of a board "with no role of ours" (planRegionScope -> empty) hold a role the rule reads as ours? Then the
 * country counts and the list disagree, and the board is read in full instead of being skipped. `items` is that page's `jobPostings`.
 */
export function contradictsEmpty(args) {
  const { items, regionConfig } = args || {}
  return entriesInRegion(items, regionConfig).length > 0
}

/**
 * Does the filtered first page agree with the unfiltered one? Both lists are newest first and the filtered one is a part of the other, so a
 * role of the unfiltered first page that the rule reads as ours has the same place or an earlier one in the filtered list: every such role
 * must be on the filtered first page. One that is not means the filter did not give us what was ticked (a part of the ticked values ignored,
 * a different meaning of a value), or that the rule and the employer disagree about where the role is: either way the board is read in full.
 * A role of ours that has no id at all cannot be looked for, so it counts as missing. Roles of "N Locations", with no place or with a place the
 * rule cannot read are not looked for (the rule cannot say where they are), and neither are roles the rule places elsewhere.
 * -> { ok: true, checked } | { ok: false, reason: 'first_page_mismatch', checked, missing }; `checked` = the roles of ours on the unfiltered page.
 */
export function checkFirstPage(args) {
  const { unscopedItems, scopedItems, regionConfig } = args || {}
  const wanted = entriesInRegion(unscopedItems, regionConfig)
  if (!wanted.length) return { ok: true, checked: 0 }
  const present = new Set((Array.isArray(scopedItems) ? scopedItems : []).map(item => workdayListingId(item)).filter(id => id !== null))
  const missing = wanted.filter(id => id === null || !present.has(id)).length
  return missing === 0 ? { ok: true, checked: wanted.length } : { ok: false, reason: 'first_page_mismatch', checked: wanted.length, missing }
}
