// READ-ONLY database storage report, logged as `[db-usage] report <summary> | {...}`
// once per hourly ingestion run (see logDbUsage for the exact line).
//
// Why it exists (Oct 2026): the production Atlas cluster hit 512/512 MB and every
// write was blocked for 10+ days. Which collection was responsible could only be
// found by opening Atlas by hand. Reads still work on a write-blocked cluster, so
// this report keeps working exactly when it is needed most, and it shows up in the
// Render logs without anyone needing Atlas access.
//
// It never writes: it only uses dbStats / collStats / listCollections /
// estimatedDocumentCount / read-only aggregations (tests/maintenance asserts that
// no write verb appears in this file).
//
// Which number does Atlas's quota use? The LOGICAL size: dbStats dataSize + indexSize.
// The on-disk size (storageSize + indexSize) is NOT what the 512 MB free-tier quota is
// measured against -- WiredTiger keeps the file space allocated after documents are
// deleted, so on-disk stays high after a purge while the quota figure drops. Example,
// figures reported for the production cluster on 31 Oct 2026: data 144.7 MB + index 6.7 MB
// = 151.4 MB logical = 29.6% of 512 MB, but 270.3 MB on disk (storage + index) = 52.8%.
// Until then the headline was the LARGER of the two, which showed that cluster at 52.8%.
//
// So the headline `usedMb`, `pctOfLimit` and the severity `level` (>= 80% warn, >= 95%
// error) are all computed from the logical figure, and the on-disk figure is reported
// separately as `onDiskMb` -- next to the raw dataMb / storageMb / indexMb -- so the two can
// be compared at a glance. The log line prints both:
//   [db-usage] report logical 151.4 MB / 29.6% of 512 MB quota; on-disk 270.3 MB | {json}
// Nothing in the codebase acts on these numbers other than that log line and its level:
// the retention sweep does not read them.
//
// Per-collection numbers come from, in order: the collStats command, the $collStats
// aggregation stage, and finally a sampled estimate (count x average BSON size of a
// 50-document sample) flagged `estimated: true`. Nothing from any document is ever
// logged -- only names, counts and sizes.
const MiB = 1024 * 1024
export const DEFAULT_STORAGE_LIMIT_MB = 512

const mb = bytes => Math.round(((Number(bytes) || 0) / MiB) * 10) / 10
const describeError = e => String(e?.message || e).slice(0, 200)

export function resolveStorageLimitMb(raw) {
  const n = Number(raw)
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_STORAGE_LIMIT_MB
}

function toRow(name, s, source) {
  const dataMb = mb(s.size)
  const storageMb = mb(s.storageSize)
  const indexMb = mb(s.totalIndexSize)
  return {
    name, count: Number(s.count) || 0, dataMb, storageMb, indexMb, source,
    // Sort key only (stripped before output): what the collection costs in QUOTA, i.e. the
    // logical size -- the same measure as the headline -- not the file space it still holds.
    weight: dataMb + indexMb,
  }
}

async function collectionStats(db, name) {
  try {
    const s = await db.command({ collStats: name, scale: 1 })
    return toRow(name, s, 'collStats')
  } catch { /* command refused or deprecated -- try the aggregation stage */ }
  try {
    const rows = await db.collection(name).aggregate([{ $collStats: { storageStats: { scale: 1 } } }]).toArray()
    const s = rows?.[0]?.storageStats
    if (s) return toRow(name, s, '$collStats')
  } catch { /* stage refused -- fall back to an estimate */ }
  try {
    const col = db.collection(name)
    const count = await col.estimatedDocumentCount()
    let avgBytes = 0
    if (count > 0) {
      const sample = await col.aggregate([
        { $sample: { size: 50 } },
        { $group: { _id: null, avg: { $avg: { $bsonSize: '$$ROOT' } } } },
      ]).toArray()
      avgBytes = Number(sample?.[0]?.avg) || 0
    }
    return { ...toRow(name, { count, size: avgBytes * count, storageSize: 0, totalIndexSize: 0 }, 'estimate'), estimated: true }
  } catch (e) {
    return { name, count: 0, dataMb: 0, storageMb: 0, indexMb: 0, source: 'unavailable', error: describeError(e), weight: 0 }
  }
}

export async function collectDbUsage({
  db,
  limitMb = DEFAULT_STORAGE_LIMIT_MB,
  topN = 8,
  timeBudgetMs = 6000,
  clock = Date.now,
} = {}) {
  const started = clock()
  const out = { ok: false, limitMb, collections: [] }

  try {
    const s = await db.command({ dbStats: 1, scale: 1 })
    const logicalBytes = (Number(s.dataSize) || 0) + (Number(s.indexSize) || 0) // what the Atlas quota counts
    const onDiskBytes = (Number(s.storageSize) || 0) + (Number(s.indexSize) || 0) // allocated file space; does not shrink after deletes
    out.dataMb = mb(s.dataSize)
    out.storageMb = mb(s.storageSize)
    out.indexMb = mb(s.indexSize)
    out.totalMb = mb(s.totalSize ?? onDiskBytes) // dbStats' own total, which is the on-disk figure; kept for existing log readers
    out.usedMb = mb(logicalBytes) // HEADLINE: logical size
    out.onDiskMb = mb(onDiskBytes)
    out.pctOfLimit = Math.round((logicalBytes / (limitMb * MiB)) * 1000) / 10 // share of the quota, from the logical size
    out.level = out.pctOfLimit >= 95 ? 'error' : out.pctOfLimit >= 80 ? 'warn' : 'info'
    out.objects = Number(s.objects) || 0
    out.ok = true
  } catch (e) {
    out.error = describeError(e)
  }

  try {
    const list = await db.listCollections({}, { nameOnly: true }).toArray()
    const names = list
      .filter(c => (c.type || 'collection') === 'collection' && !String(c.name).startsWith('system.'))
      .map(c => c.name)
    const rows = []
    for (const name of names) {
      if (clock() - started > timeBudgetMs) { out.partial = true; break }
      rows.push(await collectionStats(db, name))
    }
    rows.sort((a, b) => b.weight - a.weight)
    out.collectionsTotal = names.length
    out.collections = rows.slice(0, topN).map(({ weight, ...row }) => row)
  } catch (e) {
    out.collectionsError = describeError(e)
  }

  return out
}

// The human-readable half of the log line: the logical size (the quota figure) and the
// on-disk size side by side. Never contains braces, so the JSON that follows it on the same
// line always starts at the first '{'. (A failed report's error text stays in the JSON only:
// Mongo auth errors quote the command as `{ dbStats: 1 ... }`.)
export function formatDbUsageSummary(report) {
  if (!report?.ok) return 'totals unavailable (see error)'
  const fixed = n => (Number(n) || 0).toFixed(1)
  return `logical ${fixed(report.usedMb)} MB / ${fixed(report.pctOfLimit)}% of ${report.limitMb} MB quota; on-disk ${fixed(report.onDiskMb)} MB`
}

export function logDbUsage(report, log = console) {
  const level = !report?.ok ? 'warn' : (report.level || 'info')
  const write = level === 'error' ? log.error : level === 'warn' ? log.warn : log.log
  write.call(log, '[db-usage] report', `${formatDbUsageSummary(report)} |`, JSON.stringify(report))
}
