// Where the admin clip maker keeps what it has made (MongoDB; the in-memory version for tests is in clip-jobs.js).
//
//   interviewer_clip_jobs     one document per interviewer: { _id: 'character_3', character_id, status, line, voice, face_id, mp4_url, ... }
//   interviewer_clip_starts   one document per start, { at, character_id, actor }: what the daily limit counts. Dropped by Mongo itself after
//                             two days (an expiry index on `at`), so it never grows.
//
// The documents carry the address of a video on Simli's own host (public, nothing secret) and the words that were spoken. They carry no key and
// no personal data of anyone but the admin's own user id.
import { getDb } from '@/repositories/mongo/mongo.client.js'

const JOBS = 'interviewer_clip_jobs'
const STARTS = 'interviewer_clip_starts'
const TWO_DAYS = 2 * 24 * 60 * 60

let indexed = false
async function collections() {
  const db = await getDb()
  const jobs = db.collection(JOBS)
  const starts = db.collection(STARTS)
  if (!indexed) {
    // The expiry index is created once per process; creating it again is harmless.
    await starts.createIndex({ at: 1 }, { expireAfterSeconds: TWO_DAYS, name: 'at_ttl' }).catch(() => {})
    indexed = true
  }
  return { jobs, starts }
}

const clean = (doc) => { if (!doc) return null; const { _id, ...rest } = doc; return rest }

export function createMongoClipStore() {
  return {
    async list() { const { jobs } = await collections(); return (await jobs.find({}).toArray()).map(clean) },
    async get(characterId) { const { jobs } = await collections(); return clean(await jobs.findOne({ _id: `character_${characterId}` })) },
    async put(doc) {
      const { jobs } = await collections()
      await jobs.replaceOne({ _id: `character_${doc.character_id}` }, { _id: `character_${doc.character_id}`, ...doc }, { upsert: true })
      return doc
    },
    async recordStart(entry) { const { starts } = await collections(); await starts.insertOne({ ...entry }) },
    async startsSince(date) { const { starts } = await collections(); return starts.countDocuments({ at: { $gte: date } }) },
  }
}
