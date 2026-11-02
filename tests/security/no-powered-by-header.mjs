#!/usr/bin/env node
// ZAP scan finding (Low): every response carried `X-Powered-By: Next.js`, which tells a scanner the framework for nothing.
// next.config.js turns that header off. This test fails if it comes back.
//   node tests/security/no-powered-by-header.mjs
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'

const require = createRequire(import.meta.url)
const config = require('../../next.config.js')

assert.equal(config.poweredByHeader, false, 'next.config.js must set poweredByHeader: false')

const rules = await config.headers()
const everything = rules.find((r) => r.source === '/(.*)')
assert.ok(everything, 'the catch-all headers rule exists')
const names = everything.headers.map((h) => h.key.toLowerCase())
assert.ok(!names.includes('x-powered-by'), 'no rule sets X-Powered-By back')
for (const needed of ['x-content-type-options', 'strict-transport-security', 'referrer-policy', 'permissions-policy']) {
  assert.ok(names.includes(needed), `${needed} is still set`)
}
console.log('no-powered-by-header: ok')
