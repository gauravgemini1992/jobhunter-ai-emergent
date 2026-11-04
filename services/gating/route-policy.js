// Route policy — the table of EVERY door of the API, and what stands in front of it.
//
// The whole API is one catch-all handler (app/api/[[...path]]/route.js). A DOOR is a place in it that says "this request is for route X":
// `route === '/jobs/search'`, `route.match(/^\/offers\/([^/]+)$/)`, or `route.startsWith('/admin/')`. Every door has exactly one line in this
// table, and the line says what decides who gets in:
//
//   public        open to anybody, signed in or not
//   secret        open, but only with a secret (the scheduler's bearer token, Razorpay's signature)
//   signed_in     any signed-in person on any plan; no plan tool is involved (reading and managing your own saved things)
//   admin         admins only (the guard sits at the top of the /admin/ block)
//   plan_use      a plan tool: in the plan, free days open, allowance left. ONE use is taken, and only after the work succeeded   (R18)
//   plan_access   a plan tool: in the plan and the free days open. Nothing is counted (the work is not the paid part)           (R18)
//   plan_before   a plan tool with the check that existed before R18: featureGate() first, consume() after the work
//   plan_soft     a plan tool that shapes the answer instead of refusing (Nova answers as the public guide, the briefing skips its polish)
//   own_guard     a guard of its own: job search, the Studio's scenes, the interview start (each explained on its line)
//   mixed         depends on the method or the sub-route: the line lists each part
//
// WHY THIS FILE EXISTS: the audit that found "no plan check" on the resume check, job search, resume builder and job tracker (docs/billing.md,
// section 2) found them by reading the handler by hand. Now the handler cannot grow a door nobody decided about:
// tests/billing/gating-coverage.test.mjs reads route.js, lists its doors, and fails when
//   * a door has no line here, or a line here has no door (a renamed or removed route);
//   * a line says the door is gated and its code has no such gate (a gate was lost), or its code has a gate this line does not declare;
//   * a use is taken before the work (it must be `planSettle` / `consume` AFTER the work, so a failed run costs nothing);
//   * a feature named here is not in the feature registry, or is missing from a plan of the catalog.
//
// ADDING A ROUTE: add its `if (route === ...)` to route.js, then ONE line here. Pick the kind that is true, not the one that is easy.
//
// INERT UNLESS SWITCHED ON: every R18 gate (plan_use, plan_access, plan_soft, own_guard for job search and the Studio) goes through planGuard()
// (services/gating/feature-gate.js), which refuses nothing, counts nothing, audits nothing and rate-limits nothing unless NCJ_PLAN_GATES=on AND the
// person's plan has been through the explicit catalog upgrade (services/entitlements/catalog-upgrade.js). Shipping this code therefore changes
// nothing for anybody until both steps of docs/billing.md, section 11, are taken. tests/billing/gating-plans.test.mjs proves the upgrade half,
// plan by plan; tests/billing/gating-master-switch.test.mjs proves the switch half, door by door.

const rank = { own_guard: 4, plan_use: 3, plan_before: 2, plan_soft: 1, plan_access: 0 }
const strongest = (parts) => parts.map((p) => p.kind).sort((a, b) => (rank[b] ?? -1) - (rank[a] ?? -1))[0]

export const open = (why) => ({ kind: 'public', gates: [], why })
export const secret = (why) => ({ kind: 'secret', gates: [], why })
export const signed = (why) => ({ kind: 'signed_in', gates: [], why })
export const admin = (why) => ({ kind: 'admin', gates: [], why })
// planGate(userId, feature) ... work ... planSettle(guard, userId, feature)   (a use is spent, once, after the work)
export const spend = (feature, why) => ({ kind: 'plan_use', gates: [{ mode: 'use', feature }], why })
// planGate(userId, feature, { mode: 'access' })
export const access = (feature, why) => ({ kind: 'plan_access', gates: [{ mode: 'access', feature }], why })
// featureGate(userId, feature) ... work ... consume(userId, feature)
export const before = (feature, why) => ({ kind: 'plan_before', gates: [{ mode: 'before', feature }], why })
// planGuard(...) whose answer shapes the response; the door itself never refuses. mode: 'use' (settle after) or 'access'
export const soft = (mode, feature, why) => ({ kind: 'plan_soft', gates: [{ mode, feature, soft: true }], why })
// a guard that is not one of the above; guard: 'job_search' | 'studio_steps' | 'interview_start'
export const own = (guard, why) => ({ kind: 'own_guard', gates: [{ mode: 'own', guard }], why })
// several gates on one door, all of them required
export const together = (...parts) => ({ kind: strongest(parts), gates: parts.flatMap((p) => p.gates), why: parts.map((p) => p.why).filter(Boolean).join('; ') || undefined })
// one door, several behaviours (by method or sub-route): { 'what': decision, ... }
export const mixed = (parts, why) => ({ kind: 'mixed', parts, gates: Object.values(parts).flatMap((p) => p.gates), why })

