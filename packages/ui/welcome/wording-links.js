// Turn a recorded sentence into pieces that a screen can show with links in them, without changing a single character of it.
//
// The Terms agreement is stored as plain text with a version (services/users/consent-wording.js), and the tick box has to show
// those very words. But in the box the names of the two documents must be links. So this splits the recorded sentence around the
// names and gives back `[{ text }, { text, href }, ...]`; joining every `text` in order always gives the original sentence back
// (the test checks that), so what is shown and what is recorded cannot drift apart.

/**
 * @param {string} text   the recorded sentence
 * @param {{label: string, href: string}[]} links   the phrases to turn into links, in any order
 * @returns {{text: string, href?: string}[]}
 */
export function splitForLinks(text, links) {
  const source = typeof text === 'string' ? text : ''
  if (!source) return []
  const usable = (Array.isArray(links) ? links : []).filter((l) => l && typeof l.label === 'string' && l.label && typeof l.href === 'string' && l.href)
  const parts = []
  let rest = source
  while (rest) {
    let best = null
    for (const link of usable) {
      const at = rest.indexOf(link.label)
      if (at === -1) continue
      // The earliest phrase wins; if two start in the same place, the longer one.
      if (!best || at < best.at || (at === best.at && link.label.length > best.link.label.length)) best = { at, link }
    }
    if (!best) { parts.push({ text: rest }); break }
    if (best.at > 0) parts.push({ text: rest.slice(0, best.at) })
    parts.push({ text: best.link.label, href: best.link.href })
    rest = rest.slice(best.at + best.link.label.length)
  }
  return parts
}
