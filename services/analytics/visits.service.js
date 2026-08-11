// Visitor tracking — anonymous page-view beacon.
// Persists to `visits` collection. Best-effort, never throws.
import crypto from 'crypto'
import { getDb } from '@/repositories/mongo/mongo.client.js'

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
  else if (/mac os x|macintosh/.test(s)) os = 'macOS'
  else if (/android/.test(s)) os = 'Android'
  else if (/iphone|ipad|ipod|ios/.test(s)) os = 'iOS'
  else if (/linux/.test(s)) os = 'Linux'
  return { device, browser, os }
}

function hashIp(ip) {
  if (!ip) return null
  const salt = process.env.CORS_ORIGINS || 'ncj-salt'
  return crypto.createHash('sha256').update(ip + salt).digest('hex').slice(0, 16)
}

function referrerDomain(ref = '') {
  try { const u = new URL(ref); return u.hostname.replace(/^www\./, '') } catch { return ref ? 'direct' : 'direct' }
}

class VisitsService {
  async record({ path = '/', userAgent = '', referrer = '', language = '', screen = '', userId = null, ip = null } = {}) {
    try {
      const db = await getDb()
      const ua = parseUA(userAgent)
      const doc = {
        path: String(path).slice(0, 300),
        userAgent: String(userAgent).slice(0, 500),
        referrer: String(referrer).slice(0, 300),
        referrer_domain: referrerDomain(referrer),
        language: String(language).slice(0, 20),
        screen: String(screen).slice(0, 20),
        userId: userId || null,
        anonId: hashIp(ip),
        ...ua,
        createdAt: new Date().toISOString(),
      }
      // Skip bot traffic from analytics (optional — set env to include)
      if (ua.device === 'bot' && process.env.VISITS_INCLUDE_BOTS !== '1') {
        doc.excluded = true
      }
      await db.collection('visits').insertOne(doc)
      return { ok: true }
    } catch (e) { return { ok: false } }
  }

  async summary({ days = 7 } = {}) {
    const db = await getDb()
    const since = new Date(Date.now() - days * 24 * 3600e3).toISOString()
    const col = db.collection('visits')

    const [total, uniques, byDay, topPaths, byDevice, byBrowser, byReferrer, recent] = await Promise.all([
      col.countDocuments({ createdAt: { $gte: since }, excluded: { $ne: true } }),
      col.distinct('anonId', { createdAt: { $gte: since }, excluded: { $ne: true } }).then(a => a.filter(Boolean).length),
      col.aggregate([
        { $match: { createdAt: { $gte: since }, excluded: { $ne: true } } },
        { $group: { _id: { $substr: ['$createdAt', 0, 10] }, count: { $sum: 1 }, uniques: { $addToSet: '$anonId' } } },
        { $project: { day: '$_id', count: 1, uniques: { $size: '$uniques' }, _id: 0 } },
        { $sort: { day: 1 } },
      ]).toArray(),
      col.aggregate([
        { $match: { createdAt: { $gte: since }, excluded: { $ne: true } } },
        { $group: { _id: '$path', count: { $sum: 1 } } },
        { $sort: { count: -1 } }, { $limit: 12 },
        { $project: { path: '$_id', count: 1, _id: 0 } },
      ]).toArray(),
      col.aggregate([
        { $match: { createdAt: { $gte: since }, excluded: { $ne: true } } },
        { $group: { _id: '$device', count: { $sum: 1 } } },
        { $project: { device: '$_id', count: 1, _id: 0 } },
      ]).toArray(),
      col.aggregate([
        { $match: { createdAt: { $gte: since }, excluded: { $ne: true } } },
        { $group: { _id: '$browser', count: { $sum: 1 } } },
        { $sort: { count: -1 } }, { $limit: 8 },
        { $project: { browser: '$_id', count: 1, _id: 0 } },
      ]).toArray(),
      col.aggregate([
        { $match: { createdAt: { $gte: since }, excluded: { $ne: true } } },
        { $group: { _id: '$referrer_domain', count: { $sum: 1 } } },
        { $sort: { count: -1 } }, { $limit: 10 },
        { $project: { referrer: '$_id', count: 1, _id: 0 } },
      ]).toArray(),
      col.find({ excluded: { $ne: true } }).sort({ createdAt: -1 }).limit(30).project({ _id: 0 }).toArray(),
    ])

    return { total, uniques, byDay, topPaths, byDevice, byBrowser, byReferrer, recent, days }
  }
}

export const visitsService = new VisitsService()