// The id of a door is "<METHODS> <key>": the methods named on its line (GET, POST|PUT, ANY when the block sorts them out inside), then the
// literal path, the pattern's source text, or the prefix. tests/billing/_route-doors.mjs builds the same ids from route.js.
export const ROUTE_POLICY = [
  ["ANY /root", open()],
  ["ANY /health", open()],
  ["GET /pricing/plans", open()],
  ["POST /log/client-error", open()],
  ["POST /cron/warm-jobs-cache", secret('bearer token (CRON_SECRET)')],
  ["POST /cron/ingest-company-jobs", secret('bearer token (CRON_SECRET)')],
  ["POST /cron/process-reminders", secret('bearer token (CRON_SECRET)')],
  ["GET /jobs/sources/coverage", open()],
  ["POST /log/ai-feedback", open()],
  ["POST /log/perf", open()],
  ["POST /log/visit", open()],
  ["GET /public/roadmap", open()],
  ["POST /beta/waitlist", open()],
  ["POST /webhooks/razorpay", secret('Razorpay signature, checked in the payment service')],
  ["POST /nova/coach", soft('use', 'career_coach', 'Nova answers a visitor as the public product guide; a signed-in person without the Career Coach gets the same guide (no personal data) and is told so; one use is taken per personal answer the model really wrote (never for the canned reply after an AI failure); quiet: the switch to the guide writes no audit row')],
  ["GET /nova/quick-actions", open()],
  ["POST /nova/events", open()],
  ["GET /health/db", signed()],
  ["GET /dashboard/summary", signed()],
  ["GET /career-profile", signed()],
  ["POST /career-profile", signed()],
  ["POST /resume/upload", spend('resume_analysis', 'the resume check: the upload is read and analysed by the AI')],
  ["GET /resume/list", signed()],
  ["GET /resume/templates", signed()],
  ["ANY ^\\/resume\\/templates\\/([^/]+)$", signed()],
  ["POST /resume/gap-intelligence", before('skill_gap_analysis')],
  ["GET /resume/variants", signed()],
  ["POST /resume/variants", access('resume_builder', 'saving a variant of the resume')],
  ["GET /resume/master", signed()],
  ["ANY ^\\/resume\\/(?!versions(?:$|\\/))([^/]+)(?:\\/(rewrite|compare|optimize|promote-master|finalize-version))?$", mixed({
    'GET / DELETE the resume, compare': signed('reading, removing your own resume and comparing two stay open'),
    'POST rewrite, optimize': spend('resume_rewrite'),
    'POST promote-master': access('resume_builder'),
    'POST finalize-version': together(access('resume_builder'), spend('ats_analysis', 'only when a job description comes along: the re-score')),
  })],
  ["POST /ats/analyze", before('ats_analysis')],
  ["POST /ats/semantic/role-match", spend('ats_analysis', 'embedding and AI work on a resume')],
  ["POST /ats/semantic/skill-diff", spend('ats_analysis', 'embedding work on a resume; the use is taken only when the embeddings really answered (lexical-only costs nothing)')],
  ["GET /ats/list", signed()],
  ["GET /ats/engine/info", signed()],
  ["POST /resume/rewrite/bullet", before('resume_rewrite')],
  ["POST /resume/rewrite/section", before('resume_rewrite')],
  ["POST /resume/rewrite/full", before('resume_rewrite')],
  ["POST /resume/rewrite/apply-recommendation", before('resume_rewrite')],
  ["GET /resume/versions", signed()],
  ["ANY ^\\/resume\\/versions\\/([^/]+)(?:\\/(accept|reject|restore|edit))?$", mixed({
    'GET a version': signed(),
    'POST accept, reject, restore, edit': access('resume_builder'),
  })],
  ["POST /resume/diff", signed()],
  ["POST /resume/project-score", access('ats_analysis', 'can call the embedding service, so it is part of the ATS tool; it takes no allowance')],
  ["POST /resume/cover-letter", before('cover_letter_generation')],
  ["POST /resume/export/docx", before('pdf_export')],
  ["POST /resume/export/pdf", before('pdf_export')],
  ["POST /resume/cover-letter/export/docx", before('pdf_export')],
  ["POST /career/linkedin/analyze", before('linkedin_analysis')],
  ["POST /career/gap", before('skill_gap_analysis')],
  ["POST /career/roadmap", before('career_coach')],
  ["POST /career/salary", access('career_coach', 'a look-up in the salary dataset (no model is called): the Career Coach must be in the plan, no use is taken')],
  ["POST /career/certifications", before('career_coach')],
  ["POST /career/learning", before('career_coach')],
  ["GET /career/dashboard", signed()],
  ["POST /interview/prepare", before('interview_preparation')],
  ["POST /interview/mock/start", before('interview_preparation')],
  ["POST /interview/evaluate", before('interview_preparation')],
  ["POST /interview/readiness", access('interview_preparation', 'a mock interview already started is finished even when the allowance ran out in between')],
  ["POST /interview/company-research", before('interview_preparation')],
  ["POST /interview/application-progress", access('interview_preparation', 'a mock interview already started is finished even when the allowance ran out in between')],
  ["GET /interview/dashboard", signed()],
  ["POST /interview/mock/next-question", access('interview_preparation', 'a mock interview already started is finished even when the allowance ran out in between')],
  ["POST /interview/mock/save-answer", access('interview_preparation', 'a mock interview already started is finished even when the allowance ran out in between')],
  ["POST /interview/mock/skip", access('interview_preparation', 'a mock interview already started is finished even when the allowance ran out in between')],
  ["POST /interview/mock/pause", access('interview_preparation', 'a mock interview already started is finished even when the allowance ran out in between')],
  ["POST /interview/mock/resume", access('interview_preparation', 'a mock interview already started is finished even when the allowance ran out in between')],
  ["POST /interview/mock/finish", access('interview_preparation', 'a mock interview already started is finished even when the allowance ran out in between')],
  ["ANY ^\\/interview\\/mock\\/([^/]+)\\/review$", signed()],
  ["POST /interview/improvement-plan", access('interview_preparation', 'a mock interview already started is finished even when the allowance ran out in between')],
  ["GET /interview/question-bank", signed()],
  ["GET /interview/question-bank/catalog", signed()],
  ["GET /interview/session-history", signed()],
  ["GET /interview/analytics", signed()],
  ["GET /interview/config", signed()],
  ["ANY ^\\/ats\\/([^/]+)\\/(keyword|skill|recruiter|formatting|detailed)$", signed()],
  ["ANY ^\\/ats\\/([^/]+)(?:\\/(pdf))?$", mixed({
    'GET the report': signed(),
    'GET the report as a PDF': before('pdf_export'),
  })],
  ["POST /studio/session", access('resume_builder')],
  ["GET /studio/sessions", signed()],
  ["ANY ^\\/studio\\/session\\/([^/]+)$", signed()],
  ["ANY ^\\/studio\\/session\\/([^/]+)\\/step\\/([^/]+)\\/run$", own('studio_steps', 'services/gating/studio-policy.js decides per scene: a scene whose tool is not in the plan is stored as a locked card, the free scenes run as always, uses are taken afterwards')],
  ["ANY ^\\/studio\\/session\\/([^/]+)\\/accept$", access('resume_builder')],
  ["ANY ^\\/studio\\/session\\/([^/]+)\\/confidence$", access('resume_builder')],
  ["ANY ^\\/studio\\/session\\/([^/]+)\\/finalize-variant$", together(access('resume_builder'), spend('ats_analysis', 'only when the session has a job description: the re-score'))],
  ["ANY ^\\/studio\\/session\\/([^/]+)\\/export$", signed()],
  ["ANY ^\\/studio\\/session\\/([^/]+)\\/export\\/career\\.pdf$", spend('pdf_export')],
  ["ANY ^\\/studio\\/session\\/([^/]+)\\/export\\/cover\\.pdf$", spend('pdf_export')],
  ["ANY ^\\/studio\\/session\\/([^/]+)\\/export\\/resume\\.pdf$", spend('pdf_export')],
  ["GET /nova/memory", signed()],
  ["GET /nova/briefing", soft('access', 'career_coach', 'decides only whether the AI polish is added; the briefing itself is always served')],
  ["POST /nova/briefing/refresh", soft('access', 'career_coach', 'decides only whether the AI polish is added; the briefing itself is always served')],
  ["GET /nova/recommendations", signed()],
  ["ANY ^\\/nova\\/recommendations\\/([^/]+)\\/(dismiss|complete|snooze)$", signed()],
  ["GET /nova/timeline", signed()],
  ["GET /nova/context", signed()],
  ["GET /voice/interview/status", signed()],
  ["POST /voice/interview/start", own('interview_start', 'services/entitlements/interview-limits.js: the allowance (or an extra video interview) is reserved before the session starts and given back if it fails')],
  ["ANY ^\\/voice\\/interview\\/session\\/([^/]+)$", signed()],
  ["ANY ^\\/voice\\/interview\\/session\\/([^/]+)\\/live$", signed()],
  ["ANY ^\\/voice\\/interview\\/session\\/([^/]+)\\/transcript$", signed()],
  ["ANY ^\\/voice\\/interview\\/session\\/([^/]+)\\/end$", signed()],
  ["ANY ^\\/voice\\/interview\\/session\\/([^/]+)\\/finalize$", signed()],
  ["ANY ^\\/voice\\/interview\\/session\\/([^/]+)\\/report\\.pdf$", spend('pdf_export')],
  ["GET /voice/interview/sessions", signed()],
  ["GET /voice/interview/companies", signed()],
  ["GET /locations/meta", signed()],
  ["GET /locations/cities", signed()],
  ["GET /jobs/search", own('job_search', 'services/gating/job-search-guard.js: only a NEW search counts (paging, sorting, filters and the same query within 30 minutes do not); taken before the providers are called, given back if they fail')],
  ["GET /jobs/similar", access('job_search', 'same family as a search, but it reads the cache and takes no allowance')],
  ["GET /jobs/deep-links", signed()],
  ["GET /jobs/providers/status", signed()],
  ["GET /jobs/saved", signed()],
  ["POST /jobs/save", signed()],
  ["POST /jobs/unsave", signed()],
  ["GET /jobs/favorites", signed()],
  ["POST /jobs/favorites/toggle", signed()],
  ["GET /jobs/saved-searches", signed()],
  ["POST /jobs/saved-searches", signed()],
  ["ANY ^\\/jobs\\/saved-searches\\/([^/]+)$", signed()],
  ["GET /jobs/recently-viewed", signed()],
  ["POST /jobs/recently-viewed", signed()],
  ["GET /applications", signed()],
  ["POST /applications", access('job_tracker')],
  ["POST /applications/apply", access('job_tracker')],
  ["GET /applications/config", signed()],
  ["GET /applications/analytics", signed()],
  ["GET /applications/analytics/timeline", signed()],
  ["GET /applications/analytics/stalled", signed()],
  ["GET /applications/by-stage", signed()],
  ["GET /applications/reminders/due", signed()],
  ["ANY ^\\/applications\\/([^/]+)\\/(stage|link|unlink|notes|reminders|documents|timeline|intelligence|interviews|events|snapshot|launch)(?:\\/([^/]+))?$", mixed({
    'GET': signed(),
    'DELETE (your own reminder or document) and launch (the employer link)': signed('stay open on every plan'),
    'POST / PATCH / PUT (stage, link, notes, reminders, documents, events, snapshot)': access('job_tracker'),
  })],
  ["ANY ^\\/applications\\/([^/]+)$", mixed({
    'GET': signed(),
    'DELETE': signed('removing your own record stays open'),
    'PATCH / PUT': access('job_tracker'),
  })],
  ["GET /offers/config", signed()],
  ["GET /offers", signed()],
  ["POST /offers", access('job_tracker')],
  ["POST /offers/compare", access('job_tracker')],
  ["ANY ^\\/offers\\/by-application\\/([^/]+)$", signed()],
  ["ANY ^\\/offers\\/([^/]+)\\/(compensation|readiness|negotiation|decision|link|notes)$", mixed({
    'POST compensation, readiness, link, notes': access('job_tracker'),
    'POST negotiation, decision': spend('career_coach', 'AI work; a use is taken only when the AI really wrote it'),
  })],
  ["ANY ^\\/offers\\/([^/]+)$", mixed({
    'GET': signed(),
    'DELETE': signed('removing your own record stays open'),
    'PATCH / PUT': access('job_tracker'),
  })],
  ["POST /intelligence/career-score", spend('ats_analysis')],
  ["GET /intelligence/copilot", spend('career_coach')],
  ["GET /intelligence/job-strategy", spend('career_coach')],
  ["GET /intelligence/weekly-report", spend('career_coach')],
  ["GET /intelligence/daily-brief", spend('career_coach')],
  ["GET /intelligence/career-graph", signed()],
  ["POST /interview/start", own('interview_start', 'services/entitlements/interview-limits.js: the allowance is reserved before the interview starts and given back if it fails')],
  ["GET /interview/sessions", signed()],
  ["ANY ^\\/interview\\/([^/]+)(?:\\/(evaluate|complete|video-presence|avatar\\/session|avatar\\/speech|avatar\\/report))?$", signed()],
  ["POST /interview/recordings/upload", signed()],
  ["ANY ^\\/interview\\/recordings\\/([^/]+)(?:\\/(transcribe|audio|access))?$", signed()],
  ["ANY ^\\/interview\\/([^/]+)\\/recordings$", signed()],
  ["POST /roadmap/generate", spend('career_coach', 'a roadmap made in the last 7 days is served again at no cost, so a use is taken only for a new one')],
  ["GET /roadmap/latest", signed()],
  ["GET /roadmap/list", signed()],
  ["ANY ^\\/roadmap\\/([^/]+)(?:\\/(milestone))?$", signed()],
  ["POST /opportunity/analyze", spend('ats_analysis')],
  ["POST /feedback", signed()],
  ["GET /feedback/mine", signed()],
  ["POST /intelligence/success-probability", spend('ats_analysis')],
  ["POST /intelligence/cover-letter", spend('cover_letter_generation')],
  ["POST /intelligence/resume-review", spend('resume_analysis')],
  ["POST /companies/summarize", spend('interview_preparation')],
  ["POST /coach/chat", spend('career_coach')],
  ["GET /coach/conversations", signed()],
  ["ANY ^\\/coach\\/conversations\\/([^/]+)$", signed()],
  ["GET /analytics/summary", signed()],
  ["GET /reports/list", signed()],
  ["ANY ^\\/reports\\/([^/]+)$", signed()],
  ["GET /settings/preferences", signed()],
  ["POST|PUT|PATCH /settings/preferences", signed()],
  ["GET /subscription/status", signed()],
  ["POST /subscription/checkout", signed()],
  ["ANY /admin/", admin()],
  ["ANY /admin/users/export", admin()],
  ["GET /admin/access-report", admin()],
  ["GET /admin/applications/activity", admin()],
  ["GET /admin/users/list", admin()],
  ["POST /admin/users/add", admin()],
  ["ANY ^\\/admin\\/users\\/([^/]+)$", admin()],
  ["GET /admin/pricing", admin()],
  ["POST /admin/pricing", admin()],
  ["ANY ^\\/admin\\/pricing\\/([^/]+)$", admin()],
  ["GET /admin/usage", admin()],
  ["GET /admin/feedback", admin()],
  ["GET /admin/errors/recent", admin()],
  ["GET /admin/errors/summary", admin()],
  ["GET /admin/overview", admin()],
  ["GET /admin/users", admin()],
  ["GET /admin/system/health", admin()],
  ["GET /admin/providers", admin()],
  ["GET /admin/logs", admin()],
  ["GET /admin/performance", admin()],
  ["GET /admin/analytics/visits", admin()],
  ["POST /admin/notifications/broadcast", admin()],
  ["GET /admin/roadmap", admin()],
  ["POST /admin/roadmap", admin()],
  ["ANY ^\\/admin\\/roadmap\\/([^/]+)$", admin()],
  ["GET /admin/seo", admin()],
  ["DELETE /admin/seo", admin()],
  ["POST /admin/seo/regenerate", admin()],
  ["POST /admin/seo/publish", admin()],
  ["GET /admin/seo/audit", admin()],
  ["GET /admin/ai-feedback", admin()],
  ["GET /admin/ai-feedback/summary", admin()],
  ["GET /admin/launch-audit", admin()],
  ["GET /admin/business", admin()],
  ["GET /admin/security-audit", admin()],
  ["GET /admin/beta-readiness", admin()],
  ["GET /admin/audit-log", admin()],
  ["GET /admin/entitlements/features", admin()],
  ["GET /admin/entitlements/plans", admin()],
  ["POST /admin/entitlements/reseed", admin()],
  ["GET /admin/entitlements/decisions", admin()],
  ["GET /admin/config", admin()],
  ["POST /admin/config", admin()],
  ["GET /admin/razorpay/env", admin()],
  ["GET /admin/razorpay/drift", admin()],
  ["POST /admin/razorpay/sync-plans", admin()],
  ["POST /admin/razorpay/sync-subscription", admin()],
  ["GET /admin/payments/events", admin()],
  ["GET /admin/payments/list", admin()],
  ["GET /admin/subscriptions/logs", admin()],
  ["POST /admin/ats/engine/analyze", admin()],
  ["GET /admin/ats/engine/info", admin()],
  ["POST /admin/ats/engine/cache/purge", admin()],
  ["GET /admin/ats/engine/weights", admin()],
  ["POST /admin/ats/engine/weights", admin()],
  ["POST /admin/ats/engine/weights/reset", admin()],
  ["GET /admin/career/salary-dataset", admin()],
  ["POST /admin/career/salary-dataset", admin()],
  ["GET /admin/beta/waitlist", admin()],
  ["GET /admin/beta/waitlist/summary", admin()],
  ["ANY ^\\/admin\\/beta\\/waitlist\\/([^/]+)$", admin()],
  ["GET /notifications", signed()],
  ["GET /notifications/unread-count", signed()],
  ["POST /notifications/mark-all-read", signed()],
  ["ANY ^\\/notifications\\/([^/]+)\\/read$", signed()],
  ["GET /momentum", signed()],
  ["GET /readiness", signed()],
  ["GET /achievements", signed()],
  ["GET /hero-brief", signed()],
  ["ANY ^\\/company\\/([^/]+)\\/match$", together(access('ats_analysis', 'the company page asks for what is already worked out (?cached=1); on a plan that counts it, it does not start a match by itself'), spend('ats_analysis', 'a NEW match, or Recalculate; a match served from the saved one costs nothing'))],
  ["GET /timeline", signed()],
  ["GET /me/is-admin", signed()],
  ["ANY /me/profile", signed()],
  ["ANY /me/details", signed()],
  ["ANY /me/consent", signed()],
  ["GET /entitlements/me", signed()],
  ["GET /entitlements/features", signed()],
  ["GET /entitlements/plans", signed()],
  ["ANY ^\\/entitlements\\/can\\/([^/]+)$", signed()],
  ["POST /payments/checkout", signed()],
  ["POST /payments/verify", signed()],
  ["POST /payments/subscription/cancel", signed()],
  ["GET /billing/summary", signed()],
]

export const POLICY_BY_ID = new Map(ROUTE_POLICY.map(([id, decision]) => [id, decision]))

// Every plan feature a door depends on (for the registry / catalog check).
export function gatedFeatures() {
  return [...new Set(ROUTE_POLICY.flatMap(([, d]) => d.gates.map((g) => g.feature).filter(Boolean)))].sort()
}

// How many doors there are of each kind (the line in the release report).
export function policyCounts() {
  const out = {}
  for (const [, d] of ROUTE_POLICY) out[d.kind] = (out[d.kind] || 0) + 1
  return out
}
