# Field knowledge packs (interview engine)

A language model asked for an interview question falls back on the most common way a field is talked about, and that is often years out of date: an AngularJS controllers question for a front-end role, Create React App for a React role, LIBOR for a finance role, Universal Analytics for a marketer. `services/interview/field-knowledge.js` gives the engine a small, hand-curated and reviewable memory of what present-day practice looks like in each field at each depth, plus a deterministic check for retired or superseded terms in a generated question.

It is plain functions: no network, no AI calls, no database. Everything is tested in plain node (`node --no-warnings tests/interview/field-knowledge.mjs`, 4,819 checks at the time of writing).

## What is in it

There are 12 packs: Engineering, Data / ML, Product, Design, Sales, Marketing, Customer Success / Support, Operations, Finance, HR / People, Executive / Leadership and General / Specialist (the fallback). Each pack has, for each of four depth bands, 6 focus lines ("what real work looks like") and 3 to 4 situations a candidate can draw on, plus 20 to 26 vocabulary items a practitioner uses naturally and a list of dated terms. In total: 288 focus lines, 191 situations, 282 vocabulary items and 47 dated terms. All of it is deep-frozen.

| Band | Depth tiers (from `competency-matrix.js`) |
|---|---|
| foundation | entry, junior |
| practitioner | mid (also the answer for an unknown tier) |
| expert | senior, lead |
| leader | manager, director, vp_executive |

`bandForTier` also accepts the tier index 0 to 7. `familyKeyForLabel` accepts a label from `role-profile.js` ("Data / ML"), a key ("data_ml") or a few aliases ("hr", "support") and returns `general` for anything else, so an unknown family never throws.

## Using it

```js
import { fieldNotesFor, describeFieldNotes, findOutdatedTerms } from './field-knowledge.js'

// 1. before writing the question: a budgeted block for the prompt (at most 1,000 characters)
const notes = fieldNotesFor({ family: 'Engineering', tier: 'senior', competencyLabel: 'System design', type: 'technical' })
const block = describeFieldNotes(notes, { type: 'technical' })

// 2. after writing it: are there retired or superseded terms in the question?
const hits = findOutdatedTerms(question, { family: 'Engineering', allowTerms: candidateSkillsToolsAndEmployers })
// -> [{ id, matched, say_instead, level: 'outdated' | 'legacy', note }]
```

The block looks like this (985 characters):

```
FIELD NOTES (present-day practice for a senior Engineering interview):
Real work at this level: system design under real constraints: consistency, availability, latency and cost; raising the bar: design reviews, ADRs, mentoring and engineering standards; reliability: SLOs, error budgets, graceful degradation, backpressure, capacity planning; incremental migrations (strangler pattern, backfills, dual writes) with a rollback plan; data modelling and schema evolution without downtime; security and supply-chain risk: threat modelling, least privilege, dependency policy
Situations to draw on: a large design decision where colleagues disagreed; a risky migration or rewrite and how they de-risked it
Natural vocabulary (only if it fits): pull request review, CI/CD pipeline, feature flags
Dated phrasing to avoid: say "Python 3 (a supported release)" not "Python 2"; say "a supported Node.js LTS release" not "Node.js 20 or older"
Background only: do not recite, list or quote these.
```

How the content is chosen:

- **Caps by question type.** technical: 6 focus lines, 3 situations, 24 vocabulary items, 6 dated phrasings. scenario: 5, 4, 24, 6. behavioral: 3, 4, 12, 3. hr: 3, 4, 10, 2. An unknown type uses the technical caps. `describeFieldNotes` adds lines in a fixed priority order until the 1,000-character budget is used: technical and scenario blocks favour focus lines, behavioural and HR blocks favour situations, and the vocabulary line gets whatever space is left.
- **The competency label only reorders.** Lines whose words start with a stem of the competency label ("design" lifts the design lines) come first. Nothing is ever removed, so a competency the packs do not mention still gets a full block.
- **Deterministic and copy-safe.** The same input gives the same output, and the returned arrays are copies, so callers cannot change the packs.

## Dated terms

Each term has an id, a case-insensitive pattern, what to say instead, a one-line note that states what changed and when, an example question the test proves it catches, and optional `requires` and `unless` patterns for ambiguous words (for example "node", "FID", "ZooKeeper", "Bard", "Helm 2" must have a technical context, and "Twitter" is fine when the text says "formerly Twitter").

Two levels:

