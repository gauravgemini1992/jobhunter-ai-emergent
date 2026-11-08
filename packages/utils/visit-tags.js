// Campaign tags on a link, e.g. https://www.notcookedjobs.com/?utm_source=linkedin&utm_medium=social&utm_campaign=launch
//
// The browser beacon (what it sends) and the server (what it keeps) both clean a tag with the functions in this file, so a tag is
// always short and plain: lower case, letters, digits and . _ - and spaces only, at most 60 characters. Nothing else is sent or stored.
// `src` is accepted as a short alias for utm_source. (`ref` is deliberately NOT read: it is reserved for a future referral link.)

export const MAX_TAG_LENGTH = 60

/** One tag as it is stored; '' when nothing usable is left. */
export function cleanTag(value) {
  if (typeof value !== 'string') return ''
  return value.toLowerCase().replace(/[^a-z0-9._ -]+/g, '').replace(/\s+/g, ' ').trim().slice(0, MAX_TAG_LENGTH).trim()
}

/** { utm_source, utm_medium, utm_campaign } from anything shaped like them. Empty tags are left out. */
export function normalizeCampaign(input) {
  const src = input && typeof input === 'object' ? input : {}
  const out = {}
  const source = cleanTag(src.utm_source) || cleanTag(src.src)
  const medium = cleanTag(src.utm_medium)
  const campaign = cleanTag(src.utm_campaign)
  if (source) out.utm_source = source
  if (medium) out.utm_medium = medium
  if (campaign) out.utm_campaign = campaign
  return out
}

/** The campaign of a page address. Pass window.location.search. */
export function readCampaign(search) {
  try {
    const p = new URLSearchParams(typeof search === 'string' ? search : '')
    return normalizeCampaign({ utm_source: p.get('utm_source'), utm_medium: p.get('utm_medium'), utm_campaign: p.get('utm_campaign'), src: p.get('src') })
  } catch { return {} }
}

/** A shareable address with campaign tags added (the admin link builder). '' when the base address is not a web address. */
export function buildTaggedLink(base, { source = '', medium = '', campaign = '' } = {}) {
  let url
  try { url = new URL(base) } catch { return '' }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return ''
  const tags = normalizeCampaign({ utm_source: source, utm_medium: medium, utm_campaign: campaign })
  for (const key of ['utm_source', 'utm_medium', 'utm_campaign', 'src']) url.searchParams.delete(key)
  for (const [key, value] of Object.entries(tags)) url.searchParams.set(key, value)
  return url.toString()
}
