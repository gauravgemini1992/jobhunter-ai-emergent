export function timeAgo(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  const s = Math.floor((Date.now() - d.getTime()) / 1000)
  if (s < 60) return 'just now'
  const m = Math.floor(s / 60); if (m < 60) return `${m}m ago`
  const h = Math.floor(m / 60); if (h < 24) return `${h}h ago`
  const days = Math.floor(h / 24); if (days < 30) return `${days}d ago`
  const months = Math.floor(days / 30); return `${months}mo ago`
}

export function greeting() {
  const h = new Date().getHours()
  if (h < 12) return 'Good Morning'
  if (h < 17) return 'Good Afternoon'
  return 'Good Evening'
}

export function pct(n) { return `${Math.round(Number(n) || 0)}%` }

// Title-case a person's name defensively. Handles ALL-CAPS, all-lowercase,
// hyphenated names (e.g. "jean-luc" -> "Jean-Luc") and multi-word names.
// Never throws; returns the input unchanged if it's not a plain string.
export function titleCaseName(name) {
  if (!name || typeof name !== 'string') return name || ''
  return name
    .trim()
    .toLowerCase()
    .split(/(\s+)/) // keep the whitespace so we don't collapse multiple spaces
    .map(part => part.split('-').map(seg => seg ? seg[0].toUpperCase() + seg.slice(1) : seg).join('-'))
    .join('')
}

export function initials(name = '') {
  return name.split(' ').filter(Boolean).map(s => s[0]).slice(0, 2).join('').toUpperCase() || '?'
}

// Offer Intelligence (v3.1.8) — shared money formatter for the Offers list,
// detail and comparison pages. Locale is picked per-currency so INR renders
// in native lakh/crore grouping (the product's default currency/country)
// while other currencies still group correctly. Never throws: falls back to
// a plain "<code> <number>" string if Intl can't format the given currency.
const CURRENCY_LOCALE = { INR: 'en-IN', USD: 'en-US', EUR: 'en-IE', GBP: 'en-GB', SGD: 'en-SG', AED: 'en-AE' }
export function formatMoney(amount, currency = 'INR') {
  const n = Number(amount)
  if (!Number.isFinite(n)) return '—'
  try {
    return new Intl.NumberFormat(CURRENCY_LOCALE[currency] || 'en-US', { style: 'currency', currency, maximumFractionDigits: 0 }).format(n)
  } catch {
    return `${currency} ${n.toLocaleString()}`
  }
}
