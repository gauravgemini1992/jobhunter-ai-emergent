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
}

export const APPLICATION_STATUS = ['wishlist', 'applied', 'interview', 'offer', 'rejected']
