// SEO Taxonomy — the single source of truth for the programmatic SEO library.
// The public SEO pages (resume-examples, interview-questions, salary, career-roadmap, company)
// are all generated from these seeds. The sitemap enumerates every combination.
//
// GROWTH: appending a role/company here immediately creates its SEO pages.
// The generator lazy-generates content on first crawl and caches forever in Mongo.

export const CATEGORIES = ['resume-examples', 'interview-questions', 'career-roadmap', 'salary', 'company']

export const CATEGORY_META = {
  'resume-examples':    { label: 'Resume Examples',    entity: 'role',    intro: 'ATS-optimized resume example and templates' },
  'interview-questions': { label: 'Interview Questions', entity: 'role',  intro: 'Real interview questions and expert-level answers' },
  'career-roadmap':     { label: 'Career Roadmap',     entity: 'role',    intro: 'Step-by-step career roadmap and progression path' },
  'salary':             { label: 'Salary Guide',       entity: 'role',    intro: 'Latest salary insights, ranges and negotiation tips' },
  'company':            { label: 'Company Guide',      entity: 'company', intro: 'Hiring trends, interview process, resume tips and open roles' },
}

// 120 highest-demand roles across India / UAE / US / UK / CA / AU / EU
export const ROLES = [
  // Product & Program
  'Product Manager', 'Senior Product Manager', 'Group Product Manager', 'Associate Product Manager',
  'Technical Product Manager', 'Growth Product Manager', 'AI Product Manager',
  'Program Manager', 'Project Manager', 'Technical Program Manager', 'Scrum Master', 'Delivery Manager',
  // Engineering
  'Software Engineer', 'Senior Software Engineer', 'Staff Software Engineer', 'Principal Engineer',
  'Frontend Engineer', 'Backend Engineer', 'Full Stack Engineer', 'Mobile Engineer', 'iOS Engineer', 'Android Engineer',
  'DevOps Engineer', 'Site Reliability Engineer', 'Cloud Engineer', 'Platform Engineer',
  'Security Engineer', 'Data Engineer', 'Machine Learning Engineer', 'AI Engineer', 'MLOps Engineer',
  'Embedded Engineer', 'QA Engineer', 'SDET', 'Automation Engineer',
  // Data & AI
  'Data Analyst', 'Business Analyst', 'Data Scientist', 'Senior Data Scientist', 'Analytics Engineer',
  'Product Analyst', 'Marketing Analyst', 'Financial Analyst', 'Research Scientist', 'Applied Scientist',
  // Customer & Success
  'Customer Success Manager', 'Senior Customer Success Manager', 'Customer Success Executive',
  'Customer Support Manager', 'Technical Account Manager', 'Renewal Manager', 'Onboarding Manager',
  // Sales & Marketing
  'Account Executive', 'Account Manager', 'Sales Development Representative', 'Business Development Manager',
  'Enterprise Sales Manager', 'Solutions Consultant', 'Pre-Sales Engineer',
  'Marketing Manager', 'Product Marketing Manager', 'Content Marketing Manager', 'Growth Marketing Manager',
  'Performance Marketing Manager', 'SEO Manager', 'Brand Manager', 'Digital Marketing Manager',
  // Design
  'UI Designer', 'UX Designer', 'UX Researcher', 'Product Designer', 'Design Lead', 'Graphic Designer',
  'Motion Designer', 'Design Systems Engineer',
  // People & Ops
  'HR Manager', 'HR Business Partner', 'Talent Acquisition Specialist', 'Technical Recruiter', 'People Operations Manager',
  'Operations Manager', 'Business Operations Manager', 'Chief of Staff', 'Strategy Manager',
  // Finance & Legal
  'Finance Manager', 'FP&A Analyst', 'Accountant', 'Controller', 'Investment Banker', 'Corporate Lawyer',
  // Consulting
  'Management Consultant', 'Strategy Consultant', 'Technology Consultant', 'SAP Consultant', 'Salesforce Consultant',
  // Executive
  'Chief Executive Officer', 'Chief Technology Officer', 'Chief Product Officer', 'Chief Marketing Officer',
  'Chief Revenue Officer', 'Chief Financial Officer', 'VP Engineering', 'VP Product', 'Head of Sales',
  // Emerging
  'Prompt Engineer', 'AI Trainer', 'LLM Engineer', 'Solutions Architect', 'Enterprise Architect',
  'Blockchain Engineer', 'Web3 Developer',
]

