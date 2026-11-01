// Field knowledge packs: what a good interviewer in each field knows about PRESENT-DAY practice.
//
// Question generation gets the role, the candidate dossier and the competency, but a language model still tends to
// fall back on the most common (and often dated) way a field is talked about: an AngularJS controller question for a
// front-end role, "Create React App" for a React role, LIBOR for a finance role, Universal Analytics for a marketer.
// This module gives the engine three things, all curated by hand and all pure functions (no I/O, no AI calls):
//
//   1. fieldNotesFor / describeFieldNotes: a short, budgeted block for the prompt with what real work looks like at
//      the candidate's depth band (focus areas, situations worth drawing on, vocabulary a practitioner uses
//      naturally, and a few dated phrasings to avoid).
//   2. findOutdatedTerms: a deterministic check of a generated question for terms that have been retired, removed or
//      superseded, so the validator can reject or regenerate it. A term the candidate uses themselves (allowTerms)
//      or one framed as a migration is never flagged.
//   3. the packs themselves (getFieldPack), so tests and docs read the same data the engine uses.
//
// Every dated term states what changed and when in its note; the sources and the review procedure are in
// docs/interview-field-knowledge.md. Bump FIELD_PACK_META.reviewed_on whenever the data is re-checked.
import { GENERIC_FAMILY_LABEL } from './competency-matrix.js'

export const FIELD_PACK_META = Object.freeze({
  reviewed_on: '2026-11',
  engine: 'curated',
  note: 'Hand-curated from vendor, standards and regulator announcements; dated claims were checked in the month above. Not generated at run time and not reviewed by a panel of domain experts: re-check when the date is old.',
})

/** Depth bands the tiers collapse into: how deep the field notes go. */
export const BANDS = Object.freeze(['foundation', 'practitioner', 'expert', 'leader'])
export const FIELD_KEYS = Object.freeze([
  'engineering', 'data_ml', 'product', 'design', 'sales', 'marketing',
  'customer_success', 'operations', 'finance', 'hr_people', 'executive', 'general',
])

const TIER_ORDER = ['entry', 'junior', 'mid', 'senior', 'lead', 'manager', 'director', 'vp_executive']
const TIER_BAND = new Map([
  ['entry', 'foundation'], ['junior', 'foundation'], ['mid', 'practitioner'], ['senior', 'expert'], ['lead', 'expert'],
  ['manager', 'leader'], ['director', 'leader'], ['vp_executive', 'leader'],
])

/** Map a depth tier (competency-matrix DEPTH_TIERS id, or its index) to a band. Unknown input is mid-level. */
export function bandForTier(tier) {
  if (Number.isInteger(tier) && tier >= 0 && tier < TIER_ORDER.length) return TIER_BAND.get(TIER_ORDER[tier])
  const key = typeof tier === 'string' ? tier.trim().toLowerCase().replace(/[\s-]+/g, '_') : ''
  return TIER_BAND.get(key) || 'practitioner'
}

// ---- Family labels. The keys are exactly the labels role-profile.js's ROLE_FAMILIES produces, plus the generic label. ----
const LABEL_TO_KEY = new Map([
  ['Engineering', 'engineering'], ['Data / ML', 'data_ml'], ['Product', 'product'], ['Design', 'design'],
  ['Sales', 'sales'], ['Marketing', 'marketing'], ['Customer Success / Support', 'customer_success'],
  ['Operations', 'operations'], ['Finance', 'finance'], ['HR / People', 'hr_people'],
  ['Executive / Leadership', 'executive'], [GENERIC_FAMILY_LABEL, 'general'],
])
const normaliseFamily = (s) => s.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')
const ALIAS_TO_KEY = new Map([
  ...FIELD_KEYS.map((k) => [k, k]),
  ...[...LABEL_TO_KEY].map(([label, key]) => [normaliseFamily(label), key]),
  ['hr', 'hr_people'], ['people', 'hr_people'], ['data', 'data_ml'], ['ml', 'data_ml'], ['leadership', 'executive'],
  ['customer_support', 'customer_success'], ['support', 'customer_success'], ['customer_success_support', 'customer_success'],
])

/** Resolve a family label ("Data / ML"), a key ("data_ml") or anything else ("general" for unknown or empty). */
export function familyKeyForLabel(labelOrKey) {
  if (typeof labelOrKey !== 'string') return 'general'
  return LABEL_TO_KEY.get(labelOrKey.trim()) || ALIAS_TO_KEY.get(normaliseFamily(labelOrKey)) || 'general'
}

// ---------------------------------------------------------------------------------------------------------------
// Dated terms. level 'outdated' = retired, removed or no longer supported: never the premise of a new question.
// level 'legacy' = still around but superseded or renamed: prefer the current name. optional requires / unless are
// extra regexes the whole text must / must not match (to keep ambiguous words such as "node" or "FID" safe).
// ---------------------------------------------------------------------------------------------------------------
const T = (id, pattern, instead_of, say_instead, level, note, example, opts = {}) =>
  Object.freeze({
    id, pattern, scan: new RegExp(pattern.source, `${pattern.flags.replace(/[gy]/g, '')}g`), instead_of, say_instead, level, note, example,
    requires: opts.requires || null, unless: opts.unless || null,
  })

// --- shared by every field ---------------------------------------------------------------------------------------
const SKYPE = T('skype', /\bskype\b/i, 'Skype', 'Microsoft Teams, Zoom or Google Meet', 'outdated',
  'Microsoft retired Skype on 5 May 2025 and points users to Microsoft Teams.', 'We will do the screening call over Skype.')
const TWITTER_X = T('twitter_x', /\btwitter\b/i, 'Twitter', 'X (formerly Twitter)', 'legacy',
  'Twitter completed its rebrand to X on 24 July 2023; "X (formerly Twitter)" is the usual way to name it.', 'How do you grow a brand following on Twitter?',
  { unless: /formerly twitter|twitter\s*\/\s*x\b|\bx\s*\(\s*twitter\s*\)|\(\s*twitter\s*\)/i })
const PRIVACY_SHIELD = T('privacy_shield', /\bprivacy[- ]shield\b/i, 'EU-US Privacy Shield', 'the EU-US Data Privacy Framework (adequacy decision of 10 July 2023)', 'outdated',
  'The EU Court of Justice invalidated Privacy Shield in July 2020 (Schrems II); the Data Privacy Framework replaced it in July 2023.', 'How do you transfer EU customer data under Privacy Shield?')

// --- software engineering and platform ---------------------------------------------------------------------------
const PYTHON_2 = T('python2', /\bpython\s?2(?:\.\d+)*(?!\w)|\bpy2\b/i, 'Python 2', 'Python 3 (a supported release)', 'outdated',
  'Python 2 reached end of life on 1 January 2020 (last release 2.7.18, April 2020).', 'How do unicode strings behave in Python 2.7?')
const NODE_EOL = T('node_eol', /\bnode(?:\.?js)?\s*v?(?:[0-9]|1[0-9]|20)(?!\d)/i, 'Node.js 20 or older', 'a supported Node.js LTS release', 'outdated',
  'Node.js 20 reached end of life on 30 April 2026; 18, 16 and 14 ended earlier.', 'How would you tune memory for a Node.js 14 service in production?',
  { requires: /node\.?js|\bnpm\b|\bjavascript\b|\btypescript\b|\bexpress\b|\blts\b|\bruntime\b/i })
const ANGULARJS = T('angularjs', /\bangular\s?js\b|\bangular\s?1\.x\b/i, 'AngularJS (Angular 1.x)', 'Angular (current releases), or React / Vue 3', 'outdated',
  'AngularJS support ended in January 2022.', 'How do you structure controllers and scopes in AngularJS?')
const CREATE_REACT_APP = T('create_react_app', /\bcreate[- ]react[- ]app\b|\breact-scripts\b/i, 'Create React App', 'a framework such as Next.js, or Vite for a plain SPA', 'outdated',
  'Create React App was deprecated on 14 February 2025; the React team recommends a framework, or Vite, Parcel or Rsbuild.', 'How would you bootstrap the app with Create React App?')
const VUE_2 = T('vue2', /\bvue(?:\.?js)?\s?2(?:\.\d+)*(?!\w)/i, 'Vue 2', 'Vue 3 (Composition API)', 'outdated',
  'Vue 2 reached end of life on 31 December 2023.', 'How do you use the Options API and mixins in Vue 2?')
const TSLINT = T('tslint', /\btslint\b/i, 'TSLint', 'ESLint with typescript-eslint', 'outdated',
  'TSLint was deprecated in 2019 in favour of typescript-eslint.', 'How do you configure TSLint rules for a monorepo?')
