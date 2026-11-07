#!/usr/bin/env node
// Release 29 -- the short memory of roles that are OLDER than the window (services/jobs/sources/old-role-cache.js).
//
// What it is for: a Workday role is dated only by its detail call; one that turns out to be older than the window is never stored, so without
// a memory every hourly pull paid for it again. The memory is read and written by the Workday adapter (tests/jobs/company-source-old-roles.mjs
// tests that, and the service around it). This file tests the memory on its own:
//
//   A. the switch      -- COMPANY_SOURCE_OLD_ROLE_MEMORY: on unless it says off / 0 / false / no
//   B. remembering     -- a role is found under its own source and id only; what cannot be remembered; the title is bounded
//   C. time            -- a week from the LAST look-up (a hit renews the week), gone at the very second it ends, the clock is injected
//   D. the cap         -- the role looked up longest ago goes first; a role seen again moves to the back of the line
//   E. one company     -- forSource() answers for one company, reads and writes, and cannot be changed by the adapter
//   F. nonsense limits -- fall back to the defaults instead of breaking the memory
//
// Pure: no network, no database, no timers. Run with: node tests/jobs/old-role-cache.mjs

const { createOldRoleCache, resolveOldRoleMemorySwitch, OLD_ROLE_TTL_MS, OLD_ROLE_MAX } = await import('../../services/jobs/sources/old-role-cache.js')

let failures = 0
let passed = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) }
  else { passed++; console.log(`ok — ${label}`) }
}
const DAY = 86_400_000
const HOUR = 3_600_000

// ================================================================ A. the switch
console.log('\n--- A. the switch ---')
{
  const on = env => resolveOldRoleMemorySwitch(env)
  assert(on({}) === true && on(undefined) === true && on({ COMPANY_SOURCE_OLD_ROLE_MEMORY: '' }) === true, 'A1: on when the variable is not set (or empty): the production default')
  assert(['off', 'OFF', ' Off ', '0', 'false', 'FALSE', 'no', 'No'].every(v => on({ COMPANY_SOURCE_OLD_ROLE_MEMORY: v }) === false), 'A1: off for off / 0 / false / no, in any case and with spaces around')
  assert(['on', '1', 'true', 'yes', 'whatever'].every(v => on({ COMPANY_SOURCE_OLD_ROLE_MEMORY: v }) === true), 'A1: anything else keeps it on (a typo never switches the fix off by accident)')
  const saved = process.env.COMPANY_SOURCE_OLD_ROLE_MEMORY
  delete process.env.COMPANY_SOURCE_OLD_ROLE_MEMORY
  assert(resolveOldRoleMemorySwitch() === true, 'A2: with no argument it reads the real environment: on')
  process.env.COMPANY_SOURCE_OLD_ROLE_MEMORY = 'off'
  assert(resolveOldRoleMemorySwitch() === false, 'A2: ...and off when the environment says off')
  if (saved === undefined) delete process.env.COMPANY_SOURCE_OLD_ROLE_MEMORY; else process.env.COMPANY_SOURCE_OLD_ROLE_MEMORY = saved
}

