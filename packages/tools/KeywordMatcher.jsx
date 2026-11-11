'use client'
// The Resume Keyword Matcher: two boxes, one button, and the list of skills and tools in a job description that the resume does not use.
//
// Everything happens in this component's memory. The text is compared by the pure functions in keyword-match.js; nothing is sent, stored,
// counted or tracked (tests/tools/keyword-match.mjs reads this file and fails if it ever calls fetch, a beacon, storage or an analytics
// call). The fields and the result are also marked data-clarity-mask so that a screen recording, if the visitor has allowed analytics
// cookies, hides what was pasted. Spell-check is off because some browsers send text to their own service for it.
//
// The component says what it is: a word comparison, not an ATS score. Signed-out readers get "Start free"; signed-in readers get the
// full ATS check. The line under the buttons is freePlanPromise(), the plan catalog's own words, so no price or number of days is typed here.
import { useRef, useState } from 'react'
import Link from 'next/link'
import { SignedIn, SignedOut } from '@clerk/nextjs'
import { ArrowRight, Check, Eraser, ShieldCheck, Sparkles } from 'lucide-react'
import { compare, GROUPS, MAX_CHARS, MIN_WORDS } from './keyword-match'
import { freePlanPromise } from '@/packages/seo/video-interview'

// Made-up people and companies, so that "Try an example" shows how the page works without anyone pasting their own resume first.
const EXAMPLE_RESUME = `Sample Candidate — Data Analyst
City, State

Summary
Analyst with four years of experience turning data into decisions for online retail teams.

Experience
Data Analyst, Example Commerce Ltd (2022 - present)
- Built weekly dashboards in Power BI for the category and marketing teams
- Wrote SQL against PostgreSQL and Snowflake to track funnel conversion and retention
- Designed and analysed A/B tests on checkout, and presented results to product managers
- Automated monthly reporting with Python and pandas, saving eight hours a week
Junior Analyst, Sample Logistics Ltd (2020 - 2022)
- Cleaned and modelled delivery data in Excel and SQL; reduced late deliveries by 11 percent
- Worked with engineers and operations to define KPIs

Skills
SQL, Python, Power BI, Excel, Snowflake, PostgreSQL, A/B testing, data visualization`

const EXAMPLE_JOB = `Senior Data Analyst — Example Retail Co.

About the role
Join us as a Data Analyst on our growth team. You will turn raw data into decisions for product, marketing and operations.

Responsibilities
- Build dashboards in Tableau and Power BI for senior stakeholders
- Write complex SQL queries against Snowflake and BigQuery
- Run A/B tests and report the results with statistical analysis
- Automate recurring reports using Python (pandas) and Airflow
- Partner with cross-functional teams, product managers and engineers
- Present findings clearly to non-technical stakeholders

Requirements
- 3+ years of experience in data analytics or business intelligence
- Strong SQL and Python skills; experience with dbt is a plus
- Knowledge of data modeling and ETL pipelines
- Excellent communication skills and attention to detail
- Experience with Looker, Excel and Google Analytics`

const FIELD = 'w-full min-h-[260px] rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3 text-[14px] leading-relaxed outline-none focus:border-primary/40 resize-y'
const GOLD = 'inline-flex items-center justify-center gap-2 rounded-full bg-gradient-to-br from-[#FFE4A8] via-[#F5C97B] to-[#C9962F] px-5 py-3 text-[13px] font-semibold tracking-tight text-[#1A1200] shadow-[0_0_24px_rgba(245,201,123,0.35)] transition hover:shadow-[0_0_38px_rgba(245,201,123,0.55)]'
const GHOST = 'inline-flex items-center justify-center gap-2 rounded-full border border-white/15 bg-white/[0.04] px-4 py-3 text-[12px] uppercase tracking-[0.18em] text-muted-foreground transition hover:border-primary/45 hover:text-foreground'
// The page shell colours and underlines every link in an article; these two links sit inside it, so the styles are inline (see ArticleCta.jsx).
const GOLD_STYLE = { color: '#1A1200', textDecoration: 'none' }
const GHOST_STYLE = { color: 'inherit', textDecoration: 'none' }
// The same shell indents every list and spaces its items (list-disc, pl-5, space-y-1.5), which would push the chips in from the label and make
// the first one in each row taller than the rest; the chip lists are rows of tags, so they take no indent, marker or extra gap.
const CHIP_LIST_STYLE = { listStyle: 'none', paddingLeft: 0, marginBottom: 0 }
const CHIP_STYLE = { marginTop: 0 }

