// Practical guides: interview answers, the STAR method, an ATS-friendly resume format, job description keywords, a video interview checklist,
// salary expectations, why you are leaving a job, career gaps and follow-up emails.
//
// Same shape as the articles in content/articles.js, and they are spread into ARTICLES there, so the blog, the sitemap, the RSS feed and the
// share cards read them like any other article. Written to be useful on their own and to say no more than the product does:
//   - every example answer is an illustration of a shape, labelled as one, with no invented statistics;
//   - nothing quotes a price, a number of days or a count of anything about the product (the call to action on the article page reads the
//     plan catalog through freePlanPromise());
//   - the AI interviewer is called an AI interviewer, and it is described as practice that does not promise a job.
// tests/seo/search-snippets.mjs checks the search title (42 characters or fewer) and the description (70 to 160 characters).

export const GUIDE_ARTICLES = [
  {
    slug: 'tell-me-about-yourself-answer',
    title: 'Tell Me About Yourself: A Simple Answer Structure, With Examples',
    seoTitle: 'Tell Me About Yourself: Answer Structure',
    description: `A simple present, past, future structure for "tell me about yourself", with three short example answers and the mistakes that waste the opening minute.`,
    category: 'interview',
    tags: ['interview questions', 'tell me about yourself', 'interview answers', 'freshers'],
    publishedAt: '2026-11-11',
    updatedAt:   '2026-11-11',
    readMinutes: 4,
    author: 'The Not Cooked Jobs Team',
    hero: { eyebrow: 'Interviews · Answers', title: 'Tell me about', emphasis: 'yourself.', tone: 'purple' },
    sections: [
      { h2: `What the interviewer is really asking`, body: [
        `The question sounds casual, but it is usually the first real question of the interview, and it sets the direction for the next twenty minutes. The interviewer wants a short, relevant picture of who you are professionally and why you are in the room. They do not want your life story, and they have already read your resume.`,
        `A good answer takes about a minute, rarely more than ninety seconds. It points at the role you are interviewing for and leaves the interviewer with two or three things worth asking about next.`,
      ]},
      { h2: `A simple structure: present, past, future`, body: [
        `Present: say what you do now in one sentence, with a detail that matters for this role. For example, "I am a marketing executive handling email and social campaigns for a retail brand."`,
        `Past: pick two or three steps from your history that explain how you got here and that support the role you want. Choose what is relevant, not everything. At least one of them should include a result you can state in a few words.`,
        `Future: say why this role, at this company, is the logical next step. One sentence is enough. It shows that you have read the job description and that you are choosing, not just applying.`,
      ]},
      { h2: `Example for a fresher`, body: [
        `This is an illustration of the shape, not a script to memorise.`,
        `"I recently finished my B.Tech in computer science. For my final-year project I built a small web app that lets students swap lecture notes, and I handled the backend and the database. Before that I did a three-month internship where I fixed bugs in a customer portal, which is where I learned to read someone else's code. I am looking for a first role where I can keep building backend features and learn from a team that reviews code carefully, and that is why this position stood out."`,
      ]},
      { h2: `Example for an experienced professional`, body: [
        `"I manage operations for a regional logistics company. Over the last six years I moved from handling daily dispatch to owning the full delivery process for our largest customers. In my last role I took over a route that was regularly late and, by changing how we scheduled pickups, brought it back to on-time delivery within a quarter. I am now looking for a role with a larger network and a bigger team, and this position asks for exactly the mix of planning and people management I enjoy."`,
        `Notice that the answer names one concrete thing that happened. Specifics are what make an answer memorable.`,
      ]},
      { h2: `Example for a career switcher`, body: [
        `"For six years I taught mathematics at a secondary school. Along the way I started analysing exam results for our department in spreadsheets, and later learned SQL and Python in evening courses to do it properly. That work led to a dashboard the school still uses to track students who need extra support. I want to do that kind of work full time, and this analyst role is close to what I already do, with larger datasets and a team to learn from."`,
        `A switcher's answer should explain the link between the old work and the new role in the first half minute. Do not apologise for the change.`,
      ]},
      { h2: `Mistakes that waste the opening`, body: [
        `Reciting the resume in order, from the first job to the last. The interviewer has already read it.`,
        `Starting in childhood or school. Start where your professional story begins to matter for this role.`,
        `Listing adjectives about yourself, such as "hard-working" and "a team player", with nothing behind them. Replace each with one example.`,
        `Running long. If you are past ninety seconds, cut the oldest part of the past section first.`,
        `Ending without a direction. Finish with why you are here, so the interviewer knows what to ask next.`,
      ]},
      { h2: `How to practise it`, body: [
        `Write your answer in three short paragraphs, one for each part. Then say it aloud and time it. Record yourself on your phone and listen for filler words and for any sentence that sounds like a line from a resume.`,
        `Practise on camera at least once. Many people sound natural when talking and stiff in front of a lens, and the opening answer is where nerves show most. Not Cooked Jobs has video interview practice with a live AI interviewer. It is practice, and it does not promise a job. This question is a good first one to try.`,
      ]},
    ],
    faqs: [
      { q: `How long should the answer be?`, a: `About sixty to ninety seconds. Shorter is fine if it is clear. Longer usually means you are retelling the resume.` },
      { q: `Should I mention personal interests?`, a: `Only briefly, and only if they connect to the role or the team. One short line at the end is enough.` },
      { q: `Is it the same as "walk me through your resume"?`, a: `Not quite. "Walk me through your resume" invites a more chronological answer. "Tell me about yourself" is open, so lead with the present and with the parts of your history that matter for this role.` },
    ],
    related: ['star-method-interview-answers', 'video-interview-preparation-checklist'],
    social: {
      linkedin: `The question sounds easy and still trips people up: tell me about yourself.\n\nA simple structure: present, past, future. About a minute. One concrete result.\n\nThree short examples, for a fresher, an experienced professional and a career switcher, in the new guide.`,
      x:        `Tell me about yourself: present, past, future, in about a minute, with one concrete result. Three short examples in the new guide.`,
      threads:  `A simple structure for the first interview question: present, past, future. Three examples in the guide.`,
    },
    newsletter: {
      subject: 'Tell me about yourself',
      preheader: 'A simple answer structure with three examples.',
      hook: 'Present, past, future, in about a minute. Three short examples and the mistakes to avoid.',
    },
  },
  {
    slug: 'star-method-interview-answers',
    title: 'The STAR Method: How to Answer Behavioural Interview Questions',
    seoTitle: 'The STAR Method, With Worked Examples',
    description: `STAR stands for situation, task, action and result. See it on a real question, a weak answer next to a strong one, and how to build a story bank.`,
    category: 'interview',
    tags: ['star method', 'behavioural interview', 'interview questions', 'interview answers'],
    publishedAt: '2026-11-11',
    updatedAt:   '2026-11-11',
    readMinutes: 3,
    author: 'The Not Cooked Jobs Team',
    hero: { eyebrow: 'Interviews · Method', title: 'The STAR', emphasis: 'method.', tone: 'purple' },
    sections: [
      { h2: `What behavioural questions test`, body: [
        `Questions that begin with "Tell me about a time when..." ask what you actually did in a real situation, because past behaviour is the evidence an interviewer has. The STAR method is a way to keep your answer short, ordered and specific.`,
      ]},
      { h2: `STAR in four lines`, body: [
        `Situation: the context, in one or two sentences.`,
        `Task: your responsibility in that situation.`,
        `Action: what you did, step by step, in the first person.`,
        `Result: what happened, with a number or a clear outcome, and what you learned.`,
        `Keep Situation and Task short. They set the stage, and they are not the answer. Spend most of your time on Action and Result.`,
      ]},
      { h2: `A weak answer and a strong one`, body: [
        `Question: "Tell me about a time you disagreed with a colleague."`,
        `Weak: "We had a disagreement about the design, but in the end we talked and it worked out. I think communication is very important."`,
        `Strong: "In my last project, a teammate and I disagreed on whether to build the report export before or after launch. I owned the delivery date, so I needed a decision we could both defend. I wrote down what each option would cost in days and what it would risk, shared it with both of us and our lead, and proposed building a simple CSV export first. We shipped on time with the CSV, and the full export followed two weeks later. We now use the same short comparison for scope decisions."`,
        `The strong answer is specific, says "I", shows a decision and ends with an outcome. The names and numbers here are invented for illustration. Use your own.`,
      ]},
      { h2: `Build a story bank`, body: [
        `Prepare five or six real stories and note which skills each one shows: a conflict, a failure, a deadline under pressure, a piece of leadership, a time you learned something quickly, a time you helped a customer or a colleague. Most behavioural questions can be answered with one of these, adjusted a little.`,
        `Write each story as four lines, one per letter, and keep a number in the Result wherever you honestly can.`,
      ]},
      { h2: `Common mistakes`, body: [
        `Too much Situation. The interviewer needs a sentence or two, not the history of the project.`,
        `Saying "we" throughout, so the interviewer cannot see your part.`,
        `No result, or a vague one such as "it went well".`,
        `An invented story. Follow-up questions expose it quickly.`,
        `A story where you are the hero and everyone else is the problem.`,
      ]},
      { h2: `Practise out loud`, body: [
        `Say each story aloud and time it. About two minutes is a good ceiling. Then ask a friend to push back with the follow-ups real interviewers use: "What would you do differently?" and "What was your exact role?"`,
        `Not Cooked Jobs has video interview practice with a live AI interviewer that usually follows up on a thin answer, and a report with scores afterwards. It is practice, and it does not promise a job.`,
      ]},
    ],
    faqs: [
      { q: `Is STAR only for behavioural questions?`, a: `It is built for them, but the same order works for technical stories, such as how you fixed a production issue.` },
      { q: `How many stories do I need?`, a: `Five or six real ones are usually enough, because each can answer several different questions.` },
      { q: `What if I have no work experience?`, a: `Use college projects, internships, volunteering, sports or family responsibilities. The interviewer wants evidence of how you behave, not a job title.` },
    ],
    related: ['tell-me-about-yourself-answer', 'why-are-you-leaving-your-job-answer'],
    social: {
      linkedin: `Behavioural questions test what you actually did. The STAR method keeps the answer short and specific: situation, task, action, result.\n\nThe new guide has a weak answer next to a strong one, and a simple way to build a story bank of five or six real stories.`,
      x:        `STAR in four lines: situation, task, action, result. A weak answer next to a strong one, and how to build a story bank, in the new guide.`,
      threads:  `Most behavioural questions can be answered with five or six real stories. Here is how to build them with STAR.`,
    },
    newsletter: {
      subject: 'The STAR method, with worked examples',
      preheader: 'A weak answer next to a strong one.',
      hook: 'Situation, task, action, result, and a story bank of five or six real stories.',
    },
  },
  {
    slug: 'ats-friendly-resume-format',
    title: 'ATS-Friendly Resume Format: What to Do and What to Avoid',
    seoTitle: 'ATS-Friendly Resume Format Checklist',
    description: `A plain checklist for an ATS-friendly resume: layout, headings, fonts, file type, keywords and numbers, and the one thing no checker can tell you.`,
    category: 'resume',
    tags: ['ats', 'resume format', 'resume', 'applicant tracking system'],
    publishedAt: '2026-11-11',
    updatedAt:   '2026-11-11',
    readMinutes: 3,
    author: 'The Not Cooked Jobs Team',
    hero: { eyebrow: 'Resume · ATS', title: 'An ATS-friendly', emphasis: 'resume.', tone: 'gold' },
    sections: [
      { h2: `What an ATS does with your resume`, body: [
        `An applicant tracking system (ATS) is software that employers use to collect applications, read the text of each resume into fields, and let recruiters search and filter them. It does not read the way a person does. It extracts text, and some layout choices make that extraction untidy.`,
        `There is no single ATS and no official pass mark. Every employer uses a different system with different settings, so treat this checklist as a way to avoid common problems, not as a guarantee.`,
      ]},
      { h2: `Layout that parses cleanly`, body: [
        `Use one column. Multi-column layouts can make the text come out in the wrong order.`,
        `Use standard section headings: Summary, Experience, Skills, Education. Creative headings are harder for software to recognise.`,
        `Use plain bullets, and keep text out of text boxes, images and icons. Skill ratings drawn as bars or dots carry no readable text.`,
        `Put your contact details in the main body of the page, not only in the header or footer, because some systems skip those areas.`,
        `Keep dates in one consistent format, and use one common font family at a readable size.`,
      ]},
      { h2: `File type`, body: [
        `If the application tells you which format to use, follow it. If it does not, a text-based PDF or a DOCX file works with most systems. Avoid a scanned image, or a PDF made from a photo, because there is no text to extract.`,
        `A quick test: open your file, select all, copy, and paste into a plain text editor. If the text comes out in a sensible order, the file is probably readable.`,
      ]},
      { h2: `Keywords: match the job, in your own words`, body: [
        `Read the job description and note the skills, tools and responsibilities it repeats. Where they are true for you, use the same words in your summary, your skills list and your experience bullets.`,
        `Do not paste a keyword list in white text or repeat a term to inflate a count. A recruiter sees the plain text, and it hurts you. Write both the full term and the acronym once, for example "search engine optimisation (SEO)".`,
      ]},
      { h2: `Numbers make bullets easier to judge`, body: [
        `A bullet with a number gives a recruiter something to check. "Reduced report preparation time from two days to four hours" is clearer than "Improved reporting efficiency". If you do not know an exact figure, use an honest range or leave the number out. Do not invent one.`,
      ]},
      { h2: `Check your own resume in two minutes`, body: [
        `The free ATS check on Not Cooked Jobs asks five questions: is the resume parseable, how many of the job description's keywords it covers, are the standard sections present, how many bullets carry numbers, and does your latest role match the role you want. It uses a plain points formula, so the same answers always give the same score and you can see what each answer adds.`,
        `It is an estimate from your own answers, not a scan of your actual resume. A full scan reads your actual resume against a real job description, which is what the ATS check inside Not Cooked Jobs does. The Pricing page shows what each plan includes.`,
      ]},
      { h2: `What no checker can tell you`, body: [
        `A resume that parses cleanly is only the entry ticket. A recruiter still reads it, and what they look for is evidence that you can do the job. Spend more of your time on clear, specific bullets than on formatting tricks.`,
      ]},
    ],
    faqs: [
      { q: `Do ATS reject resumes automatically?`, a: `It depends on how the employer has set the system up. Some let employers filter on answers or keywords, and many mainly store and organise applications for recruiters to review. Do not assume either way. Write for a clean parse and for a human reader.` },
      { q: `Should I use a resume template from a design tool?`, a: `Be careful with templates that use columns, icons, text boxes or images. If you use one, export a text-based file and check that you can copy the text out in order.` },
      { q: `Is 100 the goal for an ATS score?`, a: `No. There is no official pass mark, because every company's system works differently. Use a score to decide what to fix first, not as a pass or fail.` },
    ],
    related: ['how-ats-really-works', 'job-description-keywords-for-resume'],
    social: {
      linkedin: `A strong resume can still be hard for software to read.\n\nThe new guide is a plain checklist: one column, standard headings, a text-based file, honest keywords and bullets with numbers. There is no official pass mark, so it is a way to avoid common problems, not a guarantee.`,
      x:        `A plain checklist for an ATS-friendly resume: layout, headings, file type, keywords and numbers. No official pass mark, so use it to avoid common problems.`,
      threads:  `One column, standard headings, a text-based file, honest keywords. A plain ATS-friendly resume checklist.`,
    },
    newsletter: {
      subject: 'An ATS-friendly resume checklist',
      preheader: 'Layout, headings, file type, keywords and numbers.',
      hook: 'A plain checklist for avoiding the common parsing problems, and the one thing no checker can tell you.',
    },
  },
  {
    slug: 'job-description-keywords-for-resume',
    title: 'How to Pull Keywords From a Job Description for Your Resume',
    seoTitle: 'Job Description Keywords for Your Resume',
    description: `A step-by-step way to read a job description, list the skills and tools it asks for, and place them in your resume honestly, without stuffing.`,
    category: 'resume',
    tags: ['resume keywords', 'job description', 'ats', 'resume tailoring'],
    publishedAt: '2026-11-11',
    updatedAt:   '2026-11-11',
    readMinutes: 3,
    author: 'The Not Cooked Jobs Team',
    hero: { eyebrow: 'Resume · Keywords', title: 'Keywords from a', emphasis: 'job description.', tone: 'gold' },
    sections: [
      { h2: `Why keywords matter, and why stuffing does not work`, body: [
        `Recruiters and applicant tracking systems both search resumes for the words in the job description. If you have the skill but describe it in different words, you can be missed. The fix is to use the employer's words where they are true for you, not to add words that are not.`,
      ]},
      { h2: `Step 1: mark three groups in the job description`, body: [
        `Paste the job description into a document and highlight three groups in different colours.`,
        `Required skills and tools: the ones under "requirements", and any that appear several times.`,
        `Responsibilities: the verbs, such as manage, build, analyse and present.`,
        `Context: the industry, the type of customer, the size of the team.`,
      ]},
      { h2: `Step 2: write the list in plain words`, body: [
        `Make a short list, ideally ten to fifteen items. Merge synonyms: "stakeholder management" and "working with stakeholders" are one item. Keep both the acronym and the spelled-out form where both are common.`,
      ]},
      { h2: `Step 3: check each item against your real experience`, body: [
        `Put a tick beside the items you can support with an example, a half-tick beside the ones you have done a little, and a cross beside the ones you have not done. Only the ticks and half-ticks belong on your resume.`,
        `If many items are crosses, the role may be a stretch. That is worth knowing before you apply, not after.`,
      ]},
      { h2: `Step 4: place the words where they will be read`, body: [
        `Use them in your summary (two or three lines), your skills section and, above all, your experience bullets. A skill that appears only in a skills list tells the reader nothing. A skill that appears in a bullet, with context and a result, is evidence.`,
        `Illustration. Before: "Worked on dashboards." After: "Built weekly sales dashboards in Power BI for four regional managers, cutting manual reporting from a day to an hour." Use your own facts, and only ones you can explain in an interview.`,
      ]},
      { h2: `Step 5: read it as a person`, body: [
        `Read the finished resume aloud. If a sentence sounds like a list of keywords with no meaning, rewrite it. The resume is for a recruiter first, and the words only help if the rest makes sense.`,
      ]},
      { h2: `A quick way to see how much you cover`, body: [
        `The free ATS check on Not Cooked Jobs has a keyword coverage question: you enter the share of the job description's keywords that your resume covers, and the check shows how that moves a rough ATS-readiness estimate. It is an estimate from your own answers, not a scan of your resume.`,
      ]},
    ],
    faqs: [
      { q: `How many keywords should a resume have?`, a: `There is no number to hit. Cover the main skills and tools from the job description that are true for you, and write them in natural sentences.` },
      { q: `Should I tailor the resume for every job?`, a: `Tailor the summary and the first few bullets for roles you really want. A few honest changes are better than a full rewrite you cannot keep up with.` },
      { q: `What about skills I do not have yet?`, a: `Leave them off. If you are learning one, you can say so only if it is true and you can name a concrete step, such as a course or a project.` },
    ],
    related: ['ats-friendly-resume-format', 'how-ats-really-works'],
    social: {
      linkedin: `Recruiters and software both search resumes for the words in the job description. If you have the skill but describe it differently, you can be missed.\n\nThe new guide shows a five-step way to pull the keywords from a job description and place them honestly, without stuffing.`,
      x:        `Five steps to pull keywords from a job description and use them honestly in your resume. No stuffing.`,
      threads:  `Use the employer's words where they are true for you. A five-step method in the new guide.`,
    },
    newsletter: {
      subject: 'Keywords from a job description',
      preheader: 'A five-step method, with no stuffing.',
      hook: 'Mark, list, check, place, read. A simple way to use the job description honestly.',
    },
  },
  {
    slug: 'video-interview-preparation-checklist',
    title: 'Video Interview Preparation: A Practical Checklist',
    seoTitle: 'Video Interview Preparation Checklist',
    description: `A practical checklist for a video interview: device and connection, camera and light, sound, background, notes, eye contact, and a rehearsal on camera.`,
    category: 'interview',
    tags: ['video interview', 'interview preparation', 'online interview', 'interview tips'],
    publishedAt: '2026-11-11',
    updatedAt:   '2026-11-11',
    readMinutes: 3,
    author: 'The Not Cooked Jobs Team',
    hero: { eyebrow: 'Interviews · Video', title: 'Video interview', emphasis: 'checklist.', tone: 'purple' },
    sections: [
      { h2: `Why video interviews feel different`, body: [
        `On a call you cannot read the room the way you can in person. A small delay in the connection makes people talk over each other, and looking at a screen is not the same as looking at a person. Most of what goes wrong is practical, and most of it can be fixed in advance.`,
      ]},
      { h2: `The day before`, body: [
        `Test the link and the platform (Zoom, Teams, Google Meet or the employer's own tool) with a friend. Install updates early, not an hour before.`,
        `Charge your laptop and keep the charger plugged in. Choose the room, and check it at the same time of day as the interview for light and noise.`,
        `Prepare a backup plan: a phone hotspot, and the recruiter's phone number or email in case you drop off.`,
      ]},
      { h2: `Camera and light`, body: [
        `Put the camera at eye level. A laptop on a stack of books works. Sit about an arm's length away so your head and shoulders show.`,
        `Put the main light in front of you, such as a window or a lamp behind the screen, and never behind you. Check for glare on glasses.`,
      ]},
      { h2: `Sound`, body: [
        `Poor audio hurts more than poor video. Use earphones with a microphone if you have them, close the windows, tell the people at home, and switch off notifications on every device.`,
        `If your connection is weak, ask whether you can turn your video off for part of the call. Many interviewers prefer that to a frozen picture.`,
      ]},
      { h2: `Background and what is on screen`, body: [
        `Use a plain, tidy background. A virtual background can clip your hair and shoulders, so test it first. Close other tabs and apps.`,
        `A short notes sheet beside the camera is fine. Reading full answers word for word is easy to spot and breaks the conversation.`,
      ]},
      { h2: `During the interview`, body: [
        `Look at the camera when you speak and at the screen when you listen. Pause for a moment before you answer, which avoids talking over a delay. Keep answers to about two minutes.`,
        `If the connection drops, rejoin immediately and say briefly what happened.`,
      ]},
      { h2: `Rehearse on camera first`, body: [
        `Nothing replaces one rehearsal on camera. Record yourself answering three questions, then watch the recording with the sound on and again with the sound off. You will spot habits you cannot feel, such as looking down or speaking too fast.`,
        `Not Cooked Jobs has video interview practice with a live AI interviewer and a report with scores afterwards. It is practice, and it does not promise a job.`,
      ]},
      { h2: `After the call`, body: [
        `Send a short thank-you note the same day, and write down what you would improve while it is fresh.`,
      ]},
    ],
    faqs: [
      { q: `Where should I look during a video interview?`, a: `At the camera when you speak, which feels like eye contact to the other person, and at the screen when you listen.` },
      { q: `Can I keep notes in front of me?`, a: `Yes. Short bullet points are fine. Reading full sentences is easy to spot.` },
      { q: `What if my internet drops?`, a: `Rejoin at once, apologise briefly and carry on. Having the recruiter's contact details ready helps if you cannot rejoin.` },
    ],
    related: ['rehearsal-beats-intuition', 'tell-me-about-yourself-answer'],
    social: {
      linkedin: `Most video interview problems are practical, and most can be fixed the day before: camera at eye level, light in front of you, clean audio, a backup plan.\n\nThe new guide is a plain checklist, plus one tip that matters more than the rest: rehearse once on camera.`,
      x:        `A practical video interview checklist: camera, light, sound, background, eye contact and one rehearsal on camera.`,
      threads:  `Camera at eye level, light in front of you, clean audio. A practical video interview checklist.`,
    },
    newsletter: {
      subject: 'A video interview checklist',
      preheader: 'Camera, light, sound, and one rehearsal on camera.',
      hook: 'Most video interview problems are practical and fixable the day before.',
    },
  },
  {
    slug: 'salary-expectations-interview-answer',
    title: 'How to Answer "What Are Your Salary Expectations?"',
    seoTitle: 'Answering Salary Expectation Questions',
    description: `How to answer a salary expectations question: research a range, say it calmly, deflect politely when it is early, and avoid the common traps.`,
    category: 'interview',
    tags: ['salary expectations', 'interview questions', 'salary negotiation', 'interview answers'],
    publishedAt: '2026-11-11',
    updatedAt:   '2026-11-11',
    readMinutes: 3,
    author: 'The Not Cooked Jobs Team',
    hero: { eyebrow: 'Interviews · Salary', title: 'Salary', emphasis: 'expectations.', tone: 'gold' },
    sections: [
      { h2: `Why they ask`, body: [
        `Recruiters usually ask early because they need to know whether your expectations and the budget for the role are in the same place. It saves time on both sides. It is not a trick, but how you answer can shape the offer that follows, so it is worth preparing.`,
      ]},
      { h2: `Do the research first`, body: [
        `Before the call, collect three kinds of evidence: pay ranges in postings for similar roles (some employers publish them), what people in comparable roles and cities report, and what a recruiter or a trusted contact in the field tells you.`,
        `Then settle three figures for yourself: the figure you would be happy with, the figure you would accept, and a floor below which you would say no. Your range should come from the market and your skills, not from what you earn today.`,
      ]},
      { h2: `Three ways to answer`, body: [
        `Give a range. "Based on what I have seen for similar roles, I am looking for between [low] and [high], depending on the full package. Is that in line with what you have planned?" Make the low end a figure you would accept, and the high end a little above your target. Then stop talking and let them respond.`,
        `Turn it back politely when it is early. "I would like to understand the role and the responsibilities a little better first. Could you share the range you have budgeted for this position?" Many recruiters will tell you. If they ask again, give your researched range.`,
        `When a form insists on a number. Enter a figure inside your range. If the field accepts text, "negotiable" is a fair answer, but some forms will not allow it.`,
      ]},
      { h2: `If they ask what you earn now`, body: [
        `Rules about asking for salary history differ by country and region, and employers handle it differently. If you are asked, you can say you would rather talk about the role and what you expect for it.`,
        `If you do choose to share your current pay, be accurate. Employers can ask for payslips or check with a previous employer, and a mismatch can cost you the offer. If you share it, include the whole package (fixed pay, variable pay, benefits) so the comparison is fair.`,
      ]},
      { h2: `Traps to avoid`, body: [
        `Naming a figure well below your research to seem agreeable. The first number said often becomes the starting point for everything after it.`,
        `Giving one rigid number with no room to talk. A range keeps the conversation open.`,
        `Apologising or hedging, as in "I know this is a lot, but...". Say it plainly.`,
        `Saying "anything is fine". It is rarely true, and it hands the decision to the other side.`,
        `Forgetting the rest of the package: variable pay, joining bonus, leave, notice-period arrangements, remote or hybrid work, and learning budget all have value.`,
      ]},
      { h2: `After you have an offer`, body: [
        `Once an offer is on the table, the conversation moves from expectations to negotiation, which has its own moves. The offer negotiation playbook on this site covers that stage.`,
      ]},
      { h2: `Practise saying the number`, body: [
        `Say your range aloud until it sounds like any other sentence. Rehearse the follow-up too, "Is that in line with your budget?", and then wait through the pause. It feels longer than it is.`,
        `Not Cooked Jobs has video interview practice with a live AI interviewer, which is a safe place to rehearse. It is practice, and it does not promise a job.`,
      ]},
    ],
    faqs: [
      { q: `Should I give a number first?`, a: `If you can learn their range first, do. If you have to go first, give a researched range whose low end you would accept.` },
      { q: `What if their budget is below my range?`, a: `Say what you are looking for, ask what flexibility there is in the rest of the package, and decide whether the role is worth it for other reasons. It is fine to say the numbers do not match and thank them for their time.` },
      { q: `Is it rude to ask for their range?`, a: `No. It is a reasonable question, and a recruiter who has a budget can usually share it.` },
    ],
    related: ['the-offer-negotiation-playbook', 'why-are-you-leaving-your-job-answer', 'star-method-interview-answers'],
    social: {
      linkedin: `"What are your salary expectations?" is easier when you have a range, a polite way to ask for theirs, and a plan for the form that insists on a number.\n\nThe new guide covers all three, plus the traps to avoid.`,
      x:        `The salary expectations question: research a range, say it calmly, and ask for their budget when it is early. Scripts and traps in the new guide.`,
      threads:  `Have a range, not a single number. Scripts for the salary expectations question in the new guide.`,
    },
    newsletter: {
      subject: 'Answering the salary expectations question',
      preheader: 'A range, a polite deflection and the traps to avoid.',
      hook: 'Research a range, say it calmly, and ask for their budget when it is early.',
    },
  },
  {
    slug: 'why-are-you-leaving-your-job-answer',
    title: 'Why Are You Leaving Your Job? How to Answer Calmly',
    seoTitle: 'Why Are You Leaving Your Job? Answers',
    description: `How to answer "why are you leaving your job" with a calm three-part formula, example answers for common situations, and what never to say.`,
    category: 'interview',
    tags: ['interview questions', 'leaving a job', 'interview answers', 'job change'],
    publishedAt: '2026-11-11',
    updatedAt:   '2026-11-11',
    readMinutes: 3,
    author: 'The Not Cooked Jobs Team',
    hero: { eyebrow: 'Interviews · Answers', title: 'Why are you', emphasis: 'leaving?', tone: 'purple' },
    sections: [
      { h2: `What the interviewer wants to know`, body: [
        `Behind this question are two quieter ones: will you carry the same problem into this job, and are your reasons a good fit for this role? A calm, short, forward-looking answer settles both.`,
      ]},
      { h2: `A three-part formula`, body: [
        `First, a neutral fact about your situation. Second, what you are looking for next. Third, why this role fits that. Keep the whole answer to about thirty seconds and end on the future, not the past.`,
      ]},
      { h2: `Examples for common situations`, body: [
        `These are illustrations of the shape. Use only what is true for you.`,
        `Growth: "I have learned a lot in my current team, and the next step is not available for a while. I am looking for more ownership of [area], and this role offers that."`,
        `A difficult manager or team: "My team and I had different ways of working, and I learned a lot from that. I am looking for a place with [what you value, such as clear priorities and regular feedback], and from what I have read, that is how this team works." Keep names and blame out of it.`,
        `A layoff or restructuring: "My team was affected by a restructuring. I am glad to share references who can speak to my work, and I am now looking for [role], which is close to what I did best." Say that it was not about performance only if that is true.`,
        `A change of direction: "I have enjoyed [current field], and over the last two years I have moved toward [new field] through [course or project]. I want to do that work full time."`,
        `Relocation or commute: "I am moving to [city], and I want a role there" or "The commute has become hard to sustain, and I am looking for a role closer to home or with a hybrid arrangement."`,
      ]},
      { h2: `If you were let go`, body: [
        `Be brief, factual and calm. Say what happened in one sentence, take responsibility for your part if that is fair, say what you learned, and move on to what you want next.`,
        `Do not invent a different reason. Employers can and do check, and a consistent, honest answer is far safer than a polished false one.`,
      ]},
      { h2: `What not to say`, body: [
        `Complaints about named people or about the company. Even when they are fair, they make you sound like a risk.`,
        `"I just need a change", with nothing behind it. Say what kind of change.`,
        `Pay alone, stated bluntly, as the reason. It can sound as if you would leave for the next higher offer. If pay is part of it, pair it with scope or growth.`,
        `Anything you would not want your current manager to hear. References and small industries make that line real.`,
      ]},
      { h2: `Practise it`, body: [
        `Write two versions: a shorter one for a recruiter call and a fuller one for the hiring manager. Say each aloud and time it. If it runs past forty-five seconds, cut the history.`,
        `Not Cooked Jobs has video interview practice with a live AI interviewer that usually follows up on a thin answer, so you can hear how a second question lands. It is practice, and it does not promise a job.`,
      ]},
    ],
    faqs: [
      { q: `Is it fine to say I was not learning anything new?`, a: `Yes, if you frame it as what you want next, such as more ownership or a wider scope, and not as a complaint about your employer.` },
      { q: `What if I was laid off?`, a: `Say so plainly and briefly. Layoffs are widely understood. Spend most of the answer on what you are looking for now.` },
      { q: `What if my reason is my manager?`, a: `Keep the blame out. Describe what you are looking for in a team or a manager, and let the contrast speak for itself.` },
    ],
    related: ['tell-me-about-yourself-answer', 'star-method-interview-answers', 'explain-a-career-gap'],
    social: {
      linkedin: `"Why are you leaving your job?" has two quieter questions behind it: will you bring the same problem here, and do your reasons fit this role?\n\nA three-part formula, five example answers and a list of what not to say are in the new guide.`,
      x:        `Why are you leaving your job? A neutral fact, what you want next, why this role fits. About thirty seconds. Examples in the new guide.`,
      threads:  `End the answer on the future, not the past. A three-part formula in the new guide.`,
    },
    newsletter: {
      subject: 'Why are you leaving your job?',
      preheader: 'A calm three-part answer and what not to say.',
      hook: 'A neutral fact, what you want next, and why this role fits. About thirty seconds.',
    },
  },
  {
    slug: 'explain-a-career-gap',
    title: 'How to Explain a Career Gap on Your Resume and in Interviews',
    seoTitle: 'How to Explain a Career Gap',
    description: `Explain a career gap with a short, honest answer: what to put on your resume, what to say in an interview, and how to show what you did or learned.`,
    category: 'careers',
    tags: ['career gap', 'resume gap', 'returning to work', 'interview answers'],
    publishedAt: '2026-11-11',
    updatedAt:   '2026-11-11',
    readMinutes: 4,
    author: 'The Not Cooked Jobs Team',
    hero: { eyebrow: 'Careers · Resume', title: 'Explaining a', emphasis: 'career gap.', tone: 'gold' },
    sections: [
      { h2: `A gap is a fact, not a verdict`, body: [
        `People step away from work for many reasons: caring for family, study, relocating, a layoff followed by a long search, health, or a business that did not work out. Interviewers have heard all of these. What they want is a clear, calm account and some evidence that you are ready now.`,
      ]},
      { h2: `On the resume`, body: [
        `Show your dates honestly. Years are enough for most roles, but do not stretch a job's dates to hide a gap, because employment checks can verify them.`,
        `If the gap is long enough to raise a question, one plain line in the timeline can answer it, such as "Career break, 2023 to 2024". You do not have to give the reason on the page.`,
        `List what you did in that time if it is real and relevant: freelance work, a course, a project, volunteering, or responsibilities that built skills like planning and coordination. Lead with a short summary of your strengths so the reader meets them before the dates.`,
      ]},
      { h2: `In the interview: a three-part answer`, body: [
        `What happened, in one sentence. For example: "I took a break to care for a family member" or "My role was affected by layoffs, and I took time to search carefully." You do not owe anyone private medical or family details. A short, truthful phrase is enough.`,
        `What you did or learned. For example: "During that time I finished a data analytics course and built two small projects."`,
        `Why you are ready now, and why this role. One sentence, in the present tense.`,
      ]},
      { h2: `Examples`, body: [
        `These are illustrations. Replace the details with your own, and keep only what is true.`,
        `Family care: "I stepped away for about a year to care for a family member. That is now settled, and I have been preparing to return by refreshing my skills in [skill] through [course or project]. I am looking for a role where I can [what you want to do]."`,
        `A layoff and a long search: "After my team was reduced, I chose to be selective instead of taking the first offer. I used the time to [specific learning or project], and this role is the kind of work I want to do next."`,
        `Study or exam preparation: "I spent a year preparing for [exam]. It did not lead where I hoped, and I took what I learned about structured work into [new direction]."`,
        `A venture that did not grow: "I tried building a small business in [area]. It did not grow the way I wanted, but I learned [specific skills, such as customer calls, bookkeeping or marketing], and I now want to apply them in a team."`,
      ]},
      { h2: `Keeping your skills current`, body: [
        `If you have been away for a while, one small, real piece of recent work helps more than a long list of courses: a short project, a certificate you can talk about, a few freelance tasks, or volunteering. List only what you can discuss in detail.`,
      ]},
      { h2: `What to avoid`, body: [
        `Apologising. A gap does not need an apology, only a clear answer.`,
        `Over-explaining. Five minutes of backstory makes the gap sound bigger than it is.`,
        `Inventing a job or a consulting role to fill the dates. It tends to come apart under follow-up questions or checks.`,
        `Blaming a former employer.`,
        `Saying nothing and hoping nobody notices. A short honest line does more for you than silence.`,
      ]},
      { h2: `Practise the answer`, body: [
        `Write the three parts, then say them aloud until they take under a minute and sound like you. Practise it on camera at least once.`,
        `Not Cooked Jobs has video interview practice with a live AI interviewer, which is a safe place to hear the question asked out loud. It is practice, and it does not promise a job.`,
      ]},
    ],
    faqs: [
      { q: `How long is too long for a gap?`, a: `There is no fixed number. A short gap between roles rarely needs an explanation. A longer one deserves a short, honest line and a recent example of your work.` },
      { q: `Do I have to share the real reason?`, a: `You do not have to share private details. A truthful short phrase, such as a family responsibility or a personal reason that is now settled, is enough. Do not invent a reason.` },
      { q: `Should I list freelance work or courses?`, a: `Yes, if they are real and relevant and you can talk about them in detail.` },
    ],
    related: ['why-are-you-leaving-your-job-answer', 'ats-friendly-resume-format', 'tell-me-about-yourself-answer'],
    social: {
      linkedin: `A career gap is a fact, not a verdict. What helps is a short, honest answer: what happened, what you did or learned, and why you are ready now.\n\nThe new guide has resume tips and four example answers for common situations.`,
      x:        `Explaining a career gap: one honest sentence, what you did or learned, and why you are ready now. Examples in the new guide.`,
      threads:  `A career gap needs a clear answer, not an apology. A three-part answer in the new guide.`,
    },
    newsletter: {
      subject: 'How to explain a career gap',
      preheader: 'A short, honest answer for your resume and your interviews.',
      hook: 'What happened, what you did or learned, and why you are ready now.',
    },
  },
  {
    slug: 'interview-follow-up-email',
    title: 'Interview Follow-Up Email: When to Send It and What to Say',
    seoTitle: 'Interview Follow-Up Email: What to Say',
    description: `When to send a thank-you or follow-up email after an interview, what to include, and three short templates for the day after, after silence, and after a no.`,
    category: 'interview',
    tags: ['follow-up email', 'thank you email', 'interview tips', 'after the interview'],
    publishedAt: '2026-11-11',
    updatedAt:   '2026-11-11',
    readMinutes: 3,
    author: 'The Not Cooked Jobs Team',
    hero: { eyebrow: 'Interviews · After', title: 'The follow-up', emphasis: 'email.', tone: 'purple' },
    sections: [
      { h2: `Why a short note is worth sending`, body: [
        `A follow-up will not rescue an interview that went badly, and a good interview rarely suffers from one. It is a courtesy, it keeps your name in front of the interviewer, and it gives you a chance to add a point you forgot or to answer something more clearly.`,
      ]},
      { h2: `When to send it`, body: [
        `A thank-you note: the same day, or the next morning.`,
        `A status check: after the date they gave you for a decision has passed, plus a day or two. If they gave no date, wait about a week.`,
        `If there is still no reply, send one more polite message after another week, and then move on. Do not message every day.`,
      ]},
      { h2: `What a good thank-you contains`, body: [
        `Four parts: thank them by name; mention one specific thing from the conversation, so the note could not be copied to anyone else; add one sentence connecting your experience to a need they described; and close warmly with a clear next step.`,
        `Keep it under about a hundred and twenty words, and proofread the names and the company name twice.`,
      ]},
      { h2: `Template: after the interview`, body: [
        `These are illustrations. Rewrite them in your own voice.`,
        `"Hi [name], thank you for your time today. I enjoyed hearing about [specific thing]. It reminded me of [short example from your work], and I would be glad to bring that experience to this role. Please let me know if I can share anything else. Best regards, [your name]."`,
      ]},
      { h2: `Template: after the decision date has passed`, body: [
        `"Hi [name], I hope you are well. I wanted to check whether there is an update on the [role] position. I remain very interested and am happy to share anything that would help. Thank you, [your name]."`,
      ]},
      { h2: `Template: after you hear it is a no`, body: [
        `"Hi [name], thank you for letting me know, and for the time you and the team gave me. I enjoyed learning about [specific thing], and I would be glad to stay in touch. If another role opens that fits my background, I would appreciate hearing about it. Best wishes, [your name]."`,
        `If you would like feedback, ask once, briefly, and accept silence gracefully if none comes.`,
      ]},
      { h2: `Mistakes to avoid`, body: [
        `Sending the same text to every interviewer. If you have each person's address, write a few lines for each, with one detail from your conversation with them.`,
        `A very long message, or one that retells the whole interview.`,
        `Attaching documents nobody asked for.`,
        `Chasing daily, or sounding annoyed when you do not hear back.`,
        `A wrong name or company name. It is the quickest way to undo a good impression.`,
      ]},
      { h2: `A follow-up is easier after a good interview`, body: [
        `The note matters less than the interview it follows, and the interview is the part you can rehearse. Not Cooked Jobs has video interview practice with a live AI interviewer and a report with scores afterwards. It is practice, and it does not promise a job.`,
      ]},
    ],
    faqs: [
      { q: `Should I email every interviewer?`, a: `If you have their addresses, a short note to each, with one detail specific to your conversation with them, is fine. Do not send identical copies.` },
      { q: `What if I only have the recruiter's address?`, a: `Send it to the recruiter and ask them to pass on your thanks to the team.` },
      { q: `Do I need a follow-up after a phone or video interview?`, a: `Yes. The same short note applies to any interview format.` },
    ],
    related: ['video-interview-preparation-checklist', 'the-offer-negotiation-playbook', 'star-method-interview-answers'],
    social: {
      linkedin: `A follow-up email will not rescue a bad interview, and a good one rarely suffers from it.\n\nThe new guide covers when to send a thank-you, when to check in, and what to say, with three short templates.`,
      x:        `When to send an interview thank-you, when to check in, and what to say. Three short templates in the new guide.`,
      threads:  `Keep the thank-you short, specific and the same day. Three templates in the new guide.`,
    },
    newsletter: {
      subject: 'The interview follow-up email',
      preheader: 'When to send it and what to say.',
      hook: 'Same day, one specific detail, under about a hundred and twenty words.',
    },
  },
]
