#!/usr/bin/env node
// scripts/migrate_notification_urls.js
// H-3 · One-shot idempotent migration for legacy ATS notification URLs.
//
// Purpose:
//   Older notifications point at /ats/<id> which returns 404 in v3.0.1+
//   (no dynamic route). Rewrite to the query-param form /ats?report=<id>
//   which the fixed page component handles.
//
// Usage (run from production shell after v3.0.2 is live):
//   MONGO_URL="<prod-mongo-url>" DB_NAME="<prod-db>" node scripts/migrate_notification_urls.js
//
// Safety:
//   - Idempotent: filters only records still on the legacy shape.
//   - Dry-run mode: pass --dry-run to preview counts without writing.
//   - Prints exact count of updated records + a sample before/after pair.

import { MongoClient } from 'mongodb'

const LEGACY = /^\/ats\/([A-Za-z0-9_\-]+)$/
const DRY_RUN = process.argv.includes('--dry-run')

async function main() {
  const MONGO_URL = process.env.MONGO_URL
  const DB_NAME = process.env.DB_NAME
  if (!MONGO_URL || !DB_NAME) {
    console.error('ERROR: set MONGO_URL and DB_NAME in the environment.')
    process.exit(2)
  }

  const client = new MongoClient(MONGO_URL)
  await client.connect()
  const db = client.db(DB_NAME)
  const col = db.collection('notifications')

  // Match only URLs still on the legacy shape. This is the idempotency guard —
  // any URL already on the query-param shape is skipped.
  const filter = { url: { $regex: '^/ats/[A-Za-z0-9_\\-]+$' } }

  const total = await col.countDocuments(filter)
  console.log(`Found ${total} legacy notification URL(s) to migrate.`)

  if (total === 0) {
    console.log('Nothing to do. Exiting cleanly.')
    await client.close()
    return
  }

  // Show a sample before/after so operator can visually confirm.
  const sample = await col.findOne(filter, { projection: { _id: 0, id: 1, userId: 1, url: 1, title: 1 } })
  if (sample) {
    const m = LEGACY.exec(sample.url)
    console.log('Sample record BEFORE:', JSON.stringify(sample))
    console.log('Sample record AFTER : url =>', m ? `/ats?report=${m[1]}` : '(no match)')
  }

  if (DRY_RUN) {
    console.log('DRY-RUN mode — no writes performed.')
    await client.close()
    return
  }

  // Aggregate update using $regexFind + $concat to rewrite in a single pass.
  const result = await col.updateMany(filter, [
    {
      $set: {
        url: {
          $concat: [
            '/ats?report=',
            {
              $arrayElemAt: [
                {
                  $split: ['$url', '/ats/'],
                },
                1,
              ],
            },
          ],
        },
        // Provenance for auditability.
        _migrated: {
          script: 'migrate_notification_urls',
          version: 'v3.0.2',
          at: new Date().toISOString(),
        },
      },
    },
  ])

  console.log(`Updated ${result.modifiedCount} notification URL(s).`)

  // Verify idempotency: rerun the filter — should now be 0.
  const remaining = await col.countDocuments(filter)
  console.log(`Remaining legacy URLs after migration: ${remaining} (expected 0).`)

  await client.close()
  console.log('Done.')
}

main().catch((e) => {
  console.error('Migration failed:', e.message)
  process.exit(1)
})
