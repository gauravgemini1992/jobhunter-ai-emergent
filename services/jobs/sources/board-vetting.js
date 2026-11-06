// Release 24 -- the rules a candidate employer board must meet before it goes into registry.json, as code, so the registry grows by the same
// yardstick every time (scripts/verify-company-source.mjs measures a board and calls verdictFor; tests/jobs/board-vetting.mjs pins the lines).
//
// "Kept" roles, as counted for these lines, are the ones the hourly pull would store AND that have a place in the allowed regions: the role's own
// place is in India, Australia, the UK or the UAE, and it is inside the age window (a role with no posting date counts, as the pull stores it).
// A role that names no place ("Remote", or nothing) is stored by the pull too (JOB_REGIONS_KEEP_UNPLACED, on by default) but no search by place
// finds it, so it is counted apart (`unplaced`) and never counts toward the minimum.
//
// The numbers come from what was measured on 6 Nov 2026 across the 86 Greenhouse/Lever/Ashby boards then in the registry: the median answer is
// 0.75 MB, nine were over 3.5 MB, the biggest (Carvana) 17.6 MB. One answer holds the whole board and is parsed in one go, so its size is its
// memory cost (a 13 MB answer is about 55 MB of heap and over 100 MB of RSS while it is held).

export const MB = 1024 * 1024
/** From this size a board is `heavy` in the registry: it runs one at a time (COMPANY_SOURCE_HEAVY_LANE, concurrency.js). */
export const HEAVY_FROM_MB = 5.5
/** Above this a board is not added at all. */
export const TOO_HEAVY_MB = 15
/** Kept roles (placed in the regions, inside the age window) that a board must give: 5, or 3 for an India-first startup or an Australian / UAE employer. */
export const MIN_KEPT = 5
export const MIN_KEPT_SMALL = 3
/** Below this many kept roles per MB a heavy board is worth its memory only if it is a name job seekers look for. */
export const MIN_DENSITY = 5
/** A board where this share of the kept roles are listings for unnamed clients belongs to a recruiter or marketplace, not to the employer. */
export const CLIENT_SHARE_LIMIT = 0.2

// "This role is for one of our clients" / "recruiting for one of our clients" / "Our client, a bank, is looking for ...": the listing is somebody
// else's role, shown under the wrong company. It is a heuristic that reads a few explicit phrases; it only advises the person who adds boards, and the
// verdict needs 20 % of the kept roles to match. What is NOT a match matters as much: a plain mention of "our clients" in the company blurb (every
// consultancy and agency has one), "acting / placing / sourcing ... on behalf of our clients" as part of the job itself (WPP Media: "negotiate media
// on behalf of our clients"), "at our client's site" (a consultancy placing its own employee), a possessive ("our clients' success"), and job-title words
// ("client success", "client-facing", "Client Partner", "client advocate"). On 6 Nov 2026 Kpler, Jensen Hughes and Thoughtworks mention clients in 95-100 %
// of their postings and are ordinary employers, while Weekday's "This role is for one of our clients" was 36 of its 37 kept roles.
// Known misses (left out on purpose, each also reads as a plain duty in an ordinary employer's text): "We are looking for a Data Scientist for our client
// in Dubai", "Opening at one of our clients", "Client: confidential. Role: ...". Known false matches: "This role is with a client in the banking sector"
// from a consultancy that places its own staff, and a recruiter's own job ad ("Recruiting for our clients is part of this role").
// Every part is bounded: no open-ended repeat sits next to another one, and a run of words is capped at three to six, so a long text cannot make the test slow.
const TITLE_WORDS = [
  'success', 'facing', 'service', 'services', 'support', 'relationship', 'relations', 'team', 'teams', 'partner', 'partners', 'manager', 'managers', 'director', 'directors',
  'executive', 'executives', 'lead', 'leads', 'advisor', 'advisors', 'adviser', 'advisers', 'advisory', 'engagement', 'account', 'accounts', 'solutions', 'experience', 'operations',
  'delivery', 'onboarding', 'care', 'portal', 'data', 'side', 'site', 'base', 'list', 'roster', 'portfolio', 'advocate', 'advocates', 'consultant', 'consultants', 'strategist',
  'strategists', 'specialist', 'specialists', 'associate', 'associates', 'analyst', 'analysts', 'coordinator', 'coordinators', 'representative', 'representatives', 'liaison', 'head',
  'officer', 'officers', 'engineer', 'engineers', 'implementation', 'marketing', 'sales', 'growth', 'insights', 'reporting', 'retention', 'acquisition', 'journey', 'centric',
  'focused', 'first', 'obsessed', 'oriented', 'driven', 'management', 'needs', 'requirements', 'projects', 'work', 'interactions', 'communications', 'meetings', 'calls',
  'presentations', 'deliverables', 'reviews', 'stakeholders', 'satisfaction', 'outcomes',
]
const CLIENT_WORD = String.raw`clients?(?![\w'’-])(?!\s+(?:${TITLE_WORDS.join('|')})\b)`
const ADJ = String.raw`(?:[\w-]+\s+){0,3}?` // "fast-growing", "US-based", "esteemed"
export const CLIENT_LISTING = new RegExp([
  // "This role is for one of our clients" / "This position is with a confidential client" / "Position with a confidential client"
  String.raw`\b(?:role|position|opening|vacancy|job)\s+(?:(?:is|are)\s+)?(?:for|with)\s+(?:one\s+of\s+)?(?:our|a|an)\s+${ADJ}${CLIENT_WORD}`,
  // "We are recruiting for one of our clients" / "hiring for a US-based client" / "recruitment agency acting on behalf of our client": a recruiting word in front
  String.raw`\b(?:recruit(?:ing|ment)?|hiring|headhunting|searching)\s+(?:\w+\s+){0,2}?(?:on\s+behalf\s+of|for)\s+(?:one\s+of\s+)?(?:our|a|an|its|their)\s+${ADJ}${CLIENT_WORD}`,
  // "Our client, a leading fintech, is looking for a Senior Engineer" / "Our client has an urgent requirement for ..." / "Our client is a fast-growing fintech hiring ..."
  // (not "our client list is growing and we are looking", not "Our client is looking forward to meeting you")
  String.raw`\bour\s+client(?:\s*,[^.!?]{1,140}?,|\s+[–—-]\s+[^.!?]{1,140}?\s+[–—-])?\s+(?:(?:is|are)\s+(?:currently\s+)?(?:looking\s+(?:for\b|to\s+(?:hire|recruit|appoint|engage|fill|add)\b)|seeking|hiring|recruiting|searching\s+for)|has\s+(?:an?\s+)?(?:urgent\s+|immediate\s+)?(?:requirement|vacancy|opening|need)\b|(?:is|are)\s+(?:an?|the)\s+(?:[\w-]+\s+){0,6}?(?:hiring|seeking|recruiting)\b)`,
  // a listing whose first words withhold the client's name: "Confidential client - role based in London" / "On behalf of our client, we are looking for ..."
  String.raw`^\W*(?:(?:a\s+)?confidential\s+${CLIENT_WORD}|on\s+behalf\s+of\s+(?:one\s+of\s+)?(?:our|a|an)\s+${ADJ}${CLIENT_WORD})`,
].join('|'), 'i')

