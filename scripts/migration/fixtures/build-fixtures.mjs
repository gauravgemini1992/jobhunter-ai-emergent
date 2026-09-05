// Synthetic fixture generator for the migration tool's dry-run tests.
//
// Every identifier, name, and email in this file is obviously fake:
// - user IDs use a `user_SYNTH...` prefix (a real Clerk ID never contains
//   the substring "SYNTH" and always starts `user_2...`), so a fixture can
//   never be mistaken for or collide with a real Clerk user ID.
// - every email uses the `.invalid` TLD, reserved by RFC 2606 specifically
//   for addresses that must never resolve or belong to anyone.
// - resume/interview "encrypted" text is produced by synthEncrypt() below
//   using a throwaway, freshly-generated, in-memory-only AES key — never
//   RESUME_ENCRYPTION_KEY, never read from any environment variable, never
//   written anywhere outside this process's memory.
// No production document, ID, or credential of any kind appears here.

import { randomBytes, randomUUID, createCipheriv } from 'node:crypto'
import { ObjectId } from 'mongodb'

// Fresh, disposable, in-memory-only key — regenerated every process run.
// Exists solely so a "ciphertext" fixture has a plausible shape for the
// byte-preservation test; this key is never persisted or reused.
const FIXTURE_ENCRYPTION_KEY = randomBytes(32)

export function synthEncrypt(plaintext) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', FIXTURE_ENCRYPTION_KEY, iv)
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return `ncj:aes-256-gcm:v1:${iv.toString('base64')}:${tag.toString('base64')}:${ct.toString('base64')}`
}

const now = () => new Date().toISOString()
const uid = (n) => `user_SYNTH${String(n).padStart(20, '0')}`
const oid = () => new ObjectId()

export const SYNTHETIC_USERS = [uid(1), uid(2), uid(3)]

export const PRICING_PLAN_CODES_CURRENT = ['free', 'trial_pass', 'basic_monthly', 'premium_monthly', 'basic_yearly', 'premium_yearly']
export const PRICING_PLAN_CODES_DEPRECATED = ['intro_7d', 'monthly', 'quarterly', 'annual', 'enterprise']

function withIds(doc) {
  return { _id: oid(), id: randomUUID(), createdAt: now(), updatedAt: now(), ...doc }
}

