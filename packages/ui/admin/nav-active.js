// Which entry of the admin menu is lit for the page you are on. An exact page, or a page below it, lights an entry; a page that merely
// starts with the same letters does not ("/admin/applications-config" must not light "/admin/applications"). The Overview entry
// (/admin) is lit on /admin alone, never on every admin page.
export function isAdminNavActive(pathname, href) {
  if (typeof pathname !== 'string' || typeof href !== 'string' || !pathname || !href) return false
  const here = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname
  if (here === href) return true
  return href !== '/admin' && here.startsWith(`${href}/`)
}
