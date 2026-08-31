// v3.1.7 — Application Intelligence Platform.
// The applications service is now the CENTRAL RECORD that connects every
// existing engine (ATS, Career, Interview, Rewrite, Roadmap) to a job hunt.
// It never duplicates business logic — it only stores REFERENCES + compact
// snapshots and delegates every heavy computation to the source-of-truth
// service.
import { repos } from '@/repositories'
import { APPLICATION_STATUS } from '@/packages/config/constants'
import {
  APPLICATION_STAGES,
  LEGACY_TO_STAGE,
  toLegacyStatus,
  fromLegacyStatus,
  isTransitionAllowed,
} from './config'
import { timelineService } from './timeline.service'
import { remindersService } from './reminders.service'
import { documentsService } from './documents.service'
import { applicationIntelligenceService } from './intelligence.service'

function _decorate(row) {
  if (!row) return row
  const stage = row.stage || LEGACY_TO_STAGE[row.status] || 'saved'
  return { ...row, stage, status: row.status || toLegacyStatus(stage) }
}

export class ApplicationsService {
  // ------------ Base CRUD (backward compatible) ------------
  async list(userId) {
    const rows = await repos.application.findByUser(userId, { limit: 200 })
    return (rows || []).map(_decorate)
  }

  async get(id, userId) {
    const row = await repos.application.findById(id, userId).catch(() => null)
    return row ? _decorate(row) : null
  }

  async create(userId, data = {}) {
    let stage = data.stage
    let status = data.status
    if (stage && !APPLICATION_STAGES.includes(stage)) stage = null
    if (!stage && status) stage = LEGACY_TO_STAGE[status] || null
    if (!stage) stage = 'saved'
    if (!status || !APPLICATION_STATUS.includes(status)) status = toLegacyStatus(stage)

    const payload = {
      userId,
      status, stage,
      company: data.company || null,
      role: data.role || data.title || null,
      url: data.url || null,
      job_description: data.job_description || data.jobDescription || null,
      source: data.source || null,
      links: data.links || {},
      notes: [],
      snapshot: data.snapshot || null,
    }
    const row = await repos.application.create(payload)
    await timelineService.record({ applicationId: row.id, userId, type: 'created', actor: 'user', source: 'api', detail: `Application created at stage ${stage}.` })
    return _decorate(row)
  }

  async update(id, userId, patch = {}) {
    if (patch.stage && !APPLICATION_STAGES.includes(patch.stage)) delete patch.stage
    if (patch.status && !APPLICATION_STATUS.includes(patch.status)) delete patch.status
    // Keep legacy status <-> new stage in sync.
    if (patch.stage && !patch.status) patch.status = toLegacyStatus(patch.stage)
    if (patch.status && !patch.stage) patch.stage = fromLegacyStatus(patch.status)
    const row = await repos.application.update(id, userId, patch)
    return row ? _decorate(row) : null
  }

  async remove(id, userId) {
    await Promise.all([
      timelineService.remove(id, userId).catch(() => null),
      remindersService.removeByApplication({ applicationId: id, userId }).catch(() => null),
      documentsService.removeByApplication({ applicationId: id, userId }).catch(() => null),
    ])
    return repos.application.delete(id, userId)
  }

  async byStatus(userId) {
    const all = await this.list(userId)
    const grouped = Object.fromEntries(APPLICATION_STATUS.map(s => [s, []]))
    for (const a of all) (grouped[a.status] ||= []).push(a)
    return grouped
  }

  async byStage(userId) {
    const all = await this.list(userId)
    const grouped = Object.fromEntries(APPLICATION_STAGES.map(s => [s, []]))
    for (const a of all) (grouped[a.stage] ||= []).push(a)
    return grouped
  }

  // ------------ v3.1.7: stage transitions with validation ------------
  async changeStage({ id, userId, stage, note = null, force = false }) {
    if (!APPLICATION_STAGES.includes(stage)) { const e = new Error('bad stage'); e.code = 'BAD_STAGE'; throw e }
    const app = await this.get(id, userId)
    if (!app) { const e = new Error('Application not found'); e.code = 'APP_NOT_FOUND'; throw e }
    const from = app.stage
    if (!force) {
      const ok = await isTransitionAllowed(from, stage)
      if (!ok) { const e = new Error(`transition ${from} -> ${stage} not allowed`); e.code = 'TRANSITION_NOT_ALLOWED'; throw e }
    }
    const patch = { stage, status: toLegacyStatus(stage) }
    const row = await repos.application.update(id, userId, patch)
    await timelineService.record({ applicationId: id, userId, type: 'stage_changed', actor: 'user', source: 'api', detail: `${from || 'unset'} \u2192 ${stage}`, meta: { from, to: stage, forced: !!force, note } })
    // Auto-create rule-based reminders.
    try { await remindersService.createFromStage({ applicationId: id, userId, stage }) } catch {}
    return _decorate(row)
  }