- **outdated**: retired, removed or no longer supported (Python 2, AngularJS, LIBOR, Universal Analytics). Never the premise of a new question. A validator should reject or regenerate.
- **legacy**: superseded or renamed but still around (Azure AD, Twitter, SHA-1, SAP ECC, India's older labour Acts). Prefer the current name. A validator can warn.

| Field | Own | + shared | Total | outdated / legacy |
|---|---|---|---|---|
| Engineering | 22 | 3 | 25 | 20 / 5 |
| Data / ML | 10 | 3 | 13 | 8 / 5 |
| Product | 4 | 3 | 7 | 6 / 1 |
| Design | 4 | 3 | 7 | 5 / 2 |
| Sales | 1 | 3 | 4 | 3 / 1 |
| Marketing | 3 | 3 | 6 | 5 / 1 |
| Customer Success / Support | 2 | 3 | 5 | 4 / 1 |
| Operations | 3 | 3 | 6 | 4 / 2 |
| Finance | 6 | 3 | 9 | 5 / 4 |
| HR / People | 3 | 3 | 6 | 2 / 4 |
| Executive / Leadership | 0 | 3 | 3 | 2 / 1 |
| General / Specialist | 0 | 3 | 3 | 2 / 1 |

Several terms are shared across fields (for example Jira Server and Internet Explorer), so the distinct total is 47: 31 outdated and 16 legacy. The three shared terms are Skype, Twitter (now X) and Privacy Shield.

**What `findOutdatedTerms` does and does not flag**

- With a `family` it checks that field plus the shared terms. With no family it checks every term. An unknown family checks the shared terms only.
- Results are sorted outdated first, then by position in the text, then by id. Each term appears at most once.
- It reads at most the first 4,000 characters, and the patterns are simple, so a hostile or huge input cannot make it slow.
- **Migration framing is exempt.** A match is not flagged when a migration word (migrate, move off, replace, upgrade, modernise, deprecate, sunset, retire, end of life, legacy, phase out, transition, cut over, decommission) sits within 80 characters of it. "How would you migrate an AngularJS app to Angular?" is a good question. One occurrence outside that window is enough to flag.
- **The candidate's own vocabulary is exempt.** Pass `allowTerms` with the candidate's skills, tools and employers. An entry allows a term when, after lowercasing and dropping everything but letters and digits, it equals the term id or contains the matched phrase. So "AngularJS" allows AngularJS, "Twitter Inc." allows Twitter, but "Python 3" does not allow Python 2 and "Node.js" does not allow "Node.js 16". Entries shorter than 3 characters and non-strings are ignored. Employer names matter: a company called "Skype" or "Twitter" should be in the list.

## Deliberately not flagged

These looked like candidates and were left out on purpose.

- **Looker Studio and Data Studio.** Google renamed Data Studio to Looker Studio in 2022, and two trade sites report the rename was reversed in April 2026 (not confirmed on a Google page). Neither name is treated as dated.
- **ChatGPT plugins.** One secondary source says the term was revived in 2026, so it is not treated as retired.
- **WCAG 2.1** and **specific Python 3.x versions.** Judgement calls, not findings. Both are superseded or have end-of-life dates that move every year, but a candidate can have honest experience with them and they are still common targets in contracts.
- **Node.js 22 and later.** Still supported at the review date.
- **"Assessment year" in older years.** Not flagged when the text names a year from 2010 to 2026 or says "tax year", because the 1961 Act still governs those years.
- **MT103 / MT202 in a domestic context.** Not flagged when the text says domestic, local, RTGS or NEFT, because the retirement date applies to SWIFT cross-border payments.
- **Bare "Bard", "node", "FID", "ZooKeeper", "Tiller", "Salesforce Workflow Rules"** without a matching context (see `requires` above), because they are ordinary words or names elsewhere.

## Keeping it current

1. Read the vendor or regulator page, not a summary of it. Add or change the term in `field-knowledge.js` with the date in the note, an `example` question, and `requires` / `unless` if the word is ambiguous.
2. Run `node --no-warnings tests/interview/field-knowledge.mjs`. The suite fails if an example is not caught, if the suggested replacement would trigger the same term, if a fine question is flagged, if a pack's own text uses a dated term, or if a prompt block goes over 1,000 characters.
3. Bump `FIELD_PACK_META.reviewed_on`.

The data was checked in 2026-11. Dated claims go stale: re-check at least twice a year, and whenever a vendor announces an end of support. The first things to re-check are the ones that move on their own: SAP ECC maintenance dates, Node.js and Python release lines, and Kubernetes removals.

## Limits

- **Written by an AI assistant from public sources and not reviewed by practitioners in each field.** The dated terms trace to the sources below. The focus lines, situations and vocabulary are the author's judgement and have not been compared with an outside list, so a domain expert should read them before they are treated as authoritative. A pack is a prompt aid, not a rubric.
- **A missing flag does not mean a question is current.** Only the 47 terms above are checked. Executive and General have no field-specific terms and Sales has one, so the check is thin there.
- **Vocabulary is one flat list per field, not per band.** When the block is tight the first few items are shown, so a senior engineer can see basic items such as "pull request review". It is the lowest-priority line.
- **English only.** The patterns do not match other languages.
- **Not yet exercised against real model output.** The checks use hand-written questions. How often a live model repeats a dated term, and how well it follows the block, has not been measured.

**Unverified or hedged**

- SAP ECC maintenance dates come from one partner blog, and the note says to check the latest SAP notes.
- Selenium RC: no removal version was verified. The note only says it was deprecated long ago (source: Wikipedia).
- The Assistants API sunset date (26 August 2026) had passed at the review date. No extension was found, and the note is worded as an announcement.
- TensorFlow 1: maintenance status was not verified. The note says only that TF2 is eager by default and TF1 code survives through `tf.compat.v1`.
- Adobe's Flash page showed a conflicting banner date. The note uses 31 December 2020 (end of support) and 12 January 2021 (content blocked).
- India's Labour Codes (effective 21 November 2025) rest on one law-firm summary. The EPF Act, 1952 stays in force until later notified. State rules and the official Gazette notifications were not checked.
- India's DPDP Act was read and nothing from it is encoded, so no claim about it is made.

## Sources

All pages were read for the 2026-11 review.

| Terms | Source |
|---|---|
| Python 2 | python.org/doc/sunset-python-2/ |
| Node.js 20 and older | endoflife.ai (Node.js page), customerhub.wpvip.com (Node 20 end of life) |
| AngularJS | docs.angularjs.org/misc/version-support-status |
| Create React App | vi.react.dev/blog/2025/02/14/sunsetting-create-react-app |
| Vue 2 | blog.vuejs.org/posts/vue-2-eol |
| TSLint | typescript-eslint.io/users/what-about-tslint |
| Protractor | blog.angular.dev, Protractor deprecation update (August 2023) |
| TLS 1.0 / 1.1 | RFC 8996 (rfc-editor.org) |
| Kafka and ZooKeeper | kafka.apache.org, 4.0 release post |
| PodSecurityPolicy, dockershim | Kubernetes blog posts of 23 August 2022 and 17 February 2022 |
| ingress-nginx | kubernetes.dev/blog/2025/11/12/ingress-nginx-retirement |
| Helm 2 / Tiller | helm.sh/blog/helm-2-becomes-unsupported, helm.sh/docs/faq/changes_since_helm2/ |
| Docker Compose v1 | docs.docker.com/retired.md |
| Selenium RC | en.wikipedia.org/wiki/Selenium_(software) |
| OAuth implicit grant | RFC 9700 (rfc-editor.org) |
| SHA-1 | NIST's SHA-1 retirement announcement |
| Azure AD | Microsoft's Entra ID rename announcement (July 2023) |
| Jira Server | atlassian.com/licensing/server-end-of-support |
| Internet Explorer | Windows blog, IE11 desktop retirement |
| Flash | adobe.com, Flash Player end-of-life page |
| FID and INP | web.dev, INP becomes a Core Web Vital (two posts) |
| Universal Analytics, Google Optimize | support.google.com/analytics/answer/11583528 and /answer/12979939 |
| Data Studio / Looker Studio (not flagged) | ppc.land, techwyse |
| Salesforce Workflow Rules, Process Builder | salesforceben.com |
| SAP ECC | blog.d-velop.com |
| ISO/IEC 27001:2013 | sgs.com, ISO 27001 transition |
| Assistants API, legacy completion models | OpenAI developer community announcements |
| LangChain legacy chains | docs.langchain.com, migrating to LangChain v1 |
| Bard | InfoQ, Bard becomes Gemini |
| TensorFlow 1 | tensorflow.org/guide/migrate |
| Airflow 1 | Apache Airflow, supported versions page |
| PrestoSQL | trino.io/blog/2020/12/27/announcing-trino |
| ChatGPT plugins (not flagged) | dragapp.com |
| InVision | alternativeto.net |
| Adobe XD | theregister.com |
| LIBOR | newyorkfed.org/arrc/sofr-transition |
| SWIFT MT103 / MT202 | paymentexpert.com, pcbb.com (ISO 20022 coexistence) |
| PCI DSS v3.2.1 | PCI SSC blog on future-dated requirements |
| IAS 17 | ifrs.org, IFRS 16 news item |
| Income-tax Act, 2025 | incometax.gov.in, Income-tax Act 2025 FAQ |
| India Labour Codes | DLA Piper, Labour Codes overview |
| DPDP Act (read, not encoded) | Hogan Lovells, DPDP overview |
| Skype | support.microsoft.com/skype/ |
| Twitter to X | appleinsider.com |
| Privacy Shield | McCann FitzGerald, Data Privacy Framework post |
