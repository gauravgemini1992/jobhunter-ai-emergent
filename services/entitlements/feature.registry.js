// Feature Registry — the single source of truth for every gated capability.
// Every premium feature in the app MUST have an entry here. Adding a feature =
// one row here + a matching entitlement in every plan. Zero scattered checks.
//
// This file is the SEED. Admin edits are stored in the `feature_registry`
// Mongo collection and take precedence at runtime.
//
// v3.1.1a — user-approved 14 features. Do not rename `code` without a migration.
import { repos } from '@/repositories'

export const FEATURES = [
  { code: 'resume_analysis',        label: 'Resume Analysis',            description: 'AI-powered analysis of a resume against best-practice heuristics.', category: 'ai',    reset: 'monthly',  quotaEnabled: true,  unlimitedAllowed: true,  adminEditable: true, visible: true, enabled: true, displayOrder: 1,  futureExpansion: false },
  { code: 'ats_analysis',           label: 'ATS Analysis',               description: 'Semantic match of a resume against a target job description.',       category: 'ai',    reset: 'monthly',  quotaEnabled: true,  unlimitedAllowed: true,  adminEditable: true, visible: true, enabled: true, displayOrder: 2,  futureExpansion: false },
  { code: 'resume_rewrite',         label: 'Resume Rewrite (AI)',        description: 'AI rewrite of resume bullets, sections, or full documents.',          category: 'ai',        reset: 'monthly',  quotaEnabled: true,  unlimitedAllowed: true,  adminEditable: true, visible: true, enabled: true, displayOrder: 3,  futureExpansion: false },
  { code: 'cover_letter_generation',label: 'Cover Letter Generation',    description: 'Personalised cover letters generated from resume + JD.',              category: 'ai',        reset: 'monthly',  quotaEnabled: true,  unlimitedAllowed: true,  adminEditable: true, visible: true, enabled: true, displayOrder: 4,  futureExpansion: false },
  { code: 'interview_preparation',  label: 'Interview Preparation',      description: 'AI-driven mock interviews and evaluation.',                            category: 'ai',        reset: 'monthly',  quotaEnabled: true,  unlimitedAllowed: true,  adminEditable: true, visible: true, enabled: true, displayOrder: 5,  futureExpansion: false },
  { code: 'linkedin_analysis',      label: 'LinkedIn Analysis',          description: 'LinkedIn profile audit and optimisation suggestions.',                category: 'ai',        reset: 'monthly',  quotaEnabled: true,  unlimitedAllowed: true,  adminEditable: true, visible: true, enabled: true, displayOrder: 6,  futureExpansion: false },
  { code: 'career_coach',           label: 'Career Coach',               description: 'Conversational career coaching with context-aware guidance.',         category: 'ai',        reset: 'monthly',  quotaEnabled: true,  unlimitedAllowed: true,  adminEditable: true, visible: true, enabled: true, displayOrder: 7,  futureExpansion: false },
  { code: 'skill_gap_analysis',     label: 'Skill Gap Analysis',         description: 'Delta analysis between a candidate profile and a target role.',       category: 'ai',        reset: 'monthly',  quotaEnabled: true,  unlimitedAllowed: true,  adminEditable: true, visible: true, enabled: true, displayOrder: 8,  futureExpansion: false },
  { code: 'job_search',             label: 'Job Search',                 description: 'Federated job search across multiple providers.',                     category: 'jobs',      reset: 'monthly',  quotaEnabled: true,  unlimitedAllowed: true,  adminEditable: true, visible: true, enabled: true, displayOrder: 9,  futureExpansion: false },
  { code: 'resume_builder',         label: 'Resume Builder',             description: 'Guided resume builder with premium templates.',                       category: 'resume',    reset: 'lifetime', quotaEnabled: false, unlimitedAllowed: true,  adminEditable: true, visible: true, enabled: true, displayOrder: 10, futureExpansion: false },
  { code: 'job_tracker',            label: 'Job Tracker',                description: 'Kanban tracker for job applications, notes and reminders.',           category: 'jobs',      reset: 'lifetime', quotaEnabled: false, unlimitedAllowed: true,  adminEditable: true, visible: true, enabled: true, displayOrder: 11, futureExpansion: false },
  { code: 'pdf_export',             label: 'PDF Export',                 description: 'Downloadable PDF exports of resumes, ATS reports, roadmaps.',         category: 'export',    reset: 'monthly',  quotaEnabled: true,  unlimitedAllowed: true,  adminEditable: true, visible: true, enabled: true, displayOrder: 12, futureExpansion: false },
  { code: 'analytics_dashboard',    label: 'Analytics Dashboard',        description: 'Momentum, readiness and engagement analytics.',                       category: 'insights',  reset: 'lifetime', quotaEnabled: false, unlimitedAllowed: true,  adminEditable: true, visible: true, enabled: true, displayOrder: 13, futureExpansion: false },
  { code: 'future_ai_features',     label: 'Future AI Features',         description: 'Reserved bucket for upcoming AI features (fair-usage capped).',       category: 'ai',        reset: 'monthly',  quotaEnabled: true,  unlimitedAllowed: true,  adminEditable: true, visible: true, enabled: true, displayOrder: 14, futureExpansion: true  },
  // v5 billing — interviews have their OWN monthly allowances. They are not "AI actions": they never draw from the shared pool.
  // Video and voice-only interviews both count against this one counter (the expensive ones; the code keeps the name `voice_interviews`); typed interviews are text interviews.
  // A voice interview can also be paid for with an extra-voice-interview credit (see voice-credits.service.js).
  { code: 'text_interviews',        label: 'Text Interviews',            description: 'Practice interviews where you type your answers.',                    category: 'interview', reset: 'monthly',  quotaEnabled: true,  unlimitedAllowed: false, adminEditable: true, visible: true, enabled: true, displayOrder: 15, futureExpansion: false },
  { code: 'voice_interviews',       label: 'Video Interviews', description: 'Practice interviews you speak, face to face with a live video interviewer (or voice only if you prefer).', category: 'voice', reset: 'monthly', quotaEnabled: true, unlimitedAllowed: false, adminEditable: true, visible: true, enabled: true, displayOrder: 16, futureExpansion: false },
]

