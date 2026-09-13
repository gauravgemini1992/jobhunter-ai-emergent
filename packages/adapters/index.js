// v3.8.0 — Provider-agnostic adapter registry (Wave 4).
// Zero credentials. Zero calls. Every adapter throws `NotConfiguredError`
// until real credentials are supplied via env. Wave 5 will wire real drivers.

export class NotConfiguredError extends Error {
  constructor(kind, provider) { super(`${kind} provider not configured: ${provider}`); this.provider = provider; this.kind = kind }
}

/* --------------------------------- Email --------------------------------- */
export const EMAIL_PROVIDERS = ['resend', 'sendgrid', 'ses', 'postmark', 'mailgun']

// v3.1.9 — Notifications & Reminders Delivery. `resend` is now a REAL,
// credential-gated driver (raw HTTPS fetch — no SDK dependency added). It
// only ever sends when BOTH RESEND_API_KEY and RESEND_FROM_EMAIL are set;
// every other case (missing keys, or any other provider name) falls through
// to the exact same NotConfiguredError-throwing stub as before — no
// existing caller's "not configured" contract changes. Every other provider
// in EMAIL_PROVIDERS remains an honest stub (Wave 5 will wire real drivers
// for those, unchanged from the prior comment).
export function createEmailAdapter(provider = process.env.EMAIL_PROVIDER || 'resend') {
  const p = provider.toLowerCase()
  if (p === 'resend' && process.env.RESEND_API_KEY && process.env.RESEND_FROM_EMAIL) {
    return {
      provider: p,
      async send({ to, subject, html, text, replyTo } = {}) {
        if (!to || !subject || (!html && !text)) {
          const e = new Error('email send requires to, subject, and html or text')
          e.code = 'EMAIL_BAD_INPUT'; e.transient = false
          throw e
        }
        let res
        try {
          res = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ from: process.env.RESEND_FROM_EMAIL, to: [to], subject, html: html || undefined, text: text || undefined, reply_to: replyTo || undefined }),
          })
        } catch (networkErr) {
          const e = new Error(`Resend request failed: ${networkErr?.message || 'network error'}`)
          e.code = 'EMAIL_NETWORK_ERROR'; e.transient = true
          throw e
        }
        let body = null
        try { body = await res.json() } catch {}
        if (!res.ok) {
          const e = new Error(body?.message || `Resend responded ${res.status}`)
          e.code = 'EMAIL_PROVIDER_ERROR'; e.status = res.status
          // 5xx/429 are worth retrying; 4xx (bad recipient/payload/auth) are not.
          e.transient = res.status >= 500 || res.status === 429
          throw e
        }
        return { id: body?.id || null }
      },
      async sendBatch(msgs) {
        const out = []
        for (const m of (msgs || [])) out.push(await this.send(m).catch(err => ({ error: err })))
        return out
      },
    }
  }
  return {
    provider: p,
    async send(_msg) { throw new NotConfiguredError('email', p) },
    async sendBatch(_msgs) { throw new NotConfiguredError('email', p) },
  }
}

/* -------------------------------- Analytics ------------------------------ */
export const ANALYTICS_PROVIDERS = ['none', 'ga4', 'plausible', 'posthog', 'mixpanel', 'clarity']
export function createAnalyticsAdapter(provider = process.env.ANALYTICS_PROVIDER || 'none') {
  const p = provider.toLowerCase()
  return {
    provider: p,
    identify(_userId, _traits) {},
    track(_event, _props) {},
    page(_name, _props) {},
    reset() {},
  }
}

/* ------------------------------ Error Logging ---------------------------- */
export const ERROR_PROVIDERS = ['console', 'sentry', 'betterstack', 'opentelemetry']
export function createErrorAdapter(provider = process.env.ERROR_PROVIDER || 'console') {
  const p = provider.toLowerCase()
  return {
    provider: p,
    captureException(err, ctx = {}) {
      if (p === 'console') console.error('[error]', err?.message, ctx)
      // Wave 5 will wire real drivers.
    },
    captureMessage(msg, ctx = {}) {
      if (p === 'console') console.warn('[msg]', msg, ctx)
    },
    setUser(_user) {},
    setTag(_key, _val) {},
  }
}

/* ------------------------------ Notifications ---------------------------- */
export const NOTIF_CHANNELS = ['in-app', 'email', 'push']
export function createNotificationAdapter() {
  return {
    async deliver(userId, notification) {
      // No-op stub. Wave 5 will fan out to in-app store + email adapter + future push.
      return { userId, notification, delivered: [] }
    },
  }
}

/* -------------------------------- Video ---------------------------------- */
export const VIDEO_PROVIDERS = ['mux', 'daily', 'livekit', 'twilio', 'agora']
export function createVideoAdapter(provider = process.env.VIDEO_PROVIDER || 'mux') {
  const p = provider.toLowerCase()
  return {
    provider: p,
    async createRoom(_opts) { throw new NotConfiguredError('video', p) },
    async joinToken(_room, _user) { throw new NotConfiguredError('video', p) },
    async recordingUrl(_room) { throw new NotConfiguredError('video', p) },
  }
}

/* --------------------------------- Voice --------------------------------- */
// See /packages/voice/adapters.js — same pattern.

/* Capabilities matrix so the UI can hide/show flags without needing keys. */
export const PROVIDER_CAPABILITIES = {
  email:        EMAIL_PROVIDERS,
  analytics:    ANALYTICS_PROVIDERS,
  errorLogging: ERROR_PROVIDERS,
  notifications: NOTIF_CHANNELS,
  video:        VIDEO_PROVIDERS,
}
