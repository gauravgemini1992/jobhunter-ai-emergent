// Page titles in a search result show about 60 characters, and the layout adds " · Not Cooked Jobs" (18 characters) to every title.
// fitTitle gives "<name> · <tail>" when that still fits with the brand name, and just "<name>" when it does not.
export const BRAND_SUFFIX = ' · Not Cooked Jobs'
export const MAX_TITLE_LENGTH = 60

export function fitTitle(name, tail) {
  const full = `${name} · ${tail}`
  return full.length + BRAND_SUFFIX.length <= MAX_TITLE_LENGTH ? full : name
}