export const COMPANIES = [
  // Big Tech — Global
  { slug: 'google',      name: 'Google',      hq: 'Mountain View, USA',       industry: 'Technology',      logo: 'https://logo.clearbit.com/google.com' },
  { slug: 'microsoft',   name: 'Microsoft',   hq: 'Redmond, USA',             industry: 'Technology',      logo: 'https://logo.clearbit.com/microsoft.com' },
  { slug: 'amazon',      name: 'Amazon',      hq: 'Seattle, USA',             industry: 'E-commerce & Cloud', logo: 'https://logo.clearbit.com/amazon.com' },
  { slug: 'apple',       name: 'Apple',       hq: 'Cupertino, USA',           industry: 'Consumer Tech',   logo: 'https://logo.clearbit.com/apple.com' },
  { slug: 'meta',        name: 'Meta',        hq: 'Menlo Park, USA',          industry: 'Social Media',    logo: 'https://logo.clearbit.com/meta.com' },
  { slug: 'netflix',     name: 'Netflix',     hq: 'Los Gatos, USA',           industry: 'Streaming',       logo: 'https://logo.clearbit.com/netflix.com' },
  { slug: 'salesforce',  name: 'Salesforce',  hq: 'San Francisco, USA',       industry: 'CRM SaaS',        logo: 'https://logo.clearbit.com/salesforce.com' },
  { slug: 'adobe',       name: 'Adobe',       hq: 'San Jose, USA',            industry: 'Creative Software', logo: 'https://logo.clearbit.com/adobe.com' },
  { slug: 'oracle',      name: 'Oracle',      hq: 'Austin, USA',              industry: 'Enterprise Software', logo: 'https://logo.clearbit.com/oracle.com' },
  { slug: 'ibm',         name: 'IBM',         hq: 'Armonk, USA',              industry: 'Enterprise IT',   logo: 'https://logo.clearbit.com/ibm.com' },
  { slug: 'openai',      name: 'OpenAI',      hq: 'San Francisco, USA',       industry: 'AI Research',     logo: 'https://logo.clearbit.com/openai.com' },
  { slug: 'anthropic',   name: 'Anthropic',   hq: 'San Francisco, USA',       industry: 'AI Research',     logo: 'https://logo.clearbit.com/anthropic.com' },
  { slug: 'nvidia',      name: 'NVIDIA',      hq: 'Santa Clara, USA',         industry: 'AI Hardware',     logo: 'https://logo.clearbit.com/nvidia.com' },
  { slug: 'tesla',       name: 'Tesla',       hq: 'Austin, USA',              industry: 'EV & Energy',     logo: 'https://logo.clearbit.com/tesla.com' },
  { slug: 'spacex',      name: 'SpaceX',      hq: 'Hawthorne, USA',           industry: 'Aerospace',       logo: 'https://logo.clearbit.com/spacex.com' },
  { slug: 'uber',        name: 'Uber',        hq: 'San Francisco, USA',       industry: 'Mobility',        logo: 'https://logo.clearbit.com/uber.com' },
  { slug: 'airbnb',      name: 'Airbnb',      hq: 'San Francisco, USA',       industry: 'Travel',          logo: 'https://logo.clearbit.com/airbnb.com' },
  { slug: 'stripe',      name: 'Stripe',      hq: 'San Francisco, USA',       industry: 'Fintech',         logo: 'https://logo.clearbit.com/stripe.com' },
  { slug: 'shopify',     name: 'Shopify',     hq: 'Ottawa, Canada',           industry: 'E-commerce',      logo: 'https://logo.clearbit.com/shopify.com' },
  { slug: 'atlassian',   name: 'Atlassian',   hq: 'Sydney, Australia',        industry: 'Dev Tools',       logo: 'https://logo.clearbit.com/atlassian.com' },
  { slug: 'linkedin',    name: 'LinkedIn',    hq: 'Sunnyvale, USA',           industry: 'Professional Network', logo: 'https://logo.clearbit.com/linkedin.com' },
  { slug: 'zoom',        name: 'Zoom',        hq: 'San Jose, USA',            industry: 'Communications',  logo: 'https://logo.clearbit.com/zoom.us' },
  { slug: 'slack',       name: 'Slack',       hq: 'San Francisco, USA',       industry: 'Communications',  logo: 'https://logo.clearbit.com/slack.com' },
  { slug: 'notion',      name: 'Notion',      hq: 'San Francisco, USA',       industry: 'Productivity',    logo: 'https://logo.clearbit.com/notion.so' },
  { slug: 'figma',       name: 'Figma',       hq: 'San Francisco, USA',       industry: 'Design Tools',    logo: 'https://logo.clearbit.com/figma.com' },
  { slug: 'canva',       name: 'Canva',       hq: 'Sydney, Australia',        industry: 'Design',          logo: 'https://logo.clearbit.com/canva.com' },
  { slug: 'databricks',  name: 'Databricks',  hq: 'San Francisco, USA',       industry: 'Data Platform',   logo: 'https://logo.clearbit.com/databricks.com' },
  { slug: 'snowflake',   name: 'Snowflake',   hq: 'Bozeman, USA',             industry: 'Cloud Data',      logo: 'https://logo.clearbit.com/snowflake.com' },
  { slug: 'palantir',    name: 'Palantir',    hq: 'Denver, USA',              industry: 'Data Analytics',  logo: 'https://logo.clearbit.com/palantir.com' },
  { slug: 'servicenow',  name: 'ServiceNow',  hq: 'Santa Clara, USA',         industry: 'Enterprise SaaS', logo: 'https://logo.clearbit.com/servicenow.com' },
  { slug: 'sap',         name: 'SAP',         hq: 'Walldorf, Germany',        industry: 'Enterprise Software', logo: 'https://logo.clearbit.com/sap.com' },
  { slug: 'workday',     name: 'Workday',     hq: 'Pleasanton, USA',          industry: 'HR & Finance SaaS', logo: 'https://logo.clearbit.com/workday.com' },
  { slug: 'intuit',      name: 'Intuit',      hq: 'Mountain View, USA',       industry: 'Finance SaaS',    logo: 'https://logo.clearbit.com/intuit.com' },
  { slug: 'paypal',      name: 'PayPal',      hq: 'San Jose, USA',            industry: 'Fintech',         logo: 'https://logo.clearbit.com/paypal.com' },
  { slug: 'block',       name: 'Block',       hq: 'Oakland, USA',             industry: 'Fintech',         logo: 'https://logo.clearbit.com/block.xyz' },
  { slug: 'coinbase',    name: 'Coinbase',    hq: 'San Francisco, USA',       industry: 'Crypto Exchange', logo: 'https://logo.clearbit.com/coinbase.com' },

  // India / IT Services
  { slug: 'tcs',         name: 'TCS',         hq: 'Mumbai, India',            industry: 'IT Services',     logo: 'https://logo.clearbit.com/tcs.com' },
  { slug: 'infosys',     name: 'Infosys',     hq: 'Bengaluru, India',         industry: 'IT Services',     logo: 'https://logo.clearbit.com/infosys.com' },
  { slug: 'wipro',       name: 'Wipro',       hq: 'Bengaluru, India',         industry: 'IT Services',     logo: 'https://logo.clearbit.com/wipro.com' },
  { slug: 'hcl-tech',    name: 'HCL Tech',    hq: 'Noida, India',             industry: 'IT Services',     logo: 'https://logo.clearbit.com/hcltech.com' },
  { slug: 'tech-mahindra', name: 'Tech Mahindra', hq: 'Pune, India',          industry: 'IT Services',     logo: 'https://logo.clearbit.com/techmahindra.com' },
  { slug: 'cognizant',   name: 'Cognizant',   hq: 'Teaneck, USA',             industry: 'IT Services',     logo: 'https://logo.clearbit.com/cognizant.com' },
  { slug: 'capgemini',   name: 'Capgemini',   hq: 'Paris, France',            industry: 'Consulting & IT', logo: 'https://logo.clearbit.com/capgemini.com' },
  { slug: 'mindtree',    name: 'Mindtree',    hq: 'Bengaluru, India',         industry: 'IT Services',     logo: 'https://logo.clearbit.com/mindtree.com' },
  { slug: 'lti-mindtree',name: 'LTIMindtree', hq: 'Mumbai, India',            industry: 'IT Services',     logo: 'https://logo.clearbit.com/ltimindtree.com' },
  { slug: 'persistent',  name: 'Persistent Systems', hq: 'Pune, India',       industry: 'IT Services',     logo: 'https://logo.clearbit.com/persistent.com' },
  { slug: 'mphasis',     name: 'Mphasis',     hq: 'Bengaluru, India',         industry: 'IT Services',     logo: 'https://logo.clearbit.com/mphasis.com' },

  // India / Product & Unicorns
  { slug: 'flipkart',    name: 'Flipkart',    hq: 'Bengaluru, India',         industry: 'E-commerce',      logo: 'https://logo.clearbit.com/flipkart.com' },
  { slug: 'zomato',      name: 'Zomato',      hq: 'Gurugram, India',          industry: 'Food Tech',       logo: 'https://logo.clearbit.com/zomato.com' },
  { slug: 'swiggy',      name: 'Swiggy',      hq: 'Bengaluru, India',         industry: 'Food Tech',       logo: 'https://logo.clearbit.com/swiggy.com' },
  { slug: 'paytm',       name: 'Paytm',       hq: 'Noida, India',             industry: 'Fintech',         logo: 'https://logo.clearbit.com/paytm.com' },
  { slug: 'phonepe',     name: 'PhonePe',     hq: 'Bengaluru, India',         industry: 'Fintech',         logo: 'https://logo.clearbit.com/phonepe.com' },
  { slug: 'razorpay',    name: 'Razorpay',    hq: 'Bengaluru, India',         industry: 'Fintech',         logo: 'https://logo.clearbit.com/razorpay.com' },
  { slug: 'freshworks',  name: 'Freshworks',  hq: 'Chennai, India',           industry: 'SaaS',            logo: 'https://logo.clearbit.com/freshworks.com' },
  { slug: 'zoho',        name: 'Zoho',        hq: 'Chennai, India',           industry: 'SaaS',            logo: 'https://logo.clearbit.com/zoho.com' },
  { slug: 'inmobi',      name: 'InMobi',      hq: 'Bengaluru, India',         industry: 'AdTech',          logo: 'https://logo.clearbit.com/inmobi.com' },
  { slug: 'byju', name: 'BYJU\u2019S',      hq: 'Bengaluru, India',         industry: 'EdTech',          logo: 'https://logo.clearbit.com/byjus.com' },
  { slug: 'unacademy',   name: 'Unacademy',   hq: 'Bengaluru, India',         industry: 'EdTech',          logo: 'https://logo.clearbit.com/unacademy.com' },
  { slug: 'nykaa',       name: 'Nykaa',       hq: 'Mumbai, India',            industry: 'Beauty E-comm',   logo: 'https://logo.clearbit.com/nykaa.com' },
  { slug: 'meesho',      name: 'Meesho',      hq: 'Bengaluru, India',         industry: 'E-commerce',      logo: 'https://logo.clearbit.com/meesho.com' },
  { slug: 'ola',         name: 'Ola',         hq: 'Bengaluru, India',         industry: 'Mobility',        logo: 'https://logo.clearbit.com/olacabs.com' },
  { slug: 'urban-company', name: 'Urban Company', hq: 'Gurugram, India',      industry: 'Services',        logo: 'https://logo.clearbit.com/urbancompany.com' },
  { slug: 'cred',        name: 'CRED',        hq: 'Bengaluru, India',         industry: 'Fintech',         logo: 'https://logo.clearbit.com/cred.club' },
  { slug: 'groww',       name: 'Groww',       hq: 'Bengaluru, India',         industry: 'WealthTech',      logo: 'https://logo.clearbit.com/groww.in' },
  { slug: 'zerodha',     name: 'Zerodha',     hq: 'Bengaluru, India',         industry: 'Brokerage',       logo: 'https://logo.clearbit.com/zerodha.com' },
  { slug: 'delhivery',   name: 'Delhivery',   hq: 'Gurugram, India',          industry: 'Logistics',       logo: 'https://logo.clearbit.com/delhivery.com' },
  { slug: 'razer',       name: 'Razer',       hq: 'Singapore',                industry: 'Consumer Tech',   logo: 'https://logo.clearbit.com/razer.com' },

  // Consulting & Professional Services
  { slug: 'accenture',   name: 'Accenture',   hq: 'Dublin, Ireland',          industry: 'Consulting',      logo: 'https://logo.clearbit.com/accenture.com' },
  { slug: 'deloitte',    name: 'Deloitte',    hq: 'London, UK',               industry: 'Consulting',      logo: 'https://logo.clearbit.com/deloitte.com' },
  { slug: 'ey',          name: 'EY',          hq: 'London, UK',               industry: 'Consulting',      logo: 'https://logo.clearbit.com/ey.com' },
  { slug: 'pwc',         name: 'PwC',         hq: 'London, UK',               industry: 'Consulting',      logo: 'https://logo.clearbit.com/pwc.com' },
  { slug: 'kpmg',        name: 'KPMG',        hq: 'Amsterdam, Netherlands',   industry: 'Consulting',      logo: 'https://logo.clearbit.com/kpmg.com' },
  { slug: 'mckinsey',    name: 'McKinsey & Company', hq: 'New York, USA',     industry: 'Strategy Consulting', logo: 'https://logo.clearbit.com/mckinsey.com' },
  { slug: 'bcg',         name: 'Boston Consulting Group', hq: 'Boston, USA',  industry: 'Strategy Consulting', logo: 'https://logo.clearbit.com/bcg.com' },
  { slug: 'bain',        name: 'Bain & Company', hq: 'Boston, USA',           industry: 'Strategy Consulting', logo: 'https://logo.clearbit.com/bain.com' },

  // Financial Services
  { slug: 'goldman-sachs', name: 'Goldman Sachs', hq: 'New York, USA',        industry: 'Investment Banking', logo: 'https://logo.clearbit.com/goldmansachs.com' },
  { slug: 'jp-morgan',   name: 'J.P. Morgan', hq: 'New York, USA',            industry: 'Financial Services', logo: 'https://logo.clearbit.com/jpmorgan.com' },
  { slug: 'morgan-stanley', name: 'Morgan Stanley', hq: 'New York, USA',      industry: 'Investment Banking', logo: 'https://logo.clearbit.com/morganstanley.com' },
  { slug: 'citi',        name: 'Citi',        hq: 'New York, USA',            industry: 'Banking',          logo: 'https://logo.clearbit.com/citi.com' },
  { slug: 'hsbc',        name: 'HSBC',        hq: 'London, UK',               industry: 'Banking',          logo: 'https://logo.clearbit.com/hsbc.com' },
  { slug: 'barclays',    name: 'Barclays',    hq: 'London, UK',               industry: 'Banking',          logo: 'https://logo.clearbit.com/barclays.com' },
  { slug: 'standard-chartered', name: 'Standard Chartered', hq: 'London, UK', industry: 'Banking',          logo: 'https://logo.clearbit.com/sc.com' },

  // UAE & Middle East
  { slug: 'emirates-nbd', name: 'Emirates NBD', hq: 'Dubai, UAE',             industry: 'Banking',          logo: 'https://logo.clearbit.com/emiratesnbd.com' },
  { slug: 'adnoc',       name: 'ADNOC',       hq: 'Abu Dhabi, UAE',           industry: 'Energy',           logo: 'https://logo.clearbit.com/adnoc.ae' },
  { slug: 'careem',      name: 'Careem',      hq: 'Dubai, UAE',               industry: 'Mobility',         logo: 'https://logo.clearbit.com/careem.com' },
  { slug: 'noon',        name: 'Noon',        hq: 'Dubai, UAE',               industry: 'E-commerce',       logo: 'https://logo.clearbit.com/noon.com' },
  { slug: 'talabat',     name: 'Talabat',     hq: 'Kuwait City, Kuwait',      industry: 'Food Tech',        logo: 'https://logo.clearbit.com/talabat.com' },

  // UK & Europe
  { slug: 'revolut',     name: 'Revolut',     hq: 'London, UK',               industry: 'Fintech',          logo: 'https://logo.clearbit.com/revolut.com' },
  { slug: 'monzo',       name: 'Monzo',       hq: 'London, UK',               industry: 'Fintech',          logo: 'https://logo.clearbit.com/monzo.com' },
  { slug: 'wise',        name: 'Wise',        hq: 'London, UK',               industry: 'Fintech',          logo: 'https://logo.clearbit.com/wise.com' },
  { slug: 'spotify',     name: 'Spotify',     hq: 'Stockholm, Sweden',        industry: 'Music Streaming',  logo: 'https://logo.clearbit.com/spotify.com' },
  { slug: 'klarna',      name: 'Klarna',      hq: 'Stockholm, Sweden',        industry: 'Fintech',          logo: 'https://logo.clearbit.com/klarna.com' },
  { slug: 'booking-com', name: 'Booking.com', hq: 'Amsterdam, Netherlands',   industry: 'Travel',           logo: 'https://logo.clearbit.com/booking.com' },
  { slug: 'delivery-hero', name: 'Delivery Hero', hq: 'Berlin, Germany',      industry: 'Food Tech',        logo: 'https://logo.clearbit.com/deliveryhero.com' },

  // Australia / Canada
  { slug: 'commonwealth-bank', name: 'Commonwealth Bank', hq: 'Sydney, Australia', industry: 'Banking',    logo: 'https://logo.clearbit.com/commbank.com.au' },
  { slug: 'westpac',     name: 'Westpac',     hq: 'Sydney, Australia',        industry: 'Banking',          logo: 'https://logo.clearbit.com/westpac.com.au' },
  { slug: 'rbc',         name: 'RBC',         hq: 'Toronto, Canada',          industry: 'Banking',          logo: 'https://logo.clearbit.com/rbc.com' },
  { slug: 'td-bank',     name: 'TD Bank',     hq: 'Toronto, Canada',          industry: 'Banking',          logo: 'https://logo.clearbit.com/td.com' },
]

