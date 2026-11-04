// TEST ONLY: runs the REAL API handler in this process, with no network and no model behind it.
//
//   import { loadRoute, call, aiCalls, stubAI } from './_route-harness.mjs'     // import AFTER ./_helpers.mjs (it sets the database)
//   const route = await loadRoute()
//   const r = await call(route, 'user_1', 'POST', '/nova/coach', { message: 'hi' })      // → { status, body, text, headers }
//
// What keeps it offline: no model key and no proxy in the environment, `fetch` throws, and any connection that is not to this machine is refused
// at the socket (so a stray SDK that ignores `fetch`, or a key that sneaks in, still cannot reach api.openai.com or any other host). The model is
// a stub: stubAI({ generate, generateJSON }) decides what every language-model call answers, and aiCalls() says how many were made.
import { register } from 'node:module'
import net from 'node:net'

register('./_route-loader.mjs', import.meta.url)

for (const k of ['HTTPS_PROXY', 'HTTP_PROXY', 'https_proxy', 'http_proxy', 'ALL_PROXY', 'all_proxy', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'OPENROUTER_API_KEY', 'EMERGENT_LLM_KEY']) delete process.env[k]
globalThis.fetch = async (url) => { throw new Error(`offline (route tests): ${typeof url === 'string' ? url : url?.url}`) }
const LOCAL = new Set(['127.0.0.1', 'localhost', '::1', '0.0.0.0', undefined])
const realConnect = net.Socket.prototype.connect
net.Socket.prototype.connect = function connect(...args) {
  const first = args[0]
  const host = first && typeof first === 'object' ? first.host : args[1]
  if (!LOCAL.has(host)) { const err = new Error(`offline (route tests): connection to ${host} refused`); queueMicrotask(() => this.destroy(err)); return this }
  return realConnect.apply(this, args)
}

let calls = []
let handlers = { generate: async () => { throw new Error('model unavailable (route tests)') }, generateJSON: async () => { throw new Error('model unavailable (route tests)') } }
let patched = false
export async function stubAI(next = {}) {
  handlers = { ...handlers, ...next }
  if (patched) return
  const { BaseAIProvider } = await import('@/services/ai/providers/base.provider.js')
  BaseAIProvider.prototype.generate = async function (p) { calls.push(p?.operation || 'generate'); return handlers.generate(p) }
  BaseAIProvider.prototype.generateJSON = async function (p) { calls.push(p?.operation || 'generateJSON'); return handlers.generateJSON(p) }
  patched = true
}
export const aiCalls = () => calls.length
export const aiCallNames = () => [...calls]
export function resetAI() { calls = [] }
export const modelDown = () => ({ generate: async () => { throw new Error('model unavailable (route tests)') }, generateJSON: async () => { throw new Error('model unavailable (route tests)') } })

export async function loadRoute() {
  await stubAI()
  return import('@/app/api/[[...path]]/route.js')
}

// One request to the handler as `userId` (null = nobody signed in).
export async function call(route, userId, method, path, body, { headers = {} } = {}) {
  globalThis.__TEST_USER__ = userId || null
  const init = { method, headers: { 'content-type': 'application/json', ...headers } }
  if (body !== undefined && method !== 'GET') init.body = typeof body === 'string' ? body : JSON.stringify(body)
  const res = await route[method](new Request(`http://localhost/api${path}`, init), { params: Promise.resolve({ path: path.split('?')[0].split('/').filter(Boolean) }) })
  const text = await res.text()
  let parsed = null
  try { parsed = JSON.parse(text) } catch { /* not JSON */ }
  return { status: res.status, body: parsed, text, headers: res.headers }
}