// Builds one full, internally-consistent fixture set: a plain object keyed
// by collection name -> array of documents. Every user-owned document uses
// one of SYNTHETIC_USERS. Relationships (resumeId, applicationId, etc.) are
// real UUIDs shared between the parent and child fixture documents.
export function buildFixtureSet() {
  const fixtures = {}
  const push = (name, doc) => { (fixtures[name] ||= []).push(doc) }

  // ---- Global config -------------------------------------------------
  for (const [i, code] of PRICING_PLAN_CODES_CURRENT.entries()) {
    push('pricing_plans', withIds({ code, name: code, active: true, visible: true, display_order: i + 1, price_paise: i * 10000, seeded: true, seeded_at: now() }))
  }
  for (const code of PRICING_PLAN_CODES_DEPRECATED) {
    push('pricing_plans', withIds({ code, name: code, active: false, visible: false, deprecated: true, deprecated_at: now(), seeded: true, seeded_at: now() }))
  }
  for (const code of ['resume_analysis', 'ats_analysis', 'job_search']) {
    push('feature_registry', withIds({ code, displayOrder: 1, enabled: true }))
  }
  const CONFIG_FIXTURES = [
    ['payment_provider', 'razorpay'], ['maintenance_mode', false], ['ai_usage_monthly_cap', 500],
    ['referral_reward_paise', 10000], ['trial_duration_days', 7], ['entitlements_auto_seed', true],
  ]
  for (const [key, value] of CONFIG_FIXTURES) push('system_config', withIds({ key, value }))
  push('coupons', withIds({ code: 'SYNTHTEST10', active: true, percent_off: 10 }))
  push('seo_pages', withIds({ category: 'guides', slug: 'synthetic-fixture-page', title: 'Fixture Page', updatedAt: now() }))

  // ---- Per-user data ---------------------------------------------------
  for (const userId of SYNTHETIC_USERS) {
    const resumeId = randomUUID()
    push('resumes', withIds({ id: resumeId, userId, file_name: 'synthetic-resume.pdf', job_title: 'Synthetic Test Role', encrypted_text: synthEncrypt(`Synthetic resume content for ${userId} — not real.`) }))
    push('resume_versions', withIds({ userId, resumeId, version: 1, status: 'active', encrypted_text: synthEncrypt(`Synthetic resume version content for ${userId}.`) }))
    push('ats_reports', withIds({ userId, resumeId, overall_ats_score: 72, analysis: { keywords_matched: 12, keywords_missing: ['leadership', 'kubernetes'], sections: { summary: true, experience: true, education: false } } }))
    push('career_profiles', withIds({ userId, target_roles: ['Software Engineer', 'Product Manager'], years_experience: 5 }))
    push('user_preferences', withIds({ userId, theme: 'dark', email_notifications: true }))

    const interviewId = randomUUID()
    push('interview_sessions', withIds({ id: interviewId, userId, category: 'behavioral', target_role: 'Software Engineer', updated_at: now(), transcript_encrypted: synthEncrypt('Synthetic interview transcript — not real.') }))
    push('interview_recordings', withIds({ userId, interview_session_id: interviewId, mode: 'camera_mic', duration_ms: 120000 }))

    push('notifications', withIds({ userId, title: 'Synthetic notification', read: false, dedupeKey: `synth-${userId}-1` }))
    push('notifications', withIds({ userId, title: 'Synthetic notification 2', read: true, dedupeKey: `synth-${userId}-2` }))
    push('activity_log', withIds({ userId, action: 'synthetic.test.action', metadata: { source: 'fixture' } }))
    push('ai_usage', withIds({ userId, feature: 'resume_analysis', count: 3 }))
    push('ai_feedback', withIds({ userId, feature: 'resume_rewrite', rating: 5, provider: 'synthetic' }))
    push('studio_sessions', withIds({ userId, status: 'completed' }))
    push('feature_usage', withIds({ userId, feature: 'resume_analysis', bucket: '2026-09' }))
    push('usage_history', withIds({ userId, feature: 'resume_analysis', created_at: now() }))
    push('nova_briefings', withIds({ userId, summary: 'Synthetic briefing content.' }))
    push('nova_recommendation_state', withIds({ userId, last_recommendation_at: now() }))
    push('nova_conversations', withIds({ userId, messages: [{ role: 'user', text: 'synthetic message' }, { role: 'assistant', text: 'synthetic reply' }] }))
    push('coach_conversations', withIds({ userId, messages: [{ role: 'user', text: 'synthetic coaching question' }] }))
    push('career_roadmaps', withIds({ userId, title: 'Synthetic Roadmap' }))
    push('roadmap_items', withIds({ userId, title: 'Synthetic milestone', done: false }))
    push('favorite_jobs', withIds({ userId, job_title: 'Synthetic Job', company: 'Synthetic Co' }))
    push('saved_searches', withIds({ userId, query: 'synthetic search query' }))
    push('job_view_history', withIds({ userId, job_title: 'Synthetic Job', viewed_at: now() }))
    push('company_matches', withIds({ userId, companySlug: 'synthetic-co' }))

    const applicationId = randomUUID()
    push('applications', withIds({ id: applicationId, userId, company: 'Synthetic Co', role: 'Software Engineer', status: 'applied' }))
    push('application_timeline', withIds({ userId, applicationId, at: now(), type: 'status_change' }))
    push('application_reminders', withIds({ userId, applicationId, due_at: now(), state: 'pending' }))
    push('application_documents', withIds({ userId, applicationId, file_name: 'synthetic-cover-letter.pdf' }))
    push('offers', withIds({ userId, applicationId, status: 'pending', base_salary_paise: 1500000 }))

    push('referrals', withIds({ referrer_user_id: userId, referred_user_id: uid(99), code: `SYNTHREF${userId.slice(-4)}` }))
    push('referral_rewards', withIds({ userId, amount_paise: 10000 }))

    push('subscriptions', withIds({ userId, status: 'active', plan_code: 'premium_monthly', provider_subscription_id: `sub_synth_${userId}`, provider_payment_id: `pay_synth_${userId}` }))
    push('subscription_logs', withIds({ userId, subscription_id: `sub_synth_${userId}`, event: 'created' }))
    push('payments', withIds({ userId, provider_payment_id: `pay_synth_${userId}`, provider_order_id: `order_synth_${userId}`, status: 'captured' }))
    push('payment_events', withIds({ userId, eventId: `evt_synth_${userId}_${randomUUID()}`, event: 'payment.captured', provider: 'razorpay', created_at: now() }))
  }

  // ---- Admin / audit (not user-owned in the ownership sense; userId here
  // records who acted, per runbook section 5) --------------------------
  push('admin_users', withIds({ email: 'synthetic-admin@example.invalid', role: 'support' }))
  push('admin_audit_log', withIds({ userId: SYNTHETIC_USERS[0], action: 'admin.synthetic.action', createdAt: now() }))
  push('audit_logs', withIds({ userId: SYNTHETIC_USERS[0], event: 'synthetic.audit.event', created_at: now() }))
  push('encryption_audit', withIds({ userId: SYNTHETIC_USERS[0], reason: 'synthetic_decrypt_failure_test' }))

  // ---- OPTIONAL bucket (no userId requirement) ------------------------
  push('client_errors', withIds({ userId: SYNTHETIC_USERS[0], message: 'synthetic client error' }))
  push('client_perf', withIds({ name: 'lcp', path: '/synthetic', value_ms: 1200 }))
  push('visits', withIds({ path: '/synthetic', anonId: 'synth-anon-1' }))
  push('nova_analytics_events', withIds({ event: 'synthetic.nova.event' }))
  push('perf_samples', withIds({ metric: 'synthetic_metric', value: 42 }))

  return fixtures
}