// The text of a role's description as the check reads it. Greenhouse sends the description HTML-ESCAPED (&lt;p&gt;...), so the entities are turned back
// into tags first and the tags dropped, then the entities that were inside the text are decoded (&amp;nbsp; -> a space); Lever and Ashby send real HTML,
// which comes out the same way. Only the first 20,000 characters are read (a description is cut to its first 900 characters afterwards), and a tag is at
// most 2,000 characters long, so a hostile description cannot make this slow.
const NAMED = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'", nbsp: ' ', ndash: '-', mdash: '-' }
const codePoint = n => (n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : ' ')
const decodeEntities = t => t.replace(/&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([a-zA-Z]{2,8}));/g, (_, dec, hex, name) =>
  dec ? codePoint(Number(dec)) : hex ? codePoint(parseInt(hex, 16)) : (NAMED[name.toLowerCase()] ?? ' '))
export function plainText(html, { max = 20_000 } = {}) {
  const raw = String(html ?? '').slice(0, max)
  return decodeEntities(decodeEntities(raw).replace(/<[^<>]{0,2000}>/g, ' ')).replace(/\s+/g, ' ').trim()
}

/** The verdict for one measured board: { ok, total (roles listed), kept (placed in the regions and inside the window), unplaced (stored by the pull but
 * naming no place), mb (size of the answer), clientShare (0-1) }, { small, days (the age window the count was made with) } -> { verdict, why }. */
export function verdictFor({ ok, total, kept, unplaced = 0, mb, clientShare }, { small = false, days = 30 } = {}) {
  if (!ok || !total) return { verdict: 'FAILED', why: ok ? 'the board lists no role' : 'the board did not answer' }
  if (kept === 0) {
    return { verdict: 'NONE', why: `no role in the regions in the last ${days} days${unplaced ? ` (${unplaced} role${unplaced === 1 ? ' names' : 's name'} no place: the pull stores ${unplaced === 1 ? 'it' : 'them'}, a search by place never finds ${unplaced === 1 ? 'it' : 'them'})` : ''}` }
  }
  if (clientShare >= CLIENT_SHARE_LIMIT) return { verdict: 'RECRUITER', why: `${Math.round(clientShare * 100)}% of the kept roles are listings for unnamed clients` }
  const min = small ? MIN_KEPT_SMALL : MIN_KEPT
  if (kept < min) return { verdict: 'THIN', why: `${kept} kept roles, the minimum is ${min}` }
  if (mb > TOO_HEAVY_MB) return { verdict: 'TOO HEAVY', why: `${mb.toFixed(1)} MB in one answer` }
  if (mb >= HEAVY_FROM_MB) {
    const density = kept / mb
    return density >= MIN_DENSITY
      ? { verdict: 'ADD (heavy)', why: `${mb.toFixed(1)} MB, ${density.toFixed(1)} kept roles per MB: add it with "heavy": true` }
      : { verdict: 'HOUSEHOLD', why: `${mb.toFixed(1)} MB for ${kept} kept roles (${density.toFixed(1)} per MB): only for a name job seekers look for` }
  }
  return { verdict: 'ADD', why: `${kept} kept roles, ${mb.toFixed(2)} MB` }
}