const PROTRACTOR = T('protractor', /\bprotractor\b/i, 'Protractor', 'Playwright, Cypress or WebdriverIO', 'outdated',
  'Protractor reached end of life in September 2023.', 'How do you write end-to-end tests with Protractor?')
const TLS_OLD = T('tls_old', /\btls\s?v?1\.[01](?!\d)|\btls\s?v?1(?![\d.])/i, 'TLS 1.0 / 1.1', 'TLS 1.2 or 1.3', 'outdated',
  'RFC 8996 (March 2021) says TLS 1.0 and 1.1 must not be used.', 'Which cipher suites do you enable for TLS 1.0 clients?')
const KAFKA_ZK = T('kafka_zookeeper', /\bzookeeper\b/i, 'Kafka with ZooKeeper', 'Kafka in KRaft mode (no ZooKeeper)', 'outdated',
  'Kafka 4.0 (March 2025) is the first release that runs entirely without ZooKeeper.', 'How does Kafka use ZooKeeper to elect a controller?',
  { requires: /\bkafka\b/i, unless: /\bkraft\b|without zookeeper|off zookeeper/i })
const POD_SECURITY_POLICY = T('pod_security_policy', /\bpod\s?security\s?polic(?:y|ies)\b/i, 'PodSecurityPolicy', 'Pod Security Admission (Pod Security Standards)', 'outdated',
  'PodSecurityPolicy was removed in Kubernetes v1.25.', 'How do you lock down pods with a PodSecurityPolicy?')
const DOCKERSHIM = T('dockershim', /\bdockershim\b/i, 'dockershim', 'containerd or CRI-O as the container runtime', 'outdated',
  'dockershim was removed in Kubernetes v1.24.', 'How does the kubelet talk to Docker through dockershim?')
const HELM_2 = T('helm2', /\bhelm\s?v?2(?:\.\d+)*(?!\w)|\btiller\b/i, 'Helm 2 / Tiller', 'Helm 3', 'outdated',
  'Helm 2 became unsupported on 13 November 2020; Helm 3 removed Tiller.', 'How do you secure Tiller in a Helm 2 cluster?',
  { requires: /\bhelm\b|\bkubernetes\b|\bk8s\b|\bcharts?\b/i })
const DOCKER_COMPOSE_V1 = T('docker_compose_v1', /\bdocker-compose\s+(?:up|down|build|run|exec|ps|logs|pull|start|stop|restart|config|-f|-d)\b/i, 'docker-compose (Compose v1)', 'Docker Compose v2 (docker compose)', 'outdated',
  'Docker Compose v1, the docker-compose binary, is no longer maintained; Compose v2 is run as "docker compose".', 'What does docker-compose up -d do in this setup?')
const INGRESS_NGINX = T('ingress_nginx', /\bingress[- ]nginx\b/i, 'ingress-nginx', 'Gateway API, or a maintained ingress controller', 'outdated',
  'The community ingress-nginx project halted maintenance in March 2026: no further releases or security fixes.', 'How do you set rate limits with ingress-nginx annotations?')
const SELENIUM_RC = T('selenium_rc', /\bselenium\s?rc\b|\bselenium remote control\b/i, 'Selenium RC', 'Selenium WebDriver, Playwright or Cypress', 'legacy',
  'Selenium RC was deprecated long ago in favour of Selenium WebDriver.', 'How did you run browser tests on Selenium RC?')
const OAUTH_IMPLICIT = T('oauth_implicit', /\bimplicit (?:grant|flow)\b/i, 'OAuth implicit grant', 'authorization code flow with PKCE', 'legacy',
  'RFC 9700 (OAuth 2.0 security best practice, January 2025) says the implicit grant should not be used.', 'How does the OAuth implicit flow return tokens to a single-page app?',
  { requires: /oauth|openid|oidc|authori[sz]ation|access token/i })
const SHA_1 = T('sha1', /\bsha-?1\b/i, 'SHA-1', 'SHA-256 (SHA-2) or SHA-3', 'legacy',
  'NIST is retiring SHA-1, with a phase-out by 31 December 2030; use SHA-2 or SHA-3.', 'Why does the service hash passwords with SHA-1?',
  { unless: /\bgit\b/i })
const AZURE_AD = T('azure_ad', /\bazure\s?(?:ad|active directory)\b/i, 'Azure AD / Azure Active Directory', 'Microsoft Entra ID', 'legacy',
  'Azure Active Directory was renamed Microsoft Entra ID (announced July 2023).', 'How do you set up conditional access in Azure AD?',
  { unless: /\bentra\b/i })

// --- tools and platforms shared by several fields ----------------------------------------------------------------
const JIRA_SERVER = T('jira_server', /\bjira\s?server\b/i, 'Jira Server', 'Jira Cloud or Jira Data Center', 'outdated',
  'Atlassian ended support for Jira Server on 15 February 2024.', 'How do you set up workflows in Jira Server?')
const INTERNET_EXPLORER = T('internet_explorer', /\binternet\s?explorer\b|\bie\s?(?:[6-9]|1[01])(?!\w)/i, 'Internet Explorer', 'current evergreen browsers (Chrome, Edge, Firefox, Safari)', 'outdated',
  'The Internet Explorer 11 desktop app was retired on 15 June 2022; Edge has an IE mode for legacy intranet sites.', 'How do you polyfill features for Internet Explorer 11?',
  { unless: /\bie mode\b/i })
const FLASH = T('flash', /\badobe flash\b|\bflash player\b|\bmacromedia flash\b/i, 'Adobe Flash', 'HTML5 (canvas, CSS, WebGL) or Lottie', 'outdated',
  'Adobe ended support for Flash Player on 31 December 2020 and blocked Flash content from 12 January 2021.', 'How do you build interactive banners in Adobe Flash?')
const FID_INP = T('fid_inp', /\bfirst input delay\b|\bFID\b/i, 'First Input Delay (FID)', 'Interaction to Next Paint (INP)', 'outdated',
  'INP replaced First Input Delay as a Core Web Vital on 12 March 2024.', 'How would you improve First Input Delay in your Core Web Vitals report?',
  { requires: /first input delay|core web vitals?|web vitals?|lighthouse|pagespeed|page speed|\blcp\b|\bcls\b/i, unless: /interaction to next paint|\binp\b/i })
const UNIVERSAL_ANALYTICS = T('universal_analytics', /\buniversal analytics\b|\bUA-\d{4,}-\d+\b/i, 'Universal Analytics', 'Google Analytics 4 (GA4)', 'outdated',
  'Universal Analytics stopped processing data on 1 July 2023 (360 properties on 1 July 2024); GA4 replaced it.', 'How do you set up goals in Universal Analytics?')
const GOOGLE_OPTIMIZE = T('google_optimize', /\bgoogle optimi[sz]e(?: 360)?\b/i, 'Google Optimize', 'an experimentation tool that integrates with GA4', 'outdated',
  'Google Optimize and Optimize 360 were retired on 30 September 2023.', 'How do you run an A/B test in Google Optimize?')
const SALESFORCE_AUTOMATION = T('salesforce_automation', /\bprocess builder\b|\bworkflow rules?\b/i, 'Salesforce Workflow Rules / Process Builder', 'Salesforce Flow', 'outdated',
  'Salesforce ended support for Workflow Rules and Process Builder after 31 December 2025 and recommends Flow.', 'How do you route leads with Salesforce Process Builder?',
  { requires: /salesforce|sfdc/i })
const SAP_ECC = T('sap_ecc', /\bsap\s?(?:ecc|r\/3)\b|\becc\s?6(?:\.0)?(?!\w)/i, 'SAP ECC / R/3', 'SAP S/4HANA', 'legacy',
  'S/4HANA is the current SAP ERP; ECC 6.0 standard maintenance was announced to end in 2027 (extended to 2030). Check the latest SAP notes.', 'How do you configure the sales order process in SAP ECC?')
const ISO_27001_2013 = T('iso27001_2013', /\biso(?:\s?\/\s?iec)?\s?27001\s?:\s?2013\b/i, 'ISO/IEC 27001:2013', 'ISO/IEC 27001:2022', 'outdated',
  'The transition from ISO/IEC 27001:2013 to the 2022 edition ended on 31 October 2025.', 'How did you map controls for ISO 27001:2013?')

// --- data, analytics and AI --------------------------------------------------------------------------------------
const ASSISTANTS_API = T('assistants_api', /\bassistants api\b|\bopenai assistants\b/i, 'OpenAI Assistants API', 'the OpenAI Responses API', 'outdated',
  'OpenAI announced the Assistants API beta would sunset on 26 August 2026 and recommends the Responses API.', 'How do you manage threads and runs in the OpenAI Assistants API?')
