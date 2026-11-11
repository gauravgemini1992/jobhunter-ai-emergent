#!/usr/bin/env node
// Nov 2026 — the resume-to-job-description keyword check (packages/tools/keyword-match.js, KeywordMatcher.jsx and its page).
// What this pins:
//   - the words it reads: C++, C#, Node.js, CI/CD, A/B, P&L and .NET survive tokenising; simple endings and the listed word families meet
//     (manage / managed / management, analyze / analysis) and "manager" is not "management";
//   - the answers on three realistic resume and job description pairs (data, marketing, engineering): what is found, what is missing, and
//     that no filler ("experience", "team", "strong"), company name, city or perk ("learning budget") shows up as a keyword;
//   - short forms count both ways (JS and JavaScript, K8s and Kubernetes, ML and machine learning, SEO and search engine optimization);
//   - "2022 - present" is a date, not a presentation skill;
//   - too little text is refused, long text is cut and says so, the same input always gives the same answer, and 20 000 characters of
//     each take well under a second;
//   - the built-in list has no two terms claiming the same way of writing it;
//   - what the reader pastes never leaves the page: the engine, the component and the page never call fetch, XHR, sendBeacon, WebSocket,
//     localStorage, sessionStorage, cookies or any analytics call.
//
// Zero network calls. Run with: node tests/tools/keyword-match.mjs

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { compare, tokenize, stem, dictionaryReport, MAX_CHARS, MAX_TERMS, MIN_WORDS } from '../../packages/tools/keyword-match.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
let failures = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) } else console.log(`ok — ${label}`)
}
const names = (list) => list.map((t) => t.display)
const has = (list, display) => list.some((t) => t.display.toLowerCase() === display.toLowerCase())

// --- 1) the words it reads -------------------------------------------------------------------------------------------------------
const lows = (s) => tokenize(s).map((t) => t.low)
assert(lows('C++ and C# with Node.js').join(' ') === 'c++ and c# with node js', 'C++, C# and Node.js are read as the tools they are')
assert(lows('We use CI/CD and A/B testing').includes('cicd') && lows('We use CI/CD and A/B testing').includes('abtest'), 'CI/CD and A/B stay in one piece')
assert(tokenize('CI/CD, A/B, P&L, .NET').map((t) => t.raw).join(' ') === 'CI/CD A/B P&L .NET', 'they are shown the way they were written')
assert(stem('managed') === stem('manage') && stem('managing') === stem('management'), 'manage, managed, managing and management are one word')
assert(stem('manager') !== stem('management'), 'a manager is not management (a posting that says "work with product managers" is not asking for product management)')
assert(stem('analysis') === stem('analyze') && stem('analytics') === stem('analyst'), 'analysis, analyze, analytics and analyst are one word')
assert(stem('dashboards') === stem('dashboard') && stem('databases') === stem('database'), 'plurals meet their singular')
assert(stem('president') !== stem('present') && stem('testimonial') !== stem('test'), 'words that only look alike are kept apart')
assert(tokenize("the company's role").map((t) => t.low).join(' ') === 'the company role', "'s is dropped")

