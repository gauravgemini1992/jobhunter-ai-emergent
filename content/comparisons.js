// v4.0.0 — Comparison pages. Factual, balanced, no bad-faith framing.
import { FROM_PRICE } from '@/packages/seo/pricing-copy'

// Our own pricing cell, worked out from the plan catalog so it matches the Pricing page.
const OUR_PRICING = `Free plan, paid plans from ${FROM_PRICE} a month`

export const COMPARISONS = [
  {
    slug: 'linkedin', them: 'LinkedIn',
    summary: 'LinkedIn is the world’s largest professional network. Not Cooked Jobs is an AI Career Operating System. They’re complements, not substitutes — here’s an honest side-by-side.',
    metaDescription: 'LinkedIn is the world’s largest professional network; Not Cooked Jobs is an AI Career Operating System. They complement each other: a side-by-side.',
    grid: [
      ['Primary purpose',       'Professional network + job board',        'AI Career OS — resume, ATS, jobs, interviews, offers'],
      ['Resume intelligence',   'Basic profile fields',                    'Full parsing, editing, rewriting, versioning'],
      ['ATS scoring',           'Not offered',                             'Deterministic rule-set scoring per JD'],
      ['Interview prep',        'Not offered',                             'Structured mock interviews + scoring rubrics'],
      ['Offer intelligence',    'Not offered',                             'Side-by-side comparison + negotiation scripts'],
      ['Pricing',               'Free (with paid tiers)',                  OUR_PRICING],
      ['Data usage',            'Ads + recruiter data',                    'Never used to train models, never sold'],
    ],
    verdict: 'Use LinkedIn for network reach and inbound. Use Not Cooked Jobs for the actual career decisions — resume, ATS, interviews, offers.',
  },
  {
    slug: 'indeed', them: 'Indeed',
    summary: 'Indeed is a large job aggregator. Not Cooked Jobs is a Career OS. Different primitives, different jobs.',
    grid: [
      ['Primary purpose',       'Job aggregator + resume storage',         'AI Career OS across six engines'],
      ['Job discovery',         'Very large, aggregated',                  'Curated + intelligent match'],
      ['ATS scoring',           'Basic keyword hints',                     'Deterministic multi-rule scoring'],
      ['Interview prep',        'Static articles',                         'Structured mock rehearsal + coach'],
      ['Offer intelligence',    'Not offered',                             'Compare, negotiate, decide'],
      ['Data usage',            'Sold to employers',                       'Never sold, never used for training'],
    ],
    verdict: 'Use Indeed for volume discovery. Use Not Cooked Jobs to score, prepare, and decide with intelligence.',
  },
  {
    slug: 'naukri', them: 'Naukri',
    summary: 'Naukri is India’s largest job portal. Not Cooked Jobs is a global AI Career OS with deep India tuning.',
    grid: [
      ['Primary purpose',       'India job portal',                        'AI Career OS (India + global)'],
      ['ATS scoring',           'Basic score',                             'Deterministic multi-rule score with a why for every point'],
      ['Interview prep',        'Course marketplace',                      'Structured rehearsal + scoring rubrics'],
      ['Salary intelligence',   'Aggregated ranges',                       'Role + geography + level total-comp modelling'],
      ['Career roadmap',        'Not offered',                             'AI roadmap tuned to your target'],
      ['Pricing',               'Freemium',                                OUR_PRICING],
    ],
    verdict: 'Use Naukri for reach in India. Use Not Cooked Jobs for career decisions inside and outside India.',
  },
  {
    slug: 'resume-io', them: 'Resume.io',
    summary: 'Resume.io is a resume builder. Not Cooked Jobs is a Career OS — resumes are just one of six engines.',
    grid: [
      ['Primary purpose',       'Resume builder (templates)',              'Six-engine Career OS'],
      ['Templates',             'Extensive template library',              'Cinematic templates + AI rewrite'],
      ['ATS scoring',           'Basic checker',                           'Deterministic rule set, traceable'],
      ['Interview prep',        'Not offered',                             'Structured rehearsal'],
      ['Offer intelligence',    'Not offered',                             'Compare, negotiate, decide'],
      ['Pricing',               'Freemium + subscription',                 OUR_PRICING],
    ],
    verdict: 'Resume.io is a template store. Not Cooked Jobs is a system that stays with you after the resume ships.',
  },
  {
    slug: 'kickresume', them: 'Kickresume',
    summary: 'Kickresume is a resume + cover letter builder. Not Cooked Jobs is a Career OS.',
    grid: [
      ['Primary purpose',       'Resume + cover letter builder',           'Six-engine Career OS'],
      ['AI writing',            'Bullet generator',                        'Explainable AI with a why for every suggestion'],
      ['ATS scoring',           'Basic checker',                           'Deterministic rule set'],
      ['Interview prep',        'Not offered',                             'Structured rehearsal + scoring rubrics'],
      ['Offer intelligence',    'Not offered',                             'Compare, negotiate, decide'],
      ['Pricing',               'Freemium + subscription',                 OUR_PRICING],
    ],
    verdict: 'Kickresume is a builder. Not Cooked Jobs is the OS your career runs on.',
  },
]
export const getComparison = (slug) => COMPARISONS.find(c => c.slug === slug)
