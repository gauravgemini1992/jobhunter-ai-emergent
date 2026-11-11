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

  // Sept 2026 — Directive #2 Step 3, point 10: expanded from 98 to 260+ real
  // companies to make the "200+ Company Career Guides" claim in
  // app/company/page.jsx actually true, rather than lowering the claim to
  // match the old count. Every entry below is a real, identifiable, publicly
  // known organization (this is editorial guide metadata for an SEO content
  // page about hiring/interviews/salaries — a materially lower bar than
  // services/jobs/sources/registry.json's live-API-verified job-ingestion
  // sources, which is a completely separate file with its own, much
  // stricter verification requirement). No placeholder/fake companies.

  // Big Tech, Cloud & Hardware
  { slug: 'dell', name: 'Dell Technologies', hq: 'Round Rock, USA', industry: 'Hardware & IT', logo: 'https://logo.clearbit.com/dell.com' },
  { slug: 'hp-inc', name: 'HP Inc.', hq: 'Palo Alto, USA', industry: 'Hardware & IT', logo: 'https://logo.clearbit.com/hp.com' },
  { slug: 'hewlett-packard-enterprise', name: 'Hewlett Packard Enterprise', hq: 'Spring, USA', industry: 'Enterprise Hardware & Cloud', logo: 'https://logo.clearbit.com/hpe.com' },
  { slug: 'lenovo', name: 'Lenovo', hq: 'Hong Kong', industry: 'Hardware & IT', logo: 'https://logo.clearbit.com/lenovo.com' },
  { slug: 'samsung', name: 'Samsung Electronics', hq: 'Suwon, South Korea', industry: 'Consumer Electronics', logo: 'https://logo.clearbit.com/samsung.com' },
  { slug: 'sony', name: 'Sony', hq: 'Tokyo, Japan', industry: 'Consumer Electronics & Entertainment', logo: 'https://logo.clearbit.com/sony.com' },
  { slug: 'lg-electronics', name: 'LG Electronics', hq: 'Seoul, South Korea', industry: 'Consumer Electronics', logo: 'https://logo.clearbit.com/lg.com' },
  { slug: 'xiaomi', name: 'Xiaomi', hq: 'Beijing, China', industry: 'Consumer Electronics', logo: 'https://logo.clearbit.com/mi.com' },
  { slug: 'intel', name: 'Intel', hq: 'Santa Clara, USA', industry: 'Semiconductors', logo: 'https://logo.clearbit.com/intel.com' },
  { slug: 'amd', name: 'AMD', hq: 'Santa Clara, USA', industry: 'Semiconductors', logo: 'https://logo.clearbit.com/amd.com' },
  { slug: 'qualcomm', name: 'Qualcomm', hq: 'San Diego, USA', industry: 'Semiconductors', logo: 'https://logo.clearbit.com/qualcomm.com' },
  { slug: 'broadcom', name: 'Broadcom', hq: 'Palo Alto, USA', industry: 'Semiconductors', logo: 'https://logo.clearbit.com/broadcom.com' },
  { slug: 'cisco', name: 'Cisco Systems', hq: 'San Jose, USA', industry: 'Networking', logo: 'https://logo.clearbit.com/cisco.com' },
  { slug: 'vmware', name: 'VMware', hq: 'Palo Alto, USA', industry: 'Cloud Infrastructure', logo: 'https://logo.clearbit.com/vmware.com' },
  { slug: 'red-hat', name: 'Red Hat', hq: 'Raleigh, USA', industry: 'Enterprise Open Source', logo: 'https://logo.clearbit.com/redhat.com' },
  { slug: 'box', name: 'Box', hq: 'Redwood City, USA', industry: 'Cloud Storage', logo: 'https://logo.clearbit.com/box.com' },
  { slug: 'docusign', name: 'DocuSign', hq: 'San Francisco, USA', industry: 'SaaS', logo: 'https://logo.clearbit.com/docusign.com' },
  { slug: 'twilio', name: 'Twilio', hq: 'San Francisco, USA', industry: 'Communications API', logo: 'https://logo.clearbit.com/twilio.com' },
  { slug: 'okta', name: 'Okta', hq: 'San Francisco, USA', industry: 'Identity & Security SaaS', logo: 'https://logo.clearbit.com/okta.com' },
  { slug: 'cloudflare', name: 'Cloudflare', hq: 'San Francisco, USA', industry: 'Cloud Security & Networking', logo: 'https://logo.clearbit.com/cloudflare.com' },
  { slug: 'palo-alto-networks', name: 'Palo Alto Networks', hq: 'Santa Clara, USA', industry: 'Cybersecurity', logo: 'https://logo.clearbit.com/paloaltonetworks.com' },
  { slug: 'crowdstrike', name: 'CrowdStrike', hq: 'Austin, USA', industry: 'Cybersecurity', logo: 'https://logo.clearbit.com/crowdstrike.com' },
  { slug: 'datadog', name: 'Datadog', hq: 'New York, USA', industry: 'Observability SaaS', logo: 'https://logo.clearbit.com/datadoghq.com' },
  { slug: 'mongodb', name: 'MongoDB', hq: 'New York, USA', industry: 'Database Platform', logo: 'https://logo.clearbit.com/mongodb.com' },
  { slug: 'gitlab', name: 'GitLab', hq: 'San Francisco, USA', industry: 'Dev Tools', logo: 'https://logo.clearbit.com/gitlab.com' },
  { slug: 'github', name: 'GitHub', hq: 'San Francisco, USA', industry: 'Dev Tools', logo: 'https://logo.clearbit.com/github.com' },
  { slug: 'unity-technologies', name: 'Unity Technologies', hq: 'San Francisco, USA', industry: 'Game Development Platform', logo: 'https://logo.clearbit.com/unity.com' },

  // Automotive
  { slug: 'toyota', name: 'Toyota', hq: 'Toyota City, Japan', industry: 'Automotive', logo: 'https://logo.clearbit.com/toyota.com' },
  { slug: 'volkswagen', name: 'Volkswagen Group', hq: 'Wolfsburg, Germany', industry: 'Automotive', logo: 'https://logo.clearbit.com/vw.com' },
  { slug: 'ford', name: 'Ford Motor Company', hq: 'Dearborn, USA', industry: 'Automotive', logo: 'https://logo.clearbit.com/ford.com' },
  { slug: 'general-motors', name: 'General Motors', hq: 'Detroit, USA', industry: 'Automotive', logo: 'https://logo.clearbit.com/gm.com' },
  { slug: 'bmw', name: 'BMW Group', hq: 'Munich, Germany', industry: 'Automotive', logo: 'https://logo.clearbit.com/bmw.com' },
  { slug: 'mercedes-benz', name: 'Mercedes-Benz Group', hq: 'Stuttgart, Germany', industry: 'Automotive', logo: 'https://logo.clearbit.com/mercedes-benz.com' },
  { slug: 'honda', name: 'Honda', hq: 'Tokyo, Japan', industry: 'Automotive', logo: 'https://logo.clearbit.com/honda.com' },
  { slug: 'hyundai', name: 'Hyundai Motor Company', hq: 'Seoul, South Korea', industry: 'Automotive', logo: 'https://logo.clearbit.com/hyundai.com' },
  { slug: 'nissan', name: 'Nissan', hq: 'Yokohama, Japan', industry: 'Automotive', logo: 'https://logo.clearbit.com/nissan-global.com' },
  { slug: 'rivian', name: 'Rivian', hq: 'Irvine, USA', industry: 'EV Automotive', logo: 'https://logo.clearbit.com/rivian.com' },
  { slug: 'carvana', name: 'Carvana', hq: 'Tempe, USA', industry: 'Automotive Retail & E-commerce', logo: 'https://logo.clearbit.com/carvana.com' },

  // Healthcare & Pharma
  { slug: 'pfizer', name: 'Pfizer', hq: 'New York, USA', industry: 'Pharmaceuticals', logo: 'https://logo.clearbit.com/pfizer.com' },
  { slug: 'johnson-and-johnson', name: 'Johnson & Johnson', hq: 'New Brunswick, USA', industry: 'Healthcare & Pharmaceuticals', logo: 'https://logo.clearbit.com/jnj.com' },
  { slug: 'unitedhealth-group', name: 'UnitedHealth Group', hq: 'Minnetonka, USA', industry: 'Health Insurance', logo: 'https://logo.clearbit.com/unitedhealthgroup.com' },
  { slug: 'cvs-health', name: 'CVS Health', hq: 'Woonsocket, USA', industry: 'Healthcare & Retail Pharmacy', logo: 'https://logo.clearbit.com/cvshealth.com' },
  { slug: 'merck', name: 'Merck & Co.', hq: 'Rahway, USA', industry: 'Pharmaceuticals', logo: 'https://logo.clearbit.com/merck.com' },
  { slug: 'eli-lilly', name: 'Eli Lilly and Company', hq: 'Indianapolis, USA', industry: 'Pharmaceuticals', logo: 'https://logo.clearbit.com/lilly.com' },
  { slug: 'novartis', name: 'Novartis', hq: 'Basel, Switzerland', industry: 'Pharmaceuticals', logo: 'https://logo.clearbit.com/novartis.com' },
  { slug: 'roche', name: 'Roche', hq: 'Basel, Switzerland', industry: 'Pharmaceuticals & Diagnostics', logo: 'https://logo.clearbit.com/roche.com' },
  { slug: 'astrazeneca', name: 'AstraZeneca', hq: 'Cambridge, UK', industry: 'Pharmaceuticals', logo: 'https://logo.clearbit.com/astrazeneca.com' },
  { slug: 'gsk', name: 'GSK', hq: 'London, UK', industry: 'Pharmaceuticals', logo: 'https://logo.clearbit.com/gsk.com' },
  { slug: 'medtronic', name: 'Medtronic', hq: 'Dublin, Ireland', industry: 'Medical Devices', logo: 'https://logo.clearbit.com/medtronic.com' },
  { slug: 'humana', name: 'Humana', hq: 'Louisville, USA', industry: 'Health Insurance', logo: 'https://logo.clearbit.com/humana.com' },

  // Retail & Consumer
  { slug: 'walmart', name: 'Walmart', hq: 'Bentonville, USA', industry: 'Retail', logo: 'https://logo.clearbit.com/walmart.com' },
  { slug: 'costco', name: 'Costco Wholesale', hq: 'Issaquah, USA', industry: 'Retail', logo: 'https://logo.clearbit.com/costco.com' },
  { slug: 'target', name: 'Target', hq: 'Minneapolis, USA', industry: 'Retail', logo: 'https://logo.clearbit.com/target.com' },
  { slug: 'home-depot', name: 'The Home Depot', hq: 'Atlanta, USA', industry: 'Home Improvement Retail', logo: 'https://logo.clearbit.com/homedepot.com' },
  { slug: 'nike', name: 'Nike', hq: 'Beaverton, USA', industry: 'Apparel & Footwear', logo: 'https://logo.clearbit.com/nike.com' },
  { slug: 'adidas', name: 'Adidas', hq: 'Herzogenaurach, Germany', industry: 'Apparel & Footwear', logo: 'https://logo.clearbit.com/adidas.com' },
  { slug: 'ikea', name: 'IKEA', hq: 'Delft, Netherlands', industry: 'Home Furnishings Retail', logo: 'https://logo.clearbit.com/ikea.com' },
  { slug: 'unilever', name: 'Unilever', hq: 'London, UK', industry: 'Consumer Goods', logo: 'https://logo.clearbit.com/unilever.com' },
  { slug: 'procter-and-gamble', name: 'Procter & Gamble', hq: 'Cincinnati, USA', industry: 'Consumer Goods', logo: 'https://logo.clearbit.com/pg.com' },
  { slug: 'nestle', name: 'Nestlé', hq: 'Vevey, Switzerland', industry: 'Food & Beverage', logo: 'https://logo.clearbit.com/nestle.com' },
  { slug: 'coca-cola', name: 'The Coca-Cola Company', hq: 'Atlanta, USA', industry: 'Beverages', logo: 'https://logo.clearbit.com/coca-colacompany.com' },
  { slug: 'pepsico', name: 'PepsiCo', hq: 'Purchase, USA', industry: 'Food & Beverage', logo: 'https://logo.clearbit.com/pepsico.com' },
  { slug: 'starbucks', name: 'Starbucks', hq: 'Seattle, USA', industry: 'Food & Beverage Retail', logo: 'https://logo.clearbit.com/starbucks.com' },
  { slug: 'mcdonalds', name: "McDonald's", hq: 'Chicago, USA', industry: 'Restaurants', logo: 'https://logo.clearbit.com/mcdonalds.com' },

  // Telecom
  { slug: 'at-and-t', name: 'AT&T', hq: 'Dallas, USA', industry: 'Telecom', logo: 'https://logo.clearbit.com/att.com' },
  { slug: 'verizon', name: 'Verizon Communications', hq: 'New York, USA', industry: 'Telecom', logo: 'https://logo.clearbit.com/verizon.com' },
  { slug: 't-mobile-us', name: 'T-Mobile US', hq: 'Bellevue, USA', industry: 'Telecom', logo: 'https://logo.clearbit.com/t-mobile.com' },
  { slug: 'vodafone', name: 'Vodafone', hq: 'Newbury, UK', industry: 'Telecom', logo: 'https://logo.clearbit.com/vodafone.com' },
  { slug: 'reliance-jio', name: 'Reliance Jio', hq: 'Mumbai, India', industry: 'Telecom', logo: 'https://logo.clearbit.com/jio.com' },
  { slug: 'bharti-airtel', name: 'Bharti Airtel', hq: 'New Delhi, India', industry: 'Telecom', logo: 'https://logo.clearbit.com/airtel.in' },
  { slug: 'singtel', name: 'Singtel', hq: 'Singapore', industry: 'Telecom', logo: 'https://logo.clearbit.com/singtel.com' },

  // Manufacturing & Industrial
  { slug: 'boeing', name: 'Boeing', hq: 'Arlington, USA', industry: 'Aerospace & Defense', logo: 'https://logo.clearbit.com/boeing.com' },
  { slug: 'airbus', name: 'Airbus', hq: 'Leiden, Netherlands', industry: 'Aerospace', logo: 'https://logo.clearbit.com/airbus.com' },
  { slug: 'lockheed-martin', name: 'Lockheed Martin', hq: 'Bethesda, USA', industry: 'Aerospace & Defense', logo: 'https://logo.clearbit.com/lockheedmartin.com' },
  { slug: 'general-electric', name: 'General Electric', hq: 'Boston, USA', industry: 'Industrial Conglomerate', logo: 'https://logo.clearbit.com/ge.com' },
  { slug: 'siemens', name: 'Siemens', hq: 'Munich, Germany', industry: 'Industrial Technology', logo: 'https://logo.clearbit.com/siemens.com' },
  { slug: 'honeywell', name: 'Honeywell', hq: 'Charlotte, USA', industry: 'Industrial Conglomerate', logo: 'https://logo.clearbit.com/honeywell.com' },
  { slug: 'caterpillar', name: 'Caterpillar', hq: 'Irving, USA', industry: 'Heavy Machinery', logo: 'https://logo.clearbit.com/caterpillar.com' },
  { slug: 'bosch', name: 'Bosch Group', hq: 'Gerlingen, Germany', industry: 'Manufacturing & Industrial Technology', logo: 'https://logo.clearbit.com/bosch.com' },
  { slug: 'schneider-electric', name: 'Schneider Electric', hq: 'Rueil-Malmaison, France', industry: 'Energy Management & Automation', logo: 'https://logo.clearbit.com/se.com' },
  { slug: 'fiserv', name: 'Fiserv', hq: 'Milwaukee, USA', industry: 'Fintech & Payments', logo: 'https://logo.clearbit.com/fiserv.com' },
  { slug: 'ingram-micro', name: 'Ingram Micro', hq: 'Irvine, USA', industry: 'Technology Distribution', logo: 'https://logo.clearbit.com/ingrammicro.com' },
  { slug: 'avery-dennison', name: 'Avery Dennison', hq: 'Mentor, USA', industry: 'Materials Science & Manufacturing', logo: 'https://logo.clearbit.com/averydennison.com' },

  // Energy
  { slug: 'exxonmobil', name: 'ExxonMobil', hq: 'Spring, USA', industry: 'Energy', logo: 'https://logo.clearbit.com/exxonmobil.com' },
  { slug: 'chevron', name: 'Chevron', hq: 'Houston, USA', industry: 'Energy', logo: 'https://logo.clearbit.com/chevron.com' },
  { slug: 'shell', name: 'Shell', hq: 'London, UK', industry: 'Energy', logo: 'https://logo.clearbit.com/shell.com' },
  { slug: 'bp', name: 'BP', hq: 'London, UK', industry: 'Energy', logo: 'https://logo.clearbit.com/bp.com' },

  // Airlines, Travel & Hospitality
  { slug: 'delta-air-lines', name: 'Delta Air Lines', hq: 'Atlanta, USA', industry: 'Airlines', logo: 'https://logo.clearbit.com/delta.com' },
  { slug: 'united-airlines', name: 'United Airlines', hq: 'Chicago, USA', industry: 'Airlines', logo: 'https://logo.clearbit.com/united.com' },
  { slug: 'emirates-airline', name: 'Emirates', hq: 'Dubai, UAE', industry: 'Airlines', logo: 'https://logo.clearbit.com/emirates.com' },
  { slug: 'lufthansa', name: 'Lufthansa Group', hq: 'Cologne, Germany', industry: 'Airlines', logo: 'https://logo.clearbit.com/lufthansa.com' },
  { slug: 'singapore-airlines', name: 'Singapore Airlines', hq: 'Singapore', industry: 'Airlines', logo: 'https://logo.clearbit.com/singaporeair.com' },
  { slug: 'marriott-international', name: 'Marriott International', hq: 'Bethesda, USA', industry: 'Hospitality', logo: 'https://logo.clearbit.com/marriott.com' },
  { slug: 'hilton', name: 'Hilton', hq: 'McLean, USA', industry: 'Hospitality', logo: 'https://logo.clearbit.com/hilton.com' },
  { slug: 'expedia', name: 'Expedia Group', hq: 'Seattle, USA', industry: 'Travel & E-commerce', logo: 'https://logo.clearbit.com/expediagroup.com' },
  { slug: 'wynn-resorts', name: 'Wynn Resorts', hq: 'Las Vegas, USA', industry: 'Hospitality & Gaming', logo: 'https://logo.clearbit.com/wynnresorts.com' },
  { slug: 'radisson-hotel-group', name: 'Radisson Hotel Group', hq: 'Brussels, Belgium', industry: 'Hospitality', logo: 'https://logo.clearbit.com/radissonhotels.com' },
  { slug: 'makemytrip', name: 'MakeMyTrip', hq: 'Gurugram, India', industry: 'Travel', logo: 'https://logo.clearbit.com/makemytrip.com' },

  // Media & Entertainment / Gaming
  { slug: 'disney', name: 'The Walt Disney Company', hq: 'Burbank, USA', industry: 'Media & Entertainment', logo: 'https://logo.clearbit.com/disney.com' },
  { slug: 'warner-bros-discovery', name: 'Warner Bros. Discovery', hq: 'New York, USA', industry: 'Media & Entertainment', logo: 'https://logo.clearbit.com/wbd.com' },
  { slug: 'comcast-nbcuniversal', name: 'Comcast NBCUniversal', hq: 'Philadelphia, USA', industry: 'Media & Telecom', logo: 'https://logo.clearbit.com/comcast.com' },
  { slug: 'activision-blizzard', name: 'Activision Blizzard', hq: 'Santa Monica, USA', industry: 'Gaming', logo: 'https://logo.clearbit.com/activisionblizzard.com' },
  { slug: 'electronic-arts', name: 'Electronic Arts', hq: 'Redwood City, USA', industry: 'Gaming', logo: 'https://logo.clearbit.com/ea.com' },
  { slug: 'nintendo', name: 'Nintendo', hq: 'Kyoto, Japan', industry: 'Gaming', logo: 'https://logo.clearbit.com/nintendo.com' },
  { slug: 'roblox', name: 'Roblox', hq: 'San Mateo, USA', industry: 'Gaming Platform', logo: 'https://logo.clearbit.com/roblox.com' },

  // Fintech & Payments
  { slug: 'visa', name: 'Visa', hq: 'San Francisco, USA', industry: 'Fintech & Payments', logo: 'https://logo.clearbit.com/visa.com' },
  { slug: 'mastercard', name: 'Mastercard', hq: 'Purchase, USA', industry: 'Fintech & Payments', logo: 'https://logo.clearbit.com/mastercard.com' },
  { slug: 'american-express', name: 'American Express', hq: 'New York, USA', industry: 'Fintech & Payments', logo: 'https://logo.clearbit.com/americanexpress.com' },
  { slug: 'affirm', name: 'Affirm', hq: 'San Francisco, USA', industry: 'Fintech / BNPL', logo: 'https://logo.clearbit.com/affirm.com' },
  { slug: 'plaid', name: 'Plaid', hq: 'San Francisco, USA', industry: 'Fintech Infrastructure', logo: 'https://logo.clearbit.com/plaid.com' },
  { slug: 'brex', name: 'Brex', hq: 'San Francisco, USA', industry: 'Fintech', logo: 'https://logo.clearbit.com/brex.com' },
  { slug: 'adyen', name: 'Adyen', hq: 'Amsterdam, Netherlands', industry: 'Fintech & Payments', logo: 'https://logo.clearbit.com/adyen.com' },
  { slug: 'nubank', name: 'Nubank', hq: 'São Paulo, Brazil', industry: 'Fintech', logo: 'https://logo.clearbit.com/nubank.com.br' },
  { slug: 'chime', name: 'Chime', hq: 'San Francisco, USA', industry: 'Fintech / Digital Banking', logo: 'https://logo.clearbit.com/chime.com' },
  { slug: 'ramp', name: 'Ramp', hq: 'New York, USA', industry: 'Fintech / Spend Management', logo: 'https://logo.clearbit.com/ramp.com' },
  { slug: 'anchorage-digital', name: 'Anchorage Digital', hq: 'San Francisco, USA', industry: 'Fintech / Crypto Custody', logo: 'https://logo.clearbit.com/anchorage.com' },
  { slug: 'wealthfront', name: 'Wealthfront', hq: 'Palo Alto, USA', industry: 'Fintech / Wealth Management', logo: 'https://logo.clearbit.com/wealthfront.com' },
  { slug: 'modern-treasury', name: 'Modern Treasury', hq: 'San Francisco, USA', industry: 'Fintech / Payments Infrastructure', logo: 'https://logo.clearbit.com/moderntreasury.com' },
  { slug: 'sardine', name: 'Sardine', hq: 'San Francisco, USA', industry: 'Fintech / Fraud Prevention', logo: 'https://logo.clearbit.com/sardine.ai' },
  { slug: 'persona', name: 'Persona', hq: 'San Francisco, USA', industry: 'Fintech / Identity Verification', logo: 'https://logo.clearbit.com/withpersona.com' },

  // AI / ML
  { slug: 'cohere', name: 'Cohere', hq: 'Toronto, Canada', industry: 'AI / LLM Infrastructure', logo: 'https://logo.clearbit.com/cohere.com' },
  { slug: 'mistral-ai', name: 'Mistral AI', hq: 'Paris, France', industry: 'AI / LLM', logo: 'https://logo.clearbit.com/mistral.ai' },
  { slug: 'perplexity-ai', name: 'Perplexity AI', hq: 'San Francisco, USA', industry: 'AI Search', logo: 'https://logo.clearbit.com/perplexity.ai' },
  { slug: 'scale-ai', name: 'Scale AI', hq: 'San Francisco, USA', industry: 'AI Data Infrastructure', logo: 'https://logo.clearbit.com/scale.com' },
  { slug: 'hugging-face', name: 'Hugging Face', hq: 'New York, USA', industry: 'AI / ML Platform', logo: 'https://logo.clearbit.com/huggingface.co' },
  { slug: 'harvey', name: 'Harvey', hq: 'San Francisco, USA', industry: 'AI / Legal Tech', logo: 'https://logo.clearbit.com/harvey.ai' },
  { slug: 'sierra', name: 'Sierra', hq: 'San Francisco, USA', industry: 'AI / Customer Service Automation', logo: 'https://logo.clearbit.com/sierra.ai' },
  { slug: 'decagon', name: 'Decagon', hq: 'San Francisco, USA', industry: 'AI / Customer Support Automation', logo: 'https://logo.clearbit.com/decagon.ai' },

  // More SaaS (from real, verified employers)
  { slug: 'toast', name: 'Toast', hq: 'Boston, USA', industry: 'Restaurant SaaS & Fintech', logo: 'https://logo.clearbit.com/toasttab.com' },
  { slug: 'klaviyo', name: 'Klaviyo', hq: 'Boston, USA', industry: 'Marketing SaaS', logo: 'https://logo.clearbit.com/klaviyo.com' },
  { slug: 'braze', name: 'Braze', hq: 'New York, USA', industry: 'Customer Engagement SaaS', logo: 'https://logo.clearbit.com/braze.com' },
  { slug: 'intercom', name: 'Intercom', hq: 'San Francisco, USA', industry: 'Customer Support SaaS', logo: 'https://logo.clearbit.com/intercom.com' },
  { slug: 'calendly', name: 'Calendly', hq: 'Atlanta, USA', industry: 'Scheduling SaaS', logo: 'https://logo.clearbit.com/calendly.com' },
  { slug: 'outreach', name: 'Outreach', hq: 'Seattle, USA', industry: 'Sales Engagement SaaS', logo: 'https://logo.clearbit.com/outreach.io' },
  { slug: 'salesloft', name: 'Salesloft', hq: 'Atlanta, USA', industry: 'Sales Engagement SaaS', logo: 'https://logo.clearbit.com/salesloft.com' },
  { slug: 'doordash', name: 'DoorDash', hq: 'San Francisco, USA', industry: 'Food Delivery & Logistics', logo: 'https://logo.clearbit.com/doordash.com' },
  { slug: 'watershed', name: 'Watershed', hq: 'San Francisco, USA', industry: 'Climate Tech / Sustainability SaaS', logo: 'https://logo.clearbit.com/watershed.com' },

  // India — additional
  { slug: 'reliance-industries', name: 'Reliance Industries', hq: 'Mumbai, India', industry: 'Conglomerate', logo: 'https://logo.clearbit.com/ril.com' },
  { slug: 'tata-motors', name: 'Tata Motors', hq: 'Mumbai, India', industry: 'Automotive', logo: 'https://logo.clearbit.com/tatamotors.com' },
  { slug: 'tata-steel', name: 'Tata Steel', hq: 'Mumbai, India', industry: 'Steel & Manufacturing', logo: 'https://logo.clearbit.com/tatasteel.com' },
  { slug: 'hdfc-bank', name: 'HDFC Bank', hq: 'Mumbai, India', industry: 'Banking', logo: 'https://logo.clearbit.com/hdfcbank.com' },
  { slug: 'icici-bank', name: 'ICICI Bank', hq: 'Mumbai, India', industry: 'Banking', logo: 'https://logo.clearbit.com/icicibank.com' },
  { slug: 'state-bank-of-india', name: 'State Bank of India', hq: 'Mumbai, India', industry: 'Banking', logo: 'https://logo.clearbit.com/sbi.co.in' },
  { slug: 'larsen-and-toubro', name: 'Larsen & Toubro', hq: 'Mumbai, India', industry: 'Engineering & Construction', logo: 'https://logo.clearbit.com/larsentoubro.com' },
  { slug: 'lenskart', name: 'Lenskart', hq: 'Faridabad, India', industry: 'Eyewear E-commerce', logo: 'https://logo.clearbit.com/lenskart.com' },
  { slug: 'dream11', name: 'Dream11', hq: 'Mumbai, India', industry: 'Fantasy Sports & Gaming', logo: 'https://logo.clearbit.com/dream11.com' },
  { slug: 'policybazaar', name: 'PolicyBazaar', hq: 'Gurugram, India', industry: 'InsurTech', logo: 'https://logo.clearbit.com/policybazaar.com' },

  // Southeast Asia
  { slug: 'grab', name: 'Grab', hq: 'Singapore', industry: 'Mobility & Super App', logo: 'https://logo.clearbit.com/grab.com' },
  { slug: 'gojek', name: 'Gojek', hq: 'Jakarta, Indonesia', industry: 'Mobility & Super App', logo: 'https://logo.clearbit.com/gojek.com' },
  { slug: 'sea-limited', name: 'Sea Limited (Shopee)', hq: 'Singapore', industry: 'E-commerce & Gaming', logo: 'https://logo.clearbit.com/shopee.com' },
  { slug: 'traveloka', name: 'Traveloka', hq: 'Jakarta, Indonesia', industry: 'Travel', logo: 'https://logo.clearbit.com/traveloka.com' },

  // Latin America
  { slug: 'mercadolibre', name: 'MercadoLibre', hq: 'Buenos Aires, Argentina', industry: 'E-commerce', logo: 'https://logo.clearbit.com/mercadolibre.com' },
  { slug: 'rappi', name: 'Rappi', hq: 'Bogotá, Colombia', industry: 'Delivery & Super App', logo: 'https://logo.clearbit.com/rappi.com' },
  { slug: 'ifood', name: 'iFood', hq: 'São Paulo, Brazil', industry: 'Food Delivery', logo: 'https://logo.clearbit.com/ifood.com.br' },
  { slug: 'globant', name: 'Globant', hq: 'Luxembourg City, Luxembourg', industry: 'IT Services', logo: 'https://logo.clearbit.com/globant.com' },

  // Africa & Middle East
  { slug: 'jumia', name: 'Jumia', hq: 'Berlin, Germany', industry: 'E-commerce (Pan-African)', logo: 'https://logo.clearbit.com/jumia.com' },
  { slug: 'flutterwave', name: 'Flutterwave', hq: 'San Francisco, USA', industry: 'Fintech (Pan-African)', logo: 'https://logo.clearbit.com/flutterwave.com' },
  { slug: 'mtn-group', name: 'MTN Group', hq: 'Johannesburg, South Africa', industry: 'Telecom', logo: 'https://logo.clearbit.com/mtn.com' },

  // More Banking / Financial Services
  { slug: 'us-bank', name: 'U.S. Bank (U.S. Bancorp)', hq: 'Minneapolis, USA', industry: 'Banking', logo: 'https://logo.clearbit.com/usbank.com' },
  { slug: 'bank-of-america', name: 'Bank of America', hq: 'Charlotte, USA', industry: 'Banking', logo: 'https://logo.clearbit.com/bankofamerica.com' },
  { slug: 'wells-fargo', name: 'Wells Fargo', hq: 'San Francisco, USA', industry: 'Banking', logo: 'https://logo.clearbit.com/wellsfargo.com' },

  // More SmartRecruiters / Ashby verified real employers (diversity of industry)
  { slug: 'nielseniq', name: 'NielsenIQ', hq: 'Chicago, USA', industry: 'Market Research & Data Analytics', logo: 'https://logo.clearbit.com/nielseniq.com' },
  { slug: 'experian', name: 'Experian', hq: 'Dublin, Ireland', industry: 'Data & Analytics / Credit Reporting', logo: 'https://logo.clearbit.com/experian.com' },
  { slug: 'nexthink', name: 'Nexthink', hq: 'Lausanne, Switzerland', industry: 'Digital Employee Experience SaaS', logo: 'https://logo.clearbit.com/nexthink.com' },
  { slug: 'national-vision', name: 'National Vision', hq: 'Duluth, USA', industry: 'Optical Retail & Healthcare', logo: 'https://logo.clearbit.com/nationalvision.com' },
  { slug: 'attio', name: 'Attio', hq: 'London, UK', industry: 'SaaS / CRM', logo: 'https://logo.clearbit.com/attio.com' },
  { slug: 'clover-health', name: 'Clover Health', hq: 'Nashville, USA', industry: 'Health Insurance', logo: 'https://logo.clearbit.com/cloverhealth.com' },
  { slug: 'assort-health', name: 'Assort Health', hq: 'New York, USA', industry: 'Healthcare AI', logo: 'https://logo.clearbit.com/assorthealth.com' },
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
  // Each address appears once. A page listed twice (the live sitemap had /company in the static list and again as a category landing
  // page) is kept at its first position with the higher of its two priorities, so a future repeat cannot reach the sitemap.
  const byLoc = new Map()
  const push = (loc, priority = 0.7, changefreq = 'weekly') => {
    const full = `${baseUrl}${loc}`
    const seen = byLoc.get(full)
    if (seen) { if (priority > seen.priority) seen.priority = priority; return }
    const entry = { loc: full, priority, changefreq }
    byLoc.set(full, entry)
    urls.push(entry)
  }

  // Static public pages
  for (const p of ['/', '/pricing', '/beta', '/product-roadmap', '/changelog', '/contact', '/help', '/privacy', '/terms', '/refund', '/shipping',
    '/about', '/why', '/mission', '/vision', '/how-it-works', '/product-story',
    '/brand', '/press', '/media-kit', '/case-studies', '/newsletter',
    '/community', '/partners', '/ambassadors',
    '/founder-story', '/testimonials', '/updates', '/status', '/faq', '/support',
    '/demo', '/waitlist', '/careers', '/company',
    '/trust', '/trust/ai-transparency', '/trust/how-ai-works', '/trust/responsible-ai', '/trust/security', '/trust/data-retention',
    '/blog', '/guides', '/knowledge', '/ai-resources', '/tools', '/for', '/blueprints', '/vs', '/academy',
    '/search', '/refer', '/accessibility', '/cookies',
    '/design-system'])
    push(p, p === '/' ? 1.0 : 0.6)
  // The page about the video interview, the product's headline feature: second only to the home page in the sitemap.
  push('/video-interview', 0.9)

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
    // the Resume Keyword Matcher is a page of its own (app/tools/resume-keyword-matcher), not one of the calculators above
    const { KEYWORD_MATCHER } = require('../../content/keyword-matcher.js')
    push(`/tools/${KEYWORD_MATCHER.slug}`, 0.8)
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
    const { COURSES } = require('../../content/courses.js')
    for (const c of COURSES) push(`/academy/${c.slug}`, 0.6)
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
