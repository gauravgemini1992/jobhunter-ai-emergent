// A short "other pages like this one" list at the foot of a use-case, comparison, academy, blueprint or tool page.
// The rule for which pages go in it is in related-ring.js (shared with the test). Server component, plain links, no script.
import Link from 'next/link'

export function RelatedLinks({ heading, items }) {
  if (!Array.isArray(items) || items.length === 0) return null
  return (
    <>
      <h2>{heading}</h2>
      <ul data-testid="related-links">
        {items.map((item) => (<li key={item.href}><Link href={item.href}>{item.label}</Link></li>))}
      </ul>
    </>
  )
}
