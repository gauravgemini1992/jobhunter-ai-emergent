// Zod schemas for type-safe API contracts (JS + Zod acts as runtime-checked types).
import { z } from 'zod'
// Relative import (not the `@/` alias) — keeps this file resolvable by plain
// `node` for smoke tests, matching services/nova/recommendation.engine.js's
// same zero-alias-import pattern.
import { SENIORITIES } from '../../services/resume/templates.data.js'

export const CoachMessageSchema = z.object({ role: z.enum(['user', 'assistant', 'system']), content: z.string() })
export const CoachChatRequestSchema = z.object({
  conversationId: z.string().optional(),
  messages: z.array(CoachMessageSchema).min(1),
  provider: z.enum(['openai', 'gemini']).optional(),
})

// Career profile onboarding + settings-tab edits both validate against this.
// Every field optional — onboarding is a short capture (not everything at
// once) and the settings tab may patch just one field at a time.
export const CareerProfileUpdateSchema = z.object({
  target_role: z.string().min(1).max(120).optional(),
  seniority: z.enum(SENIORITIES).optional(),
  industries: z.array(z.string().max(60)).max(5).optional(),
  career_goal: z.string().max(500).optional(),
  location: z.string().max(120).optional(),
  work_mode: z.enum(['remote', 'hybrid', 'onsite']).optional(),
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
