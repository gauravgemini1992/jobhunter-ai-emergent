#!/usr/bin/env node
// Release 24 -- the rules a candidate employer board must meet before it is added to the registry (services/jobs/sources/board-vetting.js).
// Pure functions, no network. Run with: node tests/jobs/board-vetting.mjs
import { verdictFor, CLIENT_LISTING, plainText, MIN_KEPT, MIN_KEPT_SMALL, HEAVY_FROM_MB, TOO_HEAVY_MB, MIN_DENSITY, CLIENT_SHARE_LIMIT } from '../../services/jobs/sources/board-vetting.js'

let failures = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) }
  else console.log(`ok — ${label}`)
}
const v = (o, opt) => verdictFor({ ok: true, total: 100, kept: 20, mb: 1, clientShare: 0, ...o }, opt).verdict

assert(MIN_KEPT === 5 && MIN_KEPT_SMALL === 3 && HEAVY_FROM_MB === 5.5 && TOO_HEAVY_MB === 15 && MIN_DENSITY === 5 && CLIENT_SHARE_LIMIT === 0.2, 'the lines are the ones written in the registry comment and the runbook (5 / 3 kept roles, heavy from 5.5 MB, nothing over 15 MB, 5 kept roles per MB, 20 % client listings)')

// failures and empty boards
assert(verdictFor({ ok: false, total: 0 }).verdict === 'FAILED', 'a board that did not answer is FAILED')
assert(verdictFor({ ok: true, total: 0, kept: 0, mb: 0, clientShare: 0 }).verdict === 'FAILED', 'a board that lists nothing is FAILED')
assert(v({ kept: 0 }) === 'NONE', 'a board with roles but none kept by the region rule and the 30-day window is NONE (read every hour for nothing)')
{
  const none = verdictFor({ ok: true, total: 100, kept: 0, unplaced: 12, mb: 1, clientShare: 0 }, { days: 60 })
  assert(none.verdict === 'NONE' && none.why.includes('last 60 days') && none.why.includes('12 roles name no place') && !verdictFor({ ok: true, total: 100, kept: 0, mb: 1, clientShare: 0 }).why.includes('name no place'),
    'NONE names the age window it was counted with, and says when the board does hold roles that name no place (stored by the pull, found by no search by place)')
  assert(verdictFor({ ok: true, total: 100, kept: 0, unplaced: 1, mb: 1, clientShare: 0 }).why.includes('1 role names no place'), 'one unplaced role reads "1 role names no place"')
}

// how many kept roles
assert(v({ kept: 5 }) === 'ADD' && v({ kept: 4 }) === 'THIN', 'five kept roles are enough, four are THIN')
assert(v({ kept: 3 }, { small: true }) === 'ADD' && v({ kept: 2 }, { small: true }) === 'THIN' && v({ kept: 3 }) === 'THIN', 'three are enough for an India-first startup or an Australian / UAE employer (--small-ok), two are not')

// size
assert(v({ mb: 5.49, kept: 10 }) === 'ADD', 'under 5.5 MB a board is added as it is')
assert(v({ mb: 5.5, kept: 28 }) === 'ADD (heavy)' && v({ mb: 5.5, kept: 27 }) === 'HOUSEHOLD', 'from 5.5 MB a board needs 5 kept roles per MB to be added (heavy), otherwise it is HOUSEHOLD (a person decides)')
assert(v({ mb: 10, kept: 50 }) === 'ADD (heavy)' && v({ mb: 10, kept: 49 }) === 'HOUSEHOLD', 'exactly 5 kept roles per MB is enough (50 roles in 10 MB), 4.9 per MB is not')
assert(v({ mb: 13.3, kept: 197 }) === 'ADD (heavy)', 'Paytm Payments on 6 Nov 2026 (13.3 MB, 197 kept roles) is added as heavy')
assert(v({ mb: 11.8, kept: 14 }) === 'HOUSEHOLD', 'Veeva on 6 Nov 2026 (11.8 MB, 14 kept roles) is only for a name job seekers look for')
assert(v({ mb: 15, kept: 500 }) === 'ADD (heavy)' && v({ mb: 15.01, kept: 500 }) === 'TOO HEAVY', 'nothing over 15 MB, however many roles it holds')