const TEXT_DAVINCI = T('text_davinci', /\btext-(?:davinci|curie|babbage|ada)-00[1-3]\b/i, 'text-davinci-00x and other legacy completion models', 'a current model from your provider', 'outdated',
  'OpenAI shut down text-davinci-001/002/003 and the other legacy completion models on 4 January 2024.', 'How would you prompt text-davinci-003 for classification?')
const LANGCHAIN_CHAINS = T('langchain_legacy_chains', /\bllmchain\b|\bconversationchain\b/i, 'LangChain LLMChain / ConversationChain', 'create_agent in LangChain v1 (legacy chains live in langchain-classic)', 'legacy',
  'In LangChain v1 the legacy chains such as LLMChain and ConversationChain moved to the langchain-classic package.', 'How do you compose an LLMChain with a prompt template?')
const BARD = T('bard', /\bbard\b/i, 'Google Bard', 'Gemini', 'legacy',
  'Google renamed Bard to Gemini in February 2024.', 'How does Google Bard ground its answers?',
  { requires: /\bgoogle\b|\bchatbot\b|\bllm\b|\bgemini\b|\bpalm\b|\bgenerative\b/i })
const TENSORFLOW_1 = T('tensorflow1', /\btensorflow\s?1(?:\.\d+)*(?!\w)|\btf\.(?:session|placeholder)\b|\btf\s?1\.x\b/i, 'TensorFlow 1.x (tf.Session, placeholders)', 'TensorFlow 2 (eager execution, Keras)', 'legacy',
  'TensorFlow 2 runs eagerly by default; TF1-style code survives only through tf.compat.v1.', 'Why did the graph need a tf.Session to run?')
const AIRFLOW_1 = T('airflow1', /\bairflow\s?v?1(?:\.\d+)*(?!\w)/i, 'Airflow 1.x', 'Airflow 2 or later', 'outdated',
  'Airflow 1.10 reached end of life on 17 June 2021.', 'How do you configure the scheduler in Airflow 1.10?')
const PRESTOSQL = T('prestosql', /\bprestosql\b/i, 'PrestoSQL', 'Trino', 'legacy',
  'PrestoSQL was renamed Trino in December 2020.', 'How do you tune joins in PrestoSQL?')

// --- design ------------------------------------------------------------------------------------------------------
const INVISION = T('invision', /\binvision\b/i, 'InVision', 'Figma or another current prototyping tool', 'outdated',
  'InVision shut down its design collaboration services on 31 December 2024.', 'How do you hand off screens to developers with InVision?')
const ADOBE_XD = T('adobe_xd', /\badobe\s?xd\b/i, 'Adobe XD', 'Figma or another actively developed design tool', 'legacy',
  'Adobe XD has been in maintenance mode since 2023 and is no longer sold to new customers.', 'How do you build component states in Adobe XD?')

// --- finance and tax ---------------------------------------------------------------------------------------------
const LIBOR = T('libor', /\blibor\b/i, 'LIBOR', 'SOFR (or the risk-free rate for the currency)', 'outdated',
  'The USD LIBOR panel ended on 30 June 2023; SOFR is the ARRC-recommended replacement.', 'How do you price a floating-rate loan off 3-month LIBOR?',
  { unless: /\bsofr\b/i })
const SWIFT_MT = T('swift_mt', /\bmt\s?103\b|\bmt\s?202(?:\s?cov)?\b/i, 'SWIFT MT103 / MT202', 'ISO 20022: pacs.008 (customer), pacs.009 (bank to bank), pain.001 (initiation)', 'legacy',
  'SWIFT MT/MX coexistence for cross-border payments ended on 22 November 2025; MT103 and MT202 are retired for those payments.', 'How is an MT103 routed through correspondent banks?',
  { unless: /\bdomestic\b|\blocal\b|\brtgs\b|\bneft\b/i })
const PCI_DSS_3 = T('pci_dss_3', /\bpci[- ]dss\s*(?:v(?:ersion)?\.?\s*)?3(?:\.\d+)*(?!\w)/i, 'PCI DSS v3.2.1', 'PCI DSS v4.x', 'outdated',
  'PCI DSS v3.2.1 was retired on 31 March 2024; the future-dated v4.x requirements became mandatory on 31 March 2025.', 'How did you prepare for the PCI DSS 3.2.1 audit?')
const IAS_17 = T('ias_17', /\bias\s?17\b/i, 'IAS 17 (lease accounting)', 'IFRS 16 Leases (or the local equivalent, such as Ind AS 116 or ASC 842)', 'outdated',
  'IFRS 16 replaced IAS 17 for annual periods starting on or after 1 January 2019.', 'How do you classify an operating lease under IAS 17?')
const INCOME_TAX_1961 = T('income_tax_1961', /\bincome[- ]tax act,?\s*(?:of\s*)?1961\b|\bassessment year\b/i, 'Income-tax Act, 1961 / "assessment year"', 'the Income-tax Act, 2025 and "tax year" (from 1 April 2026)', 'legacy',
  'The Income-tax Act, 2025 took effect on 1 April 2026 and replaces the 1961 Act (which still governs earlier years); "tax year" replaces "assessment year".', 'How is the assessment year determined for a salaried taxpayer?',
  { unless: /\b20(?:1\d|2[0-6])\b|\btax year\b/i })

// --- India: labour law and people ops ----------------------------------------------------------------------------
const WAGE_ACTS = T('labour_wage_acts', /\b(?:payment of wages act|minimum wages act|payment of bonus act|equal remuneration act)\b/i, 'Payment of Wages / Minimum Wages / Payment of Bonus / Equal Remuneration Acts', 'the Code on Wages, 2019', 'legacy',
  'The four Indian Labour Codes took effect on 21 November 2025; the Code on Wages, 2019 subsumes these four Acts.', 'How do you compute the statutory bonus under the Payment of Bonus Act?')
const IR_ACTS = T('labour_ir_acts', /\b(?:industrial disputes act|trade unions act|industrial employment \(?standing orders\)? act)\b/i, 'Industrial Disputes Act / Trade Unions Act / Standing Orders Act', 'the Industrial Relations Code, 2020', 'legacy',
  'The Industrial Relations Code, 2020 subsumes these three Acts; the Labour Codes took effect on 21 November 2025.', 'What is the layoff procedure under the Industrial Disputes Act?')
const SS_ACTS = T('labour_ss_acts', /\b(?:payment of gratuity act|maternity benefit act|employees'? state insurance act|employees'? compensation act)\b/i, 'Payment of Gratuity / Maternity Benefit / ESI / Employees Compensation Acts', 'the Code on Social Security, 2020', 'legacy',
  'The Code on Social Security, 2020 subsumes nine Acts including these; it took effect on 21 November 2025 (the EPF Act, 1952 stays until later notified).', 'How do you calculate gratuity under the Payment of Gratuity Act?')

/** Terms every field inherits. */
export const SHARED_TERMS = Object.freeze([SKYPE, TWITTER_X, PRIVACY_SHIELD])

// ---------------------------------------------------------------------------------------------------------------
// The packs. Per band: [focus areas (what real work looks like), situations (things a candidate can draw on)].
// Keep focus lines under ~120 characters and situations under ~90 so the prompt block stays inside its budget.
// ---------------------------------------------------------------------------------------------------------------
const pack = (key, label, bands, vocabulary, terms) => ({
  key,
  label,
  bands: Object.fromEntries(BANDS.map((b) => [b, { focus: bands[b][0], situations: bands[b][1] }])),
  vocabulary,
  terms,
})

