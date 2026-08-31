// ROUND 6 SEO FIX: /mic-test is an internal diagnostic tool, not a public
// page users should ever need to visit (the real interview flow is meant to
// be sufficient on its own) — it has no search intent and was previously
// crawlable/indexable by default (no metadata of its own, and not covered
// by robots.txt's Disallow list). page.jsx is a client component and can't
// export `metadata` directly, so this server-component layout carries it.
export const metadata = {
  robots: { index: false, follow: false },
}

export default function MicTestLayout({ children }) {
  return children
}
