#!/usr/bin/env node
// Release 25 -- the Workday country filter, the PURE part (services/jobs/sources/workday-region-scope.js): given the facets of the first list
// answer, which values does the adapter tick, and is the filtered answer believable? The adapter and the service sides are in
// tests/jobs/company-source-workday-scope.mjs.
//
//   A. the switch (COMPANY_SOURCE_WORKDAY_SCOPE)
//   B. listFacetGroups: groups at any depth, leaf values only, odd input ignored
//   C. planRegionScope on small hand-made trees: country group first, site group second, never a state / hierarchy group, which values are
//      ticked (in, unknown, unplaced when the rule keeps them; never a foreign one), every "no scope" reason, the empty answer
//   D. checkScopedTotal: zero, ignored filter, too low, slack
//   E. 32 real facet trees (tests/_support/workday-facets-real.json, one request per careers site, 4-7 Nov 2026): the decision for every tenant,
//      invariants over all of them, a different region rule, the 972-values board built by hand
//   F. nothing ever throws
//   G. the checks of the answer's first page: contradictsEmpty (a "no role of ours" board whose list names a place of ours) and checkFirstPage
//      (every role of ours on the unfiltered first page must be on the filtered one), on hand-made pages and on the 32 real first pages
//
// Fully offline. Run with: node tests/jobs/workday-region-scope.mjs
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const { listFacetGroups, planRegionScope, checkScopedTotal, contradictsEmpty, checkFirstPage, resolveWorkdayScopeSwitch, MAX_SCOPE_IDS, MIN_PAGES_SAVED, MAX_SCOPE_SHARE, EMPTY_COVERAGE, SCOPE_TOTAL_SLACK } =
  await import('../../services/jobs/sources/workday-region-scope.js')
const { resolveRegionConfig, classifyLocation } = await import('../../services/jobs/sources/job-region-policy.js')

let failures = 0
let passed = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) }
  else { passed++; console.log(`ok — ${label}`) }
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

const REGION = resolveRegionConfig({ JOB_REGIONS: 'IN,AU,GB,AE' }) // the production rule
const REGION_STRICT = resolveRegionConfig({ JOB_REGIONS: 'IN,AU,GB,AE', JOB_REGIONS_KEEP_UNPLACED: 'off' })
const REGION_IN = resolveRegionConfig({ JOB_REGIONS: 'IN' })
const REGION_OFF = resolveRegionConfig({ JOB_REGIONS: 'ALL' })

// ---- small builders for facet trees (the real shapes) ----
let n = 0
const leaf = (descriptor, count, id = `v${++n}`) => ({ descriptor, id, count })
const grp = (facetParameter, descriptor, values) => ({ facetParameter, descriptor, values })
const wrap = (...groups) => ({ facetParameter: 'locationMainGroup', values: groups })
const countries = (pairs, param = 'locationCountry') => grp(param, 'Country', pairs.map(([d, c]) => leaf(d, c)))
const sites = (pairs, param = 'locations') => grp(param, 'Locations', pairs.map(([d, c]) => leaf(d, c)))
const idsOf = g => g.values.map(v => v.id)
const plan = (facets, total, region = REGION, o = {}) => planRegionScope(facets, { regionConfig: region, unscopedTotal: total, ...o })

