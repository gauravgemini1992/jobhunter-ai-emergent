// Dictionaries — hand-curated lists that back the deterministic analyzers.
// Curated for engineering / product / data / design / general knowledge roles.
// If you extend these lists, bump ENGINE_VERSION so cached reports invalidate.

// -------- Skill dictionary --------
// Each entry: canonical name + aliases + category.
export const SKILL_TAXONOMY = [
  // Programming languages
  { canon: 'JavaScript', aliases: ['js', 'javascript', 'ecmascript'], cat: 'language' },
  { canon: 'TypeScript', aliases: ['ts', 'typescript'], cat: 'language' },
  { canon: 'Python', aliases: ['python', 'py'], cat: 'language' },
  { canon: 'Java', aliases: ['java'], cat: 'language' },
  { canon: 'Go', aliases: ['golang', 'go lang'], cat: 'language' },
  { canon: 'Rust', aliases: ['rust'], cat: 'language' },
  { canon: 'C++', aliases: ['c++', 'cpp'], cat: 'language' },
  { canon: 'C#', aliases: ['c#', 'csharp'], cat: 'language' },
  { canon: 'Ruby', aliases: ['ruby'], cat: 'language' },
  { canon: 'PHP', aliases: ['php'], cat: 'language' },
  { canon: 'Swift', aliases: ['swift'], cat: 'language' },
  { canon: 'Kotlin', aliases: ['kotlin'], cat: 'language' },
  { canon: 'Scala', aliases: ['scala'], cat: 'language' },
  { canon: 'SQL', aliases: ['sql'], cat: 'language' },
  { canon: 'Bash', aliases: ['bash', 'shell scripting'], cat: 'language' },
  // Frameworks / libraries
  { canon: 'React', aliases: ['react', 'reactjs', 'react.js'], cat: 'framework' },
  { canon: 'Next.js', aliases: ['next.js', 'nextjs'], cat: 'framework' },
  { canon: 'Node.js', aliases: ['node.js', 'nodejs', 'node'], cat: 'framework' },
  { canon: 'Vue', aliases: ['vue', 'vuejs', 'vue.js'], cat: 'framework' },
  { canon: 'Angular', aliases: ['angular', 'angularjs'], cat: 'framework' },
  { canon: 'Django', aliases: ['django'], cat: 'framework' },
  { canon: 'Flask', aliases: ['flask'], cat: 'framework' },
  { canon: 'FastAPI', aliases: ['fastapi', 'fast api'], cat: 'framework' },
  { canon: 'Spring Boot', aliases: ['spring boot', 'spring-boot', 'springboot'], cat: 'framework' },
  { canon: 'Express', aliases: ['express', 'expressjs'], cat: 'framework' },
  { canon: 'Rails', aliases: ['rails', 'ruby on rails'], cat: 'framework' },
  { canon: 'Laravel', aliases: ['laravel'], cat: 'framework' },
  { canon: 'GraphQL', aliases: ['graphql'], cat: 'framework' },
  { canon: 'REST', aliases: ['rest', 'rest api', 'restful'], cat: 'framework' },
  { canon: 'gRPC', aliases: ['grpc'], cat: 'framework' },
  { canon: 'Tailwind CSS', aliases: ['tailwind', 'tailwindcss', 'tailwind css'], cat: 'framework' },
  // Databases
  { canon: 'PostgreSQL', aliases: ['postgres', 'postgresql'], cat: 'database' },
  { canon: 'MySQL', aliases: ['mysql'], cat: 'database' },
  { canon: 'MongoDB', aliases: ['mongo', 'mongodb'], cat: 'database' },
  { canon: 'Redis', aliases: ['redis'], cat: 'database' },
  { canon: 'Elasticsearch', aliases: ['elasticsearch', 'elastic'], cat: 'database' },
  { canon: 'DynamoDB', aliases: ['dynamodb'], cat: 'database' },
  { canon: 'Cassandra', aliases: ['cassandra'], cat: 'database' },
  { canon: 'Snowflake', aliases: ['snowflake'], cat: 'database' },
  { canon: 'BigQuery', aliases: ['bigquery', 'big query'], cat: 'database' },
  { canon: 'Redshift', aliases: ['redshift'], cat: 'database' },
  // Cloud / DevOps
  { canon: 'AWS', aliases: ['aws', 'amazon web services'], cat: 'cloud' },
  { canon: 'Azure', aliases: ['azure', 'microsoft azure'], cat: 'cloud' },
  { canon: 'GCP', aliases: ['gcp', 'google cloud'], cat: 'cloud' },
  { canon: 'Docker', aliases: ['docker'], cat: 'devops' },
  { canon: 'Kubernetes', aliases: ['kubernetes', 'k8s'], cat: 'devops' },
  { canon: 'Terraform', aliases: ['terraform'], cat: 'devops' },
  { canon: 'Ansible', aliases: ['ansible'], cat: 'devops' },
  { canon: 'Jenkins', aliases: ['jenkins'], cat: 'devops' },
  { canon: 'GitHub Actions', aliases: ['github actions', 'gha'], cat: 'devops' },
  { canon: 'CircleCI', aliases: ['circleci', 'circle ci'], cat: 'devops' },
  { canon: 'CI/CD', aliases: ['ci/cd', 'ci cd', 'continuous integration', 'continuous delivery'], cat: 'devops' },
  { canon: 'Linux', aliases: ['linux', 'unix'], cat: 'devops' },
  { canon: 'Nginx', aliases: ['nginx'], cat: 'devops' },
  { canon: 'Kafka', aliases: ['kafka', 'apache kafka'], cat: 'devops' },
  { canon: 'RabbitMQ', aliases: ['rabbitmq'], cat: 'devops' },
  // Data / ML
  { canon: 'TensorFlow', aliases: ['tensorflow', 'tf'], cat: 'ml' },
  { canon: 'PyTorch', aliases: ['pytorch', 'torch'], cat: 'ml' },
  { canon: 'scikit-learn', aliases: ['sklearn', 'scikit-learn', 'scikit learn'], cat: 'ml' },
  { canon: 'Pandas', aliases: ['pandas'], cat: 'ml' },
  { canon: 'NumPy', aliases: ['numpy'], cat: 'ml' },
  { canon: 'Machine Learning', aliases: ['machine learning', 'ml'], cat: 'ml' },
  { canon: 'Deep Learning', aliases: ['deep learning', 'dl'], cat: 'ml' },
  { canon: 'NLP', aliases: ['nlp', 'natural language processing'], cat: 'ml' },
  { canon: 'Computer Vision', aliases: ['computer vision', 'cv'], cat: 'ml' },
  { canon: 'LLMs', aliases: ['llm', 'llms', 'large language models'], cat: 'ml' },
  { canon: 'Spark', aliases: ['spark', 'apache spark'], cat: 'ml' },
  { canon: 'Airflow', aliases: ['airflow', 'apache airflow'], cat: 'ml' },
  { canon: 'dbt', aliases: ['dbt'], cat: 'ml' },
  { canon: 'Tableau', aliases: ['tableau'], cat: 'analytics' },
  { canon: 'Power BI', aliases: ['power bi', 'powerbi'], cat: 'analytics' },
  { canon: 'Looker', aliases: ['looker'], cat: 'analytics' },
  // Product / Design / PM
  { canon: 'Figma', aliases: ['figma'], cat: 'design' },
  { canon: 'Sketch', aliases: ['sketch'], cat: 'design' },
  { canon: 'Adobe XD', aliases: ['adobe xd', 'xd'], cat: 'design' },
  { canon: 'Product Strategy', aliases: ['product strategy'], cat: 'product' },
  { canon: 'Product Management', aliases: ['product management', 'pm'], cat: 'product' },
  { canon: 'Agile', aliases: ['agile', 'scrum', 'kanban'], cat: 'method' },
  { canon: 'A/B Testing', aliases: ['a/b testing', 'ab testing', 'a-b testing'], cat: 'analytics' },
  { canon: 'Analytics', aliases: ['analytics', 'data analytics'], cat: 'analytics' },
  // Soft skills (weighted lower)
  { canon: 'Leadership', aliases: ['leadership', 'people management'], cat: 'soft' },
  { canon: 'Communication', aliases: ['communication', 'stakeholder communication'], cat: 'soft' },
  { canon: 'Mentoring', aliases: ['mentoring', 'coaching'], cat: 'soft' },
  { canon: 'Cross-functional Collaboration', aliases: ['cross-functional', 'cross functional', 'stakeholder management'], cat: 'soft' },
]