// --- 2) three realistic pairs ----------------------------------------------------------------------------------------------------
const JD_DATA = `Senior Data Analyst — Acme Retail, Bengaluru

About the role
Join Acme as a Data Analyst on our growth team. You will turn raw data into decisions for product, marketing and operations.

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
- Experience with Looker, Excel and Google Analytics
- Comfortable working in a fast-paced, data-driven environment
We are an equal opportunity employer. Perks include health insurance, learning budget and flexible hours.`
const CV_DATA = `Priya Sharma — Data Analyst
Bengaluru | priya@example.com

Summary
Analyst with four years of experience turning data into decisions for e-commerce teams.

Experience
Data Analyst, Northwind Commerce (2022 - present)
- Built weekly dashboards in Power BI for the category and marketing teams
- Wrote SQL against PostgreSQL and Snowflake to track funnel conversion and retention
- Designed and analysed A/B tests on checkout, and presented results to product managers
- Automated monthly reporting with Python and pandas, saving eight hours a week
Junior Analyst, Bluebird Logistics (2020 - 2022)
- Cleaned and modelled delivery data in Excel and SQL; reduced late deliveries by 11 percent
- Worked with engineers and operations to define KPIs

Skills
SQL, Python, Power BI, Excel, Snowflake, PostgreSQL, A/B testing, data visualization
Education
B.Tech, Computer Science`
const d = compare(CV_DATA, JD_DATA)
assert(d.ok && d.terms.length > 10 && d.terms.length <= MAX_TERMS, `data pair: ${d.terms.length} terms picked out (at most ${MAX_TERMS})`)
for (const t of ['SQL', 'Python', 'Power BI', 'Excel', 'Snowflake', 'Pandas', 'a/b testing', 'dashboards']) assert(has(d.found, t), `data pair: "${t}" is found in the resume`)
for (const t of ['Tableau', 'Looker', 'BigQuery', 'Airflow', 'dbt', 'ETL', 'Google Analytics', 'data modeling', 'business intelligence', 'communication', 'attention to detail']) assert(has(d.missing, t), `data pair: "${t}" is missing from the resume`)
assert(has(d.found, 'presentation skills') && /presented/i.test(d.found.find((t) => t.display === 'presentation skills').foundAs), 'data pair: "presented results" counts as a presentation skill, and "(2022 - present)" does not')
assert(!d.terms.some((t) => /acme|bengaluru|retail|experience|team|strong|perks|insurance|budget|equal|opportunity|years|company/i.test(t.display)), 'data pair: no company name, city, filler or perk is picked out as a keyword')
assert(!d.terms.some((t) => /product manage/i.test(t.display)), 'data pair: "product managers" (colleagues) is not read as product management')
assert(d.coverage.found === d.found.length && d.coverage.total === d.terms.length && d.coverage.percent === Math.round((100 * d.found.length) / d.terms.length), 'data pair: the coverage numbers add up')
assert(d.found.find((t) => t.display === 'A/B testing').foundAs === 'A/B tests', 'data pair: shows how the resume wrote it ("A/B tests"), and the term itself with its capitals')
assert(!d.terms.some((t) => /product marketing/i.test(t.display)), 'data pair: "for product, marketing and operations" is not the phrase "product marketing"')

const JD_MKT = `Digital Marketing Manager
We are looking for a Digital Marketing Manager to own our growth channels. You will plan and run campaigns across SEO, SEM, email marketing and social media.
Requirements:
• 5+ years of experience in digital marketing or performance marketing
• Hands-on with Google Ads, Meta Ads, Google Analytics, HubSpot and Mailchimp
• Strong copywriting and content marketing skills
• Experience managing a budget and reporting on KPIs and ROI
• Ability to lead a small team and mentor junior marketers
• Excellent stakeholder management and presentation skills
You will work closely with the sales team on lead generation and the product team on product marketing. Experience with CRM tools such as Salesforce is a plus.`
const CV_MKT = `Rahul Verma. Marketing Executive. Mumbai.
Marketing professional with three years of experience in social media, content and SEO for D2C brands.
Experience: Marketing Executive, Glow Naturals. Managed monthly ad budget of 4 lakh across Meta and Google. Grew organic traffic 60 percent through SEO and blogging. Wrote email campaigns in Mailchimp. Reported weekly to the founder using Google Analytics. Mentored two interns on content writing.
Skills: SEO, content marketing, Google Analytics, Mailchimp, Canva, social media, copywriting, communication.`
const m = compare(CV_MKT, JD_MKT)
for (const t of ['SEO', 'content marketing', 'copywriting', 'Mailchimp', 'Google Analytics', 'social media', 'mentoring', 'budgeting']) assert(has(m.found, t), `marketing pair: "${t}" is found`)
for (const t of ['digital marketing', 'Google Ads', 'Meta Ads', 'HubSpot', 'Salesforce', 'CRM', 'SEM', 'email marketing', 'lead generation', 'performance marketing', 'product marketing', 'stakeholder management', 'KPIs', 'ROI']) assert(has(m.missing, t), `marketing pair: "${t}" is missing`)
assert(m.missing.find((t) => t.display === 'digital marketing').count === 3, 'marketing pair: the posting says "digital marketing" three times and the answer says so')
assert(m.terms[0].display === 'digital marketing', 'marketing pair: the term the posting repeats most comes first')

