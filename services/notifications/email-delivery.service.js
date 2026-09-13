// v3.1.9 — Notifications & Reminders Delivery.
//
// Orchestrates ONE email attempt for ONE already-created, already-deduped
// notification. Never creates a notification itself (notificationsService.
// push() does that) and never loops across attempts over time — looping
// across processor runs to retry is reminder-processor.service.js's job.
// This module is the single place that decides, for one notification:
// is this type ever emailed -> is the category enabled in the user's
// preferences -> is there a real address to send to -> is the provider
// actually configured -> send, and honestly classify the result.
import { createEmailAdapter, NotConfiguredError } from '@/packages/adapters/index.js'
import { repos } from '@/repositories/index.js'
import { notificationsService } from './notifications.service.js'
import { renderNotificationEmail } from './email-templates.js'
import { resolveUserEmail } from './resolve-user-email.js'

// Master email switch off -> nothing is emailed, full stop (requirement E:
// "users control outbound channels, especially email"). An unset category
// (a preference document that predates v3.1.9, or one the user never
// touched) defaults to ENABLED — matches the directive's "minimum
// distinction" categories being on by default — and changes nothing for a
// user who already turned the master email switch off.
function categoryEnabled(prefs, category) {
  if (prefs?.notifications?.email === false) return false
  const cats = prefs?.notifications?.email_categories
  if (!cats || cats[category] === undefined) return true
  return cats[category] !== false
}

export const emailDeliveryService = {
  // `emailCache`: an optional Map<userId, string|null> the caller (the
  // reminder processor, once per run) can pass in so N due notifications
  // for the same user cost one Clerk lookup, not N.
  async attempt(notification, { emailCache = null } = {}) {
    const category = notificationsService.emailCategoryFor(notification.type)
    if (!category) return { state: 'skipped', reason: 'type_not_emailable' }

    const prefs = await repos.preferences.getForUser(notification.userId).catch(() => null)
    if (!categoryEnabled(prefs, category)) {
      await notificationsService.recordEmailAttempt(notification.id, notification.userId, { state: 'suppressed_by_preference' })
      return { state: 'suppressed_by_preference' }
    }

    let userEmail = null
    if (emailCache && emailCache.has(notification.userId)) {
      userEmail = emailCache.get(notification.userId)
    } else {
      userEmail = await resolveUserEmail(notification.userId)
      if (emailCache) emailCache.set(notification.userId, userEmail)
    }
    if (!userEmail) {
      // Genuinely no deliverable address on file (or Clerk lookup failed/
      // unavailable) — honest not_configured, never a fabricated attempt.
      await notificationsService.recordEmailAttempt(notification.id, notification.userId, { state: 'not_configured', lastError: 'no email address on file' })
      return { state: 'not_configured' }
    }

    const adapter = createEmailAdapter('resend')
    const { subject, html, text } = renderNotificationEmail({ title: notification.title, body: notification.body, url: notification.url })
    try {
      await adapter.send({ to: userEmail, subject, html, text })
      await notificationsService.recordEmailAttempt(notification.id, notification.userId, { state: 'sent', sentAt: new Date().toISOString(), lastError: null })
      return { state: 'sent' }
    } catch (e) {
      if (e instanceof NotConfiguredError) {
        await notificationsService.recordEmailAttempt(notification.id, notification.userId, { state: 'not_configured' })
        return { state: 'not_configured' }
      }
      const priorAttempts = notification.channels?.email?.attempts || 0
      const willHaveAttempted = priorAttempts + 1
      const MAX_ATTEMPTS = 5
      const transient = e?.transient !== false
      const state = (transient && willHaveAttempted < MAX_ATTEMPTS) ? 'retrying' : 'failed'
      await notificationsService.recordEmailAttempt(notification.id, notification.userId, { state, lastError: String(e?.message || e).slice(0, 500) })
      return { state, error: e?.message }
    }
  },
}
