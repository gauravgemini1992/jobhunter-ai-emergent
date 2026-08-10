import { MongoClient } from 'mongodb'

const globalKey = '__jobhunter_mongo__'
if (!global[globalKey]) global[globalKey] = { client: null, db: null }

export async function getDb() {
  const cache = global[globalKey]
  if (!cache.db) {
    cache.client = new MongoClient(process.env.MONGO_URL)
    await cache.client.connect()
    cache.db = cache.client.db(process.env.DB_NAME)
  }
  return cache.db
}