// ================================================================ B. remembering
console.log('\n--- B. remembering ---')
{
  assert(OLD_ROLE_TTL_MS === 7 * DAY && OLD_ROLE_MAX === 20_000, 'B0: by default a role is remembered for 7 days, 20,000 roles at most')
  const clock = { t: 1_000_000 }
  const cache = createOldRoleCache({ now: () => clock.t })
  assert(cache.add('wd:a', 'R1', 111, 'Senior Engineer') === true && cache.size === 1, 'B1: a role with an id and a date is remembered')
  const hit = cache.get('wd:a', 'R1')
  assert(hit && hit.ms === 111 && hit.title === 'Senior Engineer', 'B1: it comes back with its date and its title')
  assert(cache.get('wd:a', 'R2') === undefined && cache.get('wd:b', 'R1') === undefined, 'B2: found under its own source and its own id only (same id at another company: not found)')
  assert(cache.get('wd:a', 'r1') === undefined, 'B2: ids are compared exactly (R1 is not r1)')
  cache.add('wd:a', 42, 5, 'Numeric id')
  assert(cache.get('wd:a', '42') && cache.get('wd:a', 42), 'B3: ids are compared as text (a number and its string are the same role)')
  const before = cache.size
  assert(cache.add('wd:a', '', 5, 't') === false && cache.add('wd:a', null, 5, 't') === false && cache.add('wd:a', undefined, 5, 't') === false, 'B4: a role without an id is not remembered')
  assert(cache.add(null, 'R9', 5, 't') === false && cache.add(undefined, 'R9', 5, 't') === false, 'B4: ...nor a role without a source')
  assert(cache.add('wd:a', 'R9', NaN, 't') === false && cache.add('wd:a', 'R9', Infinity, 't') === false && cache.add('wd:a', 'R9', undefined, 't') === false && cache.add('wd:a', 'R9', null, 't') === false, 'B4: ...nor a role without a real date (a date that cannot be read says nothing about its age)')
  assert(cache.size === before && cache.get('wd:a', 'R9') === undefined, 'B4: and nothing is left behind by those refusals')
  assert(cache.get(null, 'R1') === undefined && cache.get('wd:a', null) === undefined && cache.get('wd:a', undefined) === undefined, 'B5: asking with a missing source or id never throws and never finds anything')
  cache.add('wd:a', 'T1', 1, 'x'.repeat(500))
  assert(cache.get('wd:a', 'T1').title.length === 300, 'B6: a title is kept to 300 characters (a bounded entry)')
  cache.add('wd:a', 'T2', 1, undefined)
  cache.add('wd:a', 'T3', 1, null)
  assert(cache.get('wd:a', 'T2').title === '' && cache.get('wd:a', 'T3').title === '', 'B6: a missing title is kept as an empty one (it then matches no list title, so the role is read again)')
  cache.add('wd:a', 'R1', 222, 'Renamed')
  const again = cache.get('wd:a', 'R1')
  assert(again.ms === 222 && again.title === 'Renamed', 'B7: writing a role again replaces what was kept (the date and the title are the latest ones)')
  const sizeBefore = cache.size
  cache.add('wd:a', 'R1', 333, 'Renamed again')
  assert(cache.size === sizeBefore, 'B7: ...and never makes a second entry for it')
  const a = cache.get('wd:a', 'R1')
  a.ms = 1
  assert(cache.get('wd:a', 'R1').ms === 333, 'B8: what get() hands out is a copy: changing it does not change the memory')
  cache.clear()
  assert(cache.size === 0 && cache.get('wd:a', 'R1') === undefined, 'B9: clear() empties it')
}

// ================================================================ C. time
console.log('\n--- C. time ---')
{
  const clock = { t: 5_000_000 }
  const cache = createOldRoleCache({ now: () => clock.t })
  cache.add('s', 'a', 10, 'A')
  clock.t += 7 * DAY - 1
  assert(cache.get('s', 'a') !== undefined, 'C1: still remembered one millisecond before the week is over')
  clock.t += 7 * DAY - 1 // looked up a moment ago, so a whole new week from that look-up
  assert(cache.get('s', 'a') !== undefined, 'C2: a look-up renews the week: found again almost 14 days after it was written, because it was looked up on day 7')
  clock.t += 7 * DAY // exactly a week since the last look-up
  assert(cache.get('s', 'a') === undefined && cache.size === 0, 'C3: gone at the very moment the week since the last look-up is over, and removed from the memory')

  cache.add('s', 'b', 10, 'B')
  clock.t += 3 * DAY
  cache.add('s', 'b', 10, 'B') // seen again by a fetch: a fresh week from here
  clock.t += 6 * DAY
  assert(cache.get('s', 'b') !== undefined, 'C4: writing a role again also starts a fresh week (day 9 is within a week of day 3)')

  // a role that is no longer on the list is forgotten after a week of nobody asking
  cache.add('s', 'c', 10, 'C')
  cache.add('s', 'd', 10, 'D')
  clock.t += 5 * DAY
  cache.get('s', 'c') // only c is still on the list
  clock.t += 3 * DAY
  assert(cache.get('s', 'c') !== undefined && cache.get('s', 'd') === undefined, 'C5: a role the list no longer shows (nobody asks for it) is forgotten after a week, one that stays on the list is not')

  // adding prunes what has expired
  const c2 = { t: 1000 }
  const small = createOldRoleCache({ ttlMs: 1000, now: () => c2.t })
  small.add('s', '1', 1, 'a'); small.add('s', '2', 1, 'b'); small.add('s', '3', 1, 'c')
  c2.t += 1000
  small.add('s', '4', 1, 'd')
  assert(small.size === 1 && small.get('s', '4') !== undefined, 'C6: adding a role prunes every entry whose time is over')
}