// Countries used for /salary/<role>-<country> pages
export const COUNTRIES = [
  { code: 'in', label: 'India',   currency: 'INR', symbol: '₹' },
  { code: 'us', label: 'USA',     currency: 'USD', symbol: '$' },
  { code: 'uk', label: 'UK',      currency: 'GBP', symbol: '£' },
  { code: 'ae', label: 'UAE',     currency: 'AED', symbol: 'AED' },
  { code: 'ca', label: 'Canada',  currency: 'CAD', symbol: 'C$' },
  { code: 'au', label: 'Australia', currency: 'AUD', symbol: 'A$' },
  { code: 'de', label: 'Germany', currency: 'EUR', symbol: '€' },
  { code: 'sg', label: 'Singapore', currency: 'SGD', symbol: 'S$' },
]

// Slug utilities — identical rules across categories.
export function slugify(str = '') {
  return String(str).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, ' and ').replace(/[^\w\s-]/g, '').trim().replace(/[\s_-]+/g, '-').replace(/^-+|-+$/g, '')
}

export function unslugify(slug = '') {
  return String(slug).split('-').filter(Boolean).map(w => w[0].toUpperCase() + w.slice(1)).join(' ')
}

// Enumerate every SEO page URL — used by sitemap.xml.
export function enumerateSeoUrls(baseUrl = '') {
  const urls = []
  const push = (loc, priority = 0.7, changefreq = 'weekly') => urls.push({ loc: `${baseUrl}${loc}`, priority, changefreq })

  // Static public pages
  for (const p of ['/', '/pricing', '/beta', '/product-roadmap', '/changelog', '/contact', '/help', '/privacy', '/terms', '/refund',
    '/about', '/why', '/mission', '/vision', '/how-it-works', '/product-story',
    '/brand', '/press', '/media-kit', '/case-studies', '/newsletter',
    '/community', '/partners', '/ambassadors',
    '/founder-story', '/testimonials', '/updates', '/status', '/faq', '/support',
    '/demo', '/waitlist', '/careers', '/company',
    '/trust', '/trust/ai-transparency', '/trust/how-ai-works', '/trust/responsible-ai', '/trust/security', '/trust/data-retention',
    '/blog', '/guides', '/knowledge', '/ai-resources', '/tools', '/for', '/blueprints', '/vs', '/academy',
    '/search', '/refer', '/accessibility',
    '/design-system'])
    push(p, p === '/' ? 1.0 : 0.6)

  // Blog, tools, use-cases, blueprints, comparisons \u2014 loaded lazily via require to avoid circular imports
  try {
    const { ARTICLES } = require('../../content/articles.js')
    for (const a of ARTICLES) push(`/blog/${a.slug}`, 0.7)
  } catch (_) {}
  try {
    const { TOOLS } = require('../../content/tools.js')
    for (const t of TOOLS) push(`/tools/${t.slug}`, 0.75)
  } catch (_) {}
  try {
    const { AUDIENCES } = require('../../content/audiences.js')
    for (const a of AUDIENCES) push(`/for/${a.slug}`, 0.65)
  } catch (_) {}
  try {
    const { BLUEPRINTS } = require('../../content/blueprints.js')
    for (const b of BLUEPRINTS) push(`/blueprints/${b.slug}`, 0.7)
  } catch (_) {}
  try {
    const { COMPARISONS } = require('../../content/comparisons.js')
    for (const c of COMPARISONS) push(`/vs/${c.slug}`, 0.7)
  } catch (_) {}

  // Category landing pages
  for (const c of CATEGORIES) push(`/${c}`, 0.8)

  // Role-driven categories
  for (const role of ROLES) {
    const s = slugify(role)
    push(`/resume-examples/${s}`)
    push(`/interview-questions/${s}`)
    push(`/career-roadmap/${s}`)
    // Salary: role-country combinations
    for (const c of COUNTRIES) push(`/salary/${s}-${c.code}`)
  }

  // Companies
  for (const co of COMPANIES) push(`/company/${co.slug}`, 0.85)

  return urls
}