// recruiters and marketplaces
assert(v({ clientShare: 0.2 }) === 'RECRUITER' && v({ clientShare: 0.19 }) === 'ADD', 'a board where one in five kept roles is a listing for an unnamed client is RECRUITER')
assert(v({ clientShare: 0.97, mb: 30, kept: 1 }) === 'RECRUITER', 'the recruiter check comes before the size and count checks (Weekday, 6 Nov 2026: 36 of 37)')
assert(verdictFor({ ok: true, total: 100, kept: 20, mb: 1, clientShare: 0 }).why.includes('20 kept roles'), 'every verdict carries its reason in words')

// the wording of a client listing: what is a listing for somebody else's role...
const yes = [
  'This role is for one of our clients Seniority level: Mid-Senior level',
  'This position is for a confidential client in fintech',
  'We are hiring on behalf of our client, a leading bank',
  'This opening is with one of our clients',
  'This role is for a client in the BFSI sector',
  'We are recruiting for one of our clients in Dubai',
  'Hiring on behalf of its clients',
  'We are a recruitment agency acting on behalf of our client',
  'Our client, a leading fintech, is looking for a Senior Engineer',
  'Our client, a fast-growing, venture-backed SaaS company, is hiring a Head of Sales',
  'Our client is seeking a Finance Manager',
  'Confidential client - role based in London',
  // more ways recruiters write it (adjectives in between, "Position with ...", no "is", a dash instead of commas, "has an urgent requirement", an opening "On behalf of ...")
  'Our client is a fast-growing fintech hiring a Head of Sales.',
  'Our client, a US-based SaaS company, is seeking a Product Manager.',
  'Our client – a leading bank – is looking for a Java Developer.',
  'On behalf of our client, we are looking for a Senior Data Engineer.',
  'We are hiring for a US-based client',
  'Hiring for a fast-growing client',
  'We are recruiting a Controller for one of our fast-growing clients',
  'Position with a confidential client in London',
  'Job Description: Our client, a Fortune-500 company, is hiring',
  'This role is for one of our esteemed clients.',
  'We represent a leading consultancy; this role is for our client in Pune',
  'Our Client is hiring an SDE-2',
  'Our client has an urgent requirement for a Senior Java Developer',
  'Hiring for Our Client - Senior Java Developer',
  'Headhunting for one of our clients in Dubai',
  'We are searching on behalf of our client, a UK fintech',
]
// ...and what is not: blurbs every consultancy has, the job itself, job-title words, near-miss spellings
const no = [
  'We work with our clients to build the best teams',
  'Our clients include banks and insurers across the UK',
  'Our clients are looking for innovative thinkers',
  'Our client portfolio is growing fast and we are looking for talented engineers',
  'Our client list is growing and we are hiring',
  'You will negotiate media on behalf of our clients',
  'you will act on behalf of a client-facing group',
  'Role is at our clients site in Pune (we are a consultancy; you are our employee)',
  "We are placing consultants at our client's premises",
  'You will handle confidential client information',
  'This role is for the Delhi platform team',
  'This role is with a client-facing team in Sydney',
  'This position is with a client success team',
  'This role is for a Client Partner in London',
  'We are hiring for a Client Success Manager',
  'We are hiring for our client services team',
  'This role is with a clientele of luxury brands',
  'Join the client success team and help our customers',
  'This is an internal role at Weekday. Not a role by a client.',
  // the job itself, whatever the verb: acting, placing, sourcing, representing, engaged ... "for / on behalf of our clients"
  'You will be acting on behalf of our clients in complex negotiations.',
  'As an Associate you will be acting for our clients in cross-border disputes.',
  'Responsible for placing media on behalf of our clients across digital channels.',
  'You will be placing campaigns for our clients and reporting results.',
  'Our consultants are engaged for our clients on multi-year programmes.',
  'Experience sourcing materials for our clients in the retail sector.',
  'The team is representing the brand for our clients in APAC.',
  // job-title words and possessives
  'We are hiring for a client-facing role',
  'We are hiring for our clients\u2019 success organisation',
  "We are hiring for our clients' success organisation",
  'As a Talent Partner you will be recruiting for our own teams',
  'This position is for a client engagement lead in Sydney.',
  'This job is for our client services team',
  'You will be hiring for our clients services team',
  'This role is for a client advocate',
  'This role is for a Client Implementation Specialist',
  // "confidential client" as a subject of the work, "looking forward", "looking at", a plural, no determiner
  'Confidential client data must be protected at all times. You will manage it.',
  'Confidential Client Services Associate - Private Banking',
  'Our client, Acme Corp, is looking forward to meeting you at the summit.',
  'Our client is looking at 20% growth next year so we are hiring engineers.',
  'Our clients are hiring',
  'Role is for clients of all sizes',
]
// known misses, left out on purpose (the header of board-vetting.js says why): each of these also reads as a plain duty in an ordinary employer's text
const knownMisses = [
  'We are looking for a Data Scientist for our client in Dubai',
  'Opening at one of our clients',
  'We are hiring at one of our clients',
  'Client: confidential. Role: Senior Analyst',
]
assert(knownMisses.every(t => !CLIENT_LISTING.test(t)), 'the documented misses stay misses (a change that catches them is a change of policy, with its own false matches)')
assert(yes.every(t => CLIENT_LISTING.test(t)), `it recognises the ways a listing says it is for somebody else (${yes.filter(t => !CLIENT_LISTING.test(t)).length} of ${yes.length} missed)`)
assert(no.every(t => !CLIENT_LISTING.test(t)), `it does not take a company blurb ("our clients"), the job itself ("on behalf of our clients"), a consultancy's own site placement, or job-title words (client success, client-facing, Client Partner) for a client listing (${no.filter(t => CLIENT_LISTING.test(t)).length} of ${no.length} wrongly matched)`)
// the same test on long, hostile input must stay fast (every part of the pattern is bounded; an independent review found two open-ended whitespace
// repeats side by side in the "Our client ..." pattern, 32,000 spaces after "our client" took a second)
const sp = n => ' '.repeat(n)
const probes = {
  'our client + 32k spaces': 'our client' + sp(32000) + 'x', 'our client + 200k spaces': 'our client' + sp(200000) + 'x', 'our client + 200k newlines': 'our client' + '\n'.repeat(200000),
  'role is for a + 200k spaces': 'role is for a ' + sp(200000) + 'x', 'role is for a + words': 'role is for a ' + 'word '.repeat(100000), 'role is for a (x20000)': 'role is for a '.repeat(20000),
  'role is with a (x20000)': 'role is with a '.repeat(20000), 'hiring + words + for our client': 'hiring ' + 'word '.repeat(100000) + 'for our client', 'hiring for a (x30000)': 'hiring for a '.repeat(30000),
  'our client + ", x"': 'our client' + ', x'.repeat(50000), 'Our client, + "a " + ", is"': 'Our client, ' + 'a '.repeat(70000) + ', is', 'our client - words - is': 'our client \u2013 ' + 'a '.repeat(70000) + ' \u2013 is',
  'our client is a + words + hiring': 'our client is a ' + 'word '.repeat(100000) + 'hiring', 'our client is a (x20000)': 'our client is a '.repeat(20000), 'recruiting for a + words': 'recruiting for a ' + 'word '.repeat(100000),
  'on behalf of our + words + client': 'On behalf of our ' + 'word '.repeat(100000) + 'client', 'on behalf of our client (x20000)': 'on behalf of our client '.repeat(20000),
  'role is for a + hyphens': 'role is for a ' + '-'.repeat(200000), 'role is for a + a- x100000': 'role is for a ' + 'a-'.repeat(100000), 'confidential (x30000)': 'confidential '.repeat(30000),
  'a confidential client (x20000)': 'a confidential client '.repeat(20000), 'clientclient...': 'job is for a ' + 'client'.repeat(50000), 'client + apostrophes': "role is for a client" + "'".repeat(200000),
  'hiring for our client success (x20000)': 'hiring for our client success '.repeat(20000), 'job is at a + client x50000': 'job is at a ' + 'client'.repeat(50000),
}
const timed = Object.entries(probes).map(([name, t]) => { const t0 = process.hrtime.bigint(); CLIENT_LISTING.test(t); return [name, Number(process.hrtime.bigint() - t0) / 1e6] })
const slowest = timed.reduce((a, b) => (b[1] > a[1] ? b : a))
assert(slowest[1] < 100, `${timed.length} probes of 140,000 to 500,000 characters each take under 100 ms (slowest: ${slowest[0]}, ${slowest[1].toFixed(1)} ms)`)

