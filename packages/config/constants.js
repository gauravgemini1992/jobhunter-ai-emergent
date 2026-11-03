export const AI_MODELS = {
  openai: { chat: 'gpt-4o-mini', reasoning: 'gpt-4o' },
  gemini: { chat: 'gemini-2.0-flash', reasoning: 'gemini-2.0-flash' },
  anthropic: { chat: 'claude-3-5-sonnet-20241022', reasoning: 'claude-3-5-sonnet-20241022' },
}

export const COLLECTIONS = {
  RESUMES: 'resumes',
  ATS_REPORTS: 'ats_reports',
  JOBS: 'jobs',
  APPLICATIONS: 'applications',
  COACH_CONVERSATIONS: 'coach_conversations',
  USERS: 'users',
  ACTIVITY: 'activity_log',
  CAREER_PROFILES: 'career_profiles',
  PRICING_PLANS: 'pricing_plans',
  SUBSCRIPTIONS: 'subscriptions',
  // Round 23 — direct company career-source ingestion (Fortune 500 / startup
  // coverage audit). Global, non-user-scoped collections: a persisted,
  // aging inventory of jobs ingested directly from company ATS platforms
  // (Greenhouse/Lever/Ashby), plus per-company sync bookkeeping so the
  // registry can report real last-sync/error/job-count/freshness state
  // instead of a static claim. See services/jobs/sources/.
  INGESTED_COMPANY_JOBS: 'ingested_company_jobs',
  COMPANY_SOURCE_SYNC_STATE: 'company_source_sync_state',
  // Release 16 — ONE small document (_id 'company-ingestion') that says when the company-job pull
  // last started and how it ended, so the hourly cron call can decide whether a pull is due (every
  // 3 hours by default). Global, never user data. See services/jobs/sources/pull-schedule.js.
  JOB_PULL_STATE: 'job_pull_state',
}

// v2.0 pipeline — 13 stages
export const APPLICATION_STATUS = [
  'wishlist', 'saved', 'applied', 'recruiter_contacted', 'assessment',
  'interview_r1', 'interview_r2', 'manager', 'hr', 'offer', 'accepted', 'rejected', 'archived',
]
export const APPLICATION_STATUS_LABELS = {
  wishlist: 'Wishlist', saved: 'Saved', applied: 'Applied', recruiter_contacted: 'Recruiter Contacted', assessment: 'Assessment',
  interview_r1: 'Interview R1', interview_r2: 'Interview R2', manager: 'Manager', hr: 'HR', offer: 'Offer', accepted: 'Accepted', rejected: 'Rejected', archived: 'Archived',
}
