// v3.1.9 — Notifications & Reminders Delivery.
// Plain, dependency-free HTML/text templates. No email-templating engine
// exists anywhere in this repo, and pulling one in for a handful of short
// transactional messages isn't warranted (same reasoning as the rest of
// this repo's "no new dependency unless the architecture clearly requires
// it" convention).
const BRAND_NAME = 'NotCookedJobs'
const BRAND_ACCENT = '#F5C97B'
const BRAND_BG = '#0B0B10'
const BRAND_CARD = '#15151d'

function escapeHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
}

export function renderNotificationEmail({ title, body, url, baseUrl }) {
  const base = baseUrl || process.env.NEXT_PUBLIC_BASE_URL || 'https://www.notcookedjobs.com'
  const link = url ? `${base}${url}` : base
  const subject = title
  const text = `${title}\n\n${body || ''}\n\nOpen: ${link}\n\n— ${BRAND_NAME}\n\nYou're receiving this because of your notification preferences in ${BRAND_NAME} Settings.`
  const html = `<!doctype html>
<html>
  <body style="margin:0;padding:32px 16px;background:${BRAND_BG};font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;">
    <table role="presentation" width="100%" style="max-width:480px;margin:0 auto;border-collapse:collapse;">
      <tr><td style="padding-bottom:20px;">
        <span style="font-size:13px;letter-spacing:0.14em;text-transform:uppercase;color:${BRAND_ACCENT};font-weight:600;">${BRAND_NAME}</span>
      </td></tr>
      <tr><td style="background:${BRAND_CARD};border-radius:16px;padding:28px;">
        <h1 style="margin:0 0 12px;font-size:19px;line-height:1.3;color:#f5f5f7;font-weight:600;">${escapeHtml(title)}</h1>
        ${body ? `<p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#c6c6cf;">${escapeHtml(body)}</p>` : ''}
        <a href="${escapeHtml(link)}" style="display:inline-block;background:${BRAND_ACCENT};color:#1a1206;font-weight:600;font-size:13px;padding:10px 20px;border-radius:10px;text-decoration:none;">Open in ${BRAND_NAME}</a>
      </td></tr>
      <tr><td style="padding-top:20px;text-align:center;">
        <span style="font-size:11px;color:#6b6b76;">You're receiving this because of your notification preferences in ${BRAND_NAME} Settings.</span>
      </td></tr>
    </table>
  </body>
</html>`
  return { subject, html, text }
}
