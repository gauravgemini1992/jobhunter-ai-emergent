// What each kind of article leads to, under the article (app/blog/[slug]/page.jsx and ArticleCta.jsx).
//
// Until now an article ended with sharing links and "Read next", so a reader who had just learned something had no way into the product.
// Each category gets one heading, one sentence, the place a signed-in reader goes and one public page that fits the article. The line that
// says what the Free plan includes is NOT here: ArticleCta reads freePlanPromise() (packages/seo/video-interview.js), which reads the plan
// catalog, so no price, number of days or number of interviews is typed in this file. Plain JS, no React, so a test can read it.
//
// Copy rules the pages follow: say what the product does and no more, call the interviewer an AI interviewer, and never promise a job.

const DEFAULT_STEP = {
  heading: 'See what is inside',
  text: 'Not Cooked Jobs brings your resume, interview practice and job search into one place.',
  signedIn: { href: '/dashboard', label: 'Open your dashboard' },
  secondary: { href: '/how-it-works', label: 'See how it works' },
}

const STEPS = {
  resume: {
    heading: 'Check your own resume',
    text: 'The ATS check in Not Cooked Jobs reads your actual resume against a real job description.',
    signedIn: { href: '/ats', label: 'Open the ATS check' },
    secondary: { href: '/tools/resume-keyword-matcher', label: 'Compare your resume to a job posting' },
  },
  interview: {
    heading: 'Practise it out loud',
    text: 'Video interview practice with a live AI interviewer that asks, listens and usually follows up on a thin answer. It is practice, and it does not promise a job.',
    signedIn: { href: '/interview', label: 'Open the interview page' },
    secondary: { href: '/video-interview', label: 'See how it works' },
  },
  careers: {
    heading: 'Plan your next step',
    text: 'Not Cooked Jobs brings your resume, interview practice and job search into one place.',
    signedIn: { href: '/dashboard', label: 'Open your dashboard' },
    secondary: { href: '/tools', label: 'Browse the career tools' },
  },
}

// The next step for an article's category; a category without its own (ai, hiring, builder) gets the general one.
export function nextStepFor(category) {
  return STEPS[category] || DEFAULT_STEP
}

export const NEXT_STEP_CATEGORIES = Object.freeze(Object.keys(STEPS))
export const DEFAULT_NEXT_STEP = DEFAULT_STEP
