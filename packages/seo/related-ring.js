// Which pages a leaf page links to as "other pages like this one".
//
// The use-case (/for), comparison (/vs), academy, blueprint and tool pages were each linked from their hub page only, so a search
// engine that had found the hub still had a single weak path to every page under it. relatedInRing gives each page the next few pages
// of its own group, going round the list: every page is then linked from the same number of others, and none is left with one link.
//
// Plain JS and no React, so the route files and the test read the very same rule. It only ever returns entries of the list it is given,
// and that list is the registry the route builds its pages from, so a link can never point at a page that answers 404. Entries without
// a slug, and a second entry with a slug already seen, are skipped, so the page itself can never come back in its own list.

export const RELATED_DEFAULT_MAX = 5

/**
 * @param {Array<{slug: string}>} list  the registry of the group, in the order the hub shows it
 * @param {string} slug                 the page that is being drawn
 * @param {number} [max]                how many other pages to list at most
 * @returns {Array} up to `max` other entries of `list`, never the page itself, never the same entry twice; [] when the slug is not in the list
 */
export function relatedInRing(list, slug, max = RELATED_DEFAULT_MAX) {
  const seen = new Set()
  const items = []
  for (const item of Array.isArray(list) ? list : []) {
    if (!item || typeof item.slug !== 'string' || seen.has(item.slug)) continue
    seen.add(item.slug)
    items.push(item)
  }
  const at = items.findIndex((item) => item.slug === slug)
  if (at === -1) return []
  const count = Math.min(Math.max(0, Math.floor(Number(max) || 0)), items.length - 1)
  const out = []
  for (let step = 1; step <= count; step += 1) out.push(items[(at + step) % items.length])
  return out
}
