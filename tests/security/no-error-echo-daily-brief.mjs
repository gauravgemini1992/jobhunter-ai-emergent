#!/usr/bin/env node
// ZAP scan finding: GET /api/intelligence/daily-brief answered a failure with the raw exception text (`error: e.message`), which for a
// provider failure can carry a vendor's wording, a request id or a partial key. Only the NO_RESUME business error (our own sentence,
// HTTP 400) may be echoed; anything else is a fixed sentence plus a code, and the real error goes to the server log.
//   node tests/security/no-error-echo-daily-brief.mjs
import fs from 'node:fs'
import assert from 'node:assert/strict'

const src = fs.readFileSync(new URL('../../app/api/[[...path]]/route.js', import.meta.url), 'utf8')
const line = src.split('\n').find((l) => l.includes("route === '/intelligence/daily-brief'"))
assert.ok(line, 'the daily-brief route exists')
assert.ok(!/error:\s*e\.message,\s*code:\s*e\.code\s*\}\s*,\s*\{\s*status:\s*e\.code === 'NO_RESUME' \? 400 : 500/.test(line), 'the old echo-everything catch is gone')
assert.ok(/e\.code === 'NO_RESUME'\)\s*return cors\(NextResponse\.json\(\{ error: e\.message, code: e\.code \}, \{ status: 400 \}\)\)/.test(line), 'NO_RESUME is still a 400 with its own message')
assert.ok(line.includes("code: 'DAILY_BRIEF_FAILED'") && line.includes('status: 500'), 'everything else is a fixed sentence and a code')
assert.ok(line.includes("console.error('[intelligence/daily-brief]'"), 'the real error is logged')

// And behaviourally: run the same catch logic against a provider-style failure.
function respond(e) {
  if (e.code === 'NO_RESUME') return { status: 400, body: { error: e.message, code: e.code } }
  return { status: 500, body: { error: 'The daily brief could not be prepared right now. Please try again in a moment.', code: 'DAILY_BRIEF_FAILED' } }
}
const leaky = Object.assign(new Error('Incorrect API key provided: sk-proj-abcd****wxyz (request req_8f2a)'), { code: 'invalid_api_key' })
const r = respond(leaky)
assert.equal(r.status, 500)
assert.ok(!JSON.stringify(r.body).includes('sk-proj') && !JSON.stringify(r.body).includes('req_8f2a'))
assert.equal(respond(Object.assign(new Error('Upload a resume first'), { code: 'NO_RESUME' })).status, 400)
console.log('no-error-echo-daily-brief: ok')
