#!/usr/bin/env node
// "No key, no request" -- regression suite for the AI layer (task #154, found 4 Nov 2026 while reviewing Release 18).
//
// The problem: when no API key was configured, the registry built its providers with the placeholder key '__missing__' ("lazy-fail at the first
// call, so the pages can still render") -- but generate() and the embeddings client then SENT the call to the vendor with that placeholder (answered
// 401). In production the key is set, so nothing visible happened; in tests and sweeps, seven older suites made real outbound requests to
// api.openai.com, and with a real key present where they run they would have spent it.
//
// What this suite proves, with NO network at all (a local fake AI server on 127.0.0.1 stands in for the vendor, and any connection to a host that
// is not this machine is refused and counted -- the suite fails if even one is attempted):
//   A. a provider built on the placeholder key says it is not configured, and generate()/generateJSON() reject at once with the code
//      'provider-unavailable' WITHOUT calling the client (OpenAI and Gemini, built directly and through the registry);
//   B. a provider that HAS a key still sends, with that key, to its configured endpoint (nothing that worked before changed), and a provider that does
//      not track its key (a test double with its own client) still counts as configured;
//   C. the embeddings service answers null / null[] / [] and sends nothing without OPENAI_API_KEY, and still embeds when the key is present.
//
// Run with: node --import ./scripts/lib/register-at-alias.mjs tests/ai/no-key-no-request.mjs

import http from 'node:http'
import net from 'node:net'
import { createHash } from 'node:crypto'

// ---------------------------------------------------------------- the suite itself must never leave this machine
const refused = []
const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '0.0.0.0', '::', ''])
const origConnect = net.Socket.prototype.connect
net.Socket.prototype.connect = function guardedConnect(...args) {
  const [a, b] = args
  let host = ''
  let port = 0
  if (a && typeof a === 'object' && !Array.isArray(a)) { host = a.path ? '' : String(a.host ?? 'localhost'); port = Number(a.port ?? 0) }
  else if (typeof a === 'number' || (typeof a === 'string' && /^\d+$/.test(a))) { host = typeof b === 'string' ? b : 'localhost'; port = Number(a) }
  if (!LOOPBACK.has(host.toLowerCase())) {
    refused.push(`${host}:${port}`)
    process.nextTick(() => this.destroy(Object.assign(new Error(`suite guard: refused connection to ${host}:${port}`), { code: 'ECONNREFUSED' })))
    return this
  }
  return origConnect.apply(this, args)
}

// ---------------------------------------------------------------- the environment this suite is about: no keys, no database
for (const k of ['OPENAI_API_KEY', 'GEMINI_API_KEY', 'OPENAI_BASE_URL', 'GEMINI_BASE_URL', 'MONGO_URL', 'DEFAULT_AI_PROVIDER']) delete process.env[k]
process.env.AI_MAX_RETRIES = '0'

let failures = 0
function assert(cond, label, detail) {
  if (!cond) { failures++; console.error(`FAIL: ${label}${detail ? `\n  ${detail}` : ''}`) } else console.log(`ok - ${label}`)
}
async function rejectsWithCode(fn, code, label) {
  try { await fn(); assert(false, `${label}: rejects with ${code}`, 'it resolved') } catch (e) { assert(e?.code === code, `${label}: rejects with ${code}`, `got code=${e?.code} message=${e?.message}`) }
}

// ---------------------------------------------------------------- a fake vendor on 127.0.0.1
const seen = []
const server = http.createServer((req, res) => {
  let body = ''
  req.on('data', c => { body += c })
  req.on('end', () => {
    seen.push({ method: req.method, url: req.url, auth: req.headers.authorization || '', body })
    res.setHeader('content-type', 'application/json')
    if (req.url.endsWith('/chat/completions')) res.end(JSON.stringify({ id: 'x', object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content: '{"ok":true}' }, finish_reason: 'stop' }] }))
    else if (req.url.endsWith('/embeddings')) res.end(JSON.stringify({ object: 'list', data: [{ object: 'embedding', index: 0, embedding: [0.25, 0.5, 0.75] }], model: 'm', usage: { prompt_tokens: 1, total_tokens: 1 } }))
    else { res.statusCode = 404; res.end('{}') }
  })
})
await new Promise(r => server.listen(0, '127.0.0.1', r))
const BASE = `http://127.0.0.1:${server.address().port}/v1`

