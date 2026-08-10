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
