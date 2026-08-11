// RC2.2 diagnostic logger — tagged so production logs are easy to filter.
// Usage: import { diag } from '@/services/observability/rc22-log'
//        const t = diag.start('opportunity.analyze', { userId })
//        try { ...work...; t.ok({ provider, item_count }) }
//        catch (e) { t.fail(e); throw e }
// Remove or gate behind DEBUG flag once Bug C is root-caused.

const TAG = '[RC22-DIAG]'

function rid() {
  return Math.random().toString(36).slice(2, 8)
}

function safe(v, maxLen = 200) {
  try {
    const s = typeof v === 'string' ? v : JSON.stringify(v)
    return s.length > maxLen ? s.slice(0, maxLen) + '…' : s
  } catch { return String(v) }
}

export const diag = {
  start(op, ctx = {}) {
    const id = rid()
    const t0 = Date.now()
    console.log(`${TAG} ▶ ${op} id=${id}`, safe({ ...ctx }, 400))
    return {
      id,
      log: (label, data = {}) => console.log(`${TAG}   · ${op} id=${id} ${label}`, safe(data, 400)),
      ok: (data = {}) => console.log(`${TAG} ✓ ${op} id=${id} ${Date.now() - t0}ms`, safe(data, 400)),
      fail: (err, data = {}) => {
        const msg = err?.message || String(err)
        const code = err?.code || err?.status || 'unknown'
        const stack = err?.stack ? String(err.stack).split('\n').slice(0, 4).join(' | ') : null
        console.error(`${TAG} ✗ ${op} id=${id} ${Date.now() - t0}ms code=${code} msg=${safe(msg, 300)}`, safe({ ...data, stack }, 500))
      },
    }
  },
}
