// TEST ONLY. Stands in for next/link when a component is rendered to HTML outside Next: a plain anchor.
export default function Link({ href, children, ...rest }) {
  return <a href={typeof href === 'string' ? href : String(href?.pathname || '')} {...rest}>{children}</a>
}