// ================================================================ D. the cap
console.log('\n--- D. the cap ---')
{
  const clock = { t: 1 }
  const cache = createOldRoleCache({ max: 3, now: () => clock.t })
  for (const id of ['1', '2', '3']) { cache.add('s', id, 1, id); clock.t += 1 }
  assert(cache.size === 3, 'D1: three roles fit a cap of three')
  cache.add('s', '4', 1, '4'); clock.t += 1
  assert(cache.size === 3 && cache.get('s', '1') === undefined && cache.get('s', '2') && cache.get('s', '3') && cache.get('s', '4'), 'D2: at the cap the role looked up longest ago goes first (1 went)')
  cache.get('s', '2'); clock.t += 1 // 2 is asked for again: now 3 is the one nobody has asked for the longest
  cache.add('s', '5', 1, '5'); clock.t += 1
  assert(cache.get('s', '3') === undefined && cache.get('s', '2') && cache.get('s', '4') && cache.get('s', '5'), 'D3: a role that is asked for moves to the back of the line (3 went, not 2)')
  cache.add('s', '5', 9, 'five'); cache.add('s', '5', 9, 'five')
  assert(cache.size === 3, 'D4: writing a role that is already there never grows the memory')
  const one = createOldRoleCache({ max: 1, now: () => 1 })
  one.add('s', 'x', 1, 'x'); one.add('s', 'y', 1, 'y')
  assert(one.size === 1 && one.get('s', 'y') && one.get('s', 'x') === undefined, 'D5: a cap of one keeps the latest role only')
  const big = createOldRoleCache({ now: () => 1 })
  for (let i = 0; i < OLD_ROLE_MAX + 50; i++) big.add('s', `r${i}`, 1, 't')
  assert(big.size === OLD_ROLE_MAX && big.get('s', 'r0') === undefined && big.get('s', `r${OLD_ROLE_MAX + 49}`) !== undefined, `D6: the default cap holds: ${OLD_ROLE_MAX} roles, the oldest 50 went`)
}

// ================================================================ E. one company
console.log('\n--- E. forSource ---')
{
  const cache = createOldRoleCache({ now: () => 1 })
  const a = cache.forSource('wd:a')
  const b = cache.forSource('wd:b')
  assert(a.add('R1', 100, 'Role one') === true && a.get('R1').ms === 100 && a.get('R1').title === 'Role one', 'E1: the view of a company writes and reads its own roles')
  assert(b.get('R1') === undefined && cache.get('wd:b', 'R1') === undefined && cache.get('wd:a', 'R1').ms === 100, 'E2: another company\'s view does not see them (the same id is another role there), the shared memory has them under the right source')
  b.add('R1', 200, 'Other role one')
  assert(a.get('R1').ms === 100 && b.get('R1').ms === 200, 'E3: the same id at two companies are two roles')
  assert(a.add('', 5, 't') === false && a.add(null, 5, 't') === false && a.add('R2', NaN, 't') === false && a.get('R2') === undefined, 'E4: the view refuses what the memory refuses')
  assert(Object.isFrozen(a), 'E5: the view is frozen: the adapter cannot swap its functions for others')
  let threw = false
  try { a.get = () => ({ ms: 1, title: 'x' }) } catch { threw = true }
  assert(threw && a.get('R1').ms === 100, 'E5: an attempt to replace get() fails and changes nothing')
  assert(Object.keys(a).sort().join() === 'add,get', 'E6: a view offers get and add and nothing else (no way to clear or list the memory)')
}

// ================================================================ F. nonsense limits
console.log('\n--- F. nonsense limits ---')
{
  const odd = createOldRoleCache({ ttlMs: -5, max: 0, now: () => 1 })
  assert(odd.add('s', 'x', 1, 't') === true && odd.get('s', 'x') !== undefined, 'F1: a negative time and a cap of zero fall back to the defaults instead of breaking the memory')
  const odd2 = createOldRoleCache({ ttlMs: NaN, max: NaN, now: () => 1 })
  assert(odd2.add('s', 'x', 1, 't') === true && odd2.get('s', 'x') !== undefined, 'F1: NaN limits too')
  const odd3 = createOldRoleCache({ ttlMs: 'abc', max: 'abc', now: () => 1 })
  assert(odd3.add('s', 'x', 1, 't') === true, 'F1: text limits too')
  const frac = createOldRoleCache({ max: 2.9, now: () => 1 })
  frac.add('s', '1', 1, 'a'); frac.add('s', '2', 1, 'b'); frac.add('s', '3', 1, 'c')
  assert(frac.size === 2, 'F2: a fractional cap is rounded down (2.9 holds two roles)')
  const defaults = createOldRoleCache()
  assert(defaults.add('s', 'x', 1, 't') === true && defaults.get('s', 'x') !== undefined, 'F3: with no options at all the real clock is used and it works')
}

console.log(`\n${passed} passed, ${failures} failed`)
process.exit(failures ? 1 : 0)
