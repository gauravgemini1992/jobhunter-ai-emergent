// v3.1.7 — Application Analytics Service.
// Deterministic aggregations across a user's application portfolio. No LLM.
import { repos } from '@/repositories'
import { getDb } from '@/repositories/mongo/mongo.client'
import { appConfig, LEGACY_TO_STAGE } from './config'

function _normStage(row) { return row.stage || LEGACY_TO_STAGE[row.status] || 'saved' }

const INTERVIEW_STAGES = new Set(['hr_interview', 'technical_interview', 'manager_round', 'final_round', 'assignment'])
// Step 7 — "resolved" stages are never "stalled": nothing is expected to
// move on them again (accepted/rejected/withdrawn/closed can technically
// be reopened per DEFAULT_TRANSITIONS, but that's a deliberate user action,
// not a thing to nudge someone about).
const TERMINAL_STAGES = new Set(['accepted', 'rejected', 'withdrawn', 'closed'])

export const applicationAnalyticsService = {
  async summary(userId) {
    const [apps, thresholds] = await Promise.all([
      repos.application.findByUser(userId, { limit: 500 }),
      appConfig.analyticsThresholds(),
    ])
    const total = apps.length
    const byStage = {}
    for (const a of apps) { const s = _normStage(a); byStage[s] = (byStage[s] || 0) + 1 }

    const applied = apps.filter(a => !['saved'].includes(_normStage(a)))
    const interviewed = apps.filter(a => INTERVIEW_STAGES.has(_normStage(a)) || ['offer', 'accepted'].includes(_normStage(a)))
    const offered = apps.filter(a => ['offer', 'accepted'].includes(_normStage(a)))
    const accepted = apps.filter(a => _normStage(a) === 'accepted')
    const rejected = apps.filter(a => _normStage(a) === 'rejected')
    const withdrawn = apps.filter(a => _normStage(a) === 'withdrawn')

    const interviewRate = applied.length ? interviewed.length / applied.length : 0
    const offerRate = applied.length ? offered.length / applied.length : 0
    const rejectionRate = applied.length ? rejected.length / applied.length : 0

    // Cross-engine averages — ATS + Interview readiness snapshots stored on app record.
    const atsScores = apps.map(a => a.snapshot?.ats_score).filter(Number.isFinite)
    const readiness = apps.map(a => a.snapshot?.interview_readiness).filter(Number.isFinite)

    // Success-per-resume-version + cover letter.
    const byResumeVersion = {}
    const byCoverLetter = {}
    for (const a of apps) {
      const rv = a.links?.resumeVersionId
      const cl = a.links?.coverLetterId
      const stage = _normStage(a)
      const isSuccess = stage === 'accepted' || stage === 'offer'
      if (rv) { const b = byResumeVersion[rv] = byResumeVersion[rv] || { total: 0, success: 0 }; b.total++; if (isSuccess) b.success++ }
      if (cl) { const b = byCoverLetter[cl] = byCoverLetter[cl] || { total: 0, success: 0 }; b.total++; if (isSuccess) b.success++ }
    }
    const bestResume = Object.entries(byResumeVersion).sort((a, b) => (b[1].success / (b[1].total || 1)) - (a[1].success / (a[1].total || 1)))[0]
    const bestCoverLetter = Object.entries(byCoverLetter).sort((a, b) => (b[1].success / (b[1].total || 1)) - (a[1].success / (a[1].total || 1)))[0]

    // Skill gap trend — count of critical gaps stored in snapshots.
    const gapCounts = {}
    for (const a of apps) for (const g of (a.snapshot?.critical_gaps || [])) gapCounts[g] = (gapCounts[g] || 0) + 1
    const skillGapTrend = Object.entries(gapCounts).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([skill, count]) => ({ skill, count }))

    // Portfolio flags.
    const avgAts = atsScores.length ? Math.round(atsScores.reduce((a, b) => a + b, 0) / atsScores.length) : null
    const avgReadiness = readiness.length ? Math.round(readiness.reduce((a, b) => a + b, 0) / readiness.length) : null
    const flags = []
    if (avgAts != null && avgAts < thresholds.low_ats_score) flags.push({ code: 'low_avg_ats', value: avgAts, threshold: thresholds.low_ats_score })
    if (avgReadiness != null && avgReadiness < thresholds.low_interview_readiness) flags.push({ code: 'low_avg_readiness', value: avgReadiness, threshold: thresholds.low_interview_readiness })
    if (applied.length && interviewRate < thresholds.healthy_interview_rate) flags.push({ code: 'low_interview_rate', value: Number(interviewRate.toFixed(2)), threshold: thresholds.healthy_interview_rate })
    if (applied.length && offerRate < thresholds.healthy_offer_rate) flags.push({ code: 'low_offer_rate', value: Number(offerRate.toFixed(2)), threshold: thresholds.healthy_offer_rate })

    return {
      engine_version: 'v3.1.7',
      as_of: new Date().toISOString(),
      total_applications: total,
      by_stage: byStage,
      counts: { applied: applied.length, interviewed: interviewed.length, offered: offered.length, accepted: accepted.length, rejected: rejected.length, withdrawn: withdrawn.length },
      rates: { interview_rate: Number(interviewRate.toFixed(3)), offer_rate: Number(offerRate.toFixed(3)), rejection_rate: Number(rejectionRate.toFixed(3)) },
      averages: { ats_score: avgAts, interview_readiness: avgReadiness },
      most_successful_resume_version: bestResume ? { resumeVersionId: bestResume[0], ...bestResume[1] } : null,
      most_successful_cover_letter: bestCoverLetter ? { coverLetterId: bestCoverLetter[0], ...bestCoverLetter[1] } : null,
      skill_gap_trend: skillGapTrend,
      thresholds, flags,
    }
  },

  // Step 7 (Application Tracking) — deterministic "stalled" detection: an
  // ACTIVE application (not accepted/rejected/withdrawn/closed) whose stage
  // hasn't moved in `stalled_after_days` (config-driven). Reuses
  // `last_status_change` — already stamped by changeStage() on every real
  // transition — falling back to `createdAt` for a record that has never
  // changed stage. Feeds the Applications page KPI and Nova's daily brief;
  // no new timestamp field, no new architecture.
  async stalledApplications(userId) {
    const [apps, thresholds] = await Promise.all([
      repos.application.findByUser(userId, { limit: 500 }),
      appConfig.analyticsThresholds(),
    ])
    const days = thresholds.stalled_after_days || 14
    const cutoff = Date.now() - days * 24 * 3600 * 1000
    const stalled = apps.filter(a => {
      if (TERMINAL_STAGES.has(_normStage(a))) return false
      const lastActivity = a.last_status_change || a.createdAt
      if (!lastActivity) return false
      return new Date(lastActivity).getTime() < cutoff
    })
    stalled.sort((a, b) => new Date(a.last_status_change || a.createdAt) - new Date(b.last_status_change || b.createdAt))
    return {
      count: stalled.length,
      threshold_days: days,
      items: stalled.slice(0, 20).map(a => ({
        id: a.id, company: a.company, role: a.role, stage: _normStage(a),
        last_activity_at: a.last_status_change || a.createdAt,
      })),
    }
  },

  async timelineDigest(userId, { days = 30 } = {}) {
    try {
      const db = await getDb()
      const since = new Date(Date.now() - days * 24 * 3600 * 1000).toISOString()
      const rows = await db.collection('application_timeline').find({ userId, at: { $gte: since } }).sort({ at: -1 }).limit(500).project({ _id: 0 }).toArray()
      const byType = {}
      for (const r of rows) byType[r.type] = (byType[r.type] || 0) + 1
      return { engine_version: 'v3.1.7', window_days: days, total_events: rows.length, by_type: byType, recent: rows.slice(0, 20) }
    } catch { return { engine_version: 'v3.1.7', window_days: days, total_events: 0, by_type: {}, recent: [] } }
  },
}
