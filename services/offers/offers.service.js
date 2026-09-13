// v3.1.8 — Offer Management Service.
// Central CRUD + orchestration for offer records. Every offer is linked to
// an application; downstream services (compensation, readiness, comparison,
// negotiation, decision) delegate off of THIS record.
import { repos } from '@/repositories'
import { v4 as uuidv4 } from 'uuid'
import { OfferMongoRepository } from '@/repositories/mongo/offer.mongo.repo'
import { OFFER_STATUSES, EMPLOYMENT_TYPES, WORK_MODELS } from './config'
import { compensationService } from './compensation.service'
import { offerReadinessService } from './readiness.service'
import { offerComparisonService } from './comparison.service'
import { negotiationService } from './negotiation.service'
import { decisionSupportService } from './decision.service'
import { timelineService } from '@/services/applications/timeline.service'

const offerRepo = new OfferMongoRepository()

function _sanitize(row) {
  if (!row) return row
  const { _id, ...rest } = row
  return rest
}

// See the comment at create()'s `compensation:` line — folds a legacy/
// caller-supplied top-level `benefits`/`leave` into the canonical nested
// location the whole offers subsystem actually reads from.
function _withNestedBenefitsLeave(compensation, topLevelBenefits, topLevelLeave) {
  const comp = { ...(compensation || {}) }
  if (topLevelBenefits || comp.benefits) comp.benefits = { ...(comp.benefits || {}), ...(topLevelBenefits || {}) }
  if (topLevelLeave || comp.leave) comp.leave = { ...(comp.leave || {}), ...(topLevelLeave || {}) }
  return comp
}