try {
  // ================================================================ A. the switch
  console.log('\n--- A. the switch ---')
  assert(resolveWorkdayScopeSwitch({}) === true && resolveWorkdayScopeSwitch({ COMPANY_SOURCE_WORKDAY_SCOPE: '' }) === true && resolveWorkdayScopeSwitch(undefined) === true, 'on when the variable is unset or empty')
  assert(['off', 'OFF', ' Off ', '0', 'false', 'FALSE', 'no', 'No'].every(v => resolveWorkdayScopeSwitch({ COMPANY_SOURCE_WORKDAY_SCOPE: v }) === false), 'off / 0 / false / no (any case, with spaces) switch it off')
  assert(['on', '1', 'true', 'yes', 'whatever'].every(v => resolveWorkdayScopeSwitch({ COMPANY_SOURCE_WORKDAY_SCOPE: v }) === true), 'anything else leaves it on')

  // ================================================================ B. listFacetGroups
  console.log('\n--- B. listFacetGroups ---')
  {
    const tree = [
      grp('jobFamilyGroup', 'Job Category', [leaf('Engineering', 5)]),
      wrap(countries([['India', 3], ['Germany', 2]]), sites([['Pune, India', 3], ['Berlin', 2]])),
      grp('empty', 'Nothing', []),
    ]
    const groups = listFacetGroups(tree)
    assert(groups.map(g => g.param).join() === 'jobFamilyGroup,locationMainGroup,locationCountry,locations,empty', 'groups are found at any depth, in document order (the container of the nested shape is a group without leaf values)')
    assert(groups.find(g => g.param === 'locationCountry').depth === 1 && groups[0].depth === 0, 'the depth is recorded (a nested group is deeper than a top-level one)')
    assert(groups.find(g => g.param === 'locationMainGroup').values.length === 0, 'a container holds groups, not values: it has no selectable value of its own')
    assert(same(groups.find(g => g.param === 'locations').values.map(v => [v.descriptor, v.count]), [['Pune, India', 3], ['Berlin', 2]]), 'values carry descriptor and count')
    const odd = listFacetGroups([
      null, 7, 'x', [], {}, { values: 'no' }, { facetParameter: 5, values: [] },
      { facetParameter: 'a', values: [{ descriptor: 'no id', count: 1 }, { id: '', descriptor: 'empty id' }, { id: 5, descriptor: 'number id' }, { id: 'x'.repeat(101), descriptor: 'too long' }, { id: 'ok', descriptor: 'fine', count: '12' }, { id: 'ok2', descriptor: 'bad count', count: 'many' }, { id: 'ok3', descriptor: 'negative', count: -4 }, { id: 'ok4', descriptor: 'none' }, { id: 'okE', descriptor: 'empty count', count: '' }, { id: 'okI', descriptor: 'infinite', count: Infinity }, { id: 'nameless', count: 3 }, { id: 'parent', descriptor: 'has children of its own', count: 9, values: [{ id: 'child', descriptor: 'Child', count: 4 }] }] },
      { facetParameter: 'x'.repeat(81), values: [{ id: 'z', descriptor: 'long parameter' }] },
      { facetParameter: 'b', values: 'not a list' }, { facetParameter: 'c' }, { facetParameter: '', values: [{ id: 'q', descriptor: 'empty parameter' }] },
      { facetParameter: 'd', descriptor: 5, values: [{ id: 'dd', descriptor: 'a group whose name is a number', count: 1 }] },
    ])
    assert(odd.map(g => g.param).join() === 'a,d', 'entries that are not groups, groups with a missing / empty / non-string / over-long parameter, and groups whose values are no list are ignored (and nothing throws)')
    assert(odd[0].descriptor === '' && odd[1].descriptor === '', 'a group name that is missing or not text reads as an empty name')
    assert(same(odd[0].values.map(v => v.id), ['ok', 'ok2', 'ok3', 'ok4', 'okE', 'okI']), 'a value needs a non-empty string id of at most 100 characters and a string descriptor, and no children of its own')
    assert(same(odd[0].values.map(v => v.count), [12, null, null, null, null, null]), 'a count is a non-negative finite number or null (a numeric string is read; "many", "", a negative number, an infinite one and no count are null)')
    assert(odd[0].values.every(v => v.count === null || Number.isFinite(v.count)) && odd[0].values.find(v => v.id === 'okI').count === null, 'an infinite count is null, never Infinity (JSON would hide the difference, so it is checked by value)')
    // what a group did NOT show us is counted, not guessed at: an entry without a usable id or name, one with children of its own, one that is no object at all
    assert(odd[0].dropped === 6 && odd[1].dropped === 0, 'B: entries a group could not use are counted in `dropped` (no id, empty id, a number as id, an over-long id, no name, an entry with children of its own: 6); a clean group has none')
    const mixed = listFacetGroups([{ facetParameter: 'e', values: [null, 7, 'x', [], leaf('Pune, India', 3), { facetParameter: 'inner', values: [leaf('Goa', 1)] }, { values: [leaf('Anon', 1)] }] }])
    assert(mixed.find(g => g.param === 'e').dropped === 4 && mixed.find(g => g.param === 'e').values.length === 1 && mixed.find(g => g.param === 'inner').dropped === 0, 'B: things that are no object (null, a number, a text, a list) are dropped; child groups -- with or without a name of their own -- are not: they are groups of their own')
    assert(same(listFacetGroups(tree).map(g => g.dropped), [0, 0, 0, 0, 0]), 'B: and a well-formed tree (containers, empty groups) drops nothing')
    assert(same(listFacetGroups(undefined), []) && same(listFacetGroups(null), []) && same(listFacetGroups({}), []) && same(listFacetGroups('facets'), []), 'no facets, or something that is not a list: no groups')
    let deep = [{ facetParameter: 'leaf', values: [leaf('x', 1)] }]
    for (let i = 0; i < 12; i++) deep = [{ facetParameter: `w${i}`, values: deep }]
    assert(listFacetGroups(deep).every(g => g.depth <= 8), 'nesting is followed only a few levels deep (a hostile answer cannot recurse for ever)')
  }

  // ================================================================ C. planRegionScope
  console.log('\n--- C. planRegionScope ---')
  {
    // C1. the country group decides; its in-region values are ticked, the foreign ones are not
    const cg = countries([['United States of America', 600], ['India', 180], ['Germany', 40], ['United Kingdom', 60], ['Australia', 10], ['Japan', 30]])
    const sg = sites([['Austin, TX', 500], ['Bengaluru, India', 180], ['London, United Kingdom', 60]])
    const p = plan([wrap(cg, sg)], 920)
    assert(p.scope === true && p.empty === false && p.mode === 'country' && p.facet === 'locationCountry', 'a country group is used before the site group')
    assert(same(p.ids, [cg.values[1].id, cg.values[3].id, cg.values[4].id]), 'ticked: India, United Kingdom, Australia -- in the order of the facet; not the United States, Germany or Japan')
    assert(same(p.appliedFacets, { locationCountry: p.ids }) && p.listed === 250 && p.largest === 180, 'appliedFacets is { <facet parameter>: ids }; listed is the sum of the ticked counts (250), largest the biggest one (180)')
    assert(p.verdicts.in === 3 && p.verdicts.out === 3 && p.group_values === 6, 'the verdicts of the group are reported (3 in, 3 out of 6)')

    // C2. a top-level country group (Amgen's shape) and one with a descriptor-only "country" are found too
    const top = plan([countries([['India', 100], ['France', 800]], 'LocationCountry'), wrap(sites([['Hyderabad', 100]]))], 900)
    assert(top.scope && top.mode === 'country' && top.facet === 'LocationCountry', 'a top-level country group works (Amgen)')
    const named = plan([grp('countryTerritory', 'Anything', [leaf('India', 50), leaf('Spain', 900)])], 950)
    assert(named.scope && named.mode === 'country', 'a parameter that says "country" is enough (Country_and_Jurisdiction, Location_Country, ...)')
    const byName = plan([grp('region1', 'Country/Territory', [leaf('India', 50), leaf('Spain', 900)])], 950)
    assert(byName.scope && byName.mode === 'country' && byName.facet === 'region1', 'so is a descriptor that says "country"')
    const plural = plan([grp('locationCountries', 'Countries', [leaf('India', 50), leaf('Spain', 900)])], 950)
    assert(plural.scope && plural.mode === 'country' && plural.facet === 'locationCountries', 'the plural counts too ("Countries")')

    // C3. no country group: the site group, `locations` / `Location` / `primaryLocation`; "unknown" sites are ticked, foreign ones are not
    const site = plan([wrap(sites([['Austin, TX', 700], ['Pune - Hinjewadi, India', 90], ['London, United Kingdom', 40], ['Building 7', 20], ['Denver, CO', 150]]))], 1000)
    assert(site.scope && site.mode === 'locations' && site.facet === 'locations' && site.ids.length === 3 && site.listed === 150, 'no country group: the site group; the named in-region sites and the one it cannot read are ticked (Building 7), the foreign ones are not')
    for (const param of ['Location', 'location', 'primaryLocation']) {
      const r = plan([grp(param, 'Office', [leaf('Pune, India', 100), leaf('Austin, TX', 900)])], 1000)
      assert(r.scope && r.mode === 'locations' && r.facet === param, `a site group may be called ${param}`)
    }

    // C4. never a state / region / hierarchy group
    for (const param of ['locationRegionStateProvince', 'Location_Region_State_Province', 'locationHierarchy1', 'locationHierarchy2', 'jobFamilyGroup', 'timeType', 'locationsMain']) {
      const r = plan([grp(param, 'State', [leaf('Karnātaka', 100), leaf('Texas', 900)])], 1000)
      assert(r.scope === false && r.reason === 'no_group', `${param} is never used`)
    }

    // C5. a group in which the rule can place nothing is skipped; the next one decides
    const cryptic = grp('locationCountry', 'Country', [leaf('XX1', 10), leaf('YY2', 20)])
    const skip = plan([cryptic, sites([['Pune, India', 100], ['Austin, TX', 900]])], 1000)
    assert(skip.scope && skip.mode === 'locations', 'a country group whose names the rule cannot read at all is skipped, the site group decides')
    assert(plan([cryptic], 1000).reason === 'no_group', '...and with nothing else: no_group')

    // C5b. a group of nothing but "Remote"-type and unreadable sites still counts as a group the rule can read (a Remote site is a place the rule knows)
    const remoteOnly = plan([sites([['Remote', 300], ['Building 7', 200], ['Annex', 100]])], 5000)
    assert(remoteOnly.scope === true && remoteOnly.mode === 'locations' && remoteOnly.ids.length === 3 && remoteOnly.listed === 600, 'C5b: a site group of Remote / unreadable names only is read: all three ticked')
    const remoteStrict = plan([sites([['Remote', 300], ['Building 7', 200], ['Annex', 100]])], 5000, REGION_STRICT)
    assert(remoteStrict.scope === true && remoteStrict.ids.length === 2 && remoteStrict.listed === 300, 'C5b: ...and with roles of no place not kept, Remote is left out but the two unreadable names are still asked for')

    // C5c. which country group: the shallowest, then the first in the answer
    const deepFirst = [wrap(countries([['India', 100], ['Spain', 900]], 'nestedCountry')), countries([['India', 100], ['Spain', 900]], 'topCountry')]
    assert(plan(deepFirst, 1000).facet === 'topCountry', 'C5c: a top-level country group wins over a nested one that comes first in the answer')
    const twoTop = [countries([['India', 100], ['Spain', 900]], 'firstCountry'), countries([['India', 100], ['Spain', 900]], 'secondCountry')]
    assert(plan(twoTop, 1000).facet === 'firstCountry', 'C5c: at the same depth the first group in the answer wins')
    const siteSet = [['Pune, India', 100], ['Austin, TX', 900]]
    assert(plan([wrap(sites(siteSet, 'locations')), sites(siteSet, 'Location')], 1000).facet === 'Location', 'C5c: the same for site groups: the top-level one wins over a nested one that comes first in the answer')
    assert(plan([sites(siteSet, 'Location'), sites(siteSet, 'primaryLocation')], 1000).facet === 'Location', 'C5c: ...and at the same depth the first one wins')

    // C6. the first readable group decides, even when it fails a check: no second guess with another group
    const smallCountry = countries([['India', 45], ['Spain', 55]])
    const bigSites = sites([['Pune, India', 45], ['Madrid', 55], ['X', 900]])
    const decided = plan([smallCountry, wrap(bigSites)], 100)
    assert(decided.scope === false && decided.reason === 'no_gain', 'the country group fails the gain check: the board is paged in full, the site group is not tried instead')

    // C7. which values: unplaced sites follow the rule's keepUnplaced; foreign never
    const mixed = [sites([['Remote', 40], ['Pune, India', 60], ['Austin, TX', 900], ['Building 7', 10]])]
    assert(plan(mixed, 1010).ids.length === 3, 'Remote (unplaced), Pune and the unreadable site are ticked when the rule keeps roles with no place')
    assert(plan(mixed, 1010, REGION_STRICT).ids.length === 2, 'Remote is not ticked when JOB_REGIONS_KEEP_UNPLACED is off')
    const inOnly = plan([countries([['India', 100], ['United Kingdom', 80], ['Spain', 800]])], 980, REGION_IN)
    assert(inOnly.scope && inOnly.ids.length === 1 && inOnly.listed === 100, 'a different rule (India only) ticks only India')
    assert(plan([countries([['India', 100], ['Spain', 800]])], 900, REGION_OFF).reason === 'rule_off', 'the rule is off (JOB_REGIONS=ALL): rule_off')

    // C8. duplicates
    const dup = sites([['Pune, India', 60], ['Pune, India', 30], ['Austin, TX', 900]])
    dup.values[1].id = dup.values[0].id
    assert(same(plan([dup], 990).ids, [dup.values[0].id]), 'a value id that appears twice is ticked once')
    const twin = sites([['Bengaluru, India', 60], ['Bengaluru, India', 30], ['Austin, TX', 900]]) // two different ids with the same name (HPE has these)
    assert(plan([twin], 990).ids.length === 2, 'two different ids with the same name are both ticked')

    // C9. the "no scope" reasons
    assert(plan(undefined, 1000).reason === 'no_facets' && plan([], 1000).reason === 'no_facets' && plan([grp('locations', 'L', [])], 1000).reason === 'no_facets' && plan('x', 1000).reason === 'no_facets', 'no facets at all, or only empty groups: no_facets')
    assert(plan([sites([['Pune, India', 50]])], 0).scope === false && plan([sites([['Pune, India', 50], ['Austin, TX', 950]])], undefined).scope === false && plan([sites([['Pune, India', 50], ['Austin, TX', 950]])], NaN).scope === false, 'no usable total: no gain can be shown, no scope')
    const noCount = sites([['Pune, India', 50], ['Austin, TX', 950]])
    delete noCount.values[0].count
    assert(plan([noCount], 1000).reason === 'no_counts', 'a ticked value without a count cannot be checked: no_counts')
    const notTicked = sites([['Pune, India', 50], ['Austin, TX', 950]])
    delete notTicked.values[1].count
    assert(plan([notTicked], 1000).scope === true, '...but a foreign value without a count does not matter')

    // too many ids
    const many = sites(Array.from({ length: MAX_SCOPE_IDS + 1 }, (_, i) => [`Office ${i}`, 1]).concat([['Austin, TX', 5000]]))
    const tm = plan([many], 6000)
    assert(tm.scope === false && tm.reason === 'too_many_ids' && /251/.test(tm.detail), `more than ${MAX_SCOPE_IDS} ticked values: too_many_ids (the detail says how many)`)
    const exactly = sites(Array.from({ length: MAX_SCOPE_IDS }, (_, i) => [`Office ${i}`, 1]).concat([['Austin, TX', 5000]]))
    assert(plan([exactly], 6000).scope === true, `exactly ${MAX_SCOPE_IDS} is fine`)
    assert(plan([sites([['Pune, India', 50], ['Goa, India', 40], ['Austin, TX', 900]])], 990, REGION, { maxIds: 1 }).reason === 'too_many_ids', 'the limit is a parameter')

    // gain
    const share = (inCount, total) => plan([sites([['Pune, India', inCount], ['Austin, TX', total - inCount]])], total)
    assert(share(750, 1000).scope === true, `a filter that still lists ${MAX_SCOPE_SHARE * 100}% of the board is worth it (it saves pages)`)
    assert(share(751, 1000).reason === 'no_gain', `...more than ${MAX_SCOPE_SHARE * 100}%: no_gain`)
    assert(share(100, 400).scope === true, 'a 400-role board with 100 of ours: 20 pages become 5 + 1, saved 14')
    // pages saved: 10 pages -> 5 + 1 = saved 4 (ok); 9 pages -> 5 + 1 = saved 3 (ok); 8 pages -> 5 + 1 = saved 2 (not)
    assert(share(100, 200).scope === true, `10 pages become 5 + 1: saved ${10 - 5 - 1} >= ${MIN_PAGES_SAVED}`)
    assert(share(100, 180).scope === true, `9 pages become 5 + 1: saved exactly ${MIN_PAGES_SAVED}`)
    assert(share(100, 160).reason === 'no_gain', '8 pages become 5 + 1: saved 2, not worth an extra request')
    assert(share(1, 40).reason === 'no_gain', 'a 40-role board is never filtered')
    // the page rule is the binding one on small boards (the share rule would allow 150 of 200): 6 pages + 1 request saves exactly 3, 7 pages + 1 saves 2
    assert(share(120, 200).scope === true && share(121, 200).reason === 'no_gain' && share(139, 200).reason === 'no_gain', 'the pages of the filtered list are rounded up: 120 of 200 roles is 6 pages (saved 3, ok), 121 is 7 pages (saved 2, not)')
    assert(plan([sites([['Pune, India', 130], ['Austin, TX', 70]])], 200).reason === 'no_gain' && plan([sites([['Pune, India', 130], ['Austin, TX', 70]])], 200, REGION, { pageSize: 10 }).scope === true, 'the page size is a parameter (130 of 200 roles: 7 of 10 pages is no gain, 13 of 20 pages is)')

    // C10. empty: every country the board lists is foreign
    const us = grp('locationCountry', 'Country', [leaf('United States of America', 2441)])
    const e = plan([wrap(us, sites([['Kent, Washington', 1], ['Seattle, WA', 2440]]))], 2000)
    assert(e.scope === true && e.empty === true && e.mode === 'country' && e.facet === 'locationCountry' && e.covered === 2441 && !('ids' in e), 'a country facet that lists only foreign countries and accounts for the board: empty (T-Mobile) -- even though a site name is misread as British')
    assert(EMPTY_COVERAGE === 1, '"no role of ours" needs the countries to account for the WHOLE board (a role that no country counts could be ours)')
    assert(plan([grp('locationCountry', 'Country', [leaf('United States of America', 1000)])], 2000).reason === 'empty_unverified', '...so 1000 of 2000 is empty_unverified')
    assert(plan([grp('locationCountry', 'Country', [leaf('United States of America', 2000)])], 2000).empty === true, '...2000 of 2000 is enough')
    assert(plan([grp('locationCountry', 'Country', [leaf('United States of America', 1999)])], 2000).reason === 'empty_unverified', '...1999 of 2000 is not: one role no country counts is enough to doubt it')
    assert(plan([grp('locationCountry', 'Country', [leaf('United States of America', 1800)])], 2000).reason === 'empty_unverified', '...and 90% (1800 of 2000), which Release 25 first accepted, is not either')
    assert(plan([grp('locationCountry', 'Country', [leaf('United States of America', 1500), leaf('Canada', 500)])], 2000).empty === true, '...two foreign countries that add up to the board are empty too')
    assert(plan([grp('locationCountry', 'Country', [leaf('United States of America', 1500), leaf('Canada', 499)])], 2000).reason === 'empty_unverified', '...1999 of 2000 over two countries is not')
    const eSites = plan([sites([['Austin, TX', 900], ['Denver, CO', 100]])], 1000)
    assert(eSites.scope && eSites.empty && eSites.mode === 'locations', 'a site facet whose every site is positively foreign says the same')
    assert(plan([sites([['Austin, TX', 900], ['Building 7', 100]])], 1000).empty === false, '...an unreadable site stops it being empty: it is ticked instead (or paged in full)')
    assert(plan([us], 0).scope === false, 'no total, no empty')

    // C11. a group that was only partly understood is not trusted: neither a ticked set nor "no role of ours" is built from a part
    const withGap = (entry, values = [leaf('India', 100), leaf('Spain', 900)]) => grp('locationCountry', 'Country', [...values, entry])
    const unreadableCases = [
      ['an entry without an id', { descriptor: 'Germany', count: 5 }],
      ['an entry without a name', { id: 'g1', count: 5 }],
      ['an entry with children of its own', { id: 'g2', descriptor: 'Germany', count: 5, values: [leaf('Berlin', 5)] }],
      ['something that is no object', 'Germany'],
    ]
    for (const [label, entry] of unreadableCases) {
      const r = plan([withGap(entry)], 1000)
      assert(r.scope === false && r.reason === 'unreadable_values' && r.detail === '1 entries', `C11: ${label} in the chosen group: unreadable_values (the ticked set could be incomplete)`)
    }
    assert(plan([grp('locationCountry', 'Country', [leaf('India', 100), leaf('Spain', 900), { descriptor: 'a' }, null])], 1000).detail === '2 entries', 'C11: the detail counts them')
    assert(plan([withGap({ descriptor: 'x' }, [leaf('United States of America', 2000)])], 2000).reason === 'unreadable_values', 'C11: a board that looks empty is not believed either (the unreadable entry could hold a role of ours)')
    assert(plan([withGap({ descriptor: 'x' }, [leaf('United States of America', 2000)])], 2000).empty !== true, 'C11: ...it is not "empty"')
    const siteBackup = sites([['Pune, India', 100], ['Austin, TX', 900]])
    assert(plan([grp('locationCountry', 'Country', [leaf('XX1', 10), { descriptor: 'broken' }]), siteBackup], 1000).mode === 'locations', 'C11: a group in which the rule can place nothing is skipped before its gaps matter: the site group decides')
    const siteGap = grp('locations', 'Locations', [leaf('Pune, India', 100), leaf('Austin, TX', 900), { descriptor: 'broken' }])
    assert(plan([countries([['India', 100], ['Spain', 900]]), siteGap], 1000).mode === 'country', 'C11: a gap in a group that is not the chosen one does not matter')
    assert(plan([siteGap, countries([['India', 100], ['Spain', 900]])], 1000).mode === 'country', 'C11: (the country group decides wherever it stands in the answer)')
    assert(plan([siteGap], 1000).reason === 'unreadable_values', 'C11: ...but a gap in the chosen group does matter: with no country group the site group is the chosen one')
    assert(plan([wrap(countries([['India', 100], ['Spain', 900]]), sites([['Pune, India', 100], ['Austin, TX', 900]]))], 1000).scope === true, 'C11: a container of groups (locationMainGroup) is no gap')
  }

  // ================================================================ D. checkScopedTotal
  console.log('\n--- D. checkScopedTotal ---')
  {
    const p = { scope: true, empty: false, listed: 400, largest: 300 }
    const slack = Math.max(SCOPE_TOTAL_SLACK.min, Math.ceil(400 * SCOPE_TOTAL_SLACK.ratio)) // 20
    assert(checkScopedTotal({ plan: p, scopedTotal: 350 }).ok === true, 'a total between the biggest value and the sum is believable')
    assert(checkScopedTotal({ plan: p, scopedTotal: 400 + slack }).ok === true && checkScopedTotal({ plan: p, scopedTotal: 300 - slack }).ok === true, `both edges are inside (slack ${slack}: the facet counts are read a few seconds earlier)`)
    assert(checkScopedTotal({ plan: p, scopedTotal: 400 + slack + 1 }).reason === 'scope_not_applied', 'one above: the filter was ignored (the board came back)')
    assert(checkScopedTotal({ plan: p, scopedTotal: 300 - slack - 1 }).reason === 'scoped_total_low', 'one below the biggest value: scoped_total_low')
    assert(['scoped_total_zero'].every(r => [0, -3, NaN, undefined, null, 'x', ''].every(t => checkScopedTotal({ plan: p, scopedTotal: t }).reason === r)), 'zero, negative, missing or unreadable totals cannot be checked: scoped_total_zero')
    assert(checkScopedTotal({ plan: p, scopedTotal: '350' }).ok === true, 'a numeric string is read')
    const small = { scope: true, empty: false, listed: 30, largest: 25 }
    assert(checkScopedTotal({ plan: small, scopedTotal: 40 }).ok === true && checkScopedTotal({ plan: small, scopedTotal: 41 }).reason === 'scope_not_applied' && checkScopedTotal({ plan: small, scopedTotal: 15 }).ok === true && checkScopedTotal({ plan: small, scopedTotal: 14 }).reason === 'scoped_total_low', `small boards use the minimum slack (${SCOPE_TOTAL_SLACK.min})`)
    const big = { scope: true, empty: false, listed: 1000, largest: 600 } // 5% of 1,000 = 50
    assert(checkScopedTotal({ plan: big, scopedTotal: 1050 }).ok === true && checkScopedTotal({ plan: big, scopedTotal: 1051 }).reason === 'scope_not_applied' && checkScopedTotal({ plan: big, scopedTotal: 550 }).ok === true && checkScopedTotal({ plan: big, scopedTotal: 549 }).reason === 'scoped_total_low', 'a big board (1,000 roles asked for) has 5% slack (50) -- the 10 of a small board would be too tight')
    const odder = { scope: true, empty: false, listed: 1001, largest: 601 } // 5% of 1,001 = 50.05, rounded up to 51
    assert(checkScopedTotal({ plan: odder, scopedTotal: 1052 }).ok === true && checkScopedTotal({ plan: odder, scopedTotal: 1053 }).reason === 'scope_not_applied' && checkScopedTotal({ plan: odder, scopedTotal: 550 }).ok === true && checkScopedTotal({ plan: odder, scopedTotal: 549 }).reason === 'scoped_total_low', 'the proportional slack is rounded up (50.05 -> 51)')
    assert(checkScopedTotal({ plan: { scope: true, empty: true }, scopedTotal: 5 }).reason === 'no_plan' && checkScopedTotal({ plan: { scope: false, reason: 'x' }, scopedTotal: 5 }).reason === 'no_plan' && checkScopedTotal({ scopedTotal: 5 }).reason === 'no_plan', 'no plan, no check')
  }

  // ================================================================ E. real facet trees
  console.log('\n--- E. 32 real Workday facet trees ---')
  {
    const fx = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../_support/workday-facets-real.json'), 'utf8')).tenants
    // what the plan is for every tenant (printed from the planner's own output on 7 Nov 2026, so a regression pin and not an independent reference): mode / facet / ticked / listed, or the reason it is not used
    const EXPECT = {
      adobe: ['country', 'locationCountry', 3, 51], amgen: ['country', 'LocationCountry', 4, 772], barclays: 'no_gain', cadence: ['country', 'Location_Country', 3, 199],
      cisco: ['locations', 'locations', 41, 509], citi: ['country', 'Country_and_Jurisdiction', 6, 1166], crowe: ['locations', 'locations', 2, 85],
      db: ['country', 'Country', 4, 334], ebay: ['country', 'Location_Country', 3, 98], fiserv: ['locations', 'locations', 12, 46],
      generalmotors: ['country', 'Location_Country', 2, 3], genpact: 'no_gain', hpe: ['locations', 'locations', 68, 525], humana: ['locations', 'locations', 50, 57],
      ingrammicro: ['country', 'locationCountry', 4, 77], jj: ['locations', 'locations', 63, 246], kyndryl: ['country', 'locationCountry', 4, 345], lbg: 'no_gain',
      lseg: ['country', 'locationCountry', 3, 364], mastercard: ['locations', 'locations', 20, 281], mufgub: ['country', 'Country', 4, 270], nike: ['locations', 'locations', 45, 148],
      nvidia: ['locations', 'locations', 16, 418], nxp: ['country', 'Location_Country', 2, 231], postman: 'no_gain', qualys: 'no_gain', svb: 'no_gain',
      synechron: ['country', 'locationCountry', 2, 69], tmobile: 'empty', usbank: ['country', 'locationCountry', 2, 41], verizon: ['locations', 'locations', 15, 74],
      visa: ['country', 'locationCountry', 6, 182],
    }
    assert(same(Object.keys(fx).sort(), Object.keys(EXPECT).sort()), 'the fixture holds the 32 tenants the table is about')
    let wrong = 0
    const plans = {}
    for (const [k, t] of Object.entries(fx)) {
      const p = plan(t.facets, t.total)
      plans[k] = p
      const want = EXPECT[k]
      const ok = want === 'empty' ? p.scope && p.empty
        : typeof want === 'string' ? p.scope === false && p.reason === want
          : p.scope && !p.empty && p.mode === want[0] && p.facet === want[1] && p.ids.length === want[2] && p.listed === want[3]
      if (!ok) { wrong++; console.error(`  ${k}: got ${JSON.stringify({ ...p, ids: p.ids?.length })}, wanted ${JSON.stringify(want)}`) }
    }
    assert(wrong === 0, 'every one of the 32 real tenants gets the decision of the table (25 filtered, T-Mobile empty, Barclays / Genpact / Lloyds / Postman / Qualys / First Citizens India paged in full)')
    const scoped = Object.values(plans).filter(p => p.scope && !p.empty)
    assert(scoped.length === 25 && Object.values(plans).filter(p => p.empty).length === 1 && Object.values(plans).filter(p => !p.scope).length === 6, '25 + 1 + 6 = 32')
    assert(scoped.filter(p => p.mode === 'country').length === 15 && scoped.filter(p => p.mode === 'locations').length === 10, '15 filtered by country, 10 by site')
    // The countries account for the whole board. On a country-mode board a role that no country counts is invisible to the filter, so the sum of a country group's counts must reach the
    // board's total. The trimmed trees in the fixture no longer add up (they keep the places the rule can read and 12 foreign ones), so the sum over ALL the values of the untrimmed tree
    // was stored next to each tenant (`country_coverage`, taken on 4-7 Nov 2026): counted >= total on all 16 boards whose plan uses a country group (the 15 filtered by country and T-Mobile).
    // A board with a country group that is paged in full anyway (SVB: one country, `no_gain`) has no entry. Counted can exceed the total: a role listed under two countries counts twice.
    const countryBoards = Object.entries(plans).filter(([, p]) => p.scope && p.mode === 'country').map(([k]) => k).sort()
    const withCoverage = Object.entries(fx).filter(([, t]) => t.country_coverage).map(([k]) => k).sort()
    assert(countryBoards.length === 16 && same(withCoverage, countryBoards), `the 16 boards whose plan uses a country group (15 filtered + T-Mobile) are exactly the ones that carry the stored country sum (${withCoverage.length} carry it)`)
    const shortOfTotal = countryBoards.filter(k => { const c = fx[k].country_coverage; return !(c && c.facet === plans[k].facet && c.total === fx[k].total && Number.isInteger(c.counted) && c.counted >= c.total) })
    assert(shortOfTotal.length === 0, `on the untrimmed trees the countries of each of the 16 country-group boards add up to at least the board's total: no role is counted by no country${shortOfTotal.length ? ` (short or inconsistent: ${shortOfTotal.join(', ')})` : ''}`)

    // invariants over all the real trees
    let ticksForeign = 0
    let missesIn = 0
    let paramWrong = 0
    let overCap = 0
    for (const [k, t] of Object.entries(fx)) {
      const p = plans[k]
      if (!p.scope || p.empty) continue
      const g = listFacetGroups(t.facets).find(x => x.param === p.facet && x.values.length)
      const chosen = new Set(p.ids)
      if (!g || !same(p.appliedFacets, { [p.facet]: p.ids })) paramWrong++
      if (p.ids.length > MAX_SCOPE_IDS) overCap++
      for (const v of g.values) {
        const verdict = classifyLocation(v.descriptor, REGION).verdict
        if (verdict === 'out' && chosen.has(v.id)) ticksForeign++
        if ((verdict === 'in' || verdict === 'unknown') && !chosen.has(v.id)) missesIn++
      }
    }
    assert(ticksForeign === 0, 'no value the rule places outside the offered countries is ever ticked')
    assert(missesIn === 0, 'every value the rule places inside them, or cannot read, is ticked')
    assert(paramWrong === 0 && overCap === 0, 'appliedFacets is always { the facet parameter: the ids }, and never more than the cap')
    const countryPlans = scoped.filter(p => p.mode === 'country')
    assert(countryPlans.every(p => p.ids.length <= 6), 'a country filter ticks at most six values (India, the UK, Australia, the UAE and the odd country the rule cannot read)')
    const allIdsDistinct = Object.entries(plans).every(([k, p]) => !p.ids || new Set(p.ids).size === p.ids.length)
    assert(allIdsDistinct, 'no id is ticked twice')
    // the sums the plan promises
    assert(plans.visa.largest === 99 && plans.visa.listed === 182 && plans.tmobile.covered === 2441, 'Visa: biggest value 99 (India), 182 in all; T-Mobile: the one country counts 2,441 roles')
    // the saving, in list requests (an upper bound: the plan's `listed` is the sum of the ticked counts)
    let before = 0
    let after = 0
    for (const [k, t] of Object.entries(fx)) {
      const pages = Math.ceil(t.total / 20)
      before += pages
      const p = plans[k]
      after += p.empty ? 1 : p.scope ? Math.ceil(Math.min(p.listed, t.total) / 20) + 1 : pages
    }
    assert(before > 1400 && after < before * 0.4, `to page every role of these 32 boards takes about ${before} list requests; with the filter at most ${after} (${Math.round((1 - after / before) * 100)}% fewer)`)

    // a rule with only India: fewer ticks, and a board with no Indian role is empty
    const visaIn = plan(fx.visa.facets, fx.visa.total, REGION_IN)
    const visaGroup = listFacetGroups(fx.visa.facets).find(g => g.param === 'locationCountry')
    const idOfName = name => visaGroup.values.find(v => v.descriptor === name).id
    assert(visaIn.scope && visaIn.ids.length === 3 && visaIn.listed === 103 && visaIn.ids.includes(idOfName('India')) && ['United Kingdom', 'Australia', 'United Arab Emirates'].every(c => !visaIn.ids.includes(idOfName(c))),
      'Visa under JOB_REGIONS=IN ticks India (99 roles) and the two countries the rule cannot read (4 roles), not the UK, Australia or the UAE')
    const ukOnly = resolveRegionConfig({ JOB_REGIONS: 'GB' })
    // the fixture keeps only the first 12 foreign countries of a group, so its counts do not add up to the board's total (the saved untrimmed trees do: coverage >= 1.000 on all 16 country boards);
    // the board for this check is what the group counts
    const gmGroup = listFacetGroups(fx.generalmotors.facets).find(g => g.param === 'Location_Country')
    const gmBoard = gmGroup.values.reduce((sum, v) => sum + v.count, 0)
    assert(plan(fx.usbank.facets, fx.usbank.total, ukOnly).scope && plan(fx.generalmotors.facets, gmBoard, ukOnly).empty === true, 'under JOB_REGIONS=GB a board with no British role is empty (General Motors: Australia and India only, when its countries add up to the board)')
    assert(plan(fx.generalmotors.facets, gmBoard + 1, ukOnly).reason === 'empty_unverified', '...and one role more than the countries count makes it empty_unverified')
    assert(Object.values(fx).every(t => listFacetGroups(t.facets).every(g => g.dropped === 0)), 'no real tree holds an entry the reader cannot use (nothing is dropped from the 32 trees)')
    assert(plan(fx.visa.facets, fx.visa.total, REGION_OFF).reason === 'rule_off', 'the rule off: rule_off for a real tree too')

    // CVS Health: 4,994 sites, 135 read as ours (state codes before names: "AL - Birmingham", "CA - Indian Wells") and 837 unreadable
    const cvs = grp('locations', 'Locations', [
      ...Array.from({ length: 135 }, (_, i) => leaf(`CA - Indian Wells ${i}`, 4)),
      ...Array.from({ length: 837 }, (_, i) => leaf(`00${i} - CVS Pharmacy, Inc.`, 3)),
      ...Array.from({ length: 4022 }, (_, i) => leaf(`Springfield ${i}, TX`, 5)),
    ])
    const c = plan([wrap(cvs)], 19132)
    assert(c.scope === false && c.reason === 'too_many_ids' && /972/.test(c.detail), 'CVS Health (972 values to tick) stays unfiltered: too_many_ids')
  }

  // ================================================================ F. nothing throws
  console.log('\n--- F. odd input never throws ---')
  {
    const garbage = [undefined, null, 0, 1, 'x', true, [], {}, [null], [[]], [{ values: null }], [{ facetParameter: 'locations', values: [null, 1, 'a', {}, { id: 'a' }, { descriptor: 'b' }] }],
      [{ facetParameter: 'locationCountry', values: [{ id: 'a', descriptor: null, count: 1 }, { id: 'b', descriptor: 5, count: 1 }, { id: 'c', descriptor: 'India', count: 'NaN' }] }],
      [{ facetParameter: 'locations', descriptor: 7, values: [{ id: 'a', descriptor: 'India', count: Infinity }, { id: 'b', descriptor: 'Texas', count: 1e308 }] }]]
    let threw = 0
    let bad = 0
    for (const g of garbage) {
      for (const total of [undefined, null, NaN, 0, -1, 10, 1000, Infinity, '500']) {
        for (const region of [undefined, null, {}, REGION, REGION_OFF, REGION_STRICT]) {
          try {
            const p = planRegionScope(g, { regionConfig: region, unscopedTotal: total })
            if (!p || typeof p.scope !== 'boolean') bad++
            if (p.scope && !p.empty && (!Array.isArray(p.ids) || !p.ids.length)) bad++
            checkScopedTotal({ plan: p, scopedTotal: total })
          } catch { threw++ }
        }
      }
    }
    assert(threw === 0 && bad === 0, 'planRegionScope and checkScopedTotal answer for every odd tree, total and rule (no exception, always a { scope } answer, never a filter without ids)')
    let t2 = 0
    try { planRegionScope(undefined); planRegionScope(); planRegionScope([], undefined) } catch { t2++ }
    assert(t2 === 0, 'called without options: rule_off, not an exception')
    assert(planRegionScope([sites([['Pune, India', 50], ['Austin, TX', 950]])]).reason === 'rule_off', 'without a rule there is nothing to ask for')
    // the first-page checks answer for every odd page and rule too
    const pages = [undefined, null, 0, 'x', [], {}, [null], [1, 'a', [], {}], [{ locationsText: 5 }, { locationsText: {} }, { locationsText: null, bulletFields: [] }], [{ locationsText: 'Pune, India' }], [{ locationsText: 'Pune, India', bulletFields: [null] }], [{ locationsText: 'x'.repeat(100000) }]]
    let threw2 = 0
    let bad2 = 0
    for (const items of pages) {
      for (const region of [undefined, null, {}, REGION, REGION_OFF]) {
        try {
          if (typeof contradictsEmpty({ items, regionConfig: region }) !== 'boolean') bad2++
          const r = checkFirstPage({ unscopedItems: items, scopedItems: items, regionConfig: region })
          if (typeof r.ok !== 'boolean' || !Number.isInteger(r.checked)) bad2++
          checkFirstPage({ unscopedItems: items, scopedItems: undefined, regionConfig: region })
        } catch { threw2++ }
      }
    }
    try { contradictsEmpty(); contradictsEmpty({}); contradictsEmpty(null); checkFirstPage(); checkFirstPage({}); checkFirstPage(null) } catch { threw2++ }
    assert(threw2 === 0 && bad2 === 0, 'contradictsEmpty and checkFirstPage answer for every odd page and rule (no exception, always a boolean / a { ok, checked } answer), also when called without arguments')
  }

  // ================================================================ G. the checks of the first page
  console.log('\n--- G. contradictsEmpty and checkFirstPage ---')
  {
    const item = (text, id) => ({ title: `Role ${id}`, locationsText: text, bulletFields: [id], externalPath: `/job/Somewhere/Role-${id}_${id}`, postedOn: 'Posted Today' })
    const PUNE = item('Pune, India', 'R1'); const LONDON = item('London, United Kingdom', 'R2'); const AUSTIN = item('Austin, TX', 'R3')
    const MULTI = item('2 Locations', 'R4'); const REMOTE = item('Remote', 'R5'); const FIELD = item('Field', 'R6'); const NOTEXT = { title: 'No place', bulletFields: ['R7'] }

    // G1. contradictsEmpty: only a place that plainly names one of our countries contradicts "no role of ours"
    assert(contradictsEmpty({ items: [AUSTIN, MULTI, REMOTE, FIELD, NOTEXT], regionConfig: REGION }) === false, 'G1: a first page of American places, "2 Locations", "Remote", an unreadable place and no place at all does not contradict an empty board')
    assert(contradictsEmpty({ items: [AUSTIN, PUNE, MULTI], regionConfig: REGION }) === true && contradictsEmpty({ items: [LONDON], regionConfig: REGION }) === true, 'G1: ...one role in Pune (or London) does')
    const deep = [...Array.from({ length: 19 }, (_, i) => item('Austin, TX', `D${i}`)), PUNE]
    assert(contradictsEmpty({ items: deep, regionConfig: REGION }) === true && contradictsEmpty({ items: deep.slice(0, 19), regionConfig: REGION }) === false, 'G1: every entry of the page is looked at: a role in Pune as the 20th contradicts an empty board, the same page without it does not')
    assert(contradictsEmpty({ items: [AUSTIN, PUNE], regionConfig: REGION_OFF }) === false && contradictsEmpty({ items: [AUSTIN, PUNE], regionConfig: null }) === false && contradictsEmpty({ items: [PUNE] }) === false, 'G1: with the rule off or missing there is nothing to contradict')
    assert(contradictsEmpty({ items: [PUNE], regionConfig: REGION_IN }) === true && contradictsEmpty({ items: [LONDON], regionConfig: REGION_IN }) === false, 'G1: it is the rule in force that says what is ours (India only: London is not)')
    assert(contradictsEmpty({ items: [{ locationsText: 'Pune, India' }], regionConfig: REGION }) === true, 'G1: a role of ours counts whether or not it has an id (the contradiction is about the place)')
    assert(contradictsEmpty({ items: 'Pune, India', regionConfig: REGION }) === false && contradictsEmpty({ items: [null, 5, 'Pune, India'], regionConfig: REGION }) === false, 'G1: only list entries count (objects with a place)')

    // G2. checkFirstPage: every role of ours on the unfiltered first page must be on the filtered one
    const unscoped = [AUSTIN, PUNE, MULTI, LONDON, REMOTE, FIELD, NOTEXT]
    assert(same(checkFirstPage({ unscopedItems: unscoped, scopedItems: [PUNE, LONDON, MULTI], regionConfig: REGION }), { ok: true, checked: 2 }), 'G2: both roles of ours (Pune, London) are on the filtered page: ok, 2 checked')
    assert(same(checkFirstPage({ unscopedItems: unscoped, scopedItems: [LONDON, PUNE], regionConfig: REGION }), { ok: true, checked: 2 }), 'G2: the order does not matter')
    assert(same(checkFirstPage({ unscopedItems: unscoped, scopedItems: [PUNE], regionConfig: REGION }), { ok: false, reason: 'first_page_mismatch', checked: 2, missing: 1 }), 'G2: London is missing from the filtered page: first_page_mismatch, 1 of 2')
    assert(same(checkFirstPage({ unscopedItems: unscoped, scopedItems: [], regionConfig: REGION }), { ok: false, reason: 'first_page_mismatch', checked: 2, missing: 2 }) && checkFirstPage({ unscopedItems: unscoped, scopedItems: undefined, regionConfig: REGION }).missing === 2 && checkFirstPage({ unscopedItems: unscoped, scopedItems: 'x', regionConfig: REGION }).missing === 2, 'G2: an empty filtered page, or none, misses both')
    assert(same(checkFirstPage({ unscopedItems: [AUSTIN, MULTI, REMOTE, FIELD, NOTEXT], scopedItems: [], regionConfig: REGION }), { ok: true, checked: 0 }), 'G2: nothing of ours on the unfiltered page: nothing to check, ok (even if the filtered page is empty)')
    assert(checkFirstPage({ unscopedItems: [PUNE, AUSTIN, MULTI, REMOTE, FIELD], scopedItems: [PUNE], regionConfig: REGION }).ok === true, 'G2: roles the rule places elsewhere, "N Locations", no place and an unreadable place are not looked for -- they may or may not be on the filtered page')
    assert(checkFirstPage({ unscopedItems: [PUNE], scopedItems: [AUSTIN, item('Goa, India', 'R9'), PUNE, PUNE], regionConfig: REGION }).ok === true, 'G2: more on the filtered page, or the same role twice, does not matter')
    assert(checkFirstPage({ unscopedItems: [PUNE], scopedItems: [{ ...PUNE, title: 'Other title', locationsText: 'Somewhere' }], regionConfig: REGION }).ok === true && checkFirstPage({ unscopedItems: [PUNE], scopedItems: [{ ...PUNE, bulletFields: ['R99'], externalPath: '/job/x/other' }], regionConfig: REGION }).ok === false, 'G2: a role is told by its requisition id (the title and the place may differ), not by anything else')
    assert(checkFirstPage({ unscopedItems: [{ locationsText: 'Pune, India', externalPath: '/job/Pune/Role_A' }], scopedItems: [{ locationsText: 'Pune, India', externalPath: '/job/Pune/Role_A' }], regionConfig: REGION }).ok === true, 'G2: with no requisition id the path tells it')
    assert(checkFirstPage({ unscopedItems: [{ locationsText: 'Pune, India', bulletFields: [123] }], scopedItems: [{ bulletFields: ['123'] }], regionConfig: REGION }).ok === true, 'G2: ids are compared as text (123 and "123")')
    assert(same(checkFirstPage({ unscopedItems: [{ locationsText: 'Pune, India' }], scopedItems: [{ locationsText: 'Pune, India' }], regionConfig: REGION }), { ok: false, reason: 'first_page_mismatch', checked: 1, missing: 1 }), 'G2: a role of ours with no id at all cannot be looked for: it counts as missing (the board is read in full)')
    assert(same(checkFirstPage({ unscopedItems: [PUNE], scopedItems: [], regionConfig: REGION_OFF }), { ok: true, checked: 0 }) && same(checkFirstPage({ unscopedItems: [PUNE], scopedItems: [] }), { ok: true, checked: 0 }), 'G2: with the rule off or missing nothing is checked')
    // the state-code defect of the rule ("Kent, Washington" reads as British) costs a fall-back, never a wrong board
    assert(checkFirstPage({ unscopedItems: [item('Kent, Washington', 'R20'), PUNE], scopedItems: [PUNE], regionConfig: REGION }).missing === 1, 'G2: a role the rule misreads as ours ("Kent, Washington") that the employer\'s filter correctly leaves out is a mismatch: the board is read in full that hour (the documented cost of that known defect)')

    // G3. the 32 real first pages (the 20 newest roles of each board, 4-7 Nov 2026)
    const fx = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../_support/workday-facets-real.json'), 'utf8')).tenants
    assert(Object.values(fx).every(t => Array.isArray(t.first_page) && t.first_page.length === 20 && t.first_page.every(i => typeof i.locationsText === 'string' && i.bulletFields?.length === 1)), 'G3: the fixture holds the 20 first-page entries of every board (place and requisition id)')
    const tm = fx.tmobile
    assert(planRegionScope(tm.facets, { regionConfig: REGION, unscopedTotal: tm.total }).empty === true && contradictsEmpty({ items: tm.first_page, regionConfig: REGION }) === false, 'G3: T-Mobile, the board with no role of ours: its real first page names no place of ours either, so the empty verdict stands')
    let boardsWithOurs = 0
    let oursTotal = 0
    let faithfulBad = 0
    let dropBad = 0
    for (const [k, t] of Object.entries(fx)) {
      const ours = t.first_page.filter(i => classifyLocation(i.locationsText, REGION).verdict === 'in')
      oursTotal += ours.length
      if (ours.length) boardsWithOurs++
      // a faithful filter lists every role the rule does not place elsewhere; the checks must accept that page...
      const faithful = t.first_page.filter(i => classifyLocation(i.locationsText, REGION).verdict !== 'out')
      const r = checkFirstPage({ unscopedItems: t.first_page, scopedItems: faithful, regionConfig: REGION })
      if (!r.ok || r.checked !== ours.length) faithfulBad++
      // ...and refuse one that lost a role of ours
      if (ours.length) {
        const lost = faithful.filter(i => i !== ours[0])
        const r2 = checkFirstPage({ unscopedItems: t.first_page, scopedItems: lost, regionConfig: REGION })
        if (r2.ok || r2.missing !== 1) dropBad++
      }
    }
    assert(faithfulBad === 0, 'G3: on all 32 real first pages a faithful filtered page (every role the rule does not place elsewhere) passes the check, with every role of ours counted')
    assert(dropBad === 0 && boardsWithOurs >= 15 && oursTotal >= 100, `G3: and a filtered page that lost one role of ours is refused on every board that has one (${boardsWithOurs} of the 32 boards show ${oursTotal} roles of ours on their first page)`)
  }
} catch (e) {
  failures++
  console.error('UNEXPECTED ERROR:', e)
}

if (failures) {
  console.error(`\n${failures} assertion(s) failed (${passed} passed).`)
  process.exit(1)
}
console.log(`\nAll workday-region-scope assertions passed (${passed}).`)
