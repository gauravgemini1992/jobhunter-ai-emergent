// v4.0.0 — Career Tools Hub configs. Every tool is a lead-gen SEO landing page.
export const TOOLS = [
  {
    slug: 'ats-score-calculator',
    title: 'ATS Score Calculator',
    tagline: 'How ATS-ready is your resume?',
    metaDescription: 'Estimate your resume’s ATS score against the deterministic rule set used by Not Cooked Jobs — parseability, keywords, structure, metrics, and recency.',
    category: 'Resume', tone: 'gold', readMinutes: 2,
    intro: 'This is the same rule-family used inside the Not Cooked Jobs ATS engine. Deterministic, explainable, and traceable to the last point.',
    inputs: [
      { key: 'parseable', label: 'Is your resume parseable? (no images, no columns, standard font)', type: 'boolean', default: true },
      { key: 'kwCoverage', label: 'Keyword coverage vs the job description (%)', type: 'range', min: 0, max: 100, step: 5, default: 55 },
      { key: 'sections', label: 'Standard sections present (Experience, Skills, Education)?', type: 'boolean', default: true },
      { key: 'metricDensity', label: 'How many bullets carry numbers?', type: 'select', options: [{ label: 'Almost none', value: 'low' }, { label: 'Some', value: 'mid' }, { label: 'Most', value: 'high' }], default: 'mid' },
      { key: 'recencyMatch', label: 'Most recent role matches target function?', type: 'boolean', default: true },
    ],
    formulaKey: 'ats',
    faqs: [
      { q: 'Is this the exact score the OS produces?', a: 'This is a lightweight proxy. The full engine considers 40+ signals; this estimate hits the six biggest.' },
      { q: 'What score should I aim for?', a: 'Above 82 is strong. Above 95 usually means you’re over-fitting to one JD.' },
    ],
  },
  {
    slug: 'resume-roi-calculator',
    title: 'Resume ROI Calculator',
    tagline: 'What is a rewritten resume actually worth?',
    metaDescription: 'Estimate the compensation lift a well-optimised resume can deliver — based on your current comp, target comp, and hiring cycle.',
    category: 'Resume', tone: 'purple', readMinutes: 2,
    intro: 'Most professionals underestimate what a single well-rewritten resume can unlock. This calculator maps effort to outcome.',
    inputs: [
      { key: 'currentComp', label: 'Current annual comp', type: 'number', min: 0, max: 1000000, step: 5000, default: 60000, hint: 'Base + bonus, gross.' },
      { key: 'targetLift', label: 'Target lift on next offer (%)', type: 'range', min: 0, max: 60, step: 5, default: 20 },
      { key: 'cycles', label: 'Search cycles per decade', type: 'select', options: [{ label: '2 (steady)', value: '2' }, { label: '3 (typical)', value: '3' }, { label: '4 (mover)', value: '4' }], default: '3' },
      { key: 'hoursInvested', label: 'Hours you’d invest in the rewrite', type: 'range', min: 1, max: 30, step: 1, default: 6 },
    ],
    formulaKey: 'roi',
    faqs: [
      { q: 'Is a 20% lift realistic?', a: 'It’s the median lift we see when moving roles with a rewritten resume + targeted ATS work.' },
    ],
  },
  {
    slug: 'career-health-calculator',
    title: 'Career Health Calculator',
    tagline: 'A single number for your career state.',
    metaDescription: 'Assess your career health across resume, market, growth, and network signals — the same dimensions the Not Cooked Jobs Career OS tracks.',
    category: 'Careers', tone: 'gold', readMinutes: 2,
    intro: 'Your Career Health score is a leading indicator, not a lagging one. Move the score and outcomes follow.',
    inputs: [
      { key: 'resume', label: 'Resume freshness (last updated)', type: 'select', options: [{ label: 'This month', value: 100 }, { label: 'This quarter', value: 80 }, { label: 'This year', value: 60 }, { label: '>1 year', value: 30 }], default: 80 },
      { key: 'market', label: 'Weekly market awareness (JDs viewed)', type: 'range', min: 0, max: 20, step: 1, default: 5 },
      { key: 'growth', label: 'Concrete skill goals set for the quarter', type: 'range', min: 0, max: 5, step: 1, default: 2 },
      { key: 'network', label: 'Meaningful career touchpoints per month', type: 'range', min: 0, max: 20, step: 1, default: 3 },
    ],
    formulaKey: 'health',
    faqs: [
      { q: 'How is Career Health different from readiness?', a: 'Readiness is momentary. Health is compounding. Health predicts readiness three months out.' },
    ],
  },
  {
    slug: 'salary-growth-calculator',
    title: 'Salary Growth Calculator',
    tagline: 'Model your comp trajectory over 10 years.',
    metaDescription: 'Model your compensation trajectory across raises, promotions, and role moves — with sensible defaults for your role and geography.',
    category: 'Salary', tone: 'gold', readMinutes: 2,
    intro: 'Small differences in raise cadence and role moves compound. This calculator makes the compounding visible.',
    inputs: [
      { key: 'baseComp', label: 'Current annual comp', type: 'number', min: 0, max: 1000000, step: 5000, default: 60000 },
      { key: 'raise', label: 'Annual raise (%)', type: 'range', min: 0, max: 15, step: 0.5, default: 5 },
      { key: 'moveEvery', label: 'Role move every N years', type: 'select', options: [{ label: '2', value: '2' }, { label: '3', value: '3' }, { label: '4', value: '4' }, { label: 'Never', value: '99' }], default: '3' },
      { key: 'moveLift', label: 'Comp lift per move (%)', type: 'range', min: 0, max: 40, step: 5, default: 20 },
    ],
    formulaKey: 'salary',
    faqs: [
      { q: 'Why does moving beat staying?', a: 'Because inside a company you’re priced against your last salary. Between companies you’re priced against the market.' },
    ],
  },
  {
    slug: 'interview-readiness-calculator',
    title: 'Interview Readiness Calculator',
    tagline: 'Are you actually ready — or just hopeful?',
    metaDescription: 'Score your interview readiness across rehearsal, story bank, technical depth, and rest — with a checklist for the 72 hours before D-day.',
    category: 'Interviews', tone: 'purple', readMinutes: 2,
    intro: 'Rehearsal beats intuition. This calculator quantifies where you are and what to do this week.',
    inputs: [
      { key: 'rehearsals', label: 'Rehearsals completed this week', type: 'range', min: 0, max: 14, step: 1, default: 3 },
      { key: 'storyBank', label: 'Prepared STAR stories', type: 'range', min: 0, max: 20, step: 1, default: 5 },
      { key: 'technical', label: 'Technical depth match (self-rated)', type: 'range', min: 0, max: 100, step: 5, default: 60 },
      { key: 'sleepDebt', label: 'Sleep debt going in?', type: 'boolean', default: false },
    ],
    formulaKey: 'interview',
    faqs: [
      { q: 'Is 100% possible?', a: 'Yes, but rare. 82+ is the band where anxiety stops helping and starts hurting.' },
    ],
  },
  {
    slug: 'promotion-readiness-calculator',
    title: 'Promotion Readiness Calculator',
    tagline: 'Are you ready for the next level — today?',
    metaDescription: 'Assess your promotion readiness across scope, impact, visibility, and sponsorship — the four dimensions promotion committees actually score on.',
    category: 'Careers', tone: 'gold', readMinutes: 2,
    intro: 'Promotion committees score on four dimensions, not the one you think they do. This calculator makes them visible.',
    inputs: [
      { key: 'scope', label: 'Are you already operating at the next-level scope?', type: 'select', options: [{ label: 'Not yet', value: 30 }, { label: 'Sometimes', value: 60 }, { label: 'Consistently', value: 90 }], default: 60 },
      { key: 'impact', label: 'Shipped, measurable impact this cycle?', type: 'boolean', default: true },
      { key: 'visibility', label: 'Is your impact visible to skip-level+?', type: 'select', options: [{ label: 'No', value: 20 }, { label: 'Sometimes', value: 55 }, { label: 'Frequently', value: 90 }], default: 55 },
      { key: 'sponsor', label: 'Do you have an active sponsor at the promotion committee level?', type: 'boolean', default: false },
    ],
    formulaKey: 'promotion',
    faqs: [
      { q: 'What matters most?', a: 'A sponsor at the committee level. Scope, impact, and visibility can be strong — without a sponsor, the case rarely closes.' },
    ],
  },
  {
    slug: 'skill-gap-calculator',
    title: 'Skill Gap Calculator',
    tagline: 'Which skills close the gap fastest?',
    metaDescription: 'Identify the highest-leverage skill gaps for your target role — ranked by impact per hour, not vanity.',
    category: 'Careers', tone: 'purple', readMinutes: 2,
    intro: 'Not every skill gap deserves your time. This calculator ranks by impact per hour invested.',
    inputs: [
      { key: 'targetLevel', label: 'Target level', type: 'select', options: [{ label: 'IC — mid', value: 'mid' }, { label: 'IC — senior', value: 'senior' }, { label: 'Lead / manager', value: 'lead' }], default: 'senior' },
      { key: 'weeklyHours', label: 'Weekly hours you can invest', type: 'range', min: 1, max: 20, step: 1, default: 5 },
      { key: 'domainDepth', label: 'Current domain depth (self-rated)', type: 'range', min: 0, max: 100, step: 5, default: 60 },
      { key: 'evidence', label: 'Do you have public evidence (projects, writing, talks)?', type: 'boolean', default: false },
    ],
    formulaKey: 'skill',
    faqs: [
      { q: 'Should I do a course or ship a project?', a: 'Ship. Public evidence beats certificates for every role above entry level.' },
    ],
  },
  {
    slug: 'linkedin-profile-score-calculator',
    title: 'LinkedIn Profile Score Calculator',
    tagline: 'Is your LinkedIn actually working for you?',
    metaDescription: 'Score your LinkedIn profile against the eight signals recruiters and search rank most. Deterministic. Explainable.',
    category: 'LinkedIn', tone: 'gold', readMinutes: 2,
    intro: 'LinkedIn is a ranked feed. Your profile is a landing page. This calculator scores both together.',
    inputs: [
      { key: 'headline', label: 'Headline includes role + specialty?', type: 'boolean', default: true },
      { key: 'about', label: 'About section length', type: 'select', options: [{ label: '<300 chars', value: 30 }, { label: '300–900', value: 75 }, { label: '900+', value: 95 }], default: 75 },
      { key: 'featured', label: 'Featured section populated?', type: 'boolean', default: false },
      { key: 'experience', label: 'Recent roles have bullets with metrics?', type: 'boolean', default: true },
      { key: 'skills', label: 'Skills endorsed by 10+?', type: 'boolean', default: false },
    ],
    formulaKey: 'linkedin',
    faqs: [
      { q: 'Does headline formatting matter?', a: 'Yes. LinkedIn search ranks headline more than about. Lead with your role.' },
    ],
  },
]

