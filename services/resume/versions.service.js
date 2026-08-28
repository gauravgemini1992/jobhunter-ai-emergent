// Resume Version Service. Immutable versions; the parent resume is never overwritten.
// Restoration produces a NEW version pointing at the restored content.
import { v4 as uuidv4 } from 'uuid'
import { repos } from '@/repositories'
import { ENGINE_VERSION } from '@/services/ats/engine/version'

function now() { return new Date().toISOString() }

export const versionsService = {
  async record({ userId, resumeId, kind, source, resume_text, section_changes = null, origin_recommendation = null, ai = null, parent_version_id = null, status = 'proposed', notes = null, ats_report_id = null }) {
    const id = uuidv4()
    const doc = {
      id, userId, resumeId,
      parent_version_id, kind, source, status,
      origin_recommendation, section_changes, notes, ats_report_id,
      resume_text, // NOTE: not encrypted in this MVP — same as ATS reports; upgrade via encryption service later
      ai_provider: ai?.provider || null, ai_model: ai?.model || null, ai_ms: ai?.ms || null,
      tokens_in: ai?.tokens_in || null, tokens_out: ai?.tokens_out || null,
      engine_version: ENGINE_VERSION, created_at: now(), updated_at: now(),
    }
    await (await repos.resumeVersion.col()).insertOne(doc)
    return { ...doc, _id: undefined }
  },
  async list(userId, resumeId) { return repos.resumeVersion.listForResume(resumeId, userId, { limit: 100 }) },
  async get(id, userId) { return repos.resumeVersion.findByUserAndId(id, userId) },
  async accept(id, userId, { by = null } = {}) {
    const c = await repos.resumeVersion.col()
    const r = await c.findOneAndUpdate({ id, userId }, { $set: { status: 'accepted', accepted_at: now(), accepted_by: by || userId, updated_at: now() } }, { returnDocument: 'after', projection: { _id: 0 } })
    return r?.value || r || null
  },
  async reject(id, userId, { by = null } = {}) {
    const c = await repos.resumeVersion.col()
    const r = await c.findOneAndUpdate({ id, userId }, { $set: { status: 'rejected', rejected_at: now(), rejected_by: by || userId, updated_at: now() } }, { returnDocument: 'after', projection: { _id: 0 } })
    return r?.value || r || null
  },
  async restore(id, userId) {
    const v = await this.get(id, userId)
    if (!v) { const e = new Error('Version not found'); e.code = 'VERSION_NOT_FOUND'; throw e }
    return this.record({ userId, resumeId: v.resumeId, kind: 'restore', source: 'user', resume_text: v.resume_text, parent_version_id: v.id, status: 'accepted', notes: `Restored from version ${v.id}` })
  },
  // Phase 6: the "Edit" step of Preview/Accept/Edit/Reject -- previously
  // absent entirely (a user could only accept an AI proposal verbatim or
  // reject it outright; this repo's own header comment already anticipated
  // "rewrite / edit / restore" but only rewrite/restore existed). Only a
  // still-`proposed` version can be edited -- once accepted/rejected/edited,
  // further changes go through a new proposal instead, keeping every version
  // row an honest, immutable record of what it actually was at each state.
  async edit(id, userId, editedText, { by = null } = {}) {
    if (!editedText?.trim()) { const e = new Error('editedText required'); e.code = 'EDITED_TEXT_REQUIRED'; throw e }
    const v = await this.get(id, userId)
    if (!v) { const e = new Error('Version not found'); e.code = 'VERSION_NOT_FOUND'; throw e }
    if (v.status !== 'proposed') { const e = new Error(`Version is '${v.status}', not 'proposed' -- only a proposed version can be edited`); e.code = 'VERSION_NOT_EDITABLE'; throw e }
    const c = await repos.resumeVersion.col()
    const r = await c.findOneAndUpdate(
      { id, userId },
      { $set: { status: 'edited', ai_proposed_text: v.resume_text, resume_text: editedText, edited_at: now(), edited_by: by || userId, accepted_at: now(), accepted_by: by || userId, updated_at: now() } },
      { returnDocument: 'after', projection: { _id: 0 } },
    )
    return r?.value || r || null
  },
}