const ENGINEERING = pack('engineering', 'Engineering', {
  foundation: [[
    'reading and debugging unfamiliar code with a reproducible case, logs or a debugger',
    'writing small, tested changes and acting on code-review feedback',
    'core data structures and complexity: picking the simplest structure that works',
    'Git workflow: branching, resolving conflicts, writing clear commits',
    'how a request travels through the layers they have worked on (client, API, database)',
    'asking sharp questions and documenting what they learn',
  ], [
    'a bug that only reproduced in one environment and how they narrowed it down', 'a code-review comment they first disagreed with', 'a vague task and how they pinned down the scope', 'a failed test or deploy and what they changed afterwards',
  ]],
  practitioner: [[
    'owning a feature end to end: API contract, data model, rollout and monitoring',
    'test strategy: unit versus integration versus contract tests, flaky tests, test data',
    'production debugging with logs, metrics and traces rather than guesswork',
    'performance basics: profiling, indexes, N+1 queries, caching and invalidation',
    'security hygiene: input validation, authn versus authz, secrets handling, dependency upgrades',
    'delivery trade-offs: shipping speed against maintainability and deliberate tech-debt paydown',
  ], [
    'an incident they helped resolve and what changed in the system afterwards', 'a design decision they had to defend to teammates', 'a refactor or migration done without breaking users', 'a performance problem found in production and how they measured it',
  ]],
  expert: [[
    'system design under real constraints: consistency, availability, latency and cost',
    'reliability: SLOs, error budgets, graceful degradation, backpressure, capacity planning',
    'incremental migrations (strangler pattern, backfills, dual writes) with a rollback plan',
    'data modelling and schema evolution without downtime',
    'security and supply-chain risk: threat modelling, least privilege, dependency policy',
    'raising the bar: design reviews, ADRs, mentoring and engineering standards',
  ], [
    'a large design decision where colleagues disagreed', 'a risky migration or rewrite and how they de-risked it', 'a recurring incident class they removed instead of patching', 'something they chose not to build, and why',
  ]],
  leader: [[
    'engineering strategy: platform versus product investment, build versus buy, tech-debt budget',
    'delivery health: DORA-style metrics as signals not targets, planning realism, predictability',
    'org design: ownership boundaries, on-call load, leveling and the hiring bar',
    'risk governance: incident-review culture, security posture, vendor and compliance exposure',
    'growing leaders: coaching, performance management, succession, keeping senior engineers',
    'partnering with product, design and finance on trade-offs, headcount and cloud cost',
  ], [
    'a reorganisation or ownership change and how they carried the team', 'a delivery slip they had to explain to the business', 'a performance problem on their team and how they handled it', 'a platform or vendor choice with multi-year consequences',
  ]],
}, [
  'pull request review', 'CI/CD pipeline', 'feature flags', 'observability (logs/metrics/traces)', 'OpenTelemetry', 'SLOs and error budgets',
  'p99 latency', 'idempotency', 'backpressure', 'eventual consistency', 'blue-green and canary releases', 'infrastructure as code',
  'Kubernetes', 'contract testing', 'database indexing', 'N+1 queries', 'connection pooling', 'rate limiting',
  'threat modelling', 'least privilege', 'SBOM and dependency scanning', 'blameless postmortem', 'runbook', 'architecture decision record', 'strangler-fig migration', 'GitOps',
], [PYTHON_2, NODE_EOL, ANGULARJS, CREATE_REACT_APP, VUE_2, TSLINT, PROTRACTOR, TLS_OLD, KAFKA_ZK, POD_SECURITY_POLICY, DOCKERSHIM, HELM_2,
  DOCKER_COMPOSE_V1, INGRESS_NGINX, JIRA_SERVER, INTERNET_EXPLORER, FLASH, FID_INP, SELENIUM_RC, OAUTH_IMPLICIT, SHA_1, AZURE_AD])

const DATA_ML = pack('data_ml', 'Data / ML', {
  foundation: [[
    'cleaning and validating data: missing values, duplicates, outliers and units',
    'SQL joins, aggregations and window functions to answer a concrete question',
    'basic statistics: distributions, confidence intervals, correlation versus causation',
    'train/validation/test splits and why leakage invalidates a result',
    'choosing a metric that matches the business question',
    'explaining a finding to a non-technical reader with one clear chart',
  ], [
    'a dataset that looked wrong and how they checked it', 'a result that surprised them and what they did next', 'a vague stakeholder question and how they narrowed it', 'a mistake in an analysis they caught and fixed',
  ]],
  practitioner: [[
    'owning a pipeline or model from raw data to a monitored output',
    'feature engineering with leakage checks, and time-based splits for temporal data',
    'metric and threshold choice: precision/recall trade-offs, calibration, cost of errors',
    'experimentation: power, guardrail metrics, novelty effects, reading inconclusive tests',
    'data quality: contracts, automated tests, lineage, late or restated data',
    'productionising: batch versus real time, drift monitoring, reproducibility, rollback',
  ], [
    'a model that looked good offline and disappointed in production', 'a silent data-quality bug and the check they added afterwards', 'a modelling choice simplified for explainability or latency', 'an experiment readout where the answer was unclear',
  ]],
  expert: [[
    'problem framing: is ML the right tool, strong baselines first, expected value of the system',
    'evaluation design: offline-to-online gap, slice-based metrics, fairness checks, human review loops',
    'LLM and retrieval systems: chunking, retrieval quality, evals, hallucination and prompt-injection risk, cost',
    'platform thinking: feature stores, model registry, CI for data and models, reproducibility',
    'experimentation at scale: interference, variance reduction, long-term effects',
    'governance: privacy, consent, retention, model documentation and auditability',
  ], [
    'a project they stopped or reframed because the data could not support it', 'an evaluation that exposed a failure the headline metric hid', 'a choice between a simple model and a complex one', 'a data or model incident and how they handled it',
  ]],
  leader: [[
    'data strategy: what to centralise, data products and ownership, build versus buy',
    'tying ML work to business outcomes and unit economics such as inference cost',
    'team shape (analysts, analytics engineers, ML engineers, research), hiring bar and career paths',
    'responsible AI and regulatory exposure: privacy law, model risk, auditability',
    'prioritising a portfolio of bets with honest odds of success',
    'building an experiment and evaluation culture so dashboards are not the only evidence',
  ], [
    'a data-driven decision that went against intuition', 'a model or data incident with customer or regulatory impact', 'a project portfolio cut when the budget tightened', 'a disagreement between data and product leadership',
  ]],
}, [
  'data leakage', 'train/validation/test split', 'cross-validation', 'precision and recall trade-off', 'calibration', 'offline versus online evaluation',
  'A/B test guardrail metrics', 'data drift and concept drift', 'feature store', 'model registry', 'MLOps', 'data contracts', 'data lineage',
  'idempotent pipelines', 'backfill', 'dbt', 'star schema', 'Parquet and columnar storage', 'lakehouse table formats (Delta/Iceberg)',
  'embeddings and vector search', 'retrieval-augmented generation', 'LLM evaluation sets', 'prompt injection', 'hallucination rate', 'SHAP explanations', 'CUPED variance reduction',
], [PYTHON_2, KAFKA_ZK, ASSISTANTS_API, TEXT_DAVINCI, LANGCHAIN_CHAINS, BARD, TENSORFLOW_1, AIRFLOW_1, PRESTOSQL, UNIVERSAL_ANALYTICS])

const PRODUCT = pack('product', 'Product', {
  foundation: [[
    'turning a customer problem into a clear, testable story with acceptance criteria',
    'sizing a problem with data: funnels, cohorts, simple SQL or analytics tools',
    'talking to users: neutral questions, separating what people say from what they do',
    'writing clear specs that keep engineers and designers unblocked',
    'prioritising a small backlog with a stated rationale',
    'learning from a launch: what was measured and what they would change',
  ], [
    'a loud stakeholder request and how they tested the real need', 'a spec that was unclear and what the team questions revealed', 'a user interview that changed their view', 'a small launch that missed its goal',
  ]],
  practitioner: [[
    'owning a product area through discovery, definition, delivery, launch and learning',
    'success metrics and guardrails, and reading an A/B test correctly',
    'prioritisation under constraints (impact, effort, risk, dependencies) and saying no',
    'scope and technical-debt trade-offs with engineering',
    'go-to-market partnership: positioning, launch readiness, sales and support enablement',
    'combining qualitative and quantitative evidence',
  ], [
    'a roadmap trade-off where two teams wanted the same capacity', 'a launch that underperformed and how they diagnosed it', 'a decision they reversed after new evidence', 'an experiment with ambiguous results',
  ]],
  expert: [[
    'product strategy: where to play, differentiation and sequencing bets over several quarters',
    'pricing, packaging and monetisation grounded in willingness-to-pay evidence',
    'platform, API or marketplace dynamics and two-sided trade-offs',
    'evaluating AI features: failure modes, evals, human fallback, trust and safety',
    'influencing without authority across engineering, design, sales and legal',
    'mentoring product managers and raising the quality of product reviews',
  ], [
    'a strategic bet they argued for with incomplete data', 'a product or feature they sunset and how they communicated it', 'short-term revenue against long-term product health', 'a failed launch and what changed in how the team works',
  ]],
  leader: [[
    'portfolio strategy and resource allocation across product lines',
    'operating rhythm: planning, goal-setting (OKRs or similar) and roadmap communication to the board and customers',
    'product org design, leveling, hiring bar and coaching, and the health of the product-design-engineering trio',
    'business metrics a product org moves: revenue, margin, retention, CAC payback',
    'market shifts and new entrants, including AI-native competitors',
    'decision quality: how decisions are documented, reviewed and reversed',
  ], [
    'a portfolio cut they had to make and defend', 'a leadership disagreement on direction and how it was resolved', 'a reorganisation of the product team and its effect on delivery', 'a missed company target and the product response',
  ]],
}, [
  'product discovery', 'jobs to be done', 'opportunity solution tree', 'north star metric', 'activation and retention', 'cohort analysis',
  'guardrail metrics', 'A/B test', 'MVP and staged rollout', 'feature flags', 'PRD', 'RICE scoring', 'outcomes over outputs', 'dual-track agile',
  'customer interviews', 'usability testing', 'launch readiness', 'pricing and packaging', 'unit economics', 'product-led growth', 'roadmap themes',
  'stakeholder alignment', 'AI feature evals', 'tech-debt negotiation',
], [UNIVERSAL_ANALYTICS, GOOGLE_OPTIMIZE, JIRA_SERVER, INTERNET_EXPLORER])

