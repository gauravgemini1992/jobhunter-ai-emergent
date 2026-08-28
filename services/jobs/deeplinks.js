// Deep-link generator for job portals we do NOT scrape (LinkedIn, Naukri, Indeed, Monster, Foundit).
// Users click "Continue on X" and land at a pre-filled search page.

function q(s = '') { return encodeURIComponent(String(s || '').trim()) }

export const deepLinks = {
  linkedin: ({ query = '', location = '' } = {}) => {
    const params = new URLSearchParams()
    if (query) params.set('keywords', query)
    if (location) params.set('location', location)
    return `https://www.linkedin.com/jobs/search/?${params}`
  },
  naukri: ({ query = '', location = '' } = {}) => {
    const kw = q(query).replace(/%20/g, '-')
    const loc = q(location).replace(/%20/g, '-')
    if (kw && loc) return `https://www.naukri.com/${kw}-jobs-in-${loc}`
    if (kw) return `https://www.naukri.com/${kw}-jobs`
    return 'https://www.naukri.com/'
  },
  indeed: ({ query = '', location = '', country = 'in' } = {}) => {
    const domain = { in: 'in.indeed.com', us: 'www.indeed.com', uk: 'uk.indeed.com', ca: 'ca.indeed.com', au: 'au.indeed.com', ae: 'ae.indeed.com' }[country] || 'www.indeed.com'
    const params = new URLSearchParams()
    if (query) params.set('q', query)
    if (location) params.set('l', location)
    return `https://${domain}/jobs?${params}`
  },
  monster: ({ query = '', location = '' } = {}) => {
    const params = new URLSearchParams()
    if (query) params.set('q', query)
    if (location) params.set('where', location)
    return `https://www.monsterindia.com/search/?${params}`
  },
  foundit: ({ query = '', location = '' } = {}) => {
    // formerly Monster India
    if (query) return `https://www.foundit.in/srp/results?query=${q(query)}&locations=${q(location)}`
    return 'https://www.foundit.in/'
  },
  glassdoor: ({ query = '', location = '' } = {}) => {
    const params = new URLSearchParams({ suggestCount: '0', suggestChosen: 'false', clickSource: 'searchBtn' })
    if (query) params.set('sc.keyword', query)
    if (location) params.set('locT', 'C')
    return `https://www.glassdoor.co.in/Job/jobs.htm?${params}`
  },
  google_jobs: ({ query = '', location = '' } = {}) => {
    return `https://www.google.com/search?q=${q(query + ' jobs ' + location)}&ibp=htl;jobs`
  },
}

export function generateDeepLinks({ query, location, country = 'in' } = {}) {
  return [
    { key: 'linkedin', label: 'LinkedIn',   url: deepLinks.linkedin({ query, location }),        color: '#0A66C2' },
    { key: 'naukri',   label: 'Naukri',     url: deepLinks.naukri({ query, location }),          color: '#4B7EFC' },
    { key: 'indeed',   label: 'Indeed',     url: deepLinks.indeed({ query, location, country }), color: '#003A9B' },
    { key: 'foundit',  label: 'Foundit',    url: deepLinks.foundit({ query, location }),         color: '#EB5C2E' },
    { key: 'monster',  label: 'Monster',    url: deepLinks.monster({ query, location }),         color: '#5D2D8E' },
    { key: 'glassdoor',label: 'Glassdoor',  url: deepLinks.glassdoor({ query, location }),       color: '#0CAA41' },
    { key: 'google_jobs', label: 'Google Jobs', url: deepLinks.google_jobs({ query, location }), color: '#EA4335' },
  ]
}