export const SKILL_INDEX = (() => {
  const idx = new Map()
  for (const s of SKILL_TAXONOMY) {
    for (const a of s.aliases) idx.set(a.toLowerCase(), s)
    idx.set(s.canon.toLowerCase(), s)
  }
  return idx
})()

// -------- Action verbs — categorized --------
export const ACTION_VERBS_STRONG = new Set([
  'accelerated','achieved','architected','automated','built','captured','centralized','championed','coached','commercialized','conceptualized','consolidated','converted','crafted','created','delivered','deployed','designed','developed','directed','discovered','drove','elevated','engineered','established','executed','expanded','forecasted','forged','founded','generated','grew','guided','headed','implemented','improved','incorporated','increased','influenced','initiated','instituted','instrumented','integrated','introduced','invented','launched','led','leveraged','managed','maximized','mentored','migrated','modernized','multiplied','negotiated','operationalized','optimized','orchestrated','owned','partnered','pioneered','planned','presented','produced','programmed','proposed','prototyped','published','quantified','reduced','reengineered','reimagined','released','remediated','renegotiated','reorganized','restructured','revamped','revitalized','saved','scaled','secured','shipped','simplified','solved','sourced','spearheaded','standardized','streamlined','structured','supervised','surpassed','transformed','uncovered','unified','unlocked','uplifted','upgraded','validated','won',
])