const DESIGN = pack('design', 'Design', {
  foundation: [[
    'framing the problem and the user before showing screens',
    'craft basics: layout, hierarchy, typography, spacing and colour contrast',
    'using components and styles consistently from a design system',
    'accessibility basics: contrast, focus order, tap-target size, labels',
    'taking critique: what they changed and what they defended',
    'handoff: annotations, empty, error and loading states, working with developers',
  ], [
    'a design they changed after usability feedback', 'a critique that stung and what they learnt', 'a constraint from engineering and how they adapted', 'a project where the brief was vague',
  ]],
  practitioner: [[
    'running a project from research through concept, prototype, test and ship',
    'interaction design for complex flows: states, edge cases, error recovery',
    'working inside and extending a design system without fragmenting it',
    'accessibility as a design requirement (WCAG 2.2), not a late audit',
    'choosing the right research method: interviews, usability tests, surveys, analytics',
    'collaborating with product managers and engineers on scope, then design QA after build',
  ], [
    'a design that tested well and still failed after launch', 'a disagreement with a product manager or engineer on scope', 'a research finding that changed the direction', 'a time they said no to a pattern that broke the system',
  ]],
  expert: [[
    'systems thinking: patterns, tokens and governance that scale across products',
    'defining problems and strategy, not only screens, and measuring design impact',
    'research strategy and synthesis that moves decisions',
    'designing AI-assisted experiences: uncertainty, trust, correction and fallback',
    'critique culture and raising craft across a team',
    'influence: making the business case for design investment',
  ], [
    'a system or pattern change that other teams adopted', 'a time design impact was hard to prove and how they showed it', 'a high-stakes review where leadership disagreed', 'a product decision they pushed back on with evidence',
  ]],
  leader: [[
    'design org structure, leveling and the hiring bar for craft and research',
    'design operations, tooling and how the design system is funded',
    'partnering with product and engineering leadership on roadmap and quality bar',
    'measuring design quality and customer experience outcomes',
    'coaching designers and managing performance and growth',
    'brand, accessibility and regulatory considerations at scale',
  ], [
    'a design-system or tooling decision with org-wide impact', 'a hiring or restructuring decision in the design team', 'a quality-versus-speed conflict with the business', 'an accessibility or brand risk they caught late',
  ]],
}, [
  'design system', 'design tokens', 'component library', 'auto layout', 'Figma variables', 'Dev Mode handoff', 'design critique', 'usability testing',
  'heuristic evaluation', 'WCAG 2.2', 'information architecture', 'user flows', 'prototype fidelity', 'content design', 'microcopy', 'responsive breakpoints',
  'motion principles', 'research synthesis', 'service blueprint', 'inclusive design', 'design QA', 'design debt', 'System Usability Scale', 'task success rate',
], [INVISION, ADOBE_XD, FLASH, INTERNET_EXPLORER])

const SALES = pack('sales', 'Sales', {
  foundation: [[
    'prospecting with research: why this account, why now, why this person',
    'opening a conversation and handling the first objection',
    'qualification: asking enough to decide whether a lead deserves time',
    'CRM discipline and converting activity into outcomes',
    'coachability: what they changed after a lost call or feedback',
    'knowing their own funnel numbers and what moved them',
  ], [
    'a cold outreach that finally got a reply, and what worked', 'a lost opportunity and what they learnt', 'a time feedback changed how they sell', 'a lead they chose to disqualify',
  ]],
  practitioner: [[
    'discovery that uncovers business pain and a quantified impact',
    'multi-threading a deal beyond one contact and finding the economic buyer',
    'forecasting honestly: stage definitions, commit versus best case, slipped deals',
    'negotiating by trading value rather than conceding price, including with procurement',
    'competitive deals and displacing an incumbent',
    'building pipeline and improving conversion at each stage',
  ], [
    'a deal that slipped or died late, and why', 'a negotiation where they held price', 'a competitive loss and what they learnt', 'a deal they rescued after a champion left',
  ]],
  expert: [[
    'complex enterprise cycles with security, legal and procurement review',
    'account planning and land-and-expand across business units',
    'building a business case with the customer, including ROI and risk',
    'coaching peers and spreading what works',
    'working with product, marketing and customer success to shape a deal',
    'territory and pipeline strategy, including walking away from bad-fit deals',
  ], [
    'the largest or hardest deal they closed and how it was structured', 'a deal they walked away from', 'a customer they expanded over several years', 'a time they changed a peer or team approach',
  ]],
  leader: [[
    'building a sales team: hiring, ramp, quota setting and territory design',
    'forecast accuracy, pipeline coverage and rigorous deal inspection',
    'sales process and methodology adoption, plus enablement that sticks',
    'compensation and incentive design that drives the right behaviour',
    'go-to-market motion and segment strategy with marketing and customer success',
    'performance management and retention of top performers',
  ], [
    'a missed quarter and what they changed', 'a rep they coached up or managed out', 'a change to comp or territories and its fallout', 'a forecast miss and how they communicated it',
  ]],
}, [
  'ICP', 'discovery call', 'MEDDICC', 'multi-threading', 'champion and economic buyer', 'mutual action plan', 'pipeline coverage', 'stage conversion',
  'quota attainment', 'ACV and ARR', 'win rate', 'sales cycle length', 'forecast commit', 'net revenue retention', 'discount guardrails',
  'security and procurement review', 'negotiation trade-offs', 'outbound sequences', 'signal-based prospecting', 'CRM hygiene', 'deal review', 'land and expand',
  'value selling', 'proof of concept',
], [SALESFORCE_AUTOMATION])

const MARKETING = pack('marketing', 'Marketing', {
  foundation: [[
    'running a campaign end to end: audience, message, channel, budget, measurement',
    'reading basic channel metrics (CTR, CPC, conversion rate) and acting on them',
    'writing clear copy for a specific audience and testing variants',
    'SEO fundamentals: search intent, on-page work, technical hygiene',
    'working in analytics, email or social platforms and spreadsheets',
    'learning from a campaign that underperformed',
  ], [
    'a campaign that missed its target and what they changed', 'copy or creative they tested and what won', 'a metric that looked good but meant little', 'a task where they learnt a new tool fast',
  ]],
  practitioner: [[
    'owning a channel or programme against a pipeline, signup or revenue target',
    'attribution limits: last-click versus data-driven, and when to test incrementality',
    'experiment design for ads, landing pages and email, and reading the results',
    'funnel analysis and conversion-rate optimisation',
    'content and SEO strategy tied to search intent and conversion',
    'privacy and consent: first-party data, consent mode and measurement gaps',
  ], [
    'an experiment that changed their plan', 'budget they moved between channels and why', 'tracking that broke after a site change and how they found out', 'a dispute with sales over lead quality',
  ]],
  expert: [[
    'channel mix and budget allocation using incrementality tests or marketing mix models',
    'positioning and messaging tied to a clear ideal customer profile',
    'measurement strategy that connects brand and performance spend',
    'lifecycle and retention programmes built on segmentation',
    'aligning with sales on pipeline definitions, handoffs and SLAs',
    'using AI in content and operations: quality control, brand and legal risk',
  ], [
    'a channel they cut or scaled on evidence', 'a positioning change and how they proved it worked', 'a measurement disagreement with finance or sales', 'a brand or compliance risk they caught',
  ]],
  leader: [[
    'marketing strategy and brand positioning tied to company goals',
    'budget ownership: CAC payback, pipeline contribution, efficiency under pressure',
    'team structure, agency and vendor strategy',
    'martech stack and data governance',
    'alignment with sales, product and finance on targets and attribution',
    'risk: brand safety and privacy or advertising-regulation exposure',
  ], [
    'a budget cut and how they re-prioritised', 'an agency or vendor decision they reversed', 'a brand crisis or compliance scare', 'a conflict over who gets credit for pipeline',
  ]],
}, [
  'incrementality testing', 'marketing mix modelling', 'data-driven attribution', 'GA4', 'first-party data', 'consent mode', 'server-side tagging',
  'conversion API', 'CAC payback', 'LTV to CAC', 'ICP and positioning', 'topical authority and E-E-A-T', 'Core Web Vitals', 'lifecycle marketing',
  'email deliverability (SPF/DKIM/DMARC)', 'creative testing', 'brand versus performance split', 'Performance Max', 'account-based marketing',
  'pipeline contribution', 'content-led growth', 'landing page conversion', 'marketing automation', 'AI search visibility',
], [UNIVERSAL_ANALYTICS, GOOGLE_OPTIMIZE, FID_INP])