// Formulas — kept small and deterministic.
export const FORMULAS = {
  ats: (v) => {
    let s = 0
    s += (v.parseable ? 25 : 0)
    s += Math.min(30, Number(v.kwCoverage || 0) * 0.3)
    s += (v.sections ? 15 : 0)
    s += ({ low: 5, mid: 12, high: 20 })[v.metricDensity] || 10
    s += (v.recencyMatch ? 10 : 0)
    const score = Math.min(100, Math.round(s))
    const band = score >= 82 ? 'Excellent' : score >= 65 ? 'Good' : score >= 45 ? 'Fair' : 'Needs work'
    return { score, band,
      why: [
        `Parseability: ${v.parseable ? 'clean' : 'broken — costs 25 points'}`,
        `Keyword coverage: ${v.kwCoverage}% (max 30 points)`,
        `Sections: ${v.sections ? 'standard — 15 points' : 'missing standard — 0 points'}`,
        `Metric density: ${v.metricDensity} — ${({low: 5, mid: 12, high: 20})[v.metricDensity] || 10} points`,
        `Recency match: ${v.recencyMatch ? 'aligned — 10 points' : 'misaligned — 0 points'}`,
      ],
      recommendations: [
        !v.parseable && { label: 'Fix parseability', href: '/blog/how-ats-really-works' },
        v.kwCoverage < 70 && { label: 'Close keyword gaps', href: '/ats' },
        v.metricDensity !== 'high' && { label: 'Add metrics', href: '/blog/how-ats-really-works' },
        { label: 'Run in the full engine', href: '/ats' },
      ].filter(Boolean),
    }
  },
  roi: (v) => {
    const lift = (Number(v.currentComp || 0) * (Number(v.targetLift || 0) / 100))
    const cycles = Number(v.cycles || 3)
    const decade = lift * cycles
    const perHour = Number(v.hoursInvested || 1) > 0 ? decade / Number(v.hoursInvested) : 0
    const score = Math.min(100, Math.round((perHour / 5000) * 100))
    const band = perHour > 8000 ? 'Extraordinary' : perHour > 3000 ? 'Excellent' : perHour > 1000 ? 'Good' : 'Fair'
    return { score, band,
      why: [
        `Per-cycle lift: ${lift.toLocaleString(undefined, { maximumFractionDigits: 0 })}`,
        `10-year cumulative lift: ${decade.toLocaleString(undefined, { maximumFractionDigits: 0 })}`,
        `Effective earnings per rewrite hour: ${perHour.toLocaleString(undefined, { maximumFractionDigits: 0 })}`,
      ],
      recommendations: [
        { label: 'Start the rewrite', href: '/resume' },
        { label: 'Read the ATS essay', href: '/blog/how-ats-really-works' },
      ],
    }
  },
  health: (v) => {
    const marketScore = Math.min(100, Number(v.market || 0) * 8)
    const growthScore = Math.min(100, Number(v.growth || 0) * 20)
    const networkScore = Math.min(100, Number(v.network || 0) * 6)
    const score = Math.round((Number(v.resume || 0) * 0.3) + (marketScore * 0.2) + (growthScore * 0.25) + (networkScore * 0.25))
    const band = score >= 82 ? 'Compounding' : score >= 65 ? 'Healthy' : score >= 45 ? 'At risk' : 'Stalled'
    return { score, band,
      why: [
        `Resume freshness contributes ${Math.round(Number(v.resume || 0) * 0.3)} points`,
        `Market awareness contributes ${Math.round(marketScore * 0.2)} points`,
        `Growth intent contributes ${Math.round(growthScore * 0.25)} points`,
        `Network activity contributes ${Math.round(networkScore * 0.25)} points`,
      ],
      recommendations: [
        { label: 'Open the Career OS', href: '/dashboard' },
        { label: 'See the roadmap', href: '/product-roadmap' },
      ],
    }
  },
  salary: (v) => {
    const base = Number(v.baseComp || 0); const raise = Number(v.raise || 0) / 100
    const move = Number(v.moveLift || 0) / 100; const cadence = Number(v.moveEvery || 99)
    let comp = base
    for (let y = 1; y <= 10; y++) { comp *= (1 + raise); if (cadence < 99 && y % cadence === 0) comp *= (1 + move) }
    const multiple = base > 0 ? (comp / base) : 0
    const score = Math.min(100, Math.round((multiple - 1) * 40))
    return { score, band: multiple > 3 ? 'Aggressive' : multiple > 2 ? 'Strong' : 'Modest',
      why: [
        `Projected comp in 10 years: ${comp.toLocaleString(undefined, { maximumFractionDigits: 0 })}`,
        `Multiple of today: ${multiple.toFixed(2)}×`,
        `Contribution from raises: ~${Math.round((raise) * 1000)}bps/yr`,
        cadence < 99 ? `Contribution from moves: +${Math.round(move * 100)}% every ${cadence} yrs` : 'No role moves modeled',
      ],
      recommendations: [
        { label: 'Model with the OS', href: '/dashboard' },
        { label: 'Read the offer playbook', href: '/blog/the-offer-negotiation-playbook' },
      ],
    }
  },
  interview: (v) => {
    let s = 0
    s += Math.min(30, Number(v.rehearsals || 0) * 4)
    s += Math.min(25, Number(v.storyBank || 0) * 3)
    s += Number(v.technical || 0) * 0.35
    s -= (v.sleepDebt ? 15 : 0)
    const score = Math.max(0, Math.min(100, Math.round(s)))
    return { score, band: score >= 82 ? 'Ready' : score >= 65 ? 'Almost' : 'Not yet',
      why: [
        `Rehearsals: ${v.rehearsals} × 4 pts (max 30)`,
        `Stories: ${v.storyBank} × 3 pts (max 25)`,
        `Technical: ${v.technical}% × 0.35`,
        `Sleep debt penalty: ${v.sleepDebt ? '-15' : 'none'}`,
      ],
      recommendations: [
        { label: 'Open the Interview Studio', href: '/interview' },
        { label: 'Read the rehearsal method', href: '/blog/rehearsal-beats-intuition' },
      ],
    }
  },
  promotion: (v) => {
    const score = Math.round(Number(v.scope || 0) * 0.25 + (v.impact ? 25 : 5) + Number(v.visibility || 0) * 0.25 + (v.sponsor ? 25 : 0))
    return { score: Math.min(100, score), band: score >= 82 ? 'Ready' : score >= 60 ? 'Building' : 'Early',
      why: [
        `Scope contribution: ${Math.round(Number(v.scope || 0) * 0.25)} pts`,
        `Impact: ${v.impact ? '25 pts' : '5 pts (missing)'} `,
        `Visibility: ${Math.round(Number(v.visibility || 0) * 0.25)} pts`,
        `Sponsor: ${v.sponsor ? '25 pts' : '0 pts (biggest lever)'}`,
      ],
      recommendations: [
        { label: 'Read the first-90-days essay', href: '/blog/the-first-90-days-in-a-new-role' },
        { label: 'Build your story bank', href: '/interview' },
      ],
    }
  },
  skill: (v) => {
    const hoursW = Math.min(1, Number(v.weeklyHours || 0) / 8)
    const depth = Number(v.domainDepth || 0)
    const targetW = ({ mid: 1, senior: 1.1, lead: 1.25 })[v.targetLevel] || 1
    const score = Math.min(100, Math.round((depth * 0.5 + hoursW * 40 + (v.evidence ? 15 : 0)) * targetW))
    return { score, band: score >= 82 ? 'Close' : score >= 55 ? 'Reachable' : 'Longer horizon',
      why: [
        `Depth contribution: ${Math.round(depth * 0.5)} pts`,
        `Weekly hours contribution: ${Math.round(hoursW * 40)} pts`,
        `Public evidence: ${v.evidence ? '15 pts' : '0 pts (biggest single lever)'}`,
        `Target-level multiplier: ×${targetW}`,
      ],
      recommendations: [
        { label: 'Publish evidence', href: '/blog/why-cinematic-ux-matters' },
        { label: 'Set roadmap goals', href: '/roadmap' },
      ],
    }
  },
  linkedin: (v) => {
    let s = 0
    s += (v.headline ? 25 : 0)
    s += Number(v.about || 0) * 0.25
    s += (v.featured ? 15 : 0)
    s += (v.experience ? 20 : 0)
    s += (v.skills ? 15 : 0)
    const score = Math.round(Math.min(100, s))
    return { score, band: score >= 82 ? 'Recruiter-magnetic' : score >= 65 ? 'Solid' : 'Underperforming',
      why: [
        `Headline: ${v.headline ? '25 pts' : 'missing role/specialty'}`,
        `About: ${Math.round(Number(v.about) * 0.25)} pts`,
        `Featured: ${v.featured ? '15 pts' : 'missing — easy 15'}`,
        `Experience metrics: ${v.experience ? '20 pts' : '0 pts — add numbers'}`,
        `Skills endorsements: ${v.skills ? '15 pts' : '0 pts — ask 10 peers'}`,
      ],
      recommendations: [
        { label: 'Use the LinkedIn Optimizer', href: '/tools/linkedin-profile-score-calculator' },
        { label: 'Learn the headline formula', href: '/blog/the-career-operating-system' },
      ],
    }
  },
}

export const getTool = (slug) => TOOLS.find(t => t.slug === slug)
export const listTools = () => TOOLS
