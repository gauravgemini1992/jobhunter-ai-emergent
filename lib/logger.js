// Minimal structured logger. Emits JSON lines. Production: swap for pino.
function emit(level, msg, meta) {
  const line = { t: new Date().toISOString(), level, msg, ...meta }
  try { console.log(JSON.stringify(line)) } catch { console.log(line) }
}
export const log = {
  info:  (msg, meta = {}) => emit('info', msg, meta),
  warn:  (msg, meta = {}) => emit('warn', msg, meta),
  error: (msg, meta = {}) => emit('error', msg, meta),
  ai:    (msg, meta = {}) => emit('ai', msg, meta),
}