export const ACTION_VERBS_WEAK = new Set([
  'assisted','helped','worked','participated','handled','responsible','duties','various','tasks','contributed','engaged','involved','tried','attempted','looked','wrote','collected','ran',
])

// -------- Buzzwords / overused clichés --------
export const BUZZWORDS = new Set([
  'synergy','synergies','rockstar','ninja','guru','wizard','go-getter','team player','hard worker','detail-oriented','results-driven','out-of-the-box','best-of-breed','value-add','game changer','game-changer','world-class','proactive','self-motivated','dynamic','strategic thinker','passionate','motivated','disruptive','bleeding-edge','next-level','circle back','hit the ground running','move the needle','low-hanging fruit','deep dive','think outside the box','bandwidth','pivot','leverage','utilize','utilizing','utilized','utilization',
])

// -------- Weak / vague phrasing --------
export const WEAK_PHRASES = [
  { re: /\bresponsible for\b/gi,        replacement: 'led / owned / drove' },
  { re: /\bworked on\b/gi,               replacement: 'built / shipped / delivered' },
  { re: /\bhelped (with|to)\b/gi,        replacement: 'contributed to / partnered with' },
  { re: /\bassisted (with|in)\b/gi,      replacement: 'supported / drove / led' },
  { re: /\bin charge of\b/gi,            replacement: 'led / owned' },
  { re: /\bduties (include|included)\b/gi, replacement: 'delivered / owned' },
  { re: /\bvarious (tasks|projects)\b/gi, replacement: 'specific project outcomes with metrics' },
  { re: /\bhandled\b/gi,                 replacement: 'managed / owned / delivered' },
  { re: /\bteam player\b/gi,             replacement: 'a specific cross-functional outcome' },
  { re: /\bhard.?working\b/gi,           replacement: 'a specific achievement with impact' },
  { re: /\bcertified in\b/gi,            replacement: 'certified as — add credential name and year' },
]

// -------- Stopwords --------
export const STOPWORDS = new Set('a about above across after again against all almost also although always am an and any are as at be because been before being below between both but by can cannot could did do does doing done down during each either else etc even ever every for from further had has have having he her here hers herself him himself his how however i if in into is it its itself just may me might more most much must my myself no nor not now of off on once only or other our ours ourselves out over own re s same shall she should shouldn since so some such t than that the their theirs them themselves then there therefore these they this those through to too under until up upon us used using very was we well were what when where which while who whom whose why will with would you your yours yourself yourselves'.split(/\s+/))

// -------- High-value certifications / credentials --------
export const CERTIFICATION_HINTS = [
  'aws certified','azure certified','gcp certified','google cloud certified','cka','ckad','pmp','csm','cissp','cisa','ceh','oscp','comptia','tableau desktop specialist','tableau data analyst','microsoft certified','oracle certified','ccna','ccnp','cka','ckad','scrum master','safe','itil','six sigma','kubernetes administrator',
]