const CUSTOMER_SUCCESS = pack('customer_success', 'Customer Success / Support', {
  foundation: [[
    'diagnosing an issue: reproducing it, gathering logs, asking clear questions',
    'writing replies that are clear, empathetic and set expectations',
    'using the knowledge base and fixing it when it is wrong',
    'knowing when and how to escalate with a complete handoff',
    'prioritising a queue by customer impact and SLA',
    'staying calm and constructive with an upset customer',
  ], [
    'a difficult customer and how the conversation ended', 'a problem they could not solve alone and how they escalated', 'a knowledge-base article they improved', 'a mistake with a customer and how they repaired it',
  ]],
  practitioner: [[
    'owning an account portfolio: onboarding, adoption, health and renewal',
    'reading health signals (usage, support load, sentiment) and acting before churn',
    'running business reviews that tie product use to the customer goals',
    'escalation management across support, product and engineering',
    'support quality: first response, time to resolution, CSAT and root-cause fixes',
    'self-service and deflection: content, automation and AI assistance with a human fallback',
  ], [
    'a customer at risk of churning and what they did', 'an escalation that crossed several teams', 'a renewal or expansion they won', 'a recurring ticket theme they turned into a fix',
  ]],
  expert: [[
    'segmenting customers and tailoring coverage models (high-touch, scaled, digital)',
    'forecasting renewals and expansion, with net and gross revenue retention',
    'turning voice-of-customer data into product and roadmap decisions',
    'executive relationships and rescuing a strategic account in trouble',
    'designing playbooks, escalation paths and support tooling',
    'balancing automation and AI with the human touch',
  ], [
    'a strategic account they turned around', 'a playbook or process they built that others adopted', 'a time customer feedback changed the roadmap', 'a renewal they chose not to chase',
  ]],
  leader: [[
    'customer success and support org design: coverage model, staffing and capacity',
    'retention and expansion targets, forecasting and board-level reporting',
    'cost to serve versus customer value, and pricing and packaging feedback',
    'quality systems: SLAs, QA, escalation governance and incident communication',
    'hiring, leveling and developing CSMs and support agents',
    'working with product and sales on churn drivers and handoffs',
  ], [
    'a retention shortfall and the plan that followed', 'a major outage and how they led customer communication', 'a restructure of the support model', 'a disagreement with sales over customer commitments',
  ]],
}, [
  'health score', 'QBR', 'time to value', 'onboarding playbook', 'gross and net revenue retention', 'churn reasons', 'renewal forecast', 'expansion',
  'escalation path', 'first response time', 'time to resolution', 'CSAT', 'customer effort score', 'self-service deflection', 'knowledge base', 'macros',
  'tiered support', 'SLA', 'root cause analysis', 'voice of the customer', 'executive sponsor', 'adoption metrics', 'AI agent deflection', 'customer journey',
], [SALESFORCE_AUTOMATION, JIRA_SERVER])

const OPERATIONS = pack('operations', 'Operations', {
  foundation: [[
    'mapping a process and finding where it waits, breaks or repeats',
    'writing clear SOPs and checklists others can follow',
    'tracking work accurately in the team tools and spreadsheets',
    'basic root-cause analysis (5 Whys) rather than fixing symptoms',
    'coordinating people and vendors with clear deadlines',
    'communicating a delay early, with options',
  ], [
    'a process they improved, however small', 'a deadline at risk and how they handled it', 'an error they caught before it reached a customer', 'a vendor or colleague who missed a commitment',
  ]],
  practitioner: [[
    'owning a programme or process end to end with measurable KPIs',
    'bottleneck analysis, capacity planning and prioritisation under constraints',
    'project and risk management: plans, dependencies, RAID logs, stakeholder updates',
    'vendor management: SLAs, performance reviews, escalation',
    'automation and tooling choices (workflow tools, low-code, scripts) with a clear payoff',
    'change management: getting teams to adopt a new process',
  ], [
    'a cross-team project that nearly slipped', 'a process change that met resistance', 'a vendor performance problem', 'a metric that showed whether the process was working',
  ]],
  expert: [[
    'operating-model design: where to centralise, standardise or leave flexible',
    'continuous improvement with Lean or Six Sigma tools, used pragmatically',
    'risk and continuity: BCP and disaster recovery, supplier risk, controls and compliance evidence',
    'cost-to-serve analysis and business cases for operational investment',
    'data and dashboards that drive operating reviews, not just report',
    'building operational maturity across teams without adding bureaucracy',
  ], [
    'an operating-model change they led', 'a disruption (supplier, outage, demand spike) and how they responded', 'an automation they chose not to build', 'a control or audit finding they resolved',
  ]],
  leader: [[
    'operations strategy aligned to company growth and unit economics',
    'budget, headcount and vendor portfolio ownership',
    'governance: audits, certifications (for example ISO 27001:2022) and risk reporting',
    'org design, leveling and developing operations managers',
    'scaling through acquisitions, new markets or product launches',
    'balancing efficiency, quality and resilience',
  ], [
    'a scale-up or acquisition integration they ran', 'a cost reduction that risked quality', 'a major incident and the governance that followed', 'a vendor consolidation decision',
  ]],
}, [
  'SOPs', 'process mapping', 'theory of constraints', 'Lean', 'Six Sigma', 'RACI', 'OKRs and KPIs', 'capacity planning', 'vendor management', 'SLAs',
  'runbooks', 'change management', '5 Whys and fishbone analysis', 'kaizen', 'inventory turns', 'S&OP', 'OTIF', 'supply chain risk',
  'business continuity and disaster recovery', 'ISO 27001:2022 controls', 'compliance evidence', 'procurement cycle', 'workflow automation', 'operational dashboards',
], [SAP_ECC, ISO_27001_2013, JIRA_SERVER])

const FINANCE = pack('finance', 'Finance', {
  foundation: [[
    'accurate bookkeeping and reconciliations: bank, vendor, intercompany',
    'journal entries, accruals and the logic of debits and credits',
    'month-end close tasks and deadlines',
    'spreadsheet rigour: formulas, checks, version control, audit trail',
    'basic financial statement analysis: ratios, trends, cash versus profit',
    'compliance basics for their jurisdiction: tax filings and statutory reporting',
  ], [
    'an error found during reconciliation and how it was traced', 'a close deadline that was at risk', 'a spreadsheet mistake and how they guarded against repeats', 'a question from an auditor they had to answer',
  ]],
  practitioner: [[
    'owning the close for an entity or process: accruals, cut-off, estimates',
    'variance analysis that explains drivers, not just differences',
    'forecasting and budgeting with driver-based assumptions',
    'revenue recognition and lease accounting under the relevant standard (IFRS or GAAP)',
    'internal controls, segregation of duties and audit readiness',
    'working capital and cash-flow management',
  ], [
    'a variance they had to explain to a business owner', 'a control gap they found and closed', 'a forecast that was wrong and what they learnt', 'a judgment call on an accounting treatment',
  ]],
  expert: [[
    'technical accounting judgments and documenting positions',
    'FP&A partnering: scenario planning, unit economics, investment cases',
    'treasury and risk: FX, interest-rate exposure, benchmark-rate transition',
    'tax and regulatory change and its operational impact (for example the Income-tax Act, 2025 in India)',
    'systems: ERP selection and migration, close automation, data integrity',
    'audit and controls: remediation, SOX or equivalent frameworks',
  ], [
    'a technical accounting position they defended to auditors', 'a system migration that affected the close', 'a business case they challenged with numbers', 'a regulatory change they put into operation',
  ]],
  leader: [[
    'capital allocation, funding and investor or board reporting',
    'finance operating model: shared services, automation, build versus outsource',
    'risk and compliance governance, including audit committee interaction',
    'M&A diligence and integration of finance functions',
    'developing controllers and FP&A leaders and planning succession',
    'partnering with the CEO and functional heads on trade-offs',
  ], [
    'a funding or capital decision they shaped', 'a restatement, audit finding or control failure they led through', 'a cost programme and its trade-offs', 'a disagreement with the CEO or a business head over the numbers',
  ]],
}, [
  'month-end close', 'account reconciliation', 'accruals', 'revenue recognition (IFRS 15 / ASC 606)', 'lease accounting (IFRS 16 / ASC 842 / Ind AS 116)',
  'FP&A', 'variance analysis', 'rolling forecast', 'driver-based planning', 'working capital', '13-week cash flow', 'unit economics',
  'internal controls and SOX', 'audit trail', 'GST reconciliation (India)', 'TDS (India)', 'transfer pricing', 'hedging and treasury', 'SOFR',
  'BRSR reporting (India)', 'ERP such as SAP S/4HANA or NetSuite', 'finance data privacy',
], [LIBOR, SWIFT_MT, PCI_DSS_3, IAS_17, INCOME_TAX_1961, SAP_ECC])

