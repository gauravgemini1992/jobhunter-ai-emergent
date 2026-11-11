// Resume-to-job-description keyword check.
//
// Pure functions: no network, no storage, no randomness, no clock. The page that uses this keeps everything the reader pastes in the browser's
// memory; nothing here can send it anywhere, and tests/tools/keyword-match.mjs checks that this file and the page never call fetch, XHR,
// sendBeacon, localStorage or sessionStorage.
//
// What it does, in plain words: it reads the job description and picks out the skills, tools and repeated phrases a recruiter or an applicant
// tracking system could search for, then looks for the same words in the resume. It allows simple endings (-s, -ed, -ing), a handful of word
// families (manage / manager / management) and well known short forms (JS for JavaScript, ML for machine learning). It does not judge how
// well the resume is written, and it is one small part of what a real system or a person does, so the page says so.
//
// What it will not do: single letter names such as R, C and Go clash with ordinary words and are skipped; company names are not flagged; a
// term that is not in the built-in lists is only picked up when it looks like a tool or acronym or the posting repeats it.

export const MAX_CHARS = 20000
export const MAX_TERMS = 30
export const MIN_WORDS = 25

// --- words that never count -------------------------------------------------------------------------------------------------------
const STOP = new Set(`a about above across after again against all also am an and any are as at be because been before being below between both but by can could did do does doing down during each either few for from further had has have having he her here hers him his how i if in into is it its just may me might more most must my no nor not of off on once one only or other our ours out over own per same she should so some such than that the their them then there these they this those through to too under until up upon us very via was we were what when where which while who whom whose why will with within without would you your yours yourself`.split(/\s+/))

// Job-posting boilerplate: words that say nothing about a skill. Several of these are words a resume has too, which is why they are not
// counted as "missing".
const FILLER = new Set(`ability able about additional also applicant applicants apply appropriate area areas aspects based benefit benefits best bonus build building candidate candidates capable closely collaborative comfortable company competitive consider considered contribute create creating culture day days deliver delivering demonstrated desire desired detail details diverse drive driven duties effective effectively eligible employee employees employer employment ensure environment equal equivalent etc excellent experience experienced expertise fast field first full fulltime good great grow growing hands help helping high highly hire hiring ideal include includes including individual individuals industry inclusive job join joining key knowledge level like location long looking make making may meet member members minimum mission multiple need needs new offer offers opportunity opportunities order organisation organization others paced part passion passionate people perform plus position possess practice practices preferred prior proven provide providing qualification qualifications qualified range receive regarding related relevant remote report required requirement requirements responsibilities responsibility responsible resume role roles salary seeking senior set similar skill skills solid solution solutions someone strong successful take team teams time together tool tools understand understanding use used using utilize various well will work working works world year years`.split(/\s+/))

// Words that look like names in a posting but are places, days or months.
const COMMON_PROPER = new Set(`january february march april may june july august september october november december monday tuesday wednesday thursday friday saturday sunday india bengaluru bangalore mumbai delhi hyderabad chennai pune gurgaon gurugram noida kolkata ahmedabad jaipur kochi indore chandigarh usa america europe asia london singapore dubai berlin toronto remote hybrid onsite equal opportunity employer finance legal marketing sales operations engineering product design support security compliance risk audit procurement people data business customer customers partners leadership management`.split(/\s+/))

// Capital letters that are not skills.
const IGNORE_ACRONYMS = new Set(`EEO EOE USA FAQ ASAP FTE CEO CTO CFO COO CIO CMO CPO PDF LLC INC LTD PVT GMBH AND THE FOR WITH JOB NOT YOU OUR WILL MUST ALL ANY NEW PLUS ETC AM PM IST UTC GMT INR USD EUR GBP LPA CTC PERKS ABOUT WHY WHO WHAT HOW JOIN APPLY NOTE NOTES ROLE ROLES TEAM TEAMS WORK`.split(/\s+/))

// Words that say "the next capitalised name is a tool" ("experience with Looker", "tools like Datadog"). A bare "with" is not enough: "work with Finance" is not a tool.
const CUES = new Set(`experience proficiency proficient familiarity familiar knowledge expertise exposure skills tools tool platforms platform technologies technology frameworks framework languages language stack hands-on e.g eg such`.split(/\s+/))

