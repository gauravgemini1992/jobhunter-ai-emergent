// Zod schemas for type-safe API contracts (JS + Zod acts as runtime-checked types).
import { z } from 'zod'

export const CoachMessageSchema = z.object({ role: z.enum(['user', 'assistant', 'system']), content: z.string() })
export const CoachChatRequestSchema = z.object({
  conversationId: z.string().optional(),
  messages: z.array(CoachMessageSchema).min(1),
  provider: z.enum(['openai', 'gemini']).optional(),
})

export const ResumeAnalysisSchema = z.object({
  candidate_name: z.string().optional(),
  current_title: z.string().optional(),
  years_experience: z.number().optional(),
  summary: z.string().optional(),
  ats_score: z.number(),
  job_match_score: z.number().optional(),
  resume_health_score: z.number().optional(),
  score_breakdown: z.record(z.number()).optional(),
  top_strengths: z.array(z.string()).default([]),
  critical_issues: z.array(z.string()).default([]),
  matched_keywords: z.array(z.string()).default([]),
  missing_keywords: z.array(z.string()).default([]),
  missing_skills: z.array(z.object({ skill: z.string(), importance: z.string(), why: z.string() })).default([]),
  ai_suggestions: z.array(z.object({ title: z.string(), detail: z.string(), priority: z.string() })).default([]),
  rewrite_examples: z.array(z.object({ section: z.string().optional(), original: z.string(), improved: z.string() })).default([]),
  recommended_roles: z.array(z.object({ title: z.string(), fit: z.number(), reason: z.string() })).default([]),
  daily_brief: z.string().optional(),
})