// Cross-category related-page finder for internal linking.
export function getRelatedPages({ category, slug, role, country }) {
  const s = slug || (role ? slugify(role) : '')
  if (!s && !role) return []
  const links = []
  const push = (label, href) => links.push({ label, href })

  if (category === 'resume-examples') {
    push('Interview questions',  `/interview-questions/${s}`)
    push('Career roadmap',       `/career-roadmap/${s}`)
    push('Salary in India',      `/salary/${s}-in`)
    push('Salary in USA',        `/salary/${s}-us`)
    push('Live jobs',            `/jobs`)
    push('ATS Score checker',    `/ats`)
  } else if (category === 'interview-questions') {
    push('Resume example',       `/resume-examples/${s}`)
    push('Career roadmap',       `/career-roadmap/${s}`)
    push('Salary guide',         `/salary/${s}-in`)
    push('Practice interview',   `/interview`)
    push('AI Career Coach',      `/dashboard`)
  } else if (category === 'career-roadmap') {
    push('Resume example',       `/resume-examples/${s}`)
    push('Interview questions',  `/interview-questions/${s}`)
    push('Salary guide',         `/salary/${s}-in`)
    push('Open jobs',            `/jobs`)
  } else if (category === 'salary') {
    push('Resume example',       `/resume-examples/${s}`)
    push('Interview questions',  `/interview-questions/${s}`)
    push('Career roadmap',       `/career-roadmap/${s}`)
    push('Companies hiring',     `/companies`)
  } else if (category === 'company') {
    push('Live jobs',            `/jobs`)
    push('Interview questions',  `/interview-questions/software-engineer`)
    push('Salary guide',         `/salary/software-engineer-in`)
    push('AI Career Coach',      `/dashboard`)
  }
  return links
}

// Extract { category, slug } from a sitemap loc for the 5 known
// programmatic categories (each is a flat /{category}/{slug} route — see
// enumerateSeoUrls above). Returns null for anything else (static pages,
// content-array pages) — those simply carry no real lastmod record and the
// caller must omit <lastmod> rather than invent one for them.
const CATEGORY_PATH_RE = new RegExp(`/(${CATEGORIES.join('|')})/([a-z0-9-]+)$`)
export function categoryAndSlugForUrl(loc) {
  const m = CATEGORY_PATH_RE.exec(String(loc || ''))
  return m ? { category: m[1], slug: m[2] } : null
}

export function findCompany(slug) { return COMPANIES.find(c => c.slug === slug) || null }
export function findCountry(code) { return COUNTRIES.find(c => c.code === code) || null }
export function isKnownRole(slug) { return ROLES.some(r => slugify(r) === slug) }

// Split salary slug "customer-success-manager-in" -> { roleSlug: 'customer-success-manager', country: 'in' }
export function splitSalarySlug(fullSlug) {
  const parts = String(fullSlug || '').split('-')
  const country = parts.pop()
  if (!COUNTRIES.some(c => c.code === country)) return null
  return { roleSlug: parts.join('-'), country }
}