const { OpenAIProvider } = await import('../../services/ai/providers/openai.provider.js')
const { GeminiProvider } = await import('../../services/ai/providers/gemini.provider.js')
const { BaseAIProvider } = await import('../../services/ai/providers/base.provider.js')
const MSG = [{ role: 'user', content: 'hello' }]

async function run() {
  // ============== A. no key -> no request ==============
  for (const [label, make] of [
    ['A1 OpenAI placeholder', () => new OpenAIProvider({ apiKey: '__missing__' })],
    ['A2 Gemini placeholder', () => new GeminiProvider({ apiKey: '__missing__' })],
  ]) {
    const p = make()
    let sent = 0
    p.client = { chat: { completions: { create: async () => { sent++; return { choices: [{ message: { content: '{"x":1}' } }] } } } } }
    assert(p.isConfigured() === false, `${label}: isConfigured() is false`)
    await rejectsWithCode(() => p.generate({ messages: MSG }), 'provider-unavailable', `${label}: generate()`)
    await rejectsWithCode(() => p.generateJSON({ messages: MSG }), 'provider-unavailable', `${label}: generateJSON()`)
    assert(sent === 0, `${label}: the client was never called`, `calls=${sent}`)
  }
  {
    const placeholderOpenAI = new OpenAIProvider({ apiKey: '__missing__' })
    await rejectsWithCode(() => placeholderOpenAI.generate({ messages: MSG }), 'provider-unavailable', 'A3 real client object (no stub): generate()')
    assert(refused.length === 0, 'A3: and not one connection was attempted', refused.join(', '))
  }
  {
    const { getProvider, listProviders } = await import('../../services/ai/providers/index.js')
    for (const name of listProviders()) {
      const p = getProvider(name)
      assert(p.isConfigured() === false, `A4 registry '${name}' with no key: isConfigured() is false`)
      await rejectsWithCode(() => p.generate({ messages: MSG }), 'provider-unavailable', `A4 registry '${name}': generate()`)
    }
    assert(refused.length === 0, 'A4: the registry made no connection attempt either', refused.join(', '))
  }

  // ============== B. with a key nothing changed ==============
  {
    seen.length = 0
    const p = new OpenAIProvider({ apiKey: 'test-key-openai', baseURL: BASE, maxRetries: 0, timeout: 5000 })
    assert(p.isConfigured() === true, 'B1 OpenAI with a key: isConfigured() is true')
    const text = await p.generate({ messages: MSG })
    assert(text === '{"ok":true}', 'B1: generate() returns the vendor text', text)
    const json = await p.generateJSON({ messages: MSG })
    assert(json && json.ok === true, 'B1: generateJSON() parses it', JSON.stringify(json))
    assert(seen.length === 2 && seen.every(s => s.auth === 'Bearer test-key-openai' && s.url.endsWith('/chat/completions')), 'B1: two requests, both with the configured key to /chat/completions', JSON.stringify(seen.map(s => [s.url, s.auth])))
  }
  {
    seen.length = 0
    const p = new GeminiProvider({ apiKey: 'test-key-gemini', baseURL: BASE, maxRetries: 0, timeout: 5000 })
    assert(p.isConfigured() === true, 'B2 Gemini with a key: isConfigured() is true')
    const json = await p.generateJSON({ messages: MSG })
    assert(json && json.ok === true && seen[0]?.auth === 'Bearer test-key-gemini', 'B2: generateJSON() works with the key', JSON.stringify(seen.map(s => s.auth)))
  }
  {
    class Double extends BaseAIProvider {
      constructor() { super(); this.client = { chat: { completions: { create: async () => ({ choices: [{ message: { content: '{"double":true}' } }] }) } } }; this._defaultModel = 'double' }
      get name() { return 'double' }
      get defaultModel() { return this._defaultModel }
    }
    const d = new Double()
    assert(d.isConfigured() === true, 'B3 a test double that does not track a key counts as configured')
    const json = await d.generateJSON({ messages: MSG })
    assert(json && json.double === true, 'B3: and still works through generate()', JSON.stringify(json))
  }

  // ============== C. embeddings ==============
  {
    const { EmbeddingsService } = await import('../../services/ai/embeddings.service.js')
    delete process.env.OPENAI_API_KEY
    delete process.env.OPENAI_BASE_URL
    // An in-memory stand-in for the embeddings cache collection, so the cache path is exercised without a database.
    const store = new Map()
    const hashOf = text => createHash('sha256').update(`${process.env.EMBEDDING_MODEL || 'text-embedding-3-small'}::${text}`).digest('hex')
    const fakeDb = { collection: () => ({
      findOne: async ({ hash }) => (store.has(hash) ? { hash, vector: store.get(hash) } : null),
      find: q => ({ toArray: async () => (q?.hash?.$in || []).filter(h => store.has(h)).map(h => ({ hash: h, vector: store.get(h) })) }),
      updateOne: async ({ hash }, upd) => { store.set(hash, upd.$set.vector); return {} },
    }) }
    process.env.MONGO_URL = 'mongodb://fake-for-no-key-test/'
    global.__jobhunter_mongo__ = { client: {}, db: fakeDb, indexed: true }
    store.set(hashOf('cached text'), [9, 8, 7])

    const svc = new EmbeddingsService()
    let calls = 0
    svc._client = { embeddings: { create: async () => { calls++; throw new Error('must not be called without a key') } } }
    assert((await svc.embed('hello world')) === null, 'C1 no key: embed() of an uncached text answers null')
    assert(JSON.stringify(await svc.embed('cached text')) === '[9,8,7]', 'C1b no key: embed() of a cached text still answers from the cache')
    const many = await svc.embedMany(['cached text', 'fresh text one', 'fresh text two'])
    assert(Array.isArray(many) && many.length === 3 && JSON.stringify(many[0]) === '[9,8,7]' && many[1] === null && many[2] === null, 'C2 no key: embedMany() answers the cached vector and nulls for the rest', JSON.stringify(many))
    const ranked = await svc.ranked('fresh query', ['a', 'b'])
    assert(Array.isArray(ranked) && ranked.length === 0, 'C3 no key: ranked() answers an empty list', JSON.stringify(ranked))
    assert(calls === 0, 'C4 no key: the embeddings client was never called', `calls=${calls}`)
    assert(refused.length === 0, 'C5 no key: no connection attempted', refused.join(', '))

    seen.length = 0
    process.env.OPENAI_API_KEY = 'test-key-embeddings'
    process.env.OPENAI_BASE_URL = BASE
    const keyed = new EmbeddingsService()
    const vec = await keyed.embed('hello again')
    assert(Array.isArray(vec) && vec.length === 3 && vec[1] === 0.5, 'C6 with a key: embed() still returns the vendor vector', JSON.stringify(vec))
    assert(seen.length === 1 && seen[0].auth === 'Bearer test-key-embeddings' && seen[0].url.endsWith('/embeddings'), 'C7 with a key: one request with that key to /embeddings', JSON.stringify(seen.map(s => [s.url, s.auth])))
    const bulk = await keyed.embedMany(['cached text', 'brand new text'])
    assert(JSON.stringify(bulk[0]) === '[9,8,7]' && Array.isArray(bulk[1]) && bulk[1].length === 3, 'C8 with a key: embedMany() mixes the cached vector and a fresh vendor vector', JSON.stringify(bulk))
    assert(seen.length === 2 && seen[1].auth === 'Bearer test-key-embeddings', 'C9 with a key: exactly one more request, only for the uncached text', JSON.stringify(seen.map(s => s.url)))
    delete process.env.OPENAI_API_KEY
    delete process.env.OPENAI_BASE_URL
    delete process.env.MONGO_URL
    delete global.__jobhunter_mongo__
  }

  // ============== D. the suite never left this machine ==============
  assert(refused.length === 0, 'D1 not one connection to a host other than this machine was attempted in the whole suite', refused.join(', '))
}

try { await run() } catch (e) { failures++; console.error('Test run crashed:', e) }
await new Promise(r => server.close(r))
if (failures > 0) { console.error(`\n${failures} assertion(s) failed.`); process.exit(1) }
console.log('\nAll no-key-no-request assertions passed.')
process.exit(0)
