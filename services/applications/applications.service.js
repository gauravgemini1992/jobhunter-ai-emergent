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
  APPLICATIONS_LIST_LIMIT,
} from './config'
import { timelineService } from './timeline.service'
import { remindersService } from './reminders.service'
import { documentsService } from './documents.service'
import { applicationIntelligenceService } from './intelligence.service'
import { legacyJobKey } from '@/services/jobs/sources/canonical-job'
import { safeExternalUrlOrNull, isSafeExternalUrl } from './url-safety'
import { classifyApplicationMethod } from './config'

function _decorate(row) {
  if (!row) return row
  const stage = row.stage || LEGACY_TO_STAGE[row.status] || 'saved'
  return { ...row, stage, status: row.status || toLegacyStatus(stage) }
}

export class ApplicationsService {
  // ------------ Base CRUD (backward compatible) ------------
  async list(userId) {
    // Step 5: decorate every row with `next_reminder_due_at` (earliest
    // pending reminder for that application) so the upgraded Applications
    // list page can render/sort a real Follow-up column without an N+1
    // reminders fetch per row — one extra list call for the whole page.
    const [rows, pendingReminders] = await Promise.all([
      repos.application.findByUser(userId, { limit: APPLICATIONS_LIST_LIMIT }),
      remindersService.list({ userId, state: 'pending', limit: 500 }).catch(() => []),
    ])
    const nextDueByApp = new Map()
    for (const r of pendingReminders) {
      const cur = nextDueByApp.get(r.applicationId)
      if (!cur || r.due_at < cur) nextDueByApp.set(r.applicationId, r.due_at)
    }
    return (rows || []).map(row => ({ ...(_decorate(row)), next_reminder_due_at: nextDueByApp.get(row.id) || null }))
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

    // Step 6 — the server, not the client, decides what's a safe external
    // destination. A URL that doesn't survive isSafeExternalUrl() (bad
    // scheme, javascript:/data:, malformed) is silently dropped to null
    // rather than persisted — this path is reused by both the legacy manual
    // "Add" form and applyToJob() below, so neither can store a dangerous URL.
    const safeUrl = safeExternalUrlOrNull(data.url)
    const payload = {
      userId,
      status, stage,
      company: data.company || null,
      role: data.role || data.title || null,
      url: safeUrl,
      job_description: data.job_description || data.jobDescription || null,
      source: data.source || null,
      links: data.links || {},
      notes: [],
      snapshot: data.snapshot || null,
      // Step 5 — optional job-identity fields, only ever populated by
      // applyToJob() below (never by the legacy manual "Add" form). Left
      // null/absent here, they simply sit outside the unique+sparse
      // {userId,job_key} index, so nothing about existing manually-added
      // applications changes.
      job_key: data.job_key || null,
      job_source: data.job_source || null,
      job_external_id: data.job_external_id || null,
      // Step 6 — honest application-method classification (section 19).
      application_method: classifyApplicationMethod({ url: safeUrl, source: data.source || null }),
    }
    const row = await repos.application.create(payload)
    await timelineService.record({ applicationId: row.id, userId, type: 'created', actor: 'user', source: 'api', detail: `Application created at stage ${stage}.` })
    return _decorate(row)
  }

  // ------------ Step 5: Application Command Center — the Apply entrypoint ------------
  // Called the instant a user clicks "Apply" anywhere (Jobs search results,
  // the Opportunity Intelligence dialog) — NEVER redirects externally itself.
  // It only creates or reopens the in-app application record; the caller
  // (route handler) then hands the id back so the frontend can navigate into
  // the Application Workspace. Duplicate protection is real, not
  // best-effort: `job_key` is checked here AND enforced again by a
  // unique {userId,job_key} DB index that is partial on job_key being a string
  // (repositories/mongo/applications-indexes.js; so applications that have no
  // job_key, such as manually added ones, are never limited), so two near-simultaneous Apply
  // clicks on the same job can race the pre-check but can never both insert
  // — the loser's insert throws E11000 and is caught below, and the
  // existing record is returned instead of a duplicate.
  async applyToJob({ userId, job = {} }) {
    const jobKey = legacyJobKey(job)
    if (jobKey) {
      const existing = (await repos.application.findByUser(userId, { limit: 1, filter: { job_key: jobKey } }))[0]
      if (existing) return { application: _decorate(existing), created: false }
    }
    const payload = {
      stage: 'preparing',
      company: job.company || null,
      role: job.title || job.role || null,
      url: job.url || job.application_url || null,
      job_description: job.job_description || job.description || null,
      source: job.source || null,
      job_key: jobKey,
      job_source: job.source || null,
      job_external_id: job.external_id != null ? String(job.external_id) : (job.source_job_id != null ? String(job.source_job_id) : null),
    }
    try {
      const created = await this.create(userId, payload)
      return { application: created, created: true }
    } catch (e) {
      if (jobKey && (e?.code === 11000 || /E11000/.test(String(e?.message || '')))) {
        const existing = (await repos.application.findByUser(userId, { limit: 1, filter: { job_key: jobKey } }))[0]
        if (existing) return { application: _decorate(existing), created: false }
      }
      throw e
    }
  }