const HR_PEOPLE = pack('hr_people', 'HR / People', {
  foundation: [[
    'running a structured hiring process: sourcing, screening, scorecards, candidate experience',
    'employment documentation and onboarding checklists',
    'answering employee queries accurately and knowing when to escalate',
    'confidentiality and fairness in every conversation',
    'working in an HRIS and spreadsheets without data errors',
    'reporting simple metrics such as time to hire and offer acceptance',
  ], [
    'a difficult candidate or hiring-manager conversation', 'a confidential matter they handled well', 'an error in records or payroll data they caught', 'a process they made smoother',
  ]],
  practitioner: [[
    'full-cycle hiring with structured interviews, calibration and bias reduction',
    'employee relations: grievances, investigations and fair process',
    'performance cycles, compensation bands and pay-equity basics',
    'statutory compliance for their jurisdiction (India: labour codes, POSH, payroll)',
    'using engagement, attrition and exit data to act, not just report',
    'onboarding and manager enablement',
  ], [
    'a hiring decision that went against a manager preference', 'an employee-relations case and how they kept it fair', 'a compliance gap they found', 'a metric that led to a real change',
  ]],
  expert: [[
    'workforce planning and org design with finance and business leaders',
    'career architecture, leveling and compensation philosophy',
    'skills-based talent strategy: internal mobility, learning, succession',
    'complex employee-relations and investigation cases',
    'people analytics, and how AI tools change hiring and HR operations, including fairness and privacy risk',
    'change management through restructures, acquisitions and layoffs',
  ], [
    'a leveling or compensation decision that was contested', 'a restructure they supported and how people were treated', 'a tooling or AI change in hiring and how they checked fairness', 'a manager they coached through a hard case',
  ]],
  leader: [[
    'people strategy aligned to business strategy and budget',
    'culture, values and leadership development at scale',
    'governance and risk: compliance, whistleblowing, employee data privacy',
    'executive compensation and board-level people reporting',
    'HR operating model: business partners, centres of expertise, shared services',
    'employer brand, retention and succession for critical roles',
  ], [
    'a culture or values issue they had to confront', 'a reduction in force or reorganisation they led', 'a compliance or conduct case that reached the board', 'a retention risk in a critical role',
  ]],
}, [
  'structured interviewing', 'interview scorecards', 'skills-based hiring', 'calibration', 'performance management', 'career architecture and leveling',
  'compensation bands', 'pay-equity analysis', 'engagement survey', 'regretted attrition', 'onboarding', 'learning and development', 'succession planning',
  'employee relations', 'investigation process', 'POSH compliance (India)', 'labour codes (India)', 'payroll compliance', 'HRIS', 'people analytics',
  'workforce planning', 'internal mobility', 'manager effectiveness', 'pay transparency',
], [WAGE_ACTS, IR_ACTS, SS_ACTS])

const EXECUTIVE = pack('executive', 'Executive / Leadership', {
  foundation: [[
    'taking ownership of a scoped outcome and following through',
    'communicating status, risks and asks clearly upward',
    'learning the business: customers, money, constraints',
    'working across functions without formal authority',
    'handling feedback and mistakes openly',
    'prioritising when everything feels urgent',
  ], [
    'a project they led for the first time', 'feedback that changed how they work', 'a risk they raised early', 'a time they had to influence without authority',
  ]],
  practitioner: [[
    'leading a team or programme to a measurable goal',
    'setting priorities, plans and expectations, and delegating well',
    'managing up and across stakeholders with conflicting interests',
    'decision-making with incomplete information',
    'hiring, coaching and handling underperformance',
    'understanding the P&L drivers of their area',
  ], [
    'a goal they missed and what they changed', 'an underperformer they coached or exited', 'a conflict between stakeholders they resolved', 'a decision made with little data',
  ]],
  expert: [[
    'translating strategy into goals, ownership and an operating cadence',
    'leading through managers: org design, accountability, succession',
    'capital and headcount trade-offs and building a business case',
    'influencing executives and the board with evidence-backed narratives',
    'managing risk, reputation and regulatory exposure',
    'change leadership through reorganisations, mergers or turnarounds',
  ], [
    'a strategy they translated into execution', 'a reorganisation they led', 'a board or executive conversation that went badly', 'a turnaround or crisis they managed',
  ]],
  leader: [[
    'company strategy, capital allocation and portfolio choices',
    'board governance, investor communication and stakeholder trust',
    'enterprise risk: regulatory, cyber, geopolitical and reputational',
    'culture, talent and succession in the top team',
    'M&A, partnerships and market-entry decisions',
    'AI strategy: where to invest, where to govern, what to leave alone',
  ], [
    'a bet-the-company style decision and how it was made', 'a leadership team change they drove', 'a stakeholder or investor conflict', 'a crisis communication they led',
  ]],
}, [
  'board governance', 'operating model', 'capital allocation', 'strategic planning', 'OKRs', 'unit economics', 'enterprise risk management',
  'M&A integration', 'stakeholder management', 'investor relations', 'succession planning', 'culture and values', 'org design', 'go-to-market strategy',
  'P&L ownership', 'scenario planning', 'regulatory exposure', 'crisis communication', 'AI strategy and governance', 'talent strategy',
], [])

const GENERAL = pack('general', GENERIC_FAMILY_LABEL, {
  foundation: [[
    'doing the work accurately and checking it before handing it over',
    'asking for clarification instead of guessing',
    'managing time across several tasks',
    'learning tools and processes quickly',
    'taking feedback and applying it',
    'communicating progress and blockers early',
  ], [
    'a task where the instructions were unclear', 'a mistake they caught and fixed', 'a time they learnt something fast',
  ]],
  practitioner: [[
    'owning outcomes with limited supervision',
    'prioritising competing requests from stakeholders',
    'using data or evidence to support a decision',
    'improving a process, not only running it',
    'documenting work so others can pick it up',
    'collaborating across teams',
  ], [
    'a priority conflict and how they resolved it', 'a process they improved', 'a disagreement with a colleague', 'a deadline they protected',
  ]],
  expert: [[
    'handling ambiguous problems and defining the approach',
    'mentoring colleagues and raising standards',
    'making trade-offs explicit with risks and alternatives',
    'influencing stakeholders without formal authority',
    'measuring impact rather than activity',
    'learning from failures and sharing the lessons',
  ], [
    'an ambiguous problem they structured', 'a colleague they developed', 'a decision where the trade-offs were explicit', 'a failure and what they shared',
  ]],
  leader: [[
    'setting direction and priorities for a team',
    'hiring, developing and holding people accountable',
    'managing budgets, risks and dependencies',
    'communicating upward and across the organisation',
    'building a culture of quality',
    'making and owning difficult calls',
  ], [
    'a difficult call they owned', 'a team they built or turned around', 'a budget or priority trade-off', 'a quality problem and the cultural fix',
  ]],
}, [
  'prioritisation', 'stakeholder communication', 'decision log', 'root-cause analysis', 'metrics that matter', 'handover documentation', 'risk register',
  'continuous improvement', 'quality bar', 'cross-functional collaboration', 'scope and expectations', 'dependencies', 'escalation', 'retrospective',
  'status reporting', 'ownership', 'feedback loop', 'process improvement', 'documentation', 'checklist',
], [])

// ---- Assembly. Everything below is read-only once the module has loaded. -------------------------------------
function deepFreeze(value) {
  if (value && typeof value === 'object' && !(value instanceof RegExp) && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const v of Object.values(value)) deepFreeze(v)
  }
  return value
}
const dedupe = (terms) => { const seen = new Set(); return terms.filter((t) => (seen.has(t.id) ? false : (seen.add(t.id), true))) }

const PACKS = deepFreeze(Object.fromEntries([
  ENGINEERING, DATA_ML, PRODUCT, DESIGN, SALES, MARKETING, CUSTOMER_SUCCESS, OPERATIONS, FINANCE, HR_PEOPLE, EXECUTIVE, GENERAL,
].map((p) => [p.key, p])))
const ALL_TERMS = dedupe([...FIELD_KEYS.flatMap((k) => PACKS[k].terms), ...SHARED_TERMS])
const termsForKey = (key) => dedupe([...PACKS[key].terms, ...SHARED_TERMS])
const LEVEL_RANK = { outdated: 0, legacy: 1 }

