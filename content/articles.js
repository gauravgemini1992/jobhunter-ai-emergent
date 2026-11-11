// v4.0.0 — Content registry. Single source of truth for Blog, Guides, RSS, OG images,
// social snippets, newsletter hooks. One article → many surfaces (SEO + LinkedIn + X + Newsletter).
// No CMS. Git-versioned, editable in-repo.

export const CATEGORIES = {
  careers:    { label: 'Careers',        color: 'gold',   description: 'Career strategy, transitions, growth.' },
  ai:         { label: 'AI & Craft',     color: 'purple', description: 'AI in careers, done responsibly.' },
  resume:     { label: 'Resume',         color: 'gold',   description: 'Resume craft, ATS, formatting.' },
  interview:  { label: 'Interviews',     color: 'purple', description: 'Interview prep, negotiation, offers.' },
  hiring:     { label: 'Hiring Signals', color: 'cyan',   description: 'What we\'re seeing across the market.' },
  builder:    { label: 'Founder Log',    color: 'gold',   description: 'How we\'re building the Career OS.' },
}

export const ARTICLES = [
  {
    slug: 'the-career-operating-system',
    title: 'The Career Operating System — A New Kind of Software',
    seoTitle: 'The Career Operating System',
    description: 'Careers are the most important software your life will ever run — and yet no one has built the OS. Here\'s why we did.',
    category: 'builder',
    tags: ['career os', 'ai careers', 'notcookedjobs', 'product'],
    publishedAt: '2026-08-14',
    updatedAt:   '2026-08-14',
    readMinutes: 6,
    author: 'The Not Cooked Jobs Team',
    hero: { eyebrow: 'Founder essay', title: 'The Career', emphasis: 'Operating System.', tone: 'gold' },
    sections: [
      { h2: 'A career is software', body: [
        'A career is a decades-long system. Every resume, every offer, every interview, every promotion is a state change. And every state change depends on the ones before it.',
        'Yet the tools most professionals use are single-purpose: a resume checker, an ATS scanner, a mock interview site, a salary aggregator. None of them see the whole system. None of them remember you tomorrow.',
        'We think that\'s a category mistake. The career is not a document. It\'s a running program. And a running program deserves an OS.',
      ]},
      { h2: 'What an OS actually does', body: [
        'An operating system does three things: it manages state, it runs applications, and it exposes a coherent interface.',
        'A Career OS should manage career state — your resume, your goals, your applications, your interviews, your offers, your history — in one shared memory.',
        'It should run applications — six intelligence engines that scan, score, coach, and rehearse. Each engine is powerful. Together they compound.',
        'And it should expose a coherent interface — one narrative, cinematic on purpose, so that every screen belongs to the same story.',
      ]},
      { h2: 'Six engines, one memory', body: [
        'Resume Intelligence parses, edits, and rewrites. ATS Scoring is deterministic — a rule set, not a guess. Career Intelligence builds a roadmap and tracks it. Interview Studio rehearses with structured feedback. Application Intelligence turns your job hunt into data. Offer Intelligence compares, negotiates, decides.',
        'They all share one memory. When the Copilot opens, it already knows your resume, your target role, your interview history, and your active offers. No re-context. No repetition.',
      ]},
      { h2: 'What we won\'t build', body: [
        'We won\'t build an auto-apply bot. Consent is non-negotiable.',
        'We won\'t sell your data. Not to recruiters. Not to LLM providers. Not to anyone.',
        'We won\'t hide the AI behind marketing gloss. Read our AI Transparency page.',
      ]},
      { h2: 'Where this is going', body: [
        'Voice mock interviews. Video rehearsal. Long-term coaching agent. A recruiter marketplace where you decide who reaches you. Team plans for coaches and bootcamps. All on the public Roadmap. All shaped by Early Member votes.',
        'This is what we mean by an OS. Not a bigger tool. A different category.',
      ]},
    ],
    faqs: [
      { q: 'Is Not Cooked Jobs another resume tool?', a: 'No. It\'s an AI Career Operating System — six engines that share one memory. Resume is just one of them.' },
      { q: 'How is scoring calculated?', a: 'ATS scoring is deterministic — every point traces to a rule. AI recommendations always include a “why”.' },
      { q: 'Is my data used to train models?', a: 'No. Never. See our AI Transparency page for the full policy.' },
    ],
    related: ['how-ats-really-works', 'rehearsal-beats-intuition', 'why-cinematic-ux-matters'],
    social: {
      linkedin: 'A career is a decades-long system. Yet the tools most professionals use are single-purpose — they see slices, not the whole. We built the Career OS because your career deserves the same coherent memory an OS gives your laptop. Six engines. One shared memory. Explainable AI end-to-end. Read the essay →',
      x:        '🧵 A career is software. But the tools we use only see slices. Here\'s why we built the Career OS — six intelligence engines that share one memory.\n\nResume · ATS · Career · Interview · Applications · Offers.\n\nOne narrative. Explainable AI.',
      threads:  'A career is software. We built the Career OS because your career deserves the same coherent memory your laptop gets.',
    },
    newsletter: {
      subject: 'The Career OS — a new kind of software',
      preheader: 'Why we stopped building tools and started building an OS.',
      hook: 'A career is software. Yet the tools we use only see slices. Here\'s why that\'s a category mistake — and what we built instead.',
    },
  },
  {
    slug: 'how-ats-really-works',
    title: 'How ATS Actually Works — Scoring, Explained',
    seoTitle: 'How ATS Actually Works, Explained',
    description: 'Most \'ATS checkers\' are guesses. Ours is a rule set. Here\'s how ATS scoring works, and why it matters.',
    category: 'resume',
    tags: ['ats', 'resume', 'scoring', 'explainable ai'],
    publishedAt: '2026-08-14',
    updatedAt:   '2026-08-14',
    readMinutes: 5,
    author: 'The Not Cooked Jobs Team',
    hero: { eyebrow: 'Resume · ATS', title: 'How ATS', emphasis: 'actually works.', tone: 'gold' },
    sections: [
      { h2: 'ATS is not a mystery', body: [
        'Applicant Tracking Systems (ATS) sound scary because most articles about them are vague. “Use keywords.” “Avoid tables.” “Don\'t use headers.” Great — but why?',
        'The truth: ATS is boring software. It parses text. It matches keywords. It ranks. That\'s it. What makes it feel opaque is that most tools score you with an AI guess instead of the actual rule set.',
      ]},
      { h2: 'Deterministic vs guessed scoring', body: [
        'A deterministic score is reproducible. Same resume + same job description = same score, every time. Every lost point traces to a specific rule.',
        'A guessed score is not reproducible. Two runs give different numbers. You can\'t improve what you can\'t trace.',
        'We use deterministic scoring because your career deserves better than a slot machine.',
      ]},
      { h2: 'The six rule families', body: [
        '1. Parseability — can the ATS read your file cleanly?',
        '2. Keyword coverage — do your terms match the JD, in the right sections?',
        '3. Section structure — does the ATS find the sections it expects?',
        '4. Skills fidelity — do your skills appear with context, not just as a list?',
        '5. Metric density — do accomplishments carry numbers?',
        '6. Recency & relevance — is the most relevant work weighted highest?',
      ]},
      { h2: 'How to optimise, in order', body: [
        'Fix parseability first — no images-of-text, no exotic fonts, no columns that break.',
        'Then close keyword gaps — pull them from the JD, land them in the right section.',
        'Then tighten metrics — numbers beat adjectives every time.',
        'Then re-score. If your rewrite scored lower, you know exactly which rule broke.',
      ]},
    ],
    faqs: [
      { q: 'Do I need to stuff keywords?', a: 'No. Keyword stuffing hurts — duplicate hits are capped, and the ATS penalises unnatural density.' },
      { q: 'Is 100% the goal?', a: 'No. A well-optimised resume typically scores 82–94. Above 95 usually means you\'re over-fitting to one JD.' },
      { q: 'Does formatting matter more than content?', a: 'Only if the formatting is broken. Once it\'s parseable, content dominates.' },
    ],
    related: ['the-career-operating-system', 'rehearsal-beats-intuition'],
    social: {
      linkedin: 'Most ATS “score checkers” are AI guesses. Two runs → two scores. You can\'t improve what you can\'t trace.\n\nHere\'s how deterministic ATS scoring works — same input, same output, every rule traceable. Six rule families. In this order.',
      x:        '🧵 Most ATS checkers are guesses.\n\nWe use deterministic scoring — same resume, same JD, same score, every time.\n\n6 rule families:\n1. Parseability\n2. Keywords\n3. Sections\n4. Skills fidelity\n5. Metrics\n6. Recency',
      threads:  'ATS is not a mystery. It\'s boring software with 6 rule families. Fix parseability first.',
    },
    newsletter: {
      subject: 'How ATS actually works',
      preheader: 'Deterministic scoring, explained.',
      hook: 'Most \'ATS checkers\' are guesses. Two runs, two scores. Here\'s the deterministic version — same input, same output, every rule traceable.',
    },
  },
  {
    slug: 'rehearsal-beats-intuition',
    title: 'Rehearsal Beats Intuition — The 20-Minute Interview Practice Method',
    seoTitle: 'The 20-Minute Interview Practice Method',
    description: 'Most people practise interviews by re-reading questions. That\'s memorisation, not rehearsal. Here\'s the 20-minute method that actually moves the needle.',
    category: 'interview',
    tags: ['interview', 'practice', 'rehearsal', 'preparation'],
    publishedAt: '2026-08-14',
    updatedAt:   '2026-08-14',
    readMinutes: 6,
    author: 'The Not Cooked Jobs Team',
    hero: { eyebrow: 'Interview · Practice', title: 'Rehearsal beats', emphasis: 'intuition.', tone: 'purple' },
    sections: [
      { h2: 'Why re-reading questions doesn\'t work', body: [
        'When you re-read a question list, your brain rewards recognition. “Yes, I know this one.” Recognition is not retrieval. And interviews test retrieval under pressure.',
        'Rehearsal is different. It forces you to speak the answer, out loud, in the shape you\'d give it live. That\'s what your brain will actually reach for at the interview.',
      ]},
      { h2: 'The 20-minute method', body: [
        'Minutes 0–5: Pick one question. Set a 60-second timer. Answer aloud, first attempt, no re-do.',
        'Minutes 5–10: Score against three rubrics — structure, specificity, closing. What did you miss?',
        'Minutes 10–15: Answer the same question again. Timer running. Fix one rubric.',
        'Minutes 15–20: One net-new question. Timer running. Score. Note.',
      ]},
      { h2: 'Three rubrics that matter more than the words', body: [
        'Structure — situation, action, outcome. If you skip one, you leak signal.',
        'Specificity — real numbers, real names, real dates. Vague answers feel rehearsed. Specific answers feel lived.',
        'Closing — land the plane. “And that\'s what led me to X.” Interviews without a landing feel like unfinished sentences.',
      ]},
      { h2: 'What to do the week before', body: [
        '20-minute rehearsal, daily. Two questions. Different every day. Record if you can.',
        'On day 5, run the whole interview back-to-back. No breaks. Feel the fatigue — that\'s what the actual interview will feel like.',
        'On day 6, sleep. Real sleep. Rehearsal without rest is memorisation with extra steps.',
      ]},
    ],
    faqs: [
      { q: 'Should I write out answers first?', a: 'No. Speak first, edit later. Writing rewards structure your voice will not follow live.' },
      { q: 'How many questions do I need?', a: 'Fewer than you think. 30 well-rehearsed questions beat 200 skimmed ones.' },
      { q: 'Does the Interview Studio replace a coach?', a: 'No — it\'s a rehearsal room. Coaches teach. The Studio drills.' },
    ],
    related: ['how-ats-really-works', 'the-career-operating-system'],
    social: {
      linkedin: 'Most people “practise” interviews by re-reading questions. That\'s memorisation, not rehearsal.\n\nHere\'s the 20-minute method that moves the needle — speak out loud, score against 3 rubrics, iterate.\n\nStructure. Specificity. Closing. The rubrics matter more than the words.',
      x:        '🧵 Re-reading interview questions is memorisation, not rehearsal.\n\nThe 20-minute method:\n• 0–5m: 1 Q, 60s answer aloud\n• 5–10m: score on structure / specificity / closing\n• 10–15m: same Q, again, fix one rubric\n• 15–20m: net-new Q',
      threads:  'Rehearsal beats intuition. 20 minutes a day. Structure. Specificity. Closing.',
    },
    newsletter: {
      subject: 'The 20-minute interview method',
      preheader: 'Rehearsal beats intuition.',
      hook: 'Most \'interview practice\' is re-reading. Here\'s the 20-minute rehearsal method that actually moves the needle.',
    },
  },
  {
    slug: 'why-cinematic-ux-matters',
    title: 'Why Cinematic UX Matters for Careers',
    description: 'Beauty is not decoration. In career software, cinematic UX is a signal that the system respects the stakes.',
    category: 'builder',
    tags: ['design', 'ux', 'craft', 'career software'],
    publishedAt: '2026-08-14',
    updatedAt:   '2026-08-14',
    readMinutes: 4,
    author: 'The Not Cooked Jobs Team',
    hero: { eyebrow: 'Founder log', title: 'Cinematic UX', emphasis: 'is a signal.', tone: 'gold' },
    sections: [
      { h2: 'The stakes are high', body: [
        'Career software holds decisions that shape decades. An offer accepted. A rejection processed. A pivot decided. These are big moments, and most career tools look like tax forms.',
        'Beauty in career software is not decoration. It is a signal that the system was built by people who knew what was at stake.',
      ]},
      { h2: 'Motion earns its place', body: [
        'Our motion carries meaning. Score reveals. Timeline threads. Copilot arrivals. Nothing moves for the sake of moving. Every animation earns its cost.',
        'The test we apply: if the motion disappeared, would you lose information? If the answer is no, we cut it.',
      ]},
      { h2: 'Cinematic ≠ heavy', body: [
        'Cinematic UX and slow UX are not the same thing. Our first meaningful paint is under a second. Our motion is under 300ms. The cinema is in the composition, not the load time.',
      ]},
      { h2: 'What we borrow from', body: [
        'Apple keynotes for typographic hierarchy. Linear for restraint. Stripe for confidence. OpenAI for calm. None of these are copied. All of them are inherited.',
      ]},
    ],
    faqs: [
      { q: 'Does cinematic UX slow the app down?', a: 'No. First paint is sub-second. Motion is sub-300ms. Cinema is composition, not weight.' },
      { q: 'Isn\'t all this just aesthetic?', a: 'No — hierarchy, scan pattern, and micro-copy density directly change user comprehension. Beauty is a UX feature.' },
    ],
    related: ['the-career-operating-system', 'rehearsal-beats-intuition'],
    social: {
      linkedin: 'Career software holds decisions that shape decades — and most of it looks like tax forms.\n\nCinematic UX isn\'t decoration. It\'s a signal that the system respects the stakes. Motion earns its place. Composition beats load time.',
      x:        '🧵 Career software holds decisions that shape decades.\n\nMost of it looks like tax forms.\n\nCinematic UX isn\'t decoration. It\'s a signal that someone knew what was at stake.\n\nMotion under 300ms. Paint under 1s. The cinema is in the composition.',
      threads:  'Cinematic UX in career software isn\'t decoration. It\'s a signal.',
    },
    newsletter: {
      subject: 'Why cinematic UX matters',
      preheader: 'Beauty is a signal.',
      hook: 'Career software holds decisions that shape decades — and most of it looks like a tax form. Here\'s why we built ours differently.',
    },
  },
  {
    slug: 'the-offer-negotiation-playbook',
    title: 'The Offer Negotiation Playbook — 5 Moves That Move the Number',
    seoTitle: 'The Offer Negotiation Playbook',
    description: 'Most candidates negotiate once, badly. Here\'s a 5-move playbook that reliably moves the number without burning the relationship.',
    category: 'interview',
    tags: ['offers', 'negotiation', 'compensation', 'salary'],
    publishedAt: '2026-08-14',
    updatedAt:   '2026-08-14',
    readMinutes: 7,
    author: 'The Not Cooked Jobs Team',
    hero: { eyebrow: 'Offers · Negotiation', title: 'Five moves', emphasis: 'that move the number.', tone: 'gold' },
    sections: [
      { h2: 'Move 1 — anchor with a range, not a number', body: [
        'A single number invites a single counter. A range invites a conversation. “Based on my research and where I\'d have the most impact, I\'m thinking $X–$Y.” That\'s three things: research, impact, honesty.',
      ]},
      { h2: 'Move 2 — sell the joint outcome', body: [
        'Never say “I need”. Always say “what would help me do my best work here”. Negotiation is not you vs them. It\'s both of you vs the wrong offer.',
      ]},
      { h2: 'Move 3 — negotiate the whole envelope', body: [
        'Base salary. Sign-on. Equity refresh. Bonus target. Relocation. Start date. Title. Every one of these is negotiable. Some are easier to move than base.',
      ]},
      { h2: 'Move 4 — use the silence', body: [
        'After you counter, stop talking. Let the recruiter reply. Silence is uncomfortable — which is exactly why it works.',
      ]},
      { h2: 'Move 5 — close with a decision, not a delay', body: [
        'When the number lands, decide fast and communicate fast. Slow-rolling a good offer erodes goodwill. Fast, clear yes/no builds it.',
      ]},
    ],
    faqs: [
      { q: 'Do I need a competing offer?', a: 'It helps but is not required. Data, research, and impact framing move numbers on their own.' },
      { q: 'What if they say the offer is final?', a: 'Ask what would need to be true for it to move. If nothing would move it, ask about the non-cash levers.' },
      { q: 'Will negotiating cost me the offer?', a: 'Almost never. What kills offers is disrespect — not negotiation.' },
    ],
    related: ['rehearsal-beats-intuition', 'the-career-operating-system'],
    social: {
      linkedin: 'Most candidates negotiate once, badly. Here\'s a 5-move playbook that reliably moves the number without burning the relationship.\n\n1. Anchor with a range\n2. Sell the joint outcome\n3. Negotiate the whole envelope\n4. Use the silence\n5. Close with a decision',
      x:        '🧵 5 negotiation moves that actually move the number:\n\n1. Anchor with a range, not a number\n2. “What would help me do my best work here”\n3. Negotiate the whole envelope\n4. Use the silence\n5. Close fast — decisions build goodwill',
      threads:  'Silence is the most under-used negotiation move.',
    },
    newsletter: {
      subject: '5 negotiation moves that move the number',
      preheader: 'A playbook that doesn\'t burn the relationship.',
      hook: 'Most candidates negotiate once, badly. Here are five moves that reliably move the number — without burning the offer.',
    },
  },
  {
    slug: 'the-first-90-days-in-a-new-role',
    title: 'The First 90 Days in a New Role — A Career OS Playbook',
    seoTitle: 'The First 90 Days in a New Role',
    description: 'Your first 90 days set the ceiling for the next 900. Here\'s the Career OS playbook we run with every Early Member.',
    category: 'careers',
    tags: ['onboarding', '90 days', 'new role', 'career growth'],
    publishedAt: '2026-08-14',
    updatedAt:   '2026-08-14',
    readMinutes: 6,
    author: 'The Not Cooked Jobs Team',
    hero: { eyebrow: 'Careers · Growth', title: 'The first', emphasis: '90 days.', tone: 'purple' },
    sections: [
      { h2: 'Days 0–30 — Listen more than you talk', body: [
        'Meet every stakeholder your role touches. Ask what “good” looks like from their seat. Take notes. Do not propose changes yet. You are building a map, not planting flags.',
      ]},
      { h2: 'Days 30–60 — Ship one visible win', body: [
        'One well-scoped, high-visibility win beats five half-shipped experiments. Pick something your manager cares about, ship it end-to-end, and tell the story clearly.',
      ]},
      { h2: 'Days 60–90 — Publish your operating rhythm', body: [
        'Weekly note, monthly retro, quarterly plan. Publish your rhythm so people know what to expect from you. Predictability is a leadership move.',
      ]},
      { h2: 'What to avoid', body: [
        'Over-committing in week one. Rewriting other people\'s systems before you understand them. Ignoring the political map — every org has one.',
      ]},
    ],
    faqs: [
      { q: 'What if my manager is absent?', a: 'Build peer relationships. Skip-levels. Your first 90 days survive an absent manager if your network is wide.' },
      { q: 'When can I propose big changes?', a: 'Day 61. Wait until you have context and a win. Big changes without either land badly.' },
    ],
    related: ['rehearsal-beats-intuition', 'the-offer-negotiation-playbook'],
    social: {
      linkedin: 'Your first 90 days set the ceiling for the next 900.\n\n0–30: Listen. Map. Do not plant flags.\n30–60: One visible win, well-scoped, told clearly.\n60–90: Publish your rhythm. Weekly note, monthly retro, quarterly plan.\n\nPredictability is a leadership move.',
      x:        '🧵 The first 90 days set the ceiling for the next 900.\n\n0–30: Listen. Map. Don\'t plant flags.\n30–60: One visible win.\n60–90: Publish your rhythm.\n\nPredictability > pyrotechnics.',
      threads:  'The first 90 days set the ceiling. Listen. Ship one win. Publish your rhythm.',
    },
    newsletter: {
      subject: 'Your first 90 days set the ceiling',
      preheader: 'A playbook we run with every Early Member.',
      hook: 'Your first 90 days set the ceiling for the next 900. Here\'s the playbook we run with every Early Member.',
    },
  },
]

// Helpers
export const getBySlug = (slug) => ARTICLES.find(a => a.slug === slug)
export const listByCategory = (cat) => ARTICLES.filter(a => a.category === cat)
export const listAll = () => [...ARTICLES].sort((a, b) => (a.publishedAt < b.publishedAt ? 1 : -1))
export const listRelated = (slug) => {
  const a = getBySlug(slug); if (!a) return []
  return (a.related || []).map(getBySlug).filter(Boolean)
}
export const listTags = () => Array.from(new Set(ARTICLES.flatMap(a => a.tags || []))).sort()
export const searchArticles = (q) => {
  const s = (q || '').trim().toLowerCase(); if (!s) return listAll()
  return listAll().filter(a =>
    a.title.toLowerCase().includes(s) ||
    a.description.toLowerCase().includes(s) ||
    (a.tags || []).some(t => t.toLowerCase().includes(s))
  )
}