// -------- Seniority levels (Phase 5) --------
// Used to compare a candidate's inferred seniority (from resume title/keyword
// history + years of experience) against the seniority the JD is written for.
// Ordered lowest -> highest; `level` is the numeric rung used for distance
// scoring in analyzeSeniorityAlignment.
export const SENIORITY_LEVELS = [
  { level: 1, label: 'Entry / Intern', keywords: ['intern', 'internship', 'trainee', 'entry level', 'entry-level', 'graduate', 'junior'] },
  { level: 2, label: 'Mid-Level', keywords: ['mid level', 'mid-level', 'associate', 'ii'] },
  { level: 3, label: 'Senior', keywords: ['senior', 'sr.', 'iii'] },
  { level: 4, label: 'Staff / Lead / Principal', keywords: ['staff', 'lead', 'principal', 'iv'] },
  { level: 5, label: 'Manager / Director / Executive', keywords: ['manager', 'director', 'head of', 'vp', 'vice president', 'chief', 'executive', 'cto', 'ceo', 'coo'] },
]

// -------- Industry signal terms (Phase 5) --------
// Broad, role-agnostic industry vocabularies used to classify what industry a
// JD is written for, then check whether the resume speaks that industry's
// language. Deliberately generic — no single company/role type (e.g. no
// "Customer Success"-specific bias) drives the classification; these are
// whole-industry term sets, and a JD/resume pair with no strong match to any
// of them simply falls back to generic keyword overlap (see
// analyzeIndustryRelevance).
export const INDUSTRY_SIGNALS = [
  { industry: 'Software / SaaS', terms: ['saas', 'api', 'microservices', 'cloud-native', 'subscription', 'multi-tenant', 'uptime', 'sdk', 'developer platform'] },
  { industry: 'Fintech / Financial Services', terms: ['fintech', 'payments', 'underwriting', 'compliance', 'aml', 'kyc', 'ledger', 'trading', 'risk management', 'banking', 'lending', 'fraud detection'] },
  { industry: 'Healthcare / Health Tech', terms: ['hipaa', 'ehr', 'emr', 'clinical', 'patient', 'healthcare', 'telehealth', 'fda', 'pharma', 'clinician', 'medical device'] },
  { industry: 'E-commerce / Retail', terms: ['e-commerce', 'ecommerce', 'checkout', 'merchandising', 'inventory', 'fulfillment', 'marketplace', 'conversion rate', 'cart abandonment', 'retail'] },
  { industry: 'Gaming', terms: ['gameplay', 'unity', 'unreal engine', 'matchmaking', 'live ops', 'game design', 'player retention', 'monetization'] },
  { industry: 'Enterprise / B2B SaaS', terms: ['enterprise', 'b2b', 'crm', 'erp', 'sso', 'sla', 'procurement', 'enterprise sales'] },
  { industry: 'Media / Entertainment', terms: ['streaming', 'content strategy', 'media', 'publishing', 'editorial', 'advertising', 'audience growth'] },
  { industry: 'Education / EdTech', terms: ['edtech', 'curriculum', 'lms', 'learners', 'pedagogy', 'k-12', 'higher education', 'online learning'] },
  { industry: 'Logistics / Supply Chain', terms: ['logistics', 'supply chain', 'warehouse', 'shipping', 'freight', 'last mile', 'route optimization', 'fleet'] },
  { industry: 'Cybersecurity', terms: ['cybersecurity', 'threat detection', 'soc', 'siem', 'penetration testing', 'vulnerability', 'zero trust', 'incident response'] },
]

// -------- Section headers --------
export const SECTION_PATTERNS = [
  { key: 'summary',        re: /^(?:professional\s+)?(summary|profile|about|objective|career\s+objective)\b/im },
  { key: 'experience',     re: /^(work\s+)?(experience|employment(?:\s+history)?|professional\s+experience|career\s+history|work\s+history)\b/im },
  { key: 'education',      re: /^(education|academic(?:s|\s+background)?|qualifications)\b/im },
  { key: 'skills',         re: /^(skills|technical\s+skills|core\s+competencies|competencies|technical\s+proficiencies)\b/im },
  { key: 'projects',       re: /^(projects|selected\s+projects|key\s+projects|personal\s+projects|side\s+projects)\b/im },
  { key: 'certifications', re: /^(certifications?|licenses?|credentials?)\b/im },
  { key: 'achievements',   re: /^(achievements?|awards?|honors?|accomplishments?)\b/im },
  { key: 'publications',   re: /^(publications?|papers?)\b/im },
  { key: 'languages',      re: /^(languages)\b/im },
  { key: 'volunteering',   re: /^(volunteer(?:ing)?|community(?:\s+service)?)\b/im },
  { key: 'interests',      re: /^(interests|hobbies)\b/im },
]
