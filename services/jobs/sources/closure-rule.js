// Release 16 (Nov 2026) -- when does a role that has LEFT a company's careers page stop being shown?
//
// THE PROBLEM. A role is "live" while it is on the company's careers page. Until now we only learned a
// role had gone indirectly: nothing re-confirmed it for 26 hours (markStaleJobs, tuned for a pull every
// hour), and then it turned 'stale'. With a pull every THREE hours that wait is the wrong tool: 26 h is
// only 8 pulls, and a missed pull proves nothing about any one role. So the decision moves to where the
// evidence is: right after a SUCCESSFUL pull of ONE company, that company's own board is compared with
// what we knew.
//
// THE RULE (per company, after a successful pull):
//   a role of that company that is still 'active', and that was NOT seen in the previous successful pull
//   either, becomes 'stale'  -- i.e. it was absent from two successful pulls in a row (about 3-6 hours).
//   One miss is never enough (an ATS page that hiccups for one request must not blink roles off the site),
//   and a role that comes back is revived by the normal touch on the next pull, so even a wrong closure
//   costs at most one pull interval of hiding -- and nothing is deleted: stale rows are only removed by
//   the retention sweep two days later.
//
// WHAT NEVER CLOSES ANYTHING.
//   * a pull that failed or was skipped (memory pressure): a failed pull is not evidence about any role.
//     The caller simply never reaches the closure step, and last_successful_sync does not move, so such a
//     pull is not counted as "a pull that did not contain the role" either;
//   * (Release 17) a PARTIAL pull of a paging company (Workday, SmartRecruiters): one that stopped before it
//     had seen the company's whole in-window list because a detail budget, the run deadline, a 429 give-up, a
//     listing ceiling or the storage guard ran out. What it did not reach is not "absent". Such a pull does
//     not advance last_complete_sync either, so the clock a later complete pull compares with is the start of
//     the last COMPLETE pull (company-source.service.js decides this; this file only holds the two rules);
//   * the very first successful pull of a company (nothing to compare with);
//   * an EMPTY answer: far more often a broken response than a company with zero openings;
//   * a SHARP DROP: the board had more than 20 roles and now has fewer than half of them -- that looks
//     like a truncated page, not 300 simultaneous closures. The smaller board is believed once the NEXT
//     pull confirms it (the previous pull is then the small one, so the drop is no longer "sharp").
//
// THE BACKSTOP. Companies that are no longer pulled at all (removed from the registry, a source that has
// failed for days) never reach the per-company rule, so markStaleJobs() stays as a global net: any active
// role not seen by ANY pull for 48 hours is closed. 48 h (it was 26 h) because the normal gap between two
// pulls is now 3 h, and two or three missed ones in a row must not blank a company out. (Release 16 capped
// Workday and SmartRecruiters at 100 roles per pull, so roles beyond the cap looked "absent" and closed under
// the same rule. Release 17 lifted that cap: those two sources now page through every role in the window, and
// a pull only counts for closure when it saw all of them. The backstop is also what ends a role of a company
// whose pulls stay partial for more than two days -- the budgets rotate, so that should not last.)
//
// This file is pure (no imports, no clock): the numbers and the two decisions live here so the tests can
// pin them down without a database.

export const BACKSTOP_STALE_AFTER_MS = 48 * 60 * 60 * 1000
export const SHARP_DROP_MIN_PREVIOUS = 20 // boards this small are too small for a percentage test
export const SHARP_DROP_RATIO = 0.5 // fewer than this share of the previous board is a "sharp drop"

/**
 * May this pull close roles?  hasPriorSuccess: the company had a successful pull before this one.
 * fetchedCount: how many roles the board listed in THIS pull (before any age filtering).
 * previousOnBoard: how many it listed in the previous successful pull (undefined/null = unknown).
 * -> { close, reason }   reason: 'ok' | 'first_successful_pull' | 'empty_pull' | 'sharp_drop'
 */
export function shouldCloseForCompany({ hasPriorSuccess, fetchedCount, previousOnBoard } = {}) {
  if (!hasPriorSuccess) return { close: false, reason: 'first_successful_pull' }
  if (!(fetchedCount > 0)) return { close: false, reason: 'empty_pull' }
  if (Number.isFinite(previousOnBoard) && previousOnBoard > SHARP_DROP_MIN_PREVIOUS && fetchedCount < previousOnBoard * SHARP_DROP_RATIO) {
    return { close: false, reason: 'sharp_drop' }
  }
  return { close: true, reason: 'ok' }
}

/**
 * The MongoDB filter that selects the roles to close: this company's own roles (its `source` value(s)),
 * still active, last seen BEFORE the previous successful pull began. Rows seen in the previous pull carry
 * a last_seen_at at or after that pull's start (a row's last_seen_at is the moment the ATS answer that
 * contained it was turned into a canonical job, which is always after the pull started), so "last seen
 * before the previous pull's start" is exactly "not in the previous pull, and not in this one".
 */
export function closureFilter({ sources, before }) {
  return { source: { $in: sources }, status: 'active', last_seen_at: { $lt: before } }
}