const JD_ENG = `Software Engineer II (Backend)
You'll design and build scalable services in Java and Spring Boot, deployed on AWS with Docker and Kubernetes. We use PostgreSQL, Redis and Kafka, and ship with CI/CD pipelines on Jenkins.
What you'll do:
Design RESTful APIs and microservices. Write unit tests and integration tests. Perform code reviews and mentor engineers. Improve system design and performance tuning. Work with product managers in an Agile team using Jira and Git.
What you bring: strong knowledge of data structures and algorithms, experience with TypeScript or Go is a plus, familiarity with Terraform and observability tools like Datadog and Grafana.`
const CV_ENG = `Ankit Rao, Backend Developer.
Built REST APIs in Java and Spring Boot, with PostgreSQL and Redis, containerised with Docker and deployed to AWS ECS. Set up Jenkins pipelines for CI and CD. Wrote JUnit tests, reviewed pull requests, and worked in two-week sprints using Jira and Git. Reduced p95 latency by 30 percent through query tuning. Skills: Java, Spring, SQL, Docker, Jenkins, AWS, Git, Redis, PostgreSQL, Kafka basics.`
const e = compare(CV_ENG, JD_ENG)
for (const t of ['Java', 'Spring Boot', 'AWS', 'Docker', 'Jenkins', 'PostgreSQL', 'Redis', 'Kafka', 'Git', 'Jira', 'CI/CD', 'REST API', 'back end']) assert(has(e.found, t), `engineering pair: "${t}" is found`)
assert(e.found.find((t) => t.display === 'CI/CD').foundAs === 'CI and CD', 'engineering pair: "CI and CD" counts as CI/CD and is shown as written')
for (const t of ['Kubernetes', 'Terraform', 'TypeScript', 'microservices', 'unit testing', 'integration testing', 'code review', 'system design', 'performance tuning', 'agile', 'mentoring']) assert(has(e.missing, t), `engineering pair: "${t}" is missing`)
assert(has(e.missing, 'Datadog') && has(e.missing, 'Grafana'), 'engineering pair: tools the posting names after "like" are picked up even though they are not in the built-in list')
assert(!e.terms.some((t) => /^go$|^r$|^c$/i.test(t.display)), 'engineering pair: the single letter names (Go, R, C) are left alone, as the page says')

// --- 2b) a phrase does not run across a comma, a bracket or a bullet; a PDF line wrap in a resume does not break one -----------------
const FILL = ' We want people who like steady work, clear goals and a calm team, with many different projects to look after every single week of the year.'
const comma = compare(CV_DATA, `You will turn raw data into decisions for product, marketing and operations. Experience with SQL.${FILL}`)
assert(comma.ok && !comma.terms.some((t) => /product marketing/i.test(t.display)), '"product, marketing" is two words, not the phrase "product marketing"')
const bullets = compare(CV_DATA, `Skills we look for:\n- product\n- marketing\n- digital (marketing)\nExperience with SQL.${FILL}`)
assert(bullets.ok && !bullets.terms.some((t) => /product marketing|digital marketing/i.test(t.display)), 'words on separate bullets, or either side of a bracket, are not joined into a phrase')
const JD_PHRASES = `We need machine learning and data analysis skills for this role. You will work with a team of people on many projects every single day of the year, and learn a lot as you go.`
const listed = compare('Skills: data, analysis, machine, learning, tools, reports. I wrote reports for the finance team every week and checked each number twice before it went out to the managers in charge.', JD_PHRASES)
assert(has(listed.missing, 'machine learning') && has(listed.missing, 'data analysis'), 'in the resume too, a list of single words is not a phrase')
const wrapped = compare('I built models in machine\nlearning and wrote data\nanalysis reports for the finance team every single week, checking each number twice before it went out to the managers.', JD_PHRASES)
assert(has(wrapped.found, 'machine learning') && has(wrapped.found, 'data analysis'), 'a resume pasted from a PDF can wrap in the middle of a phrase ("machine" then "learning") and still counts')
const split = compare('I built models in machine\n\nlearning and wrote data. Analysis reports for the finance team every single week, checking each number twice before it went out to the managers.', JD_PHRASES)
assert(has(split.missing, 'machine learning') && has(split.missing, 'data analysis'), 'a blank line or a full stop does end a phrase')