  // ------------ v3.1.7: links (resume version, ATS, cover letter, roadmap, interview session) ------------
  async link({ id, userId, links = {} }) {
    const app = await this.get(id, userId)
    if (!app) { const e = new Error('Application not found'); e.code = 'APP_NOT_FOUND'; throw e }
    const merged = { ...(app.links || {}) }
    // ROUND 7 FIX: this used to accept resumeId + atsReportId with no
    // cross-check at all — the "Link" dialog offers them as two independent
    // dropdowns, so picking an ATS report scored against a DIFFERENT resume
    // than the one being linked silently produced an application whose
    // displayed ATS score/JD-match belonged to the wrong resume entirely
    // (found live via existing data: an application's atsReportId pointed
    // at a report for a resume other than its own linked resumeId). The
    // effective resumeId after this call (either newly given or already
    // stored) must match the ATS report's own resumeId whenever both exist.
    const effectiveResumeId = links.resumeId !== undefined ? links.resumeId : app.links?.resumeId
    const effectiveAtsReportId = links.atsReportId !== undefined ? links.atsReportId : app.links?.atsReportId
    if (effectiveResumeId && effectiveAtsReportId) {
      const report = await repos.ats.findById(effectiveAtsReportId, userId).catch(() => null)
      if (report && report.resumeId !== effectiveResumeId) {
        const e = new Error('That ATS report was generated for a different resume than the one being linked.')
        e.code = 'RESUME_ATS_MISMATCH'
        throw e
      }
    }
    const emittedEvents = []
    for (const [k, v] of Object.entries(links)) {
      if (v == null || v === '') continue
      merged[k] = v
      if (k === 'resumeId' || k === 'resumeVersionId') emittedEvents.push({ type: 'resume_linked', detail: `${k}=${v}` })
      else if (k === 'atsReportId') emittedEvents.push({ type: 'ats_linked', detail: `atsReportId=${v}` })
      else if (k === 'coverLetterId') emittedEvents.push({ type: 'cover_letter_linked', detail: `coverLetterId=${v}` })
      else if (k === 'roadmapId') emittedEvents.push({ type: 'roadmap_linked', detail: `roadmapId=${v}` })
      else if (k === 'interviewSessionId') emittedEvents.push({ type: 'interview_linked', detail: `interviewSessionId=${v}` })
    }
    const row = await repos.application.update(id, userId, { links: merged })
    for (const ev of emittedEvents) await timelineService.record({ applicationId: id, userId, type: ev.type, actor: 'user', source: 'api', detail: ev.detail })
    // Refresh snapshot after linking so analytics stay up to date.
    try { const snap = await applicationIntelligenceService.buildSnapshot({ userId, application: { ...(row || app), links: merged } }); if (snap) await repos.application.update(id, userId, { snapshot: snap }) } catch {}
    return _decorate(await this.get(id, userId))
  }

  async unlink({ id, userId, keys = [] }) {
    const app = await this.get(id, userId)
    if (!app) { const e = new Error('Application not found'); e.code = 'APP_NOT_FOUND'; throw e }
    const merged = { ...(app.links || {}) }
    for (const k of keys) delete merged[k]
    const row = await repos.application.update(id, userId, { links: merged })
    // ROUND 7 FIX: link() refreshes the cached snapshot (ats_score,
    // interview_readiness, etc.) after every change so the board never
    // shows stale numbers -- unlink() never did, so removing a link (e.g.
    // correcting a mismatched atsReportId) left the OLD score cached and
    // displayed with nothing behind it anymore, which is more misleading
    // than the original stale link. Mirror link()'s refresh here too.
    try { const snap = await applicationIntelligenceService.buildSnapshot({ userId, application: { ...(row || app), links: merged } }); if (snap) await repos.application.update(id, userId, { snapshot: snap }) } catch {}
    return _decorate(await this.get(id, userId))
  }

  // ------------ v3.1.7: notes ------------
  async addNote({ id, userId, note }) {
    if (!note?.trim()) { const e = new Error('note required'); e.code = 'NOTE_REQUIRED'; throw e }
    const app = await this.get(id, userId)
    if (!app) { const e = new Error('Application not found'); e.code = 'APP_NOT_FOUND'; throw e }
    const entry = { id: `n_${Date.now()}`, text: note, at: new Date().toISOString() }
    const notes = [...(app.notes || []), entry]
    await repos.application.update(id, userId, { notes })
    await timelineService.record({ applicationId: id, userId, type: 'note_added', actor: 'user', source: 'api', detail: note.slice(0, 200) })
    return { note: entry, total_notes: notes.length }
  }

  // ------------ v3.1.7: full record with derived intelligence ------------
  async detail({ id, userId }) {
    const app = await this.get(id, userId)
    if (!app) return null
    const [intelligence, timeline, reminders, documents] = await Promise.all([
      applicationIntelligenceService.summary({ userId, application: app }).catch(() => null),
      timelineService.list({ applicationId: id, userId, limit: 100 }),
      remindersService.list({ applicationId: id, userId, limit: 50 }),
      documentsService.list({ applicationId: id, userId, limit: 50 }),
    ])
    return { ...app, intelligence, timeline, reminders, documents }
  }
}
export const applicationsService = new ApplicationsService()
