// Turns the 402 an interview start returns when an allowance is used up into one plain object the page can show.
//
// The server builds the body in services/entitlements/interview-limits.js (limitErrorBody). The contract:
//
//   HTTP 402 (VOICE_NOT_INCLUDED, QUOTA_EXCEEDED and FREE_WINDOW_ENDED; other codes may come back with their own status)
//   {
//     error: "You have used your video interviews for this month. ...",   // sentence to show
//     code: "QUOTA_EXCEEDED" | "VOICE_NOT_INCLUDED" | "FREE_WINDOW_ENDED" | "SUBSCRIPTION_EXPIRED" | ...,
//     status: 402,
//     limit_reached: true,
//     feature: "voice_interviews" | "text_interviews",
//     mode: "text" | "audio" | "video" | "voice" | null,
//     plan: "free" | "basic_monthly" | ...,
//     limit: 1, used: 1, remaining: 0,
//     resets_at: "2026-12-01T00:00:00.000Z" | null,                   // allowances start again then (UTC)
//     credits: 0,                                                      // extra video interviews the person holds
//     free_window: { days, starts_at, ends_at, open, locked }          // FREE_WINDOW_ENDED only: the Free plan's two days are over
//     can_buy_voice_pack: true,
//     voice_pack: { code, price_paise, price_label: "₹99", credits: 1 },
//     upgrade_url: "/pricing"
//   }
//
// Usage in a page that starts an interview:
//   const res = await fetch('/api/interview/start', { method: 'POST', body })
//   const data = await res.json().catch(() => null)
//   const limit = parseLimitError(data, res.status)
//   if (limit) { setLimit(limit); return }          // render <LimitReachedNotice limit={limit} />
//
// No imports: this file is safe in the browser.

const LIMIT_CODES = new Set(['QUOTA_EXCEEDED', 'VOICE_NOT_INCLUDED', 'TEXT_NOT_INCLUDED', 'FAIR_USAGE_EXCEEDED', 'SUBSCRIPTION_EXPIRED', 'PLAN_REQUIRED', 'FREE_WINDOW_ENDED'])

export const FEATURE_LABELS = {
  voice_interviews: 'video interviews',
  text_interviews: 'typed interviews',
}

// "1 December 2026" — the allowance calendar is UTC, so the date is shown in UTC.
export function formatResetDate(iso) {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
}

// The day a bought plan ends, as the person in India sees it on their clock ("2 December 2026"). A pass lasts a number of whole days
// from the minute it was bought, so its end falls at the same time of day in India, and the UTC calendar day could be the day before.
export function formatPassEndDate(iso) {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' })
}

export function isLimitError(payload, httpStatus) {
  if (!payload || typeof payload !== 'object') return false
  if (payload.limit_reached === true) return true
  return httpStatus === 402 && LIMIT_CODES.has(payload.code)
}

// Returns null when the response is not a limit error.
export function parseLimitError(payload, httpStatus) {
  if (!isLimitError(payload, httpStatus)) return null
  const feature = payload.feature || null
  const isVoice = feature === 'voice_interviews'
  const resetsAt = payload.resets_at || null
  const resetLabel = formatResetDate(resetsAt)
  const pack = payload.voice_pack || null
  const canBuy = isVoice && payload.can_buy_voice_pack === true && !!pack
  const label = FEATURE_LABELS[feature] || 'this'

  let headline
  if (payload.code === 'VOICE_NOT_INCLUDED') headline = 'Video interviews are not part of your plan'
  else if (payload.code === 'FREE_WINDOW_ENDED') headline = `Your ${Number.isFinite(payload.free_window?.days) ? payload.free_window.days : 2} free days are over`
  else if (payload.code === 'TEXT_NOT_INCLUDED') headline = 'Typed interviews are not part of your plan'
  else if (payload.code === 'SUBSCRIPTION_EXPIRED') headline = 'Your plan has ended'
  else if (payload.code === 'QUOTA_EXCEEDED') headline = `You have used your ${label} for this month`
  else headline = typeof payload.error === 'string' && payload.error ? payload.error : 'You have reached a limit'

  const parts = []
  if (payload.code === 'QUOTA_EXCEEDED' && resetLabel) parts.push(`Your allowance starts again on ${resetLabel}.`)
  if (payload.code === 'FREE_WINDOW_ENDED') parts.push('Everything you saved is still here. The Trial Pass or a plan opens the tools again.')
  if (canBuy) parts.push(`You can add one more video interview for ${pack.price_label || ''}. It stays in your account until you use it.`.replace('  ', ' '))
  else if (payload.code === 'VOICE_NOT_INCLUDED') parts.push('Plans with video interviews are on the pricing page.')
  else if (payload.code === 'TEXT_NOT_INCLUDED') parts.push('The Trial Pass and the paid plans include them. The pricing page has the details.')

  return {
    code: payload.code || 'QUOTA_EXCEEDED',
    message: typeof payload.error === 'string' ? payload.error : headline,
    headline,
    detail: parts.join(' '),
    feature,
    mode: payload.mode || null,
    kind: isVoice ? 'voice' : feature === 'text_interviews' ? 'text' : 'other',
    plan: payload.plan || null,
    limit: Number.isFinite(payload.limit) ? payload.limit : null,
    used: Number.isFinite(payload.used) ? payload.used : null,
    remaining: Number.isFinite(payload.remaining) ? payload.remaining : 0,
    resetsAt,
    resetLabel,
    credits: Number.isFinite(payload.credits) ? payload.credits : 0,
    canBuyVoicePack: canBuy,
    voicePack: canBuy ? { code: pack.code, priceLabel: pack.price_label || '', pricePaise: pack.price_paise, credits: pack.credits || 1 } : null,
    upgradeUrl: payload.upgrade_url || '/pricing',
    correlationId: payload.correlation_id || null,
  }
}

// ---- The same refusal from every other tool -----------------------------------------------------------------------------------------
// The tools that had no plan check before catalog version 4 (resume check, job search, resume builder, job tracker, offers, the AI cards, PDF
// exports of the Studio, ...) refuse with the same 402 the interview start uses (services/gating/feature-gate.js: denialBody):
//   { error: "<one plain sentence, with the plan that has the tool>", code: "PLAN_REQUIRED" | "QUOTA_EXCEEDED" | "FREE_WINDOW_ENDED" | ..., upgrade_url: "/pricing", ... }
// A page that only has to SAY why a request was refused uses these. Both return null / false for anything that is not a plan refusal, so a page
// keeps its own wording for every other failure (a 400, a 500, a provider that was down).
//   const d = await r.json().catch(() => null)
//   if (!r.ok) throw new Error(planRefusalMessage(d, r.status) || 'Could not save the note')
export function isPlanRefusal(payload, httpStatus) {
  return httpStatus === 402 && !!payload && typeof payload === 'object' && typeof payload.error === 'string' && payload.error.length > 0
}

export function planRefusalMessage(payload, httpStatus) {
  return isPlanRefusal(payload, httpStatus) ? payload.error : null
}

// Where "See plans" goes: the server's own path when it sent one (always a path on this site), otherwise the pricing page.
export function planUpgradeUrl(payload) {
  const url = payload && typeof payload.upgrade_url === 'string' ? payload.upgrade_url : ''
  return url.startsWith('/') && !url.startsWith('//') && !url.includes('\\') ? url : '/pricing'
}
