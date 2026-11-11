// The words on the Resume Keyword Matcher page (app/tools/resume-keyword-matcher/page.jsx), kept here so that tests/tools/keyword-match.mjs
// can check them against the same rules as the rest of the site: no price or number of days, no job promises, no "deterministic", no
// claim the tool cannot back up. The tool itself is packages/tools/KeywordMatcher.jsx.
export const KEYWORD_MATCHER = {
  slug: 'resume-keyword-matcher',
  title: 'Resume Keyword Matcher',
  tagline: 'See which words in a job posting your resume leaves out.',
  category: 'Resume',
  tone: 'gold',
  metaDescription: 'Paste your resume and a job description to see the skills and tools the posting uses that your resume does not. It runs in your browser; nothing is uploaded.',
  intro: 'Paste your resume and the job description. The tool picks out the skills, tools and phrases in the posting, checks which of them your resume also uses, and lists the rest. It runs in your browser, so your text is not uploaded or saved.',
  keywords: ['resume keyword matcher', 'resume keyword checker', 'resume vs job description', 'ats keywords', 'job description keywords', 'resume keywords'],
  steps: [
    'Paste the text of your resume into the first box, and the whole job posting, including its requirements, into the second.',
    'Press Compare. The list shows the terms in the posting that your resume does not use, and the ones it already does.',
    'For each missing term, ask whether it is true for you. If it is, add it where it belongs: in your skills line, or in the bullet that shows you used it.',
    'Leave out anything you cannot talk about in an interview, then run the check again on the new version.',
  ],
  limits: 'It compares words. It does not judge how well your resume is written, how recent or senior your experience is, or whether you meet the requirements, and it is not an ATS score. Applicant tracking systems differ from one company to the next, and many recruiters read resumes themselves. Single letter names such as R, C and Go are skipped because they clash with ordinary words, and a skill that is not in the built-in lists is only picked up when the posting repeats it, writes it like a tool name or follows a phrase such as "experience with".',
  faqs: [
    { q: 'Is my resume uploaded anywhere?', a: 'No. The comparison runs in your browser. What you paste is not sent to our servers and is not saved by us. The page also asks screen-recording tools to hide the boxes.' },
    { q: 'Is this an ATS score?', a: 'No. It counts how many of the skills and tools in a posting also appear in your resume. Real systems work in different ways and many recruiters read resumes by eye, so use the list as a checklist, not a grade.' },
    { q: 'Should I add every missing keyword?', a: 'No. Add a term only when it is true for you and you could talk about it in an interview. A resume stuffed with words you cannot back up helps nobody, and the people reading it will notice.' },
    { q: 'How does it choose the terms?', a: 'It looks for several hundred common skills, tools and methods in the posting, plus acronyms, names written like tools (GitHub, S3), capitalised names after phrases such as "experience with", and two-word phrases the posting repeats. It allows simple endings (-s, -ed, -ing) and common short forms such as JS for JavaScript and ML for machine learning.' },
    { q: 'Why was a skill I expected not picked up?', a: 'If a skill is not in the built-in lists and the posting names it once in plain lower case, the tool can miss it. Read the posting yourself as well and treat the list as a first pass.' },
    { q: 'Does it work for every kind of job?', a: 'It is strongest for technology, data, product, marketing, sales, finance, HR and operations postings, where skills have common names. For fields with their own vocabulary it will pick up less, and the list will be shorter.' },
    { q: 'Does it cost anything or need an account?', a: 'No. It is free to use and needs no sign-up.' },
  ],
  readNext: [
    { href: '/blog/job-description-keywords-for-resume', label: 'Job description keywords for your resume', text: 'a five-step way to use an employer’s words honestly.' },
    { href: '/blog/ats-friendly-resume-format', label: 'ATS-friendly resume format', text: 'a plain checklist for layout, headings, file type, keywords and numbers.' },
    { href: '/blog/how-ats-really-works', label: 'How ATS actually works', text: 'what an applicant tracking system does with a resume.' },
    { href: '/tools/ats-score-calculator', label: 'ATS Score Calculator', text: 'a five-question estimate that can use the coverage number from this page.' },
  ],
}