// --- word families ----------------------------------------------------------------------------------------------------------------
// The first word of each line is the stem for the whole line. Listing the forms by hand is slower than a stemmer but it never joins words
// that only look alike (present / president, test / testimonial).
const FAMILIES = `
manage managed manages managing management
manager managers managerial
analyze analyse analyzed analysed analyzing analysing analysis analyses analytics analytical analytic analyst analysts
develop developed develops developing developer developers development developments
engineer engineers engineered engineering
design designs designed designing designer designers
market markets marketed marketing marketer marketers
lead leads led leading leader leaders leadership
communicate communicated communicates communicating communication communications
collaborate collaborated collaborates collaborating collaboration collaborative collaborator collaborators
implement implemented implements implementing implementation implementations
organize organise organized organised organizing organising organizational organisational
optimize optimise optimized optimised optimizing optimising optimization optimisation
automate automated automates automating automation
negotiate negotiated negotiates negotiating negotiation negotiations negotiator
present presented presents presenting presentation presentations presenter
plan plans planned planning planner planners
reporting reporter
test tests tested testing tester testers
integrate integrated integrates integrating integration integrations
deploy deployed deploys deploying deployment deployments
operate operated operates operating operation operations operational
strategy strategies strategic strategist
recruit recruits recruited recruiting recruitment recruiter recruiters
budget budgets budgeted budgeting
accounting accountancy
forecast forecasts forecasted forecasting
mentor mentors mentored mentoring mentorship
coach coaches coached coaching
train trained trains training trainer trainers
sell sells sold selling seller sellers sale sales
visualize visualise visualized visualised visualizing visualising visualization visualisation visualizations
model models modeled modelled modeling modelling
prioritize prioritise prioritized prioritised prioritizing prioritising prioritization prioritisation
research researched researching researcher researchers
innovate innovated innovating innovation innovative innovations
customer customers
client clients
stakeholder stakeholders
`.trim().split('\n').map((l) => l.trim().split(/\s+/))

const FAMILY_ROOT = new Map()
for (const line of FAMILIES) for (const w of line) FAMILY_ROOT.set(w, line[0])

function undouble(s) {
  return /([^aeiou])\1$/.test(s) && !/(ll|ss|zz)$/.test(s) ? s.slice(0, -1) : s
}