export const offersService = {
  _repo: offerRepo,

  async list({ userId, applicationId = null, status = null, limit = 100 }) {
    if (applicationId) return (await offerRepo.findByApplication(applicationId, userId)).map(_sanitize)
    const rows = await offerRepo.findByUser(userId, { limit })
    let filtered = rows
    if (status) filtered = rows.filter(r => r.status === status)
    return filtered.map(_sanitize)
  },

  async get(id, userId) { const r = await offerRepo.findById(id, userId); return _sanitize(r) },

  async create(userId, data = {}) {
    if (!data.company || !data.role) { const e = new Error('company + role required'); e.code = 'BAD_INPUT'; throw e }
    const status = OFFER_STATUSES.includes(data.status) ? data.status : 'received'
    const employment_type = EMPLOYMENT_TYPES.includes(data.employment_type) ? data.employment_type : 'full_time'
    const work_model = WORK_MODELS.includes(data.work_model) ? data.work_model : 'onsite'
    const payload = {
      userId,
      applicationId: data.applicationId || null,
      company: data.company,
      role: data.role,
      level: data.level || null,
      level_uplift_years: data.level_uplift_years || 0,
      location: data.location || null,
      country: data.country || 'IN',
      employment_type, work_model, status,
      currency: data.currency || 'INR',
      offer_date: data.offer_date || new Date().toISOString(),
      joining_date: data.joining_date || null,
      expiry_date: data.expiry_date || null,
      // compensationService.analyze() reads benefits/leave NESTED inside
      // `compensation` (offer.compensation.benefits / .leave — matching the
      // documented entity schema in docs/v3.1.8-offer-intelligence.md).
      // Accept a caller sending either shape (nested-in-compensation, the
      // canonical one; or a top-level `benefits`/`leave` sibling) but always
      // STORE nested, via _withNestedBenefitsLeave() below — previously
      // `data.benefits`/`data.leave` were stored as dead top-level siblings
      // that no scoring engine (compensation/readiness/comparison/
      // negotiation) ever read, so benefits/leave entered here silently
      // never affected any analysis.
      compensation: _withNestedBenefitsLeave(data.compensation, data.benefits, data.leave),
      offer_letter_ref: data.offer_letter_ref || null,
      notes: data.notes || [],
      links: data.links || {},
      meta: data.meta || {},
    }
    const row = await offerRepo.create(payload)
    if (payload.applicationId) {
      try {
        await timelineService.record({ applicationId: payload.applicationId, userId, type: 'offer_received', actor: 'user', source: 'api', detail: `Offer received from ${payload.company}.`, meta: { offer_id: row.id } })
      } catch {}
    }
    // v3.1.9 — Notifications & Reminders Delivery. Independent of the
    // applicationId-gated timeline event above: an offer is worth notifying
    // about even when it isn't linked to a tracked application. Same
    // dynamic-import push() pattern already used by ats.service.js /
    // resume.service.js / interview.service.js.
    try {
      const { notificationsService } = await import('@/services/notifications/notifications.service')
      await notificationsService.push({
        userId, type: 'offer_update',
        title: `New offer received — ${payload.company}`,
        body: `${payload.role} at ${payload.company}. Tap to review compensation and readiness.`,
        url: `/offers/${row.id}`, dedupeKey: `offer:received:${row.id}`,
        sourceType: 'offer', sourceId: row.id,
      })
    } catch {}
    return _sanitize(row)
  },

  async update(id, userId, patch = {}) {
    if (patch.status && !OFFER_STATUSES.includes(patch.status)) delete patch.status
    if (patch.employment_type && !EMPLOYMENT_TYPES.includes(patch.employment_type)) delete patch.employment_type
    if (patch.work_model && !WORK_MODELS.includes(patch.work_model)) delete patch.work_model
    // Same benefits/leave nesting fix as create() — a PATCH carrying a
    // top-level `benefits`/`leave` (instead of nested under `compensation`)
    // would otherwise silently write a dead field no scoring engine reads.
    if (patch.benefits || patch.leave || patch.compensation) {
      patch.compensation = _withNestedBenefitsLeave(patch.compensation, patch.benefits, patch.leave)
      delete patch.benefits
      delete patch.leave
    }
    const before = await this.get(id, userId)
    const row = await offerRepo.update(id, userId, patch)
    if (patch.status && row && before && before.applicationId) {
      try {
        const type = patch.status === 'accepted' ? 'offer_accepted' : patch.status === 'declined' ? 'offer_rejected' : 'custom'
        await timelineService.record({ applicationId: before.applicationId, userId, type, actor: 'user', source: 'api', detail: `Offer status → ${patch.status}`, meta: { offer_id: id } })
      } catch {}
    }
    // v3.1.9 — Notifications & Reminders Delivery. Only accepted/declined
    // are notification-worthy status changes (an "important offer/
    // application status event" per the phase spec) — reviewing/negotiating
    // are routine housekeeping, not worth a push. Independent of
    // applicationId linkage, unlike the timeline event above, for the same
    // reason as create() above. dedupeKey includes the target status so a
    // later accepted->declined correction (rare, but the state machine
    // allows editing) can still notify once each, never re-notifying the
    // same transition twice.
    if (row && (patch.status === 'accepted' || patch.status === 'declined')) {
      try {
        const { notificationsService } = await import('@/services/notifications/notifications.service')
        const verb = patch.status === 'accepted' ? 'accepted' : 'marked as declined'
        await notificationsService.push({
          userId, type: 'offer_update',
          title: `Offer ${verb} — ${row.company}`,
          body: `${row.role} at ${row.company}.`,
          url: `/offers/${id}`, dedupeKey: `offer:status:${id}:${patch.status}`,
          sourceType: 'offer', sourceId: id,
        })
      } catch {}
    }
    return _sanitize(row)
  },

  async remove(id, userId) { return offerRepo.delete(id, userId) },

  async link({ id, userId, links = {} }) {
    const offer = await this.get(id, userId)
    if (!offer) { const e = new Error('Offer not found'); e.code = 'NOT_FOUND'; throw e }
    const merged = { ...(offer.links || {}) }
    for (const [k, v] of Object.entries(links)) if (v != null && v !== '') merged[k] = v
    const row = await offerRepo.update(id, userId, { links: merged })
    return _sanitize(row)
  },

  async addNote({ id, userId, note }) {
    if (!note?.trim()) { const e = new Error('note required'); e.code = 'BAD_INPUT'; throw e }
    const offer = await this.get(id, userId)
    if (!offer) { const e = new Error('Offer not found'); e.code = 'NOT_FOUND'; throw e }
    const entry = { id: `n_${Date.now()}`, text: note, at: new Date().toISOString() }
    const notes = [...(offer.notes || []), entry]
    await offerRepo.update(id, userId, { notes })
    return { note: entry, total_notes: notes.length }
  },

  async byApplication({ applicationId, userId }) {
    return (await offerRepo.findByApplication(applicationId, userId)).map(_sanitize)
  },

  // Orchestration passthroughs.
  async compensationAnalysis({ id, userId }) {
    const offer = await this.get(id, userId)
    if (!offer) { const e = new Error('Offer not found'); e.code = 'NOT_FOUND'; throw e }
    return compensationService.analyze({ userId, offer })
  },
  async readiness({ id, userId, targetCompensationAnnual = null }) {
    const offer = await this.get(id, userId)
    if (!offer) { const e = new Error('Offer not found'); e.code = 'NOT_FOUND'; throw e }
    return offerReadinessService.score({ userId, offer, targetCompensationAnnual })
  },
  async negotiation({ id, userId, competingOfferIds = [], targetCompensationAnnual = null, tone = 'professional' }) {
    const offer = await this.get(id, userId)
    if (!offer) { const e = new Error('Offer not found'); e.code = 'NOT_FOUND'; throw e }
    const competingOffers = []
    for (const cid of competingOfferIds || []) {
      const co = await this.get(cid, userId).catch(() => null)
      if (co) {
        const c = await compensationService.analyze({ userId, offer: co }).catch(() => null)
        competingOffers.push({ id: co.id, company: co.company, role: co.role, currency: co.currency, totals: c?.totals || null })
      }
    }
    return negotiationService.guidance({ userId, offer, competingOffers, targetCompensationAnnual, tone })
  },
  async decision({ id, userId, currentSalaryAnnual = null, targetCompensationAnnual = null }) {
    const offer = await this.get(id, userId)
    if (!offer) { const e = new Error('Offer not found'); e.code = 'NOT_FOUND'; throw e }
    return decisionSupportService.decision({ userId, offer, currentSalaryAnnual, targetCompensationAnnual })
  },
  async compare({ userId, offerIds = [], targetCompensationAnnual = null, weights = null }) {
    if (!Array.isArray(offerIds) || offerIds.length < 2) { const e = new Error('at least two offerIds required'); e.code = 'BAD_INPUT'; throw e }
    const offers = []
    for (const oid of offerIds) { const o = await this.get(oid, userId); if (o) offers.push(o) }
    if (offers.length < 2) { const e = new Error('at least two valid offers required'); e.code = 'BAD_INPUT'; throw e }
    return offerComparisonService.compare({ userId, offers, targetCompensationAnnual, weights })
  },
}
