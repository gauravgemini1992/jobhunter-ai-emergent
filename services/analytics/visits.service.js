// Visitor tracking: an anonymous page-view record, written by our own server, with no cookie.
// Persists to the `visits` collection. Recording is best-effort and never throws.
//
// What one record holds (and what the Privacy and Cookies pages say it holds): the page, the site the visitor came from (address and
// path only), the campaign tags on the link they used (utm_source / utm_medium / utm_campaign), their browser, device type and screen
// size, their language, their country (two letters, when the host reports it), their user ID if signed in, a one-way hash of the IP
// address and the time. The IP address itself is never stored.
import crypto from 'crypto'
import { getDb } from '@/repositories/mongo/mongo.client.js'
import { BUILT_IN_OWNER_EMAILS } from '@/services/admin/admin-users.service.js'
import { normalizeCampaign } from '@/packages/utils/visit-tags.js'
import {
  classifySource, cleanCountry, cleanReferrer, isArrivalKind, isAutomationUA, ownHostList, referrerHost,
} from './visit-sources.js'

const DAY_MS = 24 * 3600e3

// Simple UA parser — enough for admin analytics without an npm dep.
function parseUA(ua = '') {
  const s = String(ua).toLowerCase()
  let device = 'desktop'
  if (/mobile|iphone|android(?!.*tablet)/.test(s)) device = 'mobile'
  else if (/ipad|tablet/.test(s)) device = 'tablet'
  else if (/bot|crawler|spider|slurp/.test(s)) device = 'bot'
  let browser = 'other'
  if (/edg\//.test(s)) browser = 'Edge'
  else if (/chrome\//.test(s)) browser = 'Chrome'
  else if (/firefox\//.test(s)) browser = 'Firefox'
  else if (/safari\//.test(s) && !/chrome/.test(s)) browser = 'Safari'
  let os = 'other'
  if (/windows/.test(s)) os = 'Windows'
  // An iPhone or iPad says "like Mac OS X" in its user agent, so the phones are named before the Macs.
  else if (/iphone|ipad|ipod/.test(s)) os = 'iOS'
  else if (/mac os x|macintosh/.test(s)) os = 'macOS'
  else if (/android/.test(s)) os = 'Android'
  else if (/linux/.test(s)) os = 'Linux'
  return { device, browser, os }
}

function hashIp(ip) {
  if (!ip) return null
  const salt = process.env.CORS_ORIGINS || 'ncj-salt'
  return crypto.createHash('sha256').update(ip + salt).digest('hex').slice(0, 16)
}

function cleanPath(path) {
  const p = String(path || '/').split(/[?#]/)[0].slice(0, 300)
  return p.startsWith('/') ? p : `/${p}`
}

const escapeRegExp = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** A stored time (text, or a Date on the oldest rows) as an ISO string; null when it cannot be read. */
const toIso = (v) => { const t = v instanceof Date ? v.getTime() : Date.parse(v); return Number.isFinite(t) ? new Date(t).toISOString() : null }
const topList = (map, name, limit) => [...map.entries()]
  .filter(([k]) => k !== null && k !== undefined && k !== '')
  .map(([k, count]) => ({ [name]: k, count }))
  .sort((a, b) => b.count - a.count || String(a[name]).localeCompare(String(b[name])))
  .slice(0, limit)

/** The owner's own account(s) in `users`: the Clerk ids that their visits carry. */
async function ownerIdentity(db) {
  const emails = BUILT_IN_OWNER_EMAILS.map(e => String(e).trim().toLowerCase()).filter(Boolean)
  if (!emails.length) return { emailRe: null, userIds: [] }
  const emailRe = new RegExp(`^(?:${emails.map(escapeRegExp).join('|')})$`, 'i')
  const rows = await db.collection('users').find({ email: emailRe }, { projection: { clerk_id: 1, _id: 0 } }).toArray().catch(() => [])
  return { emailRe, userIds: rows.map(r => r.clerk_id).filter(Boolean) }
}

class VisitsService {
  async record({
    path = '/', userAgent = '', headerUserAgent = '', referrer = '', language = '', screen = '', userId = null, ip = null,
    country = null, landing = false, wd = false, ...rest
  } = {}) {
    try {
      const db = await getDb()
      const ua = parseUA(userAgent)
      // A program driving a browser, a crawler or a monitor: stored (so the owner can see how many) but kept out of every number.
      const automation = isAutomationUA(userAgent) || isAutomationUA(headerUserAgent) || wd === true || wd === 1 || wd === '1'
      if (automation) ua.device = 'bot'
      const ref = cleanReferrer(referrer)
      const code = cleanCountry(country)
      const doc = {
        path: cleanPath(path),
        userAgent: String(userAgent).slice(0, 500),
        referrer: ref,
        referrer_domain: referrerHost(ref),
        language: String(language).slice(0, 20),
        screen: String(screen).slice(0, 20),
        userId: userId || null,
        anonId: hashIp(ip),
        ...ua,
        landing: landing === true,
        ...normalizeCampaign(rest),
        ...(code ? { country: code } : {}),
        createdAt: new Date().toISOString(),
      }
      // Skip automated traffic from analytics (optional — set env to include)
      if (ua.device === 'bot' && process.env.VISITS_INCLUDE_BOTS !== '1') {
        doc.excluded = true
      }
      await db.collection('visits').insertOne(doc)
      return { ok: true }
    } catch (e) { return { ok: false } }
  }

  /**
   * The Visitor Analytics numbers for the last `days` days.
   *  - "Outside" visitors are everything except automated visits and the owner's own (the owner's account, and any network an
   *    owner sign-in has come from). The numbers say how many were hidden, so nothing disappears silently.
   *  - A visitor is a network (the hash of an IP address): one person on two networks counts twice, two people on one network once.
   *  - An arrival is the first page of a visit that began outside the site (a link, a search, a typed address); a click from one
   *    of our own pages, a reload and a return from a sign-in page are not arrivals.
   *  - A few rows from early September 2026 hold a Date instead of text in `createdAt`; they are matched and ordered correctly here
   *    (the list is ordered by insertion, `_id`, because a text/Date mix does not sort by time). They are not purged by the retention
   *    sweep, which compares text only (tests/maintenance pins that on purpose).
   */
  async summary({ days = 7, now = new Date() } = {}) {
    const db = await getDb()
    const col = db.collection('visits')
    const span = Math.max(1, Math.min(90, Number(days) || 7))
    const sinceMs = now.getTime() - span * DAY_MS
    const sinceIso = new Date(sinceMs).toISOString()
    const inWindow = { $or: [{ createdAt: { $gte: sinceIso } }, { createdAt: { $gte: new Date(sinceMs) } }] }

    const owner = await ownerIdentity(db)
    const ownerAnon = owner.userIds.length
      ? (await col.distinct('anonId', { userId: { $in: owner.userIds } })).filter(Boolean)
      : []
    const mine = []
    if (owner.userIds.length) mine.push({ userId: { $in: owner.userIds } })
    if (ownerAnon.length) mine.push({ anonId: { $in: ownerAnon } })
    const notMine = mine.length ? { $nor: mine } : {}
    const outside = { $and: [inWindow, { excluded: { $ne: true } }, notMine] }
    const ownHosts = ownHostList()
    const ownerAnonSet = new Set(ownerAnon)
    const ownerIdSet = new Set(owner.userIds)

    const [
      views, visitorIds, dayRows, pathRows, arrivalRows, countryRows, deviceRows, browserRows, languageRows,
      hiddenOwner, hiddenAutomation, lastAny, lastOutside, recentRows, signupsInWindow, signupsAllTime,
    ] = await Promise.all([
      col.countDocuments(outside),
      col.distinct('anonId', outside),
      col.aggregate([
        { $match: outside },
        { $addFields: { _d: { $convert: { input: '$createdAt', to: 'date', onError: null, onNull: null } } } },
        { $match: { _d: { $ne: null } } },
        { $group: { _id: { day: { $dateToString: { format: '%Y-%m-%d', date: '$_d' } }, a: '$anonId' }, n: { $sum: 1 } } },
      ]).toArray(),
      col.aggregate([
        { $match: outside },
        { $group: { _id: '$path', n: { $sum: 1 } } },
        { $sort: { n: -1, _id: 1 } }, { $limit: 12 },
      ]).toArray(),
      col.aggregate([
        { $match: { $and: [outside, { landing: true }] } },
        { $group: { _id: { r: '$referrer_domain', u: '$utm_source', p: '$path' }, n: { $sum: 1 }, a: { $addToSet: '$anonId' } } },
        { $sort: { n: -1 } }, { $limit: 5000 },
      ]).toArray(),
      col.aggregate([
        { $match: { $and: [outside, { country: { $type: 'string' } }] } },
        { $group: { _id: '$country', n: { $sum: 1 } } },
        { $sort: { n: -1, _id: 1 } }, { $limit: 15 },
      ]).toArray(),
      col.aggregate([{ $match: outside }, { $group: { _id: '$device', n: { $sum: 1 } } }]).toArray(),
      col.aggregate([{ $match: outside }, { $group: { _id: '$browser', n: { $sum: 1 } } }, { $sort: { n: -1, _id: 1 } }, { $limit: 8 }]).toArray(),
      col.aggregate([
        { $match: { $and: [outside, { language: { $type: 'string', $ne: '' } }] } },
        { $group: { _id: { $toLower: '$language' }, n: { $sum: 1 } } },
        { $sort: { n: -1, _id: 1 } }, { $limit: 8 },
      ]).toArray(),
      mine.length ? col.countDocuments({ $and: [inWindow, { excluded: { $ne: true } }, { $or: mine }] }) : 0,
      col.countDocuments({ $and: [inWindow, { excluded: true }] }),
      col.find({}, { projection: { createdAt: 1 } }).sort({ _id: -1 }).limit(1).toArray(),
      col.find({ $and: [{ excluded: { $ne: true } }, notMine] }, { projection: { createdAt: 1 } }).sort({ _id: -1 }).limit(1).toArray(),
      col.find({ excluded: { $ne: true } }, {
        projection: {
          _id: 0, createdAt: 1, path: 1, referrer_domain: 1, utm_source: 1, utm_medium: 1, utm_campaign: 1, landing: 1, country: 1,
          device: 1, browser: 1, os: 1, language: 1, anonId: 1, userId: 1,
        },
      }).sort({ _id: -1 }).limit(30).toArray(),
      db.collection('users').countDocuments({ createdAt: { $gte: sinceIso }, ...(owner.emailRe ? { email: { $not: owner.emailRe } } : {}) }).catch(() => 0),
      db.collection('users').countDocuments(owner.emailRe ? { email: { $not: owner.emailRe } } : {}).catch(() => 0),
    ])

    // Page views per day, with the quiet days filled in so the chart keeps its real shape.
    const perDay = new Map()
    for (const r of dayRows) {
      const e = perDay.get(r._id.day) || { count: 0, uniques: 0 }
      e.count += r.n
      if (r._id.a) e.uniques += 1
      perDay.set(r._id.day, e)
    }
    const byDay = []
    for (let t = Date.parse(`${sinceIso.slice(0, 10)}T00:00:00Z`); t <= now.getTime(); t += DAY_MS) {
      const day = new Date(t).toISOString().slice(0, 10)
      const e = perDay.get(day) || { count: 0, uniques: 0 }
      byDay.push({ day, count: e.count, uniques: e.uniques })
    }

    // Arrivals, by where they came from and by the page they landed on.
    const sources = new Map()
    const landingPages = new Map()
    let arrivals = 0
    for (const g of arrivalRows) {
      const s = classifySource({ referrer_domain: g._id.r, utm_source: g._id.u, ownHosts })
      if (!isArrivalKind(s.kind)) continue
      arrivals += g.n
      const e = sources.get(s.label) || { source: s.label, kind: s.kind, count: 0, visitors: new Set() }
      e.count += g.n
      for (const a of g.a) if (a) e.visitors.add(a)
      sources.set(s.label, e)
      landingPages.set(g._id.p, (landingPages.get(g._id.p) || 0) + g.n)
    }

    const recent = recentRows.map(r => {
      const s = classifySource({ referrer_domain: r.referrer_domain, utm_source: r.utm_source, ownHosts })
      return {
        createdAt: toIso(r.createdAt),
        path: r.path,
        source: s.label,
        sourceKind: s.kind,
        campaign: r.utm_campaign || null,
        landing: r.landing === true,
        country: r.country || null,
        device: r.device,
        browser: r.browser,
        os: r.os,
        language: r.language || null,
        anonId: r.anonId ? String(r.anonId).slice(0, 8) : null,
        signedIn: !!r.userId,
        mine: (r.userId && ownerIdSet.has(r.userId)) || (r.anonId && ownerAnonSet.has(r.anonId)) || false,
      }
    })

    const countries = countryRows.map(r => ({ country: r._id, count: r.n }))
    return {
      days: span,
      since: sinceIso,
      views,
      visitors: visitorIds.filter(Boolean).length,
      arrivals,
      // the names the first version of this report used
      total: views,
      uniques: visitorIds.filter(Boolean).length,
      byDay,
      topPaths: pathRows.map(r => ({ path: r._id, count: r.n })),
      landingPages: topList(landingPages, 'path', 10),
      sources: [...sources.values()]
        .map(e => ({ source: e.source, kind: e.kind, count: e.count, visitors: e.visitors.size }))
        .sort((a, b) => b.count - a.count || a.source.localeCompare(b.source))
        .slice(0, 12),
      countries,
      byDevice: deviceRows.map(r => ({ device: r._id, count: r.n })).sort((a, b) => b.count - a.count),
      byBrowser: browserRows.map(r => ({ browser: r._id, count: r.n })),
      languages: languageRows.map(r => ({ language: r._id, count: r.n })),
      recent,
      hidden: { owner: hiddenOwner, automation: hiddenAutomation },
      signups: { window: signupsInWindow, allTime: signupsAllTime },
      lastVisitAt: toIso(lastAny[0]?.createdAt),
      lastOutsideVisitAt: toIso(lastOutside[0]?.createdAt),
    }
  }
}

export const visitsService = new VisitsService()