// --- 2c) words that only look like a skill, names of two words, and titles that show a skill ---------------------------------------
const CV_ANY = 'Worked at several companies over many years doing different jobs and learning many things along the way, from small teams to very big ones around the world, and enjoyed most of it.'
const acct = compare(CV_ANY, 'Account Executive for key accounts. You will create accounts for new customers, review account health and help the account team with their accounts every single week of the year, and learn a lot.')
assert(acct.ok && !acct.terms.some((t) => /accounting/i.test(t.display)), '"Account Executive" and "accounts" do not make accounting a required skill')
const acct2 = compare('I was an accountant for six years at two firms, closing the books each month and checking every number twice before it went to the managers in charge of the work.', 'We need strong accounting skills for this role. You will work with a team of people on many projects every single day of the year, and learn a lot as you go along.')
assert(has(acct2.found, 'accounting') && /accountant/i.test(acct2.found.find((t) => t.display === 'accounting').foundAs), 'a resume that says "accountant" shows accounting, and says how it was written')
const rep1 = compare(CV_ANY, 'Reporting to the VP of Sales, you will look after many different customers every single day of the year and help the whole team grow in many ways over the next few years.')
assert(rep1.ok && !rep1.terms.some((t) => /^reporting$/i.test(t.display)), '"Reporting to the VP" says who you answer to, not a reporting skill')
const rep2 = compare(CV_ANY, 'You will build dashboards and reporting for the finance team and look after many different customers every single day of the year and help the whole team grow over the next few years.')
assert(has(rep2.terms, 'reporting'), 'but "dashboards and reporting" is one')
const init = compare(CV_ANY, 'You will drive strategic initiatives across the company, look after many different customers every single day of the year and help the whole team grow in many ways over the next few years.')
assert(init.ok && !init.terms.some((t) => /initiative/i.test(t.display)), '"strategic initiatives" is not a way of working')
const pm1 = compare('Product Manager at a retail company, five years. I own the roadmap and work with engineers, designers and analysts every day to ship things that customers use and like very much.', 'We want six years of product management experience for this role, with a team of people on many projects every single day of the year, and a lot to learn as you go along.')
assert(has(pm1.found, 'product management') && /product manager/i.test(pm1.found.find((t) => t.display === 'product management').foundAs), 'a resume titled "Product Manager" shows product management')
const pm2 = compare(CV_ANY, 'You will work with product managers, project managers and account managers every single day of the year on many different projects, and help the whole team grow in many ways.')
assert(pm2.ok && !pm2.terms.some((t) => /management/i.test(t.display)), 'a posting that mentions product, project or account managers (colleagues) is not asking for their kind of management')
const gc = compare('I taught maths for seven years and used Google Classroom every day with my students, their parents and the other teachers in the school, which I enjoyed a great deal.', 'Knowledge of Google Classroom is a plus for this role, and you will work with a team of people on many projects every single day of the year as you learn.')
assert(has(gc.found, 'Google Classroom'), '"Google Classroom" is one name, not "Google" and "Classroom"')
const gc2 = compare('I taught maths for seven years and used Google Docs every day with my students, their parents and the other teachers in the school, which I enjoyed a great deal.', 'Knowledge of Google Classroom is a plus for this role, and you will work with a team of people on many projects every single day of the year as you learn.')
assert(has(gc2.missing, 'Google Classroom'), 'and a resume that only says "Google" does not have it')
assert(dictionaryReport().conflicts.length === 0, 'the names that count only in a resume do not clash with any other term')
const tm = compare('Built dashboards in Excel\u2122 and Tableau\u00ae and wrote SQL for the finance team every week, checking each number twice before it went out to the managers in charge.', 'We need Excel, Tableau and SQL for this role, with a team of people on many projects every single day of the year as you learn along the way.')
assert(tm.found.length === 3 && !tm.terms.some((t) => /TM$/.test(t.display)), 'trade mark signs (Excel\u2122, Tableau\u00ae) do not turn into extra letters')
const pdf = compare('I led \ufb01nancial model\u00ading and \ufb01nancial analysis for the retail team, using SQL and Ex\u200bcel every week for the managers in charge of the budget and the plan.', 'We need financial modeling, financial analysis, SQL and Excel for this role, with a team of people on many projects every single day of the year as you learn.')
assert(has(pdf.found, 'financial modeling') && has(pdf.found, 'financial analysis') && has(pdf.found, 'Excel'), 'text pasted from a PDF (the "fi" ligature, soft hyphens, zero-width spaces) reads as plain words')

// --- 3) short forms count both ways ----------------------------------------------------------------------------------------------
const pairA = compare('I write JS and k8s manifests. My ML work covers search engine optimization and customer relationship management for a team of five people over many years of steady daily work.',
  'We need JavaScript, Kubernetes, machine learning, SEO and CRM for this role. You will work with a team of people on many different projects every single day of the year.')