  // Step 6 hardening: this is the backing method for the GENERIC catch-all
  // PATCH /applications/:id route — the one endpoint that used to accept
  // whatever fields a client's request body happened to contain. That's a
  // real gap the same class of bug section 21 calls out: a client could
  // previously overwrite `url` (opening a phishing link the next time
  // "Open Employer Application" is clicked), `job_key` (colliding with or
  // escaping duplicate protection), or `applied_at`/`application_started_at`
  // directly (fabricating a timeline with no real event behind it),
  // completely bypassing changeStage()/link()/addNote()/launchExternal()'s
  // validation, timestamps, and event recording.
  //
  // Fix: an explicit ALLOWLIST, same pattern remindersService.update()
  // already uses elsewhere in this codebase — safer than a blocklist that
  // could miss the next sensitive field someone adds to the model. Today
  // the only legitimate generic-PATCH use is the Application Workspace's
  // checklist. Stage changes must go through changeStage() (transition
  // validation + first-arrival-wins timestamps + timeline + reminders) —
  // grep confirms nothing in this codebase currently sends stage/status
  // through this generic path, so removing that old handling here closes
  // the gap with no behavior change for any real caller.
  async update(id, userId, patch = {}) {
    const allowed = {}
    if (Array.isArray(patch.checklist)) allowed.checklist = patch.checklist
    const row = await repos.application.update(id, userId, allowed)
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
    const now = new Date().toISOString()
    const patch = { stage, status: toLegacyStatus(stage), last_status_change: now }
    // Step 5 \u2014 honest external-application timestamps. `application_started_at`
    // marks the moment the employer's OWN portal was opened (never a real
    // submission); `applied_at` marks the moment the user explicitly
    // confirmed they actually submitted it there. Never auto-set applied_at
    // just because a portal was opened \u2014 that would silently reintroduce the
    // fabricated "instant Applied" behavior this feature replaces. Both are
    // set at most once (first arrival wins) so re-entering a stage \u2014 e.g.
    // reopening after `closed -> saved -> ... -> applied` again \u2014 doesn't
    // overwrite the original timestamp.
    if (stage === 'application_started' && !app.application_started_at) patch.application_started_at = now
    if (stage === 'applied' && !app.applied_at) patch.applied_at = now
    const row = await repos.application.update(id, userId, patch)
    await timelineService.record({ applicationId: id, userId, type: 'stage_changed', actor: 'user', source: 'api', detail: `${from || 'unset'} \u2192 ${stage}`, meta: { from, to: stage, forced: !!force, note } })
    // Step 6 \u2014 a distinct, human-readable event on top of the generic
    // stage_changed one, only for the moment the user explicitly confirms
    // a real submission (never fired just for reaching application_started
    // \u2014 that has its own external_portal_opened event from launchExternal()).
    if (stage === 'applied' && patch.applied_at) {
      await timelineService.record({ applicationId: id, userId, type: 'marked_applied', actor: 'user', source: 'api', detail: 'Marked as Applied.' })
    }
    // Auto-create rule-based reminders.
    try { await remindersService.createFromStage({ applicationId: id, userId, stage }) } catch {}
    return _decorate(row)
  }

  // ------------ Step 6: External Career Portal Workspace ------------
  // The ONLY method that may open an employer's external application URL.
  // Never trusts a client-supplied URL \u2014 always re-derives the canonical
  // destination from the stored, ownership-checked application record, and
  // re-validates it (isSafeExternalUrl) even though applyToJob()/create()
  // already validated it at write time, in case a record was ever written
  // by a path that didn't. Records a distinct `external_portal_opened`
  // timeline event on every launch (not just the first), and advances the
  // stage to `application_started` via the existing changeStage() \u2014 so the
  // transition matrix, first-arrival-wins timestamp, generic stage_changed
  // event, and rule-based reminders all stay centralized in one place
  // rather than duplicated here.
  async launchExternal({ id, userId }) {
    const app = await this.get(id, userId)
    if (!app) { const e = new Error('Application not found'); e.code = 'APP_NOT_FOUND'; throw e }
    if (!app.url || !isSafeExternalUrl(app.url)) {
      const e = new Error('No valid application URL on file for this application.')
      e.code = 'NO_SAFE_URL'
      throw e
    }
    await timelineService.record({ applicationId: id, userId, type: 'external_portal_opened', actor: 'user', source: 'api', detail: 'Opened the employer application in a new tab.' })
    let result = app
    if (app.stage === 'saved' || app.stage === 'preparing') {
      try { result = await this.changeStage({ id, userId, stage: 'application_started' }) }
      catch (e) {
        // A transition somehow not allowed (e.g. config was edited to
        // remove it) shouldn't hide the fact that the portal DID open \u2014
        // the event above already recorded that honestly. Surface the
        // un-advanced application rather than failing the whole launch.
      }
    }
    return { application: _decorate(result), url: app.url }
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
    // Step 5: fetch once whenever an ATS report is involved (not only when
    // BOTH ids are present, as before) so the resume-score snapshot below
    // can use the same report — never a second round-trip. The mismatch
    // THROW still only fires when both ids are present and disagree,
    // identical to the pre-Step-5 behavior.
    const atsReport = effectiveAtsReportId ? await repos.ats.findById(effectiveAtsReportId, userId).catch(() => null) : null
    if (effectiveResumeId && effectiveAtsReportId && atsReport && atsReport.resumeId !== effectiveResumeId) {
      const e = new Error('That ATS report was generated for a different resume than the one being linked.')
      e.code = 'RESUME_ATS_MISMATCH'
      throw e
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
    // Step 5: lightweight resume-score snapshot — NOT a scoring rebuild, just
    // recording whatever ATS score already exists at link time so the
    // Application Workspace can show a before/after without recomputing
    // anything. `resume_score_before` is set only the first time (first
    // link-with-a-score wins); every later link keeps refreshing `_after`.
    const scorePatch = {}
    if (atsReport && typeof atsReport.overall_ats_score === 'number') {
      scorePatch.resume_score_after = atsReport.overall_ats_score
      if (app.resume_score_before == null) scorePatch.resume_score_before = atsReport.overall_ats_score
    }
    const row = await repos.application.update(id, userId, { links: merged, ...scorePatch })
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