export async function seedFixtures(db, fixtures) {
  const summary = {}
  for (const [name, docs] of Object.entries(fixtures)) {
    if (docs.length === 0) continue
    await db.collection(name).insertMany(docs, { ordered: false })
    summary[name] = docs.length
  }
  return summary
}

// ---- Deliberately-bad fixture variants, for negative-path tests --------

// Duplicates the APPLICATION-LEVEL `id` field (a plain string field with no
// database-level uniqueness constraint in this schema — unlike Mongo's
// native `_id`, which MongoDB itself refuses to let any collection
// duplicate, so a real "duplicate _id within one source collection"
// scenario cannot actually occur and isn't a meaningful thing to fixture).
// Each mutated document keeps its own distinct, valid `_id` so the insert
// itself succeeds — this reproduces a genuine, realistic data-quality bug
// (two records sharing a UUID) for the migration tool's verification step
// to catch, rather than something MongoDB would refuse to store in the
// first place.
export function withDuplicateId(fixtures, collectionName) {
  const docs = fixtures[collectionName]
  if (!docs || docs.length < 2) throw new Error(`withDuplicateId: '${collectionName}' needs at least 2 fixture docs`)
  const mutated = docs.map(d => ({ ...d }))
  mutated[1].id = mutated[0].id // force a duplicate application-level id; _id stays distinct
  return { ...fixtures, [collectionName]: mutated }
}

export function withDuplicateEventId(fixtures) {
  const docs = fixtures.payment_events
  if (!docs || docs.length < 2) throw new Error('withDuplicateEventId: need at least 2 payment_events fixtures')
  const mutated = docs.map(d => ({ ...d }))
  mutated[1].eventId = mutated[0].eventId
  return { ...fixtures, payment_events: mutated }
}

export function withMissingUserId(fixtures, collectionName) {
  const docs = fixtures[collectionName]
  if (!docs || docs.length < 1) throw new Error(`withMissingUserId: '${collectionName}' has no fixture docs`)
  const mutated = docs.map((d, i) => (i === docs.length - 1 ? { ...d, userId: undefined } : d))
  delete mutated[mutated.length - 1].userId
  return { ...fixtures, [collectionName]: mutated }
}

export function destinationConflictDoc(collectionName) {
  return withIds({ note: `Pre-existing destination-only document in '${collectionName}' — must be archived, never silently dropped, by promotion.` })
}
