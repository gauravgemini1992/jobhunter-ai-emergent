// v3.1.9 — Notifications & Reminders Delivery.
//
// THE single centralized processing pass (requirement F: "do NOT create one
// cron job per notification type — prefer ONE centralized path"). One call
// to run() does all of:
//   1. Claims due application_reminders and turns each into a canonical
//      in-app notification (application follow-up / recruiter follow-up /
//      personal reminder / offer review / interview prep).
//   2. Scans active offers for approaching/past expiry and notifies (idempotent
//      via the notification's own dedupeKey — no new field on offers).
//   3. Attempts/retries outbound email for any notification whose email
//      channel is still pending or retrying.
//
// Reused, not reinvented: sources data from the EXISTING
// application_reminders collection (remindersService.dueAcrossUsers/claim,
// added this phase) and the EXISTING offers collection (offer.mongo.repo.js
// findActiveWithExpiry, added this phase) — no parallel reminder store, no
// new per-type cron. Every notification still goes through the one existing
// notifications collection via notificationsService.push().
//
// Idempotency (requirement G): reminders are claimed with an atomic
// findOneAndUpdate (pending -> sent) before any notification is created, so
// a reminder is processed at most once even if this run() is itself invoked
// twice concurrently (overlapping cron fires, a deploy restart re-running a
// batch). Offer-expiry and reminder-derived notifications both carry a
// deterministic dedupeKey backed by a UNIQUE partial index, so even if the
// SAME event were (hypothetically) submitted for notification twice, only
// one notification document is ever created. See tests/notifications/
// reminder-processor.mjs for explicit duplicate-execution proof.
import { remindersService } from '@/services/applications/reminders.service.js'
import { repos } from '@/repositories/index.js'
import { notificationsService } from './notifications.service.js'
import { emailDeliveryService } from './email-delivery.service.js'

const REMINDER_TYPE_META = {
  status_review:      { notifType: 'application_reminder', title: 'Check your application status', priority: 'normal' },
  recruiter_followup: { notifType: 'application_reminder', title: 'Time to follow up',               priority: 'normal' },
  personal_reminder:  { notifType: 'application_reminder', title: 'Application reminder',             priority: 'normal' },
  offer_review:       { notifType: 'application_reminder', title: 'Review your offer',                priority: 'urgent' },
  // Reuses the EXISTING interview_reminder type (already wired into
  // NOTIF_TYPES/NotificationBell for the session-start push in
  // interview.service.js) rather than inventing a new one — the directive's
  // "interview scheduled" and "interview reminder" minimum types collapse
  // onto this SAME signal in this codebase: there is no independently
  // tracked scheduled-interview date anywhere (confirmed by repo-wide audit
  // — TIMELINE_EVENT_TYPES defines 'interview_scheduled' but no code path
  // has ever fired it), so inventing a separate timestamp/notification for
  // "scheduled" distinct from "prep reminder" would mean fabricating data
  // that does not exist. Both concerns are honestly served by this one,
  // real, already-live signal (an application entering an interview stage).
  interview_prep:     { notifType: 'interview_reminder',   title: 'Interview coming up — prepare',    priority: 'urgent' },
}

function buildReminderNotification(reminder, application) {
  const meta = REMINDER_TYPE_META[reminder.type] || { notifType: 'application_reminder', title: 'Application reminder', priority: 'normal' }
  const company = application?.company || null
  const title = company ? `${meta.title} — ${company}` : meta.title
  return {
    userId: reminder.userId,
    type: meta.notifType,
    title,
    body: reminder.message || '',
    url: `/applications/${reminder.applicationId}`,
    dedupeKey: `reminder:${reminder.id}`,
    priority: meta.priority,
    sourceType: 'application_reminder',
    sourceId: reminder.id,
    scheduledAt: reminder.due_at,
    meta: { applicationId: reminder.applicationId, reminderType: reminder.type },
  }
}

function daysUntil(isoDate) {
  return (new Date(isoDate).getTime() - Date.now()) / 86400000
}

