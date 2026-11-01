// The only inline formatting the public policy pages understand: **bold** and [label](href).
//
// Everything else is literal text. The page turns these tokens into React elements (it never builds an HTML string), so
// there is no way for policy text to inject markup, and a link is only ever drawn when its address passes isSafeHref():
// a path on this site, a mailto: address, or an https:// address. Plain-JS and dependency-free so the content test can
// load it under node.

const RELATIVE_HREF = /^\/(?!\/)[A-Za-z0-9\-._~%/?#=&]*$/
const MAILTO_HREF = /^mailto:[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+(?:\?[A-Za-z0-9=&%._+-]*)?$/

export function isSafeHref(href) {
  if (typeof href !== 'string' || href.length === 0 || href.length > 300) return false
  if (RELATIVE_HREF.test(href)) return true
  if (MAILTO_HREF.test(href)) return true
  if (href.startsWith('https://')) {
    try {
      const u = new URL(href)
      return u.protocol === 'https:' && u.hostname.includes('.') && !u.username && !u.password && !/[\s<>"'`\\()]/.test(href)
    } catch {
      return false
    }
  }
  return false
}

// "a **b** [c](/x) d" -> [{type:'text',text:'a '}, {type:'bold',text:'b'}, {type:'text',text:' '}, {type:'link',label:'c',href:'/x'}, {type:'text',text:' d'}]
export function parseInline(input) {
  const text = String(input ?? '')
  const tokens = []
  let buf = ''
  const flush = () => {
    if (buf) { tokens.push({ type: 'text', text: buf }); buf = '' }
  }
  let i = 0
  while (i < text.length) {
    if (text.startsWith('**', i)) {
      const end = text.indexOf('**', i + 2)
      if (end > i + 2) {
        const inner = text.slice(i + 2, end)
        if (!inner.includes('\n')) {
          flush()
          tokens.push({ type: 'bold', text: inner })
          i = end + 2
          continue
        }
      }
    } else if (text[i] === '[') {
      const close = text.indexOf('](', i + 1)
      if (close > i + 1) {
        const end = text.indexOf(')', close + 2)
        if (end > close + 2) {
          const label = text.slice(i + 1, close)
          const href = text.slice(close + 2, end)
          if (!/[[\]\n]/.test(label) && isSafeHref(href)) {
            flush()
            tokens.push({ type: 'link', label, href })
            i = end + 1
            continue
          }
        }
      }
    }
    buf += text[i]
    i += 1
  }
  flush()
  return tokens
}

// The words only: links keep their label, bold loses its stars.
export function stripInline(input) {
  return parseInline(input).map((t) => (t.type === 'link' ? t.label : t.text)).join('')
}

export function extractLinks(input) {
  return parseInline(input).filter((t) => t.type === 'link').map((t) => ({ label: t.label, href: t.href }))
}

// The plain text of a list of blocks, one space between pieces (used for FAQ answers and structured data).
export function blocksToPlain(blocks) {
  const parts = []
  for (const b of blocks || []) {
    if (b.type === 'p') parts.push(stripInline(b.text))
    else if (b.type === 'ul' || b.type === 'ol') parts.push((b.items || []).map(stripInline).join('; ') + '.')
    else if (b.type === 'table') parts.push((b.rows || []).map((r) => r.map(stripInline).join(', ')).join('; ') + '.')
  }
  return parts.join(' ').replace(/\s+/g, ' ').trim()
}

// FAQ sections (heading = the question, blocks = the answer) -> [{ q, a }] for FAQ structured data.
export function faqFromSections(sections) {
  return (sections || []).map((s) => ({ q: stripInline(s.heading), a: blocksToPlain(s.blocks) }))
}