// Bump when a registered feature changes in a way stored feature_registry rows must pick up (category, new rows).
// seedFeatureRegistry() re-applies the code's definition once to any row that carries an older number.
export const FEATURE_REGISTRY_VERSION = 3

// Internal fair-usage meter — not user-visible; shared across all AI features.
export const AI_FAIR_USAGE_CODE = 'ai_fair_usage'

export const FEATURE_BY_CODE = Object.fromEntries(FEATURES.map(f => [f.code, f]))

export function isKnownFeature(code) { return !!FEATURE_BY_CODE[code] || code === AI_FAIR_USAGE_CODE }

export function featureCategory(code) { return FEATURE_BY_CODE[code]?.category || null }

export function featureResetPeriod(code) { return FEATURE_BY_CODE[code]?.reset || 'monthly' }

// ---------------- DB seeding (idempotent) ----------------
// `insertOnly` skips the one-time version re-apply below (see seedPlans in plan.registry.js for why the app does that at start).
export async function seedFeatureRegistry({ force = false, insertOnly = false } = {}) {
  const now = new Date().toISOString()
  const col = await repos.featureRegistry.col()
  let inserted = 0, updated = 0, skipped = 0
  for (const f of FEATURES) {
    const existing = await col.findOne({ code: f.code })
    if (!existing) {
      await col.insertOne({ ...f, id: cryptoRandom(), createdAt: now, updatedAt: now, seeded: true, registry_version: FEATURE_REGISTRY_VERSION })
      inserted++
    } else if (force) {
      await col.updateOne({ code: f.code }, { $set: { ...f, registry_version: FEATURE_REGISTRY_VERSION, updatedAt: now } })
      updated++
    } else if (!insertOnly && (existing.registry_version || 0) < FEATURE_REGISTRY_VERSION) {
      // One-time re-apply of the code's definition (a feature changed category, for example), then stamp the row.
      await col.updateOne({ code: f.code }, { $set: { ...f, registry_version: FEATURE_REGISTRY_VERSION, updatedAt: now } })
      updated++
    } else {
      // Preserve admin overrides. Only backfill fields the admin has not set.
      const patch = {}
      for (const k of Object.keys(f)) if (existing[k] === undefined) patch[k] = f[k]
      if (Object.keys(patch).length) { await col.updateOne({ code: f.code }, { $set: { ...patch, updatedAt: now } }); updated++ }
      else skipped++
    }
  }
  return { inserted, updated, skipped, total: FEATURES.length }
}

export async function listFeatures({ includeHidden = false } = {}) {
  try {
    const col = await repos.featureRegistry.col()
    const rows = await col.find({}).sort({ displayOrder: 1 }).project({ _id: 0 }).toArray()
    if (rows.length) return includeHidden ? rows : rows.filter(f => f.visible !== false)
  } catch {}
  return FEATURES
}

function cryptoRandom() {
  // Lightweight uuid-free ID for seed docs (avoids importing uuid here).
  return 'feat_' + Math.random().toString(36).slice(2) + Date.now().toString(36)
}