assert(['JavaScript', 'Kubernetes', 'machine learning', 'SEO', 'CRM'].every((t) => has(pairA.found, t)), 'JS = JavaScript, K8s = Kubernetes, ML = machine learning, "search engine optimization" = SEO, and the long form = CRM')
const pairB = compare('I write JavaScript and Kubernetes manifests. My machine learning work covers SEO and CRM for a team of five people over many years of steady daily work.',
  'We need JS, K8s, ML, search engine optimization and customer relationship management for this role. You will work with a team of people on many different projects every single day.')
assert(pairB.missing.length === 0 && ['JavaScript', 'Kubernetes', 'machine learning', 'SEO', 'CRM'].every((t) => has(pairB.found, t)), 'and the other way round: the posting uses the short forms, the resume the long ones')

// --- 4) edge cases ---------------------------------------------------------------------------------------------------------------
assert(compare('', JD_DATA).reason === 'resume-short' && compare(CV_DATA, '').reason === 'job-short' && compare('only a few words here', JD_DATA).ok === false, `too little text is refused (fewer than ${MIN_WORDS} words)`)
const long = compare(CV_DATA.repeat(60), JD_DATA.repeat(60))
assert(long.ok && long.truncated.resume && long.truncated.job && !compare(CV_DATA, JD_DATA).truncated.resume, `more than ${MAX_CHARS} characters is cut, and the answer says so`)
assert(JSON.stringify(compare(CV_DATA, JD_DATA)) === JSON.stringify(compare(CV_DATA, JD_DATA)), 'the same input always gives the same answer')
const t0 = Date.now(); compare(CV_ENG.repeat(80).slice(0, MAX_CHARS), JD_ENG.repeat(80).slice(0, MAX_CHARS)); const ms = Date.now() - t0
assert(ms < 1000, `${MAX_CHARS} characters of each take ${ms} ms`)
const none = compare(CV_DATA, 'We are hiring someone friendly to join our small team and help with all sorts of different tasks every day. You will be given training and support from day one and you will enjoy working with a great group of people here.')
assert(none.ok && none.terms.length === 0 && none.coverage.percent === 0, 'a posting with no skills in it gives an empty list, not an invented one')
assert(compare('<p>Python</p> and SQL '.repeat(20), 'We need Python and SQL. '.repeat(20)).found.length === 2, 'pasted HTML tags are ignored')
assert(compare(CV_DATA.toUpperCase(), JD_DATA.toLowerCase()).found.length >= 8, 'capital letters do not matter')

// --- 5) the built-in list --------------------------------------------------------------------------------------------------------
const rep = dictionaryReport()
assert(rep.terms.length > 250, `${rep.terms.length} built-in terms`)
assert(rep.conflicts.length === 0, `no two built-in terms claim the same way of writing it (${rep.conflicts.join('; ') || 'none'})`)
assert(new Set(rep.terms.map((t) => t.id)).size === rep.terms.length, 'every built-in term appears once')

// --- 6) what is pasted never leaves the page -------------------------------------------------------------------------------------
const FORBIDDEN = [/\bfetch\s*\(/, /XMLHttpRequest/, /sendBeacon/, /WebSocket/, /localStorage/, /sessionStorage/, /indexedDB/, /document\.cookie/, /\bgtag\s*\(/, /\bposthog\b/i, /\banalytics\.(track|identify)/, /\bmixpanel\b/i, /\btrack\w*\s*\(/, /navigator\.(clipboard|sendBeacon)/, /new\s+Image\s*\(/, /\bimport\s*\(/]
for (const f of ['packages/tools/keyword-match.js', 'packages/tools/KeywordMatcher.jsx', 'app/tools/resume-keyword-matcher/page.jsx']) {
  const file = path.join(ROOT, f)
  if (!fs.existsSync(file)) { assert(false, `${f} exists`); continue }
  const src = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
  const bad = FORBIDDEN.filter((re) => re.test(src)).map(String)
  assert(bad.length === 0, `${f}: never sends, stores or tracks anything (${bad.join(' ') || 'clean'})`)
}

if (failures) { console.error(`\n${failures} failure(s)`); process.exit(1) }
console.log('\nAll keyword-match assertions passed.')