const MESSAGES = {
  'resume-short': `Paste a little more of your resume: at least ${MIN_WORDS} words.`,
  'job-short': `Paste a little more of the job description: at least ${MIN_WORDS} words.`,
}

function Chip({ term, tone }) {
  const base = tone === 'missing'
    ? 'border-amber-300/35 bg-amber-300/10 text-foreground'
    : 'border-white/10 bg-white/[0.04] text-muted-foreground'
  const wrote = term.foundAs && term.foundAs.toLowerCase() !== term.display.toLowerCase() ? ` (you wrote: ${term.foundAs})` : ''
  return (
    <li className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[13px] ${base}`} style={CHIP_STYLE} data-testid={`kw-${tone}-chip`}>
      <span>{term.display}</span>
      {term.count > 1 && <span className="text-[11px] text-muted-foreground">×{term.count} in the posting</span>}
      {wrote && <span className="text-[11px] text-muted-foreground">{wrote}</span>}
    </li>
  )
}

function Group({ terms, tone }) {
  const groups = Object.keys(GROUPS).filter((g) => terms.some((t) => t.group === g))
  return (
    <div className="mt-3 space-y-4">
      {groups.map((g) => (
        <div key={g}>
          <div className="text-[11px] uppercase tracking-[0.22em] text-muted-foreground">{GROUPS[g]}</div>
          <ul className="mt-2 flex flex-wrap gap-2" style={CHIP_LIST_STYLE}>
            {terms.filter((t) => t.group === g).map((t) => (<Chip key={`${g}-${t.id}`} term={t} tone={tone} />))}
          </ul>
        </div>
      ))}
    </div>
  )
}

export function KeywordMatcher() {
  const [resume, setResume] = useState('')
  const [job, setJob] = useState('')
  const [result, setResult] = useState(null)
  const headingRef = useRef(null)

  const run = (r = resume, j = job) => {
    const out = compare(r, j)
    setResult(out)
    // move the reader to the answer; the heading takes focus so a screen reader announces it
    setTimeout(() => { try { headingRef.current?.focus({ preventScroll: false }) } catch { /* not focusable yet */ } }, 0)
  }
  const useExample = () => { setResume(EXAMPLE_RESUME); setJob(EXAMPLE_JOB); run(EXAMPLE_RESUME, EXAMPLE_JOB) }
  const clear = () => { setResume(''); setJob(''); setResult(null) }

  const counter = (n) => (
    <span className={n > MAX_CHARS ? 'text-amber-300' : 'text-muted-foreground/80'}>{n.toLocaleString('en-US')} / {MAX_CHARS.toLocaleString('en-US')} characters</span>
  )

  return (
    <div className="not-prose" data-testid="keyword-matcher">
      <div className="flex items-start gap-3 rounded-2xl border border-primary/25 bg-primary/[0.06] px-4 py-3 text-[13px] leading-relaxed" data-testid="kw-privacy">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
        <p>Your text stays on this page. The comparison runs in your browser, and nothing you paste is uploaded or saved by us.</p>
      </div>

      <div className="mt-5 grid gap-5 md:grid-cols-2" data-clarity-mask="true">
        <div>
          <label htmlFor="kw-resume" className="block text-[12px] uppercase tracking-[0.22em] text-muted-foreground mb-2">Your resume</label>
          <textarea id="kw-resume" className={FIELD} value={resume} onChange={(e) => setResume(e.target.value)} placeholder="Paste the text of your resume here" spellCheck={false} autoComplete="off" autoCorrect="off" autoCapitalize="off" data-clarity-mask="true" />
          <div className="mt-1.5 text-[11px]">{counter(resume.length)}</div>
        </div>
        <div>
          <label htmlFor="kw-job" className="block text-[12px] uppercase tracking-[0.22em] text-muted-foreground mb-2">The job description</label>
          <textarea id="kw-job" className={FIELD} value={job} onChange={(e) => setJob(e.target.value)} placeholder="Paste the job posting here, including the requirements" spellCheck={false} autoComplete="off" autoCorrect="off" autoCapitalize="off" data-clarity-mask="true" />
          <div className="mt-1.5 text-[11px]">{counter(job.length)}</div>
        </div>
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-3">
        <button type="button" onClick={() => run()} className={GOLD} data-testid="kw-compare"><Sparkles className="h-4 w-4" aria-hidden="true" /> Compare</button>
        <button type="button" onClick={useExample} className={GHOST} data-testid="kw-example">Try an example</button>
        <button type="button" onClick={clear} className={GHOST} data-testid="kw-clear"><Eraser className="h-3.5 w-3.5" aria-hidden="true" /> Clear</button>
      </div>

      <div aria-live="polite" data-clarity-mask="true" className="mt-6" data-testid="kw-result-region">
        {result && !result.ok && (
          <p role="alert" className="rounded-2xl border border-amber-300/35 bg-amber-300/10 px-4 py-3 text-[13px]" data-testid="kw-message">{MESSAGES[result.reason]}</p>
        )}

        {result && result.ok && (
          <section className="rounded-3xl border border-white/10 bg-white/[0.03] p-5 md:p-6" data-testid="kw-result">
            <h2 ref={headingRef} tabIndex={-1} className="font-display text-2xl leading-tight outline-none">
              {result.terms.length === 0
                ? 'No specific skills or tools found in this posting'
                : `Your resume uses ${result.coverage.found} of the ${result.coverage.total} terms picked out of this posting`}
            </h2>
            {result.terms.length > 0 && (
              <>
                <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-white/10" role="img" aria-label={`${result.coverage.percent} percent of the terms are in your resume`}>
                  <div className="h-full rounded-full bg-gradient-to-r from-[#F5C97B] to-[#C9962F]" style={{ width: `${result.coverage.percent}%` }} />
                </div>
                <p className="mt-2 text-[13px] text-muted-foreground" data-testid="kw-coverage">
                  Keyword coverage: about {result.coverage.percent} percent. This is a count of shared words, not an ATS score, and a real system or a person reads more than words.
                </p>
              </>
            )}
            {result.terms.length === 0 && (
              <p className="mt-3 text-[13px] text-muted-foreground">Try pasting the whole posting, including the requirements. A posting that names no skills or tools gives this check nothing to compare.</p>
            )}

            {(result.truncated.resume || result.truncated.job) && (
              <p className="mt-3 text-[13px] text-amber-200" data-testid="kw-truncated">
                Only the first {MAX_CHARS.toLocaleString('en-US')} characters of {result.truncated.resume && result.truncated.job ? 'each box were' : result.truncated.resume ? 'your resume was' : 'the posting was'} compared.
              </p>
            )}

            {result.missing.length > 0 && (
              <div className="mt-6">
                <h3 className="text-[15px] font-medium">In the posting, not in your resume ({result.missing.length})</h3>
                <Group terms={result.missing} tone="missing" />
                <p className="mt-4 text-[13px] leading-relaxed text-muted-foreground">
                  Add a term only if it is true for you, and put it where it fits: your skills line, or the bullet where you used it. Words you cannot talk about in an interview will not help you there. Ways of working, such as communication, read best as an example in a bullet rather than a word in a list.
                </p>
              </div>
            )}

            {result.found.length > 0 && (
              <div className="mt-6">
                <h3 className="text-[15px] font-medium">Already in your resume ({result.found.length})</h3>
                <Group terms={result.found} tone="found" />
              </div>
            )}

            <div className="mt-6 flex flex-col gap-3 border-t border-white/10 pt-5 sm:flex-row sm:flex-wrap sm:items-center">
              <SignedOut>
                <Link href="/sign-up" className={GOLD} style={GOLD_STYLE}>Start free <ArrowRight className="h-4 w-4" aria-hidden="true" /></Link>
              </SignedOut>
              <SignedIn>
                <Link href="/ats" className={GOLD} style={GOLD_STYLE}>Open the ATS check <ArrowRight className="h-4 w-4" aria-hidden="true" /></Link>
              </SignedIn>
              <Link href="/blog/job-description-keywords-for-resume" className={GHOST} style={GHOST_STYLE}>How to use a posting's words honestly</Link>
              <p className="w-full text-[12.5px] leading-relaxed text-muted-foreground" data-testid="kw-cta-note"><Check className="mr-1 inline h-3 w-3" aria-hidden="true" />{freePlanPromise()}</p>
            </div>
          </section>
        )}
      </div>
    </div>
  )
}
