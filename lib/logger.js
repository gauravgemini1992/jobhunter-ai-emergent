// Minimal structured logger. Emits JSON lines. Production: swap for pino.
// v4.1 Phase 7 — auto-redacts PII in every meta payload AND the message string.
import { redactMeta, redactString } from '@/services/log/redact.js'

function emit(level, msg, meta) {
  const safeMeta = redactMeta(meta)
  const safeMsg  = typeof msg === 'string' ? redactString(msg) : msg
  const line = { t: new Date().toISOString(), level, msg: safeMsg, ...safeMeta }
  try { console.log(JSON.stringify(line)) } catch { console.log(line) }
}
export const log = {
  info:  (msg, meta = {}) => emit('info', msg, meta),
  warn:  (msg, meta = {}) => emit('warn', msg, meta),
  error: (msg, meta = {}) => emit('error', msg, meta),
  ai:    (msg, meta = {}) => emit('ai', msg, meta),
}
