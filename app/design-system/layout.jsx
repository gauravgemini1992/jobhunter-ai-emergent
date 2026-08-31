// ROUND 6 SEO FIX: this is an internal component style-guide, not public
// marketing content — it has no useful search intent and was previously
// crawlable/indexable by default (no metadata of its own, and not covered
// by robots.txt's Disallow list). page.jsx is a client component and can't
// export `metadata` directly, so this server-component layout carries it.
export const metadata = {
  robots: { index: false, follow: false },
}

export default function DesignSystemLayout({ children }) {
  return children
}