function buildOfferExpiryNotification(offer) {
  const days = daysUntil(offer.expiry_date)
  const label = `${offer.role || 'Offer'} at ${offer.company || 'company'}`
  if (days <= 0) {
    return {
      userId: offer.userId, type: 'offer_expiry',
      title: `Offer expired — ${label}`,
      body: `The response window for this offer has passed. Update its status if you've already decided.`,
      url: `/offers/${offer.id}`,
      dedupeKey: `offer:expired:${offer.id}`,
      priority: 'urgent', sourceType: 'offer', sourceId: offer.id, scheduledAt: offer.expiry_date,
      meta: { offerId: offer.id },
    }
  }
  if (days <= 3) {
    return {
      userId: offer.userId, type: 'offer_expiry',
      title: `Offer expiring soon — ${label}`,
      body: `You have ${Math.max(1, Math.ceil(days))} day${days > 1 ? 's' : ''} left to respond.`,
      url: `/offers/${offer.id}`,
      dedupeKey: `offer:expiry-approaching:${offer.id}`,
      priority: 'urgent', sourceType: 'offer', sourceId: offer.id, scheduledAt: offer.expiry_date,
      meta: { offerId: offer.id },
    }
  }
  return null // more than 3 days out — not yet worth notifying (avoid noise).
}

export const reminderProcessorService = {
  // Bounded and safe for production per requirement F: every query this
  // touches is limit-capped, every side effect is wrapped so one bad
  // reminder/offer can't abort the run, and nothing here ever throws out of
  // run() itself — callers (the cron route) get a summary either way.
  async run({ limit = 200 } = {}) {
    const summary = {
      remindersScanned: 0, remindersProcessed: 0, remindersSkipped: 0,
      offersScanned: 0, offerNoticesCreated: 0,
      notificationsCreated: 0,
      email: { sent: 0, not_configured: 0, suppressed_by_preference: 0, retrying: 0, failed: 0, skipped: 0 },
      errors: [],
    }

    // ---- 1. Application reminders (application_reminders collection) ----
    let due = []
    try { due = await remindersService.dueAcrossUsers({ limit }) } catch (e) { summary.errors.push(`dueAcrossUsers: ${e?.message}`) }
    summary.remindersScanned = due.length

    for (const reminder of due) {
      try {
        const claimed = await remindersService.claim(reminder.id)
        if (!claimed) { summary.remindersSkipped++; continue } // already claimed by a concurrent/duplicate run.
        let application = null
        try { application = await repos.application.findById(reminder.applicationId, reminder.userId) } catch {}
        const n = await notificationsService.push(buildReminderNotification(claimed, application))
        summary.remindersProcessed++
        if (n) summary.notificationsCreated++
      } catch (e) {
        summary.errors.push(`reminder ${reminder.id}: ${e?.message}`)
      }
    }

    // ---- 2. Offer expiry (offers collection) ----
    let offers = []
    try { offers = await repos.offer.findActiveWithExpiry({ limit: 500 }) } catch (e) { summary.errors.push(`findActiveWithExpiry: ${e?.message}`) }
    summary.offersScanned = offers.length

    for (const offer of offers) {
      try {
        const payload = buildOfferExpiryNotification(offer)
        if (!payload) continue
        const n = await notificationsService.push(payload)
        if (n) { summary.offerNoticesCreated++; summary.notificationsCreated++ }
      } catch (e) {
        summary.errors.push(`offer ${offer.id}: ${e?.message}`)
      }
    }

    // ---- 3. Email delivery / retry pass ----
    let pendingEmail = []
    try { pendingEmail = await notificationsService.findPendingEmail({ limit: 300 }) } catch (e) { summary.errors.push(`findPendingEmail: ${e?.message}`) }
    const emailCache = new Map()
    for (const notification of pendingEmail) {
      try {
        const result = await emailDeliveryService.attempt(notification, { emailCache })
        if (result?.state && summary.email[result.state] !== undefined) summary.email[result.state]++
      } catch (e) {
        summary.errors.push(`email for ${notification.id}: ${e?.message}`)
      }
    }

    summary.generatedAt = new Date().toISOString()
    return summary
  },
}