// Endings only: plural -s / -es / -ies, -ed, -ing, and a final -e so that "manage" and "managed" meet. Anything short is left alone.
export function stem(word) {
  const w = String(word || '').toLowerCase()
  if (FAMILY_ROOT.has(w)) return FAMILY_ROOT.get(w)
  if (w.length <= 3 || /^\d/.test(w) || /[+#]$/.test(w)) return w
  let s = w
  if (s.endsWith('ies') && s.length > 4) s = s.slice(0, -3) + 'y'
  else if (s.endsWith('sses')) s = s.slice(0, -2)
  else if (s.endsWith('ing') && s.length > 5) s = undouble(s.slice(0, -3))
  else if (s.endsWith('ed') && s.length > 4) s = undouble(s.slice(0, -2))
  else if (/(s|x|z|ch|sh)es$/.test(s) && s.length > 4) s = s.slice(0, -2)
  else if (s.endsWith('s') && !/(ss|us|is)$/.test(s)) s = s.slice(0, -1)
  if (s.length > 4 && s.endsWith('e')) s = s.slice(0, -1)
  return FAMILY_ROOT.get(s) || s
}

// --- tokens -----------------------------------------------------------------------------------------------------------------------
function prep(text) {
  // Trade mark signs would turn "Excel\u2122" into "ExcelTM" once normalised, so they go first.
  let src = String(text ?? '').replace(/[\u2120\u2122\u00A9\u00AE]/g, '')
  // Text copied out of a PDF often carries ligatures (a single "fi" or "fl" character), soft hyphens and zero-width spaces; make them plain letters.
  try { src = src.normalize('NFKC') } catch { /* very old browser: keep the text as it is */ }
  return src
    .replace(/[\u00AD\u200B-\u200D\u2060\uFEFF]/g, '')
    .replace(/<[^>]{1,200}>/g, ' ')
    .replace(/[‘’‛]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[‐-―−]/g, '-')
    .replace(/ /g, ' ')
    .replace(/(^|[^\p{L}\p{N}])\.net\b/giu, '$1dotnet')
    .replace(/\bci\s*\/\s*cd\b/gi, 'cicd')
    .replace(/\ba\s*\/\s*b\b/gi, 'abtest')
    .replace(/\bui\s*\/\s*ux\b/gi, 'ui ux')
    .replace(/\bp\s*&\s*l\b/gi, 'pnl')
    .replace(/\bfp\s*&\s*a\b/gi, 'fpna')
    .replace(/\br\s*&\s*d\b/gi, 'rnd')
    .replace(/\bl\s*&\s*d\b/gi, 'lnd')
}

const YEAR = /^(19|20)\d\d$/
const MONTH = /^(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|jun(e)?|jul(y)?|aug(ust)?|sep(t(ember)?)?|oct(ober)?|nov(ember)?|dec(ember)?)$/
const isDateWord = (t) => !!t && (YEAR.test(t.low) || MONTH.test(t.low))

const WORD = /[\p{L}\p{N}]+(?:[.&'\/-][\p{L}\p{N}]+)*[+#]*/gu

export function tokenize(text) {
  const src = prep(text)
  const out = []
  let last = 0
  let m
  WORD.lastIndex = 0
  while ((m = WORD.exec(src))) {
    const gap = src.slice(last, m.index)
    last = m.index + m[0].length
    let raw = m[0].replace(/'s$/i, '').replace(/'/g, '')
    let suffix = ''
    const sym = raw.match(/[+#]+$/)
    if (sym) { suffix = sym[0]; raw = raw.slice(0, -suffix.length) }
    const parts = raw.split(/[.&\/-]/).filter(Boolean)
    parts.forEach((part, k) => {
      const piece = k === parts.length - 1 ? part + suffix : part
      const low = piece.toLowerCase()
      out.push({ raw: UNMASK[low] || piece, low, stem: stem(low), sep: k === 0 ? gap : '-' })
    })
  }
  // "2022 - present" and "Jan 2022 to present" are dates, not a presentation skill
  return out.filter((t, i) => {
    if (t.low !== 'present') return true
    const p1 = out[i - 1]
    const p2 = out[i - 2]
    if (isDateWord(p1)) return false
    if (p1 && p1.low === 'to' && isDateWord(p2)) return false
    return true
  })
}

// prep() turns A/B, CI/CD, P&L, FP&A, R&D, L&D and .NET into one plain word so they survive tokenising; show them the way they were written.
const UNMASK = { abtest: 'A/B', cicd: 'CI/CD', pnl: 'P&L', fpna: 'FP&A', rnd: 'R&D', lnd: 'L&D', dotnet: '.NET' }
const BOUNDARY = /[.!?\n;]/
// Where one phrase ends and the next begins. A comma, colon, bracket, slash, bullet or spaced dash between two words means they are not one
// phrase ("for product, marketing and operations" does not say "product marketing"). In the posting a line break ends a phrase too. In the
// resume a single line break does not, because text pasted from a PDF wraps in the middle of a phrase ("machine" / "learning"); a blank
// line still does.
const HARD_BREAK = /[.!?\n;,:()\[\]{}|•·▪◦●*\/"]|\s[-–—]\s/
const SOFT_BREAK = /[.!?;,:()\[\]{}|•·▪◦●*\/"]|\s[-–—]\s|\n[ \t]*\n/
const splits = (sep, soft) => (soft ? SOFT_BREAK : HARD_BREAK).test(sep)
const NOT_A_NAME = /^(q[1-4]|h[12]|fy\d{2,4}|l\d|v\d+|mt\d+|mp\d|\d+k)$/i // quarters, support levels, versions

// --- the built-in lists -----------------------------------------------------------------------------------------------------------
// One term per line. The first name is the term as shown; the others are other ways of writing it. A term found under any of its names in
// either text counts as the same term in the other.
const DICT = {
  tools: `
python
java
javascript|js|ecmascript
typescript|ts
c++|cpp
c#|csharp
golang
kotlin
swift
ruby
php
scala
rust
matlab
sas
sql
nosql
html
css
bash
shell scripting|shell script
react|reactjs|react.js
angular|angularjs|angular.js
vue|vuejs|vue.js
node.js|nodejs|node
express.js|expressjs
next.js|nextjs
django
flask
fastapi
spring boot|springboot
.net|dotnet|asp.net|aspnet
laravel
ruby on rails|rails
redux
jquery
bootstrap
tailwind|tailwind css|tailwindcss
graphql
rest api|rest apis|restful api|restful apis|restful
grpc
microservices|microservice
pandas
numpy
scikit-learn|sklearn|scikit learn
tensorflow
pytorch
keras
spark|apache spark|pyspark
hadoop
kafka
airflow
dbt
tableau
power bi|powerbi
looker
excel|microsoft excel|ms excel
google sheets
vba
microsoft office|ms office|office suite
powerpoint|ms powerpoint|ppt
jira
confluence
figma
sketch
adobe xd
photoshop
illustrator
after effects
premiere pro
canva
salesforce
hubspot
zendesk
sap
oracle
tally erp|tally prime|tally erp 9
quickbooks
workday
servicenow
zoho
notion
slack
trello
asana
git
github
gitlab
bitbucket
jenkins
docker
kubernetes|k8s
terraform
ansible
linux
unix
aws|amazon web services
azure|microsoft azure
gcp|google cloud|google cloud platform
ec2
s3
aws lambda|lambda
postgresql|postgres
mysql
mongodb|mongo
redis
elasticsearch
snowflake
bigquery
redshift
databricks
firebase
supabase
ci/cd|cicd|continuous integration|continuous delivery|continuous deployment|ci cd|ci and cd
selenium
cypress
jest
junit
postman
swagger|openapi
wordpress
shopify
magento
google analytics|ga4
google ads|adwords|google adwords
meta ads|facebook ads
semrush
ahrefs
mailchimp
hootsuite
crm|customer relationship management
erp|enterprise resource planning
`,
  skills: `
machine learning|ml
deep learning
artificial intelligence|ai
generative ai|genai|gen ai
natural language processing|nlp
computer vision
large language models|large language model|llm|llms
prompt engineering
data analysis|data analytics
data science|~data scientist
data engineering
data modeling|data modelling
data visualization|data visualisation
data mining
data cleaning|data cleansing
data pipelines|data pipeline
data warehousing|data warehouse
big data
business intelligence|bi
statistics|statistical analysis
a/b testing|ab testing|abtest|abtest testing|experimentation
etl|elt
dashboards|dashboard
reporting
forecasting
financial modeling|financial modelling
financial analysis
financial reporting
budgeting
accounting|~accountant
accounts payable
accounts receivable
reconciliation
auditing|audit|~auditor
taxation
gst
tds
ifrs
gaap
ind as|indian accounting standards
payroll
compliance
risk management|~risk manager
regulatory compliance
due diligence
valuation
p&l|pnl|profit and loss
fp&a|fpna
cost optimization|cost optimisation|cost reduction
sales
b2b
b2c
saas
lead generation
cold calling
account management|~account manager
business development
pipeline management|sales pipeline
negotiation
customer success
customer service
customer support
customer experience|cx
onboarding
retention
churn
upselling|upsell
cross-selling|cross selling
market research
competitive analysis
brand management|~brand manager
content marketing
content strategy
copywriting|~copywriter
social media
email marketing
performance marketing
growth marketing
product marketing
digital marketing
seo|search engine optimization|search engine optimisation
sem|search engine marketing
ppc|pay per click
campaign management
public relations|pr
event management
product management|~product manager
product strategy
product roadmap|roadmap
user research
usability testing
wireframing|wireframes
prototyping|prototypes
design systems|design system
ux design
ui design
user experience|ux
user interface|ui
agile
scrum
kanban
waterfall
sprint planning
project management|~project manager
program management|~program manager
stakeholder management
change management|~change manager
process improvement
six sigma
supply chain
logistics
procurement
vendor management|~vendor manager
inventory management|~inventory manager
operations management|~operations manager
quality assurance|qa
quality control
test automation
manual testing
unit testing
integration testing
regression testing
code review
system design
software development
full stack|fullstack
front end|frontend
back end|backend
mobile development
android
ios
devops
site reliability|sre
cloud computing
cybersecurity|cyber security
information security|infosec
network security
penetration testing|pentesting
incident response
api design
api|apis
database design
performance tuning|performance optimization
recruiting|talent acquisition
employee engagement
performance management
learning and development|l&d|lnd
hr operations
hr|human resources
hris
compensation and benefits
employer branding
teaching|~teacher
curriculum development
technical writing
data entry
kpi|kpis|key performance indicators
okr|okrs|objectives and key results
ecommerce|e commerce
`,
  languages: `
english
hindi
tamil
telugu
kannada
malayalam
marathi
bengali
gujarati
punjabi
odia
urdu
french
german
spanish
japanese
mandarin
arabic
portuguese
`,
  style: `
communication|communication skills
written communication
verbal communication
leadership|leading teams
team leadership|team lead
mentoring
coaching
collaboration|teamwork|team player
problem solving
critical thinking
analytical skills|analytical thinking|analytical ability|analytical mindset
decision making
time management
prioritization
adaptability|adaptable
creativity|creative thinking
ownership
self starter
attention to detail|detail oriented
organizational skills
cross-functional|cross functional
interpersonal skills|interpersonal
conflict resolution
presentation skills|presentations
public speaking
storytelling
influencing
strategic thinking|strategic planning
customer focus|customer centric
empathy
`,
}

export const GROUPS = {
  tools: 'Tools and technologies',
  skills: 'Methods and skills',
  languages: 'Languages',
  style: 'Ways of working',
  other: 'Other words the posting repeats',
}

const DISPLAY = {
  'javascript': 'JavaScript', 'typescript': 'TypeScript', 'c++': 'C++', 'c#': 'C#', 'golang': 'Go (golang)', 'php': 'PHP', 'sas': 'SAS', 'sql': 'SQL',
  'nosql': 'NoSQL', 'html': 'HTML', 'css': 'CSS', 'react': 'React', 'angular': 'Angular', 'vue': 'Vue', 'node.js': 'Node.js', 'express.js': 'Express.js',
  'next.js': 'Next.js', '.net': '.NET', 'graphql': 'GraphQL', 'rest api': 'REST API', 'grpc': 'gRPC', 'scikit-learn': 'scikit-learn',
  'tensorflow': 'TensorFlow', 'pytorch': 'PyTorch', 'dbt': 'dbt', 'tableau': 'Tableau', 'power bi': 'Power BI', 'excel': 'Excel', 'vba': 'VBA',
  'microsoft office': 'Microsoft Office', 'powerpoint': 'PowerPoint', 'jira': 'Jira', 'figma': 'Figma', 'adobe xd': 'Adobe XD', 'photoshop': 'Photoshop',
  'salesforce': 'Salesforce', 'hubspot': 'HubSpot', 'zendesk': 'Zendesk', 'sap': 'SAP', 'tally erp': 'Tally ERP', 'quickbooks': 'QuickBooks',
  'servicenow': 'ServiceNow', 'zoho': 'Zoho', 'github': 'GitHub', 'gitlab': 'GitLab', 'bitbucket': 'Bitbucket', 'aws': 'AWS', 'azure': 'Azure',
  'gcp': 'GCP', 'ec2': 'EC2', 's3': 'S3', 'aws lambda': 'AWS Lambda', 'postgresql': 'PostgreSQL', 'mysql': 'MySQL', 'mongodb': 'MongoDB',
  'bigquery': 'BigQuery', 'ci/cd': 'CI/CD', 'junit': 'JUnit', 'openapi': 'OpenAPI', 'wordpress': 'WordPress', 'google analytics': 'Google Analytics',
  'google ads': 'Google Ads', 'meta ads': 'Meta Ads', 'semrush': 'SEMrush', 'crm': 'CRM', 'erp': 'ERP', 'machine learning': 'machine learning',
  'artificial intelligence': 'AI', 'generative ai': 'generative AI', 'natural language processing': 'NLP', 'large language models': 'LLMs',
  'etl': 'ETL', 'gst': 'GST', 'tds': 'TDS', 'ifrs': 'IFRS', 'gaap': 'GAAP', 'ind as': 'Ind AS', 'p&l': 'P&L', 'fp&a': 'FP&A', 'b2b': 'B2B', 'b2c': 'B2C', 'saas': 'SaaS',
  'seo': 'SEO', 'sem': 'SEM', 'ppc': 'PPC', 'public relations': 'public relations', 'ux design': 'UX design', 'ui design': 'UI design',
  'user experience': 'UX (user experience)', 'user interface': 'UI (user interface)', 'quality assurance': 'quality assurance (QA)', 'ios': 'iOS',
  'devops': 'DevOps', 'api': 'API', 'hr': 'HR', 'hris': 'HRIS', 'kpi': 'KPIs', 'okr': 'OKRs', 'customer experience': 'customer experience',
  'learning and development': 'learning and development', 'ecommerce': 'e-commerce', 'cross-functional': 'cross-functional',
  'sre': 'SRE', 'site reliability': 'site reliability', 'matlab': 'MATLAB', 'fastapi': 'FastAPI', 'jquery': 'jQuery', 'numpy': 'NumPy',
  'ruby on rails': 'Ruby on Rails', 'a/b testing': 'A/B testing', 'api design': 'API design', 'hr operations': 'HR operations', 'android': 'Android',
  'agile': 'Agile', 'scrum': 'Scrum', 'kanban': 'Kanban', 'waterfall': 'Waterfall', 'six sigma': 'Six Sigma', 'shell scripting': 'Shell scripting',
}

// A name written ~like this in the lists counts only when it is found in the resume. A resume that says "Product Manager" shows product management,
// but a posting that says "work with product managers" is not asking for it.
let INDEX = null
function buildIndex() {
  if (INDEX) return INDEX
  const byFirst = new Map()
  const byFirstResume = new Map()
  const entries = new Map()
  const owner = new Map()
  const conflicts = []
  for (const [group, block] of Object.entries(DICT)) {
    for (const line of block.split('\n')) {
      const names = line.trim().toLowerCase().split('|').map((s) => s.trim()).filter(Boolean)
      if (!names.length) continue
      const id = names[0]
      entries.set(id, { id, group, display: DISPLAY[id] || (group === 'tools' || group === 'languages' ? id.replace(/\b[a-z]/g, (c) => c.toUpperCase()) : id) })
      for (const written of names) {
        const resumeOnly = written.startsWith('~')
        const name = resumeOnly ? written.slice(1).trim() : written
        const stems = tokenize(name).map((t) => t.stem)
        if (!stems.length) continue
        const key = stems.join(' ')
        if (owner.has(key) && owner.get(key) !== id) conflicts.push(`${name} -> ${owner.get(key)} and ${id}`)
        owner.set(key, id)
        for (const map of resumeOnly ? [byFirstResume] : [byFirst, byFirstResume]) {
          const list = map.get(stems[0]) || []
          list.push({ stems, id })
          map.set(stems[0], list)
        }
      }
    }
  }
  for (const map of [byFirst, byFirstResume]) for (const list of map.values()) list.sort((a, b) => b.stems.length - a.stems.length)
  INDEX = { byFirst, byFirstResume, entries, conflicts }
  return INDEX
}

// For the tests: every built-in term, and any two terms that claim the same way of writing it.
export function dictionaryReport() {
  const { entries, conflicts } = buildIndex()
  return { terms: [...entries.values()], conflicts }
}

// Find every built-in term in a token list. Returns the ids with how often each was seen and how it was first written, plus which tokens
// were used up, so the second pass does not count them again.
function scan(tokens, forResume = false) {
  const index = buildIndex()
  const byFirst = forResume ? index.byFirstResume : index.byFirst
  const hits = new Map()
  const used = new Array(tokens.length).fill(false)
  for (let i = 0; i < tokens.length; i++) {
    const list = byFirst.get(tokens[i].stem)
    if (!list) continue
    for (const c of list) {
      const n = c.stems.length
      if (i + n > tokens.length) continue
      let ok = true
      for (let k = 0; k < n; k++) {
        if (tokens[i + k].stem !== c.stems[k]) { ok = false; break }
        if (k > 0 && splits(tokens[i + k].sep, forResume)) { ok = false; break }
      }
      if (!ok) continue
      if (c.id === 'reporting' && tokens[i + n] && tokens[i + n].low === 'to') continue // "reporting to the VP" says who you answer to, not a skill
      const written = tokens.slice(i, i + n).map((t) => t.raw).join(' ')
      const prev = hits.get(c.id)
      if (prev) prev.count++
      else hits.set(c.id, { count: 1, written })
      for (let k = 0; k < n; k++) used[i + k] = true
      i += n - 1
      break
    }
  }
  return { hits, used }
}

function hasPhrase(tokens, stems) {
  for (let i = 0; i + stems.length <= tokens.length; i++) {
    let ok = true
    for (let k = 0; k < stems.length; k++) {
      if (tokens[i + k].stem !== stems[k]) { ok = false; break }
      if (k > 0 && splits(tokens[i + k].sep, true)) { ok = false; break }
    }
    if (ok) return tokens.slice(i, i + stems.length).map((t) => t.raw).join(' ')
  }
  return null
}

// Words in a posting that are not in the built-in lists: acronyms, names written the way tools are written (GitHub, S3), capitalised names
// that follow "experience with" or sit in a list of tools, and two-word phrases the posting repeats.
function extras(tokens, used) {
  const found = new Map()
  const add = (key, display, group, stems, kind) => {
    const prev = found.get(key)
    if (prev) prev.count++
    else found.set(key, { id: key, display, group, stems, kind, count: 1 })
  }
  const shouty = (i) => {
    // a line written in capitals (a heading) is not a list of acronyms
    let a = i; while (a > 0 && !tokens[a].sep.includes('\n')) a--
    let b = i; while (b + 1 < tokens.length && !tokens[b + 1].sep.includes('\n')) b++
    const letters = tokens.slice(a, b + 1).map((t) => t.raw).join('')
    const upper = letters.replace(/[^A-Z]/g, '').length
    const all = letters.replace(/[^A-Za-z]/g, '').length
    return all > 8 && upper / all > 0.7
  }
  const cued = (i) => {
    for (let k = 1; k <= 6 && i - k >= 0; k++) {
      if (BOUNDARY.test(tokens[i - k + 1].sep)) break // the cue sits in an earlier sentence
      if (CUES.has(tokens[i - k].low)) return true
    }
    return false
  }
  for (let i = 0; i < tokens.length; i++) {
    if (used[i]) continue
    const t = tokens[i]
    if (STOP.has(t.low) || FILLER.has(t.low) || COMMON_PROPER.has(t.low) || /^[\d.,%+-]+$/.test(t.low)) continue
    if (/^[A-Z]{3,6}$/.test(t.raw) && !IGNORE_ACRONYMS.has(t.raw) && !shouty(i)) { add(t.stem, t.raw, 'other', [t.stem], 'acronym'); continue }
    if (/^[A-Za-z]*[a-z][A-Z][A-Za-z]*$/.test(t.raw) && t.raw.length >= 4) { add(t.stem, t.raw, 'tools', [t.stem], 'name'); continue }
    if (/[a-z]/i.test(t.raw) && /\d/.test(t.raw) && t.raw.length >= 3 && /^[A-Za-z]/.test(t.raw) && !NOT_A_NAME.test(t.raw)) { add(t.stem, t.raw, 'tools', [t.stem], 'name'); continue }
    if (/^[A-Z][a-z]{2,}$/.test(t.raw)) {
      const afterList = i > 0 && /[,\/|]/.test(t.sep) && !BOUNDARY.test(t.sep) && (used[i - 1] || /^[A-Z]/.test(tokens[i - 1].raw))
      if (cued(i) || afterList) {
        // "Google Classroom", "Terraform Cloud": up to three capitalised words in a row are one name
        let j = i + 1
        while (j < tokens.length && j < i + 3 && !used[j] && /^[ \t]+$/.test(tokens[j].sep) && /^[A-Z][a-z]{2,}$/.test(tokens[j].raw)
          && !STOP.has(tokens[j].low) && !FILLER.has(tokens[j].low) && !COMMON_PROPER.has(tokens[j].low)) j++
        const parts = tokens.slice(i, j)
        add(parts.map((x) => x.stem).join(' '), parts.map((x) => x.raw).join(' '), 'tools', parts.map((x) => x.stem), 'name')
        i = j - 1
      }
    }
  }
  const pairs = new Map()
  for (let i = 0; i + 1 < tokens.length; i++) {
    const a = tokens[i]; const b = tokens[i + 1]
    if (used[i] || used[i + 1] || splits(b.sep, false)) continue
    const ok = (t) => t.low.length >= 3 && !STOP.has(t.low) && !FILLER.has(t.low) && !COMMON_PROPER.has(t.low) && !/\d/.test(t.low)
    if (!ok(a) || !ok(b)) continue
    const key = `${a.stem} ${b.stem}`
    const prev = pairs.get(key)
    if (prev) prev.count++
    else pairs.set(key, { count: 1, display: `${a.low} ${b.low}`, stems: [a.stem, b.stem] })
  }
  const repeated = [...pairs.values()].filter((p) => p.count >= 2).sort((x, y) => y.count - x.count || (x.display < y.display ? -1 : 1)).slice(0, 8)
  for (const p of repeated) found.set(p.stems.join(' '), { id: p.stems.join(' '), display: p.display, group: 'other', stems: p.stems, kind: 'phrase', count: p.count })
  return [...found.values()]
}

// Sentences about perks, insurance and equal opportunity are not requirements ("learning budget" is not a budgeting skill).
const BOILERPLATE = /\b(perks|insurance|equal opportunity|discriminat\w*|we offer|flexible hours|paid leave|relocation|visa sponsorship|background check|about us|who we are|our mission|our culture|privacy policy)\b/
function withoutBoilerplate(tokens) {
  const keep = []
  let start = 0
  const flush = (end) => {
    const sentence = tokens.slice(start, end)
    if (sentence.length && !BOILERPLATE.test(sentence.map((t) => t.low).join(' '))) keep.push(...sentence)
  }
  for (let i = 1; i < tokens.length; i++) {
    if (BOUNDARY.test(tokens[i].sep)) { flush(i); start = i }
  }
  flush(tokens.length)
  return keep
}

// --- the check --------------------------------------------------------------------------------------------------------------------
export function compare(resumeText, jobText) {
  const resumeIn = String(resumeText ?? '')
  const jobIn = String(jobText ?? '')
  const truncated = { resume: resumeIn.length > MAX_CHARS, job: jobIn.length > MAX_CHARS }
  const resume = tokenize(resumeIn.slice(0, MAX_CHARS))
  const jobAll = tokenize(jobIn.slice(0, MAX_CHARS))
  const job = withoutBoilerplate(jobAll)
  if (resume.length < MIN_WORDS) return { ok: false, reason: 'resume-short', truncated, words: { resume: resume.length, job: job.length } }
  if (jobAll.length < MIN_WORDS) return { ok: false, reason: 'job-short', truncated, words: { resume: resume.length, job: jobAll.length } }

  const { entries } = buildIndex()
  const jobScan = scan(job)
  const resumeScan = scan(resume, true)
  const resumeStems = new Set(resume.map((t) => t.stem))

  const terms = []
  for (const [id, hit] of jobScan.hits) {
    const e = entries.get(id)
    const mine = resumeScan.hits.get(id)
    terms.push({ id, display: e.display, group: e.group, count: hit.count, found: !!mine, foundAs: mine ? mine.written : null, kind: 'listed' })
  }
  for (const x of extras(job, jobScan.used)) {
    let foundAs = null
    if (x.stems.length === 1) { if (resumeStems.has(x.stems[0])) foundAs = resume.find((t) => t.stem === x.stems[0]).raw }
    else foundAs = hasPhrase(resume, x.stems)
    terms.push({ id: x.id, display: x.display, group: x.group, count: x.count, found: !!foundAs, foundAs, kind: x.kind })
  }
  const weight = (t) => t.count * 2 + (t.kind === 'listed' ? 3 : 0) + (t.kind === 'name' || t.kind === 'acronym' ? 2 : 0)
  terms.sort((a, b) => weight(b) - weight(a) || (a.display.toLowerCase() < b.display.toLowerCase() ? -1 : a.display.toLowerCase() > b.display.toLowerCase() ? 1 : 0))
  const top = terms.slice(0, MAX_TERMS)
  const foundCount = top.filter((t) => t.found).length
  return {
    ok: true,
    truncated,
    words: { resume: resume.length, job: job.length },
    terms: top,
    found: top.filter((t) => t.found),
    missing: top.filter((t) => !t.found),
    coverage: { found: foundCount, total: top.length, percent: top.length ? Math.round((100 * foundCount) / top.length) : 0 },
  }
}
