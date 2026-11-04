// Open Graph and X (Twitter) cards for a public page, built from the page's own title and description.
//
// Next.js metadata: a page that sets its own `openGraph` replaces the layout's whole object, and a page that sets no `twitter` object inherits the
// layout's, which is the HOME page's card (so a link to /faq shared on X shows the home page's title). A page that has a title and a description of
// its own passes them through here and gets a matching card with the default share picture. The picture is named again because the layout's
// picture goes with the layout's object. Anything the page sets itself in `openGraph` or `twitter` wins.
//
//   export const metadata = withShareCards({ title: 'About', description: 'Why Not Cooked Jobs exists ...' })

export const SHARE_BRAND = 'Not Cooked Jobs'
export const SHARE_PICTURE = '/og-default.png'

export function withShareCards(meta) {
  // The layout adds " · Not Cooked Jobs" to a plain title; a card has no layout around it, so it carries the brand itself.
  const plain = typeof meta.title === 'string' ? meta.title : (meta.title && meta.title.absolute) || ''
  const cardTitle = typeof meta.title === 'string' ? `${plain} · ${SHARE_BRAND}` : (plain || SHARE_BRAND)
  return {
    ...meta,
    openGraph: { title: cardTitle, description: meta.description, siteName: SHARE_BRAND, type: 'website', images: [SHARE_PICTURE], ...(meta.openGraph || {}) },
    twitter: { card: 'summary_large_image', title: cardTitle, description: meta.description, images: [SHARE_PICTURE], ...(meta.twitter || {}) },
  }
}
