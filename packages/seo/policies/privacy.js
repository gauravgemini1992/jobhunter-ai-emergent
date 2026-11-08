// Privacy Policy. Plain data, no React.
//
// Every statement here describes what the code does today. The retention periods are read from
// services/maintenance/retention.policy.js (the same table the nightly sweep uses), so the text and the sweep cannot
// disagree; the list of service providers is checked against the integrations in tests/policy/policy-content.test.mjs.

import { RETENTION_POLICIES } from '@/services/maintenance/retention.policy'
import { B, P, PASSES, mail, operatorSentence, grievanceBlocks } from './_shared'

function days(collection) {
  const policy = RETENTION_POLICIES.find((p) => p.collection === collection)
  if (!policy) throw new Error(`privacy text refers to the retention policy of "${collection}", which is not in retention.policy.js`)
  return policy.maxAgeDays
}

export const privacy = {
  slug: 'privacy',
  title: 'Privacy Policy',
  summary: 'What personal data Not Cooked Jobs collects, why, who handles it, how long we keep it and how to use your rights.',
  updated: P.updated,
  glance: [
    { icon: 'file', title: 'What we keep', text: 'Your resume text, career profile, tracker, interviews, settings and the details you give us. Not the original resume file.', to: 'data-we-collect' },
    { icon: 'video', title: 'Only video is recorded', text: 'Video interviews are recorded. Text and voice interviews are not.', to: 'audio-video' },
    { icon: 'cookie', title: 'Analytics only if you accept', text: 'The analytics tools load only after you accept them, and you can change your choice from any footer.', to: 'cookies' },
    { icon: 'trash', title: 'Your data, your call', text: `Ask us to show, correct or delete your data. We answer within ${P.privacyRequestReplyDays} days.`, to: 'your-rights' },
  ],
  sections: [
    {
      id: 'about',
      heading: 'About this policy',
      blocks: [
        {
          type: 'p',
          text: `This Privacy Policy explains what personal data ${B.brand} collects, why we collect it, who handles it and what choices you have. It is written with the Digital Personal Data Protection Act, 2023 (the "DPDP Act"), the Information Technology Act, 2000 and the rules made under them in mind. By using the Service you agree to this policy. If you do not agree, please do not use the Service.`,
        },
        {
          type: 'p',
          text: `${operatorSentence()} For the purposes of the DPDP Act we are the Data Fiduciary for the personal data described here. Words such as "Service" mean what they mean in our [Terms of Service](/terms).`,
        },
      ],
    },
    {
      id: 'data-we-collect',
      heading: 'What we collect',
      blocks: [
        { type: 'p', text: 'We collect what you give us and what your use of the Service creates:' },
        {
          type: 'ul',
          items: [
            '**Sign-in details.** Clerk, our sign-in provider, holds your email address, name, profile picture and sign-in details. We keep your Clerk user ID with your data, and we read your email address from Clerk when we need to send you a message you have asked for.',
            '**Your details.** The first time you open the app after signing in, we ask for your full name and your mobile number. Both are required to use the app. We keep these in our own database, with a copy of your email address and sign-in name from Clerk, the dates of your first and latest visit, and the number of separate visits you have made. We also keep a record of what you agreed to: the Terms of Service and this policy, and your answer about offers by email, each with the date and the version of the wording you saw.',
            '**Resumes.** The text we extract from each resume you upload, with its file name, size, format and page count, the analysis we create, and the versions you save. We do not keep the original file. We read the text while we handle your upload, and only the text is saved.',
            '**Career profile.** A structured profile (roles, skills, education and similar) that AI extracts from your resume, and the target roles and preferences you set.',
            '**Jobs and applications.** The jobs you search for, save or mark as favourites, your saved searches, and the applications and offers you track, with the notes, dates and reminders you add.',
            '**Interviews.** The role, company and difficulty you choose, the questions asked, your answers as text, the scores and feedback, and, for video interviews, the recording and transcript described under Audio, video and recordings.',
            '**AI content.** Your messages to the career coach and what the AI tools write for you, such as rewrites, cover letters and roadmaps.',
            `**Payments.** The records that Razorpay sends us: payment and order ${PASSES ? '' : 'and subscription '}IDs, status, the type of payment method, amount, currency, the email address and phone number you gave at checkout and, depending on the method, details such as a UPI address or the last four digits and network of a card. We never receive your full card number, CVV, UPI PIN or net banking password.${PASSES ? ' We do not keep your card or UPI details for charging you again.' : ''}`,
            '**Usage and technical data.** Page visits (see Cookies and similar technology), crash reports, page speed measurements, a log of each AI request (the feature, provider, model, timing and size of the request, not its content), and the counters we need to apply your plan limits.',
            '**Settings and messages.** Your notification settings, the notifications we create for you, and the emails you send us.',
          ],
        },
        {
          type: 'p',
          text: 'You decide what to upload. Please do not put anything into the Service that your resume or your job search does not need, such as government ID numbers.',
        },
      ],
    },
    {
      id: 'audio-video',
      heading: 'Audio, video and recordings',
      blocks: [
        {
          type: 'p',
          text: "**Text and voice interviews.** A text interview uses only the text you type. In a voice interview your browser turns your speech into text and sends us the text of your answer. Some browsers do this with a service run by the browser's maker, under its own privacy terms. We do not make a recording in a text or voice interview. A separate live voice mode, when it is turned on, sends your microphone audio from your browser straight to OpenAI during the session, and we do not record it.",
        },
        {
          type: 'p',
          text: "**Video interviews.** If you choose a video interview and allow your browser to use your camera and microphone, the app records your camera and microphone for the whole interview and also makes a separate audio-only copy. When the interview ends, both are uploaded to our servers. We send the audio (or, if there is no separate audio copy, the recording itself) to OpenAI to make a transcript. The transcript is saved in our database in encrypted form, and you can read it in your interview report. While you answer, your browser also turns your speech into text, as in a voice interview, and some browsers do this with a service run by the browser's maker, under its own privacy terms.",
        },
        {
          type: 'p',
          text: '**Where recordings are kept.** Recording files are held in the memory of our application servers. We do not use a separate file-storage company for them. They are not built as a permanent archive, so a recording can be lost when our servers restart or are updated. The transcript and your interview report are kept in our database.',
        },
        {
          type: 'p',
          text: "**The interviewer's voice and face.** In a video interview with an animated interviewer, the questions are turned into speech by OpenAI's text-to-speech service. Where Simli is used, it receives that speech as audio, to move the interviewer's face. Simli does not receive your answers, your camera or your microphone.",
        },
        {
          type: 'p',
          text: `**Your choices.** You can choose a text or voice interview instead of video, and you can refuse the camera permission in your browser. You can ask us to delete a recording and its transcript by writing to ${mail('privacy')}. We will delete the stored file, the audio copy and the transcript. We keep no copy of the recording once it is deleted.`,
        },
      ],
    },
    {
      id: 'how-we-use',
      heading: 'How we use your data',
      blocks: [
        { type: 'p', text: 'We use your personal data to:' },
        {
          type: 'ul',
          items: [
            'run the features you ask for: analyse and rewrite your resume, match it against jobs, search for jobs, track applications and run practice interviews',
            'send your resume text, job descriptions, answers and messages to the AI providers listed below, so that they can produce your results',
            PASSES ? 'apply the limits of your plan, take payments and process refunds' : 'apply the limits of your plan, take payments and manage renewals and refunds',
            'send the messages you have asked for, such as reminders and notifications, and reply when you write to us',
            'know who uses the Service and reach you about your account, using your name, email address and mobile number',
            'send you occasional offers and product news by email, but only if you said yes to that',
            'keep the Service secure, prevent abuse and fraud, and find and fix errors',
            'understand in general how the Service is used, so that we can improve it',
            'meet our legal duties',
          ],
        },
        {
          type: 'p',
          text: `**Why we may do this.** We process your personal data because you have given your consent, by agreeing to the Terms of Service and this policy when you first sign in and by choosing to use a feature, and so that we can provide the Service you asked for. We record when you agreed and which version of the text you saw. Offers by email are a separate choice. The box for it is never ticked for you, you can leave it empty and still use the whole Service, and you can turn it off at any time in Settings, under Profile. You can withdraw your other consents at any time by writing to ${mail('privacy')}, and you can withdraw your consent to analytics cookies yourself, at any time, with the "Cookie settings" link at the bottom of every page. If you withdraw your consent to the data we need to run your account, we may no longer be able to provide the parts of the Service that need it.`,
        },
        {
          type: 'p',
          text: '**Your mobile number.** We use it only to reach you about your account, or when you ask us to. We do not use it for offers or product news. If we ever want to use it for anything else, we will ask you first.',
        },
        {
          type: 'p',
          text: '**We do not sell personal data.** We do not use your resume, job descriptions or interview answers to train or fine-tune AI models. We share your data only as this policy describes.',
        },
      ],
    },
    {
      id: 'service-providers',
      heading: 'Who handles your data for us',
      blocks: [
        {
          type: 'p',
          text: 'We use the companies below to run the Service. Each one receives only what it needs for its job, and handles it under its own terms and privacy policy.',
        },
        {
          type: 'table',
          head: ['Provider', 'What it does for us', 'What it receives'],
          rows: [
            ['Clerk', 'Sign-up, sign-in and account security', 'Your email address, name, profile picture and sign-in details'],
            ['MongoDB Atlas', 'The database where your account data is saved', 'Everything we store about you, except what Clerk and Razorpay hold'],
            ['Render', 'Hosting: runs the website and our servers', 'Whatever passes through the Service while it is handled. Its logs can include technical details of each request, such as the IP address'],
            ['OpenAI', 'AI language models, speech-to-text and text-to-speech', 'The text of your resume and of job descriptions, your answers and messages and, for video interviews, the audio of your recording'],
            ['Google Gemini', 'An alternative AI language model that we can use in place of OpenAI', 'The same kind of text that OpenAI receives, whenever Gemini is selected'],
            ['Simli', 'Moves the face of the AI interviewer in video interviews, where that option is on', "The interviewer's spoken questions as audio. It does not receive your answers, camera or microphone"],
            ['Razorpay', PASSES ? 'Takes payments and processes refunds' : 'Takes payments and manages renewals and refunds', 'Your payment details, which you enter on its checkout. We keep the payment records it sends us. See its [privacy policy](https://razorpay.com/privacy/)'],
            ['Resend', 'Sends the email messages we send you', 'Your email address and the message'],
            ['Sentry', 'Finds and reports crashes', 'The error message, the page address and your browser and device details. It runs whether or not you accept analytics cookies'],
            ['Google Analytics 4', 'Measures how the Service is used, only if you accept analytics cookies', 'The pages you view and your browser and device details, with your IP address anonymised'],
            ['Microsoft Clarity', 'Shows where people get stuck on a page, only if you accept analytics cookies. It starts only on our public pages, not in the signed-in app', 'How you move, click and scroll on a public page, and what is shown on the screen. If a visit carries on from a public page into the signed-in app, we ask Clarity to hide the text and form fields there'],
          ],
        },
        {
          type: 'p',
          text: 'We do not sell your data to anyone. We may also disclose data where the law or a court requires it, or to protect the safety, rights or property of our users or the Service. If we are ever sold, merged or reorganised, your data may pass to the new owner, who must keep to this policy.',
        },
      ],
    },
    {
      id: 'transfers',
      heading: 'Where your data goes',
      blocks: [
        {
          type: 'p',
          text: 'Some of these companies process data outside India, for example in the United States. By using the Service you consent to your personal data being transferred to and processed outside India for the purposes in this policy. The DPDP Act allows such transfers, except to a country that the Government of India restricts by notice.',
        },
      ],
    },
    {
      id: 'cookies',
      heading: 'Cookies and similar technology',
      blocks: [
        { type: 'p', text: 'Our [Cookie Policy](/cookies) has more detail. In short:' },
        {
          type: 'ul',
          items: [
            '**Essential.** Needed to sign you in and keep the Service secure. These are always on.',
            '**Analytics.** Google Analytics 4 and Microsoft Clarity load only if you accept analytics cookies in the banner. Google Analytics 4 anonymises IP addresses, and we switch off its advertising features. Microsoft Clarity starts only on our public pages, not in the signed-in app or on the sign-in pages. Your choice is saved in your browser, not on our servers. You can change it at any time with the "Cookie settings" link at the bottom of every page; turning analytics off tells both tools straight away, and from your next page view they are not loaded at all.',
            '**Marketing.** None are in use.',
          ],
        },
        {
          type: 'p',
          text: '**Page-visit records.** Whether or not you accept analytics cookies, our server keeps a basic record of each page view. It does not use cookies. It holds the page, whether it was the first page of your visit, the site you came from, the campaign tag in the link you used (if the link had one), your browser, device type and screen size, your language, your country (the country only, and only where our hosting provider reports it), your user ID if you are signed in, and a one-way hash of your IP address. It does not keep the IP address itself.',
        },
        {
          type: 'p',
          text: '**Error monitoring.** We use Sentry to find and fix crashes. It runs whether or not you accept analytics cookies, because it helps keep the Service working. It does not depend on your cookie choice. It receives the error message, the page address and your browser and device details.',
        },
      ],
    },
    {
      id: 'retention',
      heading: 'How long we keep data',
      blocks: [
        {
          type: 'p',
          text: 'Your account data, which is your resumes, profile, tracker, interviews, settings and the details you gave us when you signed in, is kept until you ask us to delete it. We do not remove accounts automatically when they are inactive.',
        },
        { type: 'p', text: 'Some records about how the Service is used are deleted automatically once they are older than the time shown:' },
        {
          type: 'table',
          head: ['Record', 'Kept for'],
          rows: [
            ['Page-visit records', `${days('visits')} days`],
            ['Log of AI requests (feature, provider, timing and size, not the content)', `${days('ai_usage')} days`],
            ['Crash reports from your browser', `${days('client_errors')} days`],
            ['Page speed measurements', `${days('perf_samples')} days`],
            ['Log of plan-limit checks and usage counts', `${days('audit_logs')} days`],
            ['Saved resume-check results kept to speed up repeat checks', `${days('ats_report_cache')} days`],
            ['Interview recordings and transcripts', 'No automatic deletion date yet. They are kept until you ask us to delete them'],
          ],
        },
        {
          type: 'p',
          text: 'We keep payment and subscription records for as long as we need them for accounting, tax and disputes, and as the law requires. When you ask us to delete your account, we delete your data from our database, including your name, mobile number and the record of what you agreed to, and close your sign-in account with Clerk, except for records that the law requires us to keep.',
        },
      ],
    },
    {
      id: 'security',
      heading: 'How we protect your data',
      blocks: [
        {
          type: 'ul',
          items: [
            'All traffic between your browser and the Service uses HTTPS.',
            'The text of your resumes, and the transcripts of recorded interviews, are encrypted with AES-256-GCM before they are saved.',
            'Your records are tied to your account, and the Service checks that a request comes from the owner before it returns anything.',
            'Requests are rate limited to slow down abuse.',
            'Payments are handled by Razorpay, so your card and bank details never reach our servers.',
            'Sign-in is handled by Clerk.',
          ],
        },
        {
          type: 'p',
          text: `No system is perfectly secure. Other data in our database, such as your tracker and notes, and the recording files, are protected by access controls and are not separately encrypted by us. If a personal data breach affects you, we will tell you and the Data Protection Board of India, as the law requires. To report a security problem, write to ${mail('security')}.`,
        },
      ],
    },
    {
      id: 'your-rights',
      heading: 'Your rights',
      blocks: [
        { type: 'p', text: 'Under the DPDP Act you have rights over your personal data. You can ask us to:' },
        {
          type: 'ul',
          items: [
            'tell you what personal data of yours we process, and who we share it with',
            'give you a copy of the data you provided',
            'correct or complete your data',
            'delete your data',
            'stop using your data, where you withdraw your consent',
            'name another person to use these rights for you if you die or cannot act',
          ],
        },
        {
          type: 'p',
          text: `You can change your name, your mobile number and your choice about offers yourself in Settings, under Profile. For anything else, write to ${mail('privacy')} from the email address on your account. There is no self-service export or delete button in the app yet, so we handle these requests by hand, and we answer within ${P.privacyRequestReplyDays} days. We may ask you to confirm that you are the account holder first.`,
        },
        {
          type: 'p',
          text: 'If you are not satisfied with our answer, write to the Grievance Officer below. If we do not resolve your complaint, you may approach the Data Protection Board of India, as the DPDP Act allows.',
        },
      ],
    },
    {
      id: 'children',
      heading: 'Children',
      blocks: [
        {
          type: 'p',
          text: `The Service is for people who are ${P.minAge} or older. Under the DPDP Act a person under ${P.minAge} is a child, and we do not knowingly collect personal data from children. If you think a child has made an account, write to ${mail('privacy')} and we will delete the account and its data.`,
        },
      ],
    },
    {
      id: 'changes',
      heading: 'Changes to this policy',
      blocks: [
        {
          type: 'p',
          text: 'We may update this policy, for example when we add a feature or a service provider, or when the law changes. The date at the top of this page shows when it last changed. If a change matters to you, we will tell you before it takes effect, and where the law requires it we will ask for your consent again.',
        },
      ],
    },
    {
      id: 'grievance-officer',
      heading: 'Grievance Officer',
      blocks: grievanceBlocks(),
    },
    {
      id: 'contact',
      heading: 'Contact',
      blocks: [
        {
          type: 'p',
          text: `Privacy questions and requests: ${mail('privacy')}. Other questions: ${mail('support')}. All our contact details are on the [Contact](/contact) page.`,
        },
      ],
    },
  ],
}

export default privacy