// the text the check reads out of a description: Greenhouse sends it HTML-escaped, Lever and Ashby send real HTML
{
  const escaped = '&lt;div class=&quot;content-intro&quot;&gt;&lt;p&gt;&lt;strong&gt;Confidential client&lt;/strong&gt; - role based in London&lt;/p&gt;&lt;/div&gt;'
  assert(plainText(escaped) === 'Confidential client - role based in London' && CLIENT_LISTING.test(plainText(escaped)), 'an escaped Greenhouse description comes out as plain words (no "div class quot" noise), so a listing that opens with "Confidential client" is still seen')
  assert(plainText('&lt;p&gt;WPP Enterprise&lt;span class=&quot;Apple-converted-space&quot;&gt;&amp;nbsp;&lt;/span&gt;Solutions &amp;amp; more&lt;/p&gt;') === 'WPP Enterprise Solutions & more', 'entities inside the text (&amp;nbsp;, &amp;amp;) are decoded after the tags are gone')
  assert(plainText('<p>Real <b>HTML</b> &amp; text &#39;quoted&#39; &euro; x &#x41; &#0; &#xD800;</p>') === "Real HTML & text 'quoted' x A", 'real HTML, numeric entities, unknown entities and impossible code points come out as words and spaces')
  assert(plainText(null) === '' && plainText(undefined) === '' && plainText(12) === '12', 'nothing, or not text, does not throw')
  assert(plainText('x'.repeat(50000), { max: 100 }).length === 100, 'only the first part of a long description is read')
  assert(plainText('salary < 50k <b>bold</b> end') === 'salary < 50k bold end', 'a stray < in the text is not taken for the start of the next tag')
  assert(plainText('a < ' + 'y'.repeat(2500) + ' > b') === 'a < ' + 'y'.repeat(2500) + ' > b' && plainText('a <' + 'y'.repeat(1900) + '> b') === 'a b', 'a < and a > more than 2,000 characters apart are text, closer together they are a tag')
  const hostile = ['<'.repeat(20000), '&'.repeat(20000), '&#'.repeat(10000), '<a '.repeat(7000), '&lt;'.repeat(5000), '&amp;'.repeat(4000)]
  const slow = Math.max(...hostile.map(t => { const t0 = process.hrtime.bigint(); plainText(t); return Number(process.hrtime.bigint() - t0) / 1e6 }))
  assert(slow < 100, `hostile descriptions (unclosed tags, bare ampersands, long runs of entities) are read in under 100 ms (slowest ${slow.toFixed(1)} ms)`)
}

if (failures > 0) { console.error(`\n${failures} assertion(s) failed.`); process.exit(1) }
console.log('\nAll board-vetting assertions passed.')