/** The pack for a family label or key (unknown input gets the general pack). Read-only. */
export function getFieldPack(keyOrLabel) { return PACKS[familyKeyForLabel(keyOrLabel)] }

/** Every dated term that applies to a family (its own plus the shared ones); with no family, all of them. */
export function termsFor(family) {
  return family == null || family === '' ? ALL_TERMS.slice() : termsForKey(familyKeyForLabel(family))
}

// ---- Field notes for the prompt ------------------------------------------------------------------------------
const CAPS = {
  technical: { focus: 6, situations: 3, vocabulary: 24, avoid: 6 },
  scenario: { focus: 5, situations: 4, vocabulary: 24, avoid: 6 },
  behavioral: { focus: 3, situations: 4, vocabulary: 12, avoid: 3 },
  hr: { focus: 3, situations: 4, vocabulary: 10, avoid: 2 },
}
const STOP_WORDS = new Set(['and', 'with', 'the', 'for', 'from', 'into', 'under', 'skills', 'skill', 'ability', 'general', 'basic', 'core', 'knowledge', 'management'])

// A competency label such as "System design and architecture" lifts the matching lines to the front (stable, never filters).
function stemsOf(label) {
  if (typeof label !== 'string') return []
  const out = []
  for (const w of label.toLowerCase().split(/[^a-z0-9]+/)) {
    if (w.length < 4 || STOP_WORDS.has(w)) continue
    if (!out.includes(w.slice(0, 4))) out.push(w.slice(0, 4))
  }
  return out
}
function byRelevance(items, stems, textOf = (x) => x) {
  if (!stems.length) return items.slice()
  const starts = stems.map((s) => new RegExp(`\\b${s}`)) // word starts only, so "arch" matches "architecture" but not "March"
  const score = (item) => { const t = textOf(item).toLowerCase(); return starts.reduce((n, re) => n + (re.test(t) ? 1 : 0), 0) }
  return items.map((item, i) => ({ item, i, s: score(item) })).sort((a, b) => b.s - a.s || a.i - b.i).map((x) => x.item)
}

/**
 * What real work looks like in this field at this depth. Deterministic: the same input always gives the same notes.
 * @param {{family?: string, tier?: string|number, competencyLabel?: string, type?: string}} input
 */
export function fieldNotesFor(input) {
  const { family, tier, competencyLabel, type } = input && typeof input === 'object' ? input : {}
  const key = familyKeyForLabel(family)
  const pack = PACKS[key]
  const band = bandForTier(tier)
  const caps = typeof type === 'string' && Object.hasOwn(CAPS, type) ? CAPS[type] : CAPS.technical
  const stems = stemsOf(competencyLabel)
  const avoid = byRelevance(termsForKey(key), stems, (t) => `${t.instead_of} ${t.note}`)
    .sort((a, b) => LEVEL_RANK[a.level] - LEVEL_RANK[b.level])
    .slice(0, caps.avoid)
    .map((t) => ({ instead_of: t.instead_of, say: t.say_instead, note: t.note, level: t.level }))
  return {
    family_key: key,
    family_label: pack.label,
    band,
    focus_areas: byRelevance(pack.bands[band].focus, stems).slice(0, caps.focus),
    situations: byRelevance(pack.bands[band].situations, stems).slice(0, caps.situations),
    vocabulary: byRelevance(pack.vocabulary, stems).slice(0, caps.vocabulary),
    avoid,
  }
}

const NOTES_BUDGET = 1000
const BAND_PHRASE = new Map([['foundation', 'junior'], ['practitioner', 'mid-level'], ['expert', 'senior'], ['leader', 'leadership-level']])
const clean = (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '')
const cleanList = (a) => (Array.isArray(a) ? a.map(clean).filter(Boolean) : [])

/**
 * Render fieldNotesFor() output as a prompt block of at most 1000 characters. Lines are added round-robin, most
 * useful first, until the next one would not fit; a behavioural or HR question favours situations over focus areas.
 */
export function describeFieldNotes(notes, opts) {
  if (!notes || typeof notes !== 'object') return ''
  const focus = cleanList(notes.focus_areas)
  const situations = cleanList(notes.situations)
  const vocabulary = cleanList(notes.vocabulary)
  const avoid = (Array.isArray(notes.avoid) ? notes.avoid : [])
    .filter((a) => a && clean(a.instead_of) && clean(a.say))
    .map((a) => `say "${clean(a.say)}" not "${clean(a.instead_of)}"`)
  if (!focus.length && !situations.length && !vocabulary.length && !avoid.length) return ''
  const bandWord = BAND_PHRASE.get(clean(notes.band)) || clean(notes.band) || 'mid-level'
  const header = `FIELD NOTES (present-day practice for a ${bandWord} ${clean(notes.family_label) || GENERIC_FAMILY_LABEL} interview):`
  const footer = 'Background only: do not recite, list or quote these.'
  const render = (n) => [
    header,
    n.f && `Real work at this level: ${focus.slice(0, n.f).join('; ')}`,
    n.s && `Situations to draw on: ${situations.slice(0, n.s).join('; ')}`,
    n.v && `Natural vocabulary (only if it fits): ${vocabulary.slice(0, n.v).join(', ')}`,
    n.a && `Dated phrasing to avoid: ${avoid.slice(0, n.a).join('; ')}`,
    footer,
  ].filter(Boolean).join('\n')
  const have = { f: focus.length, s: situations.length, v: vocabulary.length, a: avoid.length }
  const n = { f: 0, s: 0, v: 0, a: 0 }
  const behavioural = !!opts && (opts.type === 'behavioral' || opts.type === 'hr')
  const order = behavioural ? ['s', 's', 'f', 'a', 'v'] : ['f', 'f', 's', 'a', 'v']
  for (let grew = true; grew;) {
    grew = false
    for (const k of order) {
      if (n[k] >= have[k]) continue
      n[k] += 1
      if (render(n).length <= NOTES_BUDGET) grew = true
      else n[k] -= 1
    }
  }
  const text = render(n)
  return text.length <= NOTES_BUDGET ? text : `${text.slice(0, NOTES_BUDGET - 1).trimEnd()}…`
}

// ---- Checking a generated question ---------------------------------------------------------------------------
// A question that is explicitly about moving off, retiring or maintaining a dated technology is a good question, so
// a match with one of these words within 80 characters is not flagged.
const MIGRATION_RE = /\b(?:migrat\w*|(?:moving|moved|move) (?:from|off|away)|replac\w*|upgrad\w*|moderni[sz]\w*|deprecat\w*|sunset\w*|retir\w*|end[- ]of[- ](?:life|support)|eol|legacy|phas\w* out|transition\w*|cut ?over|decommission\w*)\b/i
const compact = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '')

/**
 * Dated terms in a piece of text (a generated question), most serious first.
 * @param {string} text
 * @param {{family?: string, allowTerms?: string[]}} [opts] family narrows the check to that field plus the shared
 *   terms (omit it to check every term); allowTerms is the candidate's own vocabulary (skills, tools, employers):
 *   a term is not flagged when one of those entries is the matched phrase or contains it.
 * @returns {{id: string, matched: string, say_instead: string, level: 'outdated'|'legacy', note: string}[]}
 */
export function findOutdatedTerms(text, opts) {
  if (typeof text !== 'string' || !text.trim()) return []
  const { family, allowTerms } = opts && typeof opts === 'object' ? opts : {}
  const body = text.slice(0, 4000)
  const allow = (Array.isArray(allowTerms) ? allowTerms : []).filter((a) => typeof a === 'string').map(compact).filter((a) => a.length >= 3)
  const hits = []
  for (const term of termsFor(family)) {
    if ((term.requires && !term.requires.test(body)) || (term.unless && term.unless.test(body))) continue
    for (const m of body.matchAll(term.scan)) {
      const matched = m[0].replace(/\s+/g, ' ').trim()
      const wanted = compact(matched)
      if (allow.some((a) => a === compact(term.id) || (wanted.length >= 3 && a.includes(wanted)))) break
      if (MIGRATION_RE.test(body.slice(Math.max(0, m.index - 80), m.index + m[0].length + 80))) continue
      hits.push({ id: term.id, matched, say_instead: term.say_instead, level: term.level, note: term.note, at: m.index })
      break
    }
  }
  hits.sort((a, b) => LEVEL_RANK[a.level] - LEVEL_RANK[b.level] || a.at - b.at || (a.id < b.id ? -1 : 1))
  return hits.map((h) => ({ id: h.id, matched: h.matched, say_instead: h.say_instead, level: h.level, note: h.note }))
}
