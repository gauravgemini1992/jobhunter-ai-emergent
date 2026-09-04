#!/usr/bin/env node
// Phase E — static regression guards for the specific recording-exposure
// concerns Step 11 calls out: client userId override, unauthorized/
// cross-tenant recording access, storage-key exposure, public recording
// URLs, missing authentication, missing ownership checks.
//
// Same discipline as tests/security/no-client-userid-override.mjs: dumb,
// literal, readable checks — not a general-purpose linter — because each
// check targets one specific, previously-reasoned-about failure mode, not
// "anything that looks vaguely risky."
//
// Usage: node tests/security/no-recording-exposure.mjs
// Exit code 0 = clean, 1 = a dangerous pattern was found.
import { readFileSync } from 'node:fs'

const ROOT = new URL('../../', import.meta.url).pathname
const ROUTE_FILE = ROOT + 'app/api/[[...path]]/route.js'
const SERVICE_FILE = ROOT + 'services/interview/recording.service.js'
const STORAGE_FILE = ROOT + 'packages/storage/memory-storage-provider.js'

const findings = []
let total = 0
function check(name, pass, detail) {
  total++
  if (!pass) findings.push({ name, detail })
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${name}${!pass && detail ? ' — ' + detail : ''}`)
}

const route = readFileSync(ROUTE_FILE, 'utf8')
const service = readFileSync(SERVICE_FILE, 'utf8')
const storage = readFileSync(STORAGE_FILE, 'utf8')

// ---- 1. Missing authentication: every new recording route must be
// textually positioned AFTER the "Auth gate" (`const { userId } = await
// auth()`) line — never among the public early-returns above it. ----
{
  const authGateIdx = route.indexOf("const { userId } = await auth()")
  const uploadIdx = route.indexOf("route === '/interview/recordings/upload'")
  const recMatchIdx = route.indexOf("route.match(/^\\/interview\\/recordings\\/")
  check('Auth gate exists and precedes the recording upload route', authGateIdx !== -1 && uploadIdx !== -1 && authGateIdx < uploadIdx)
  check('Auth gate precedes the recording get/delete/transcribe routes', authGateIdx !== -1 && recMatchIdx !== -1 && authGateIdx < recMatchIdx)
}

// ---- 2. Missing ownership check: every recordingService call site in the
// route file must be inside a block that also awaits an ownership-checked
// call — enforced structurally by recording.service.js itself
// (uploadRecording/transcribeRecording/getRecording/deleteRecording ALL
// call _requireOwnedSession or _requireOwnedRecording before touching
// data), so the check here is that the route file NEVER bypasses the
// service to touch repos.interviewRecording or repos.interview directly. ----
check('route.js never touches the recording repo directly (always through recordingService)', !/repos\.interviewRecording\./.test(route))

// ---- 3. Storage-key exposure / public recording URLs: the route file
// must never read storage_reference.object_key or .bucket directly (the
// only legitimate reader of those fields is recording.service.js itself,
// via toPublicRecordingView, which deliberately strips them before a
// response is built). ----
check('route.js never reads storage_reference.object_key directly', !/storage_reference\.object_key/.test(route))
check('route.js never reads storage_reference.bucket directly', !/storage_reference\.bucket/.test(route))
check('every recording route response is built via toPublicRecordingView(...)', (route.match(/toPublicRecordingView\(/g) || []).length >= 4, 'expected at least 4 call sites (upload, get, delete, transcribe)')

// ---- 4. toPublicRecordingView itself must actually strip the sensitive
// fields, not just be named like it does. ----
{
  const fnMatch = service.match(/export function toPublicRecordingView\([\s\S]*?\n}/)
  const fnBody = fnMatch ? fnMatch[0] : ''
  check('toPublicRecordingView destructures storage_reference out of the raw record before spreading the rest', /const \{ storage_reference, transcript, \.\.\.rest \}/.test(fnBody))
  check('toPublicRecordingView never re-includes object_key or bucket in its returned storage_reference', fnBody.includes('storage_reference ?') && !/object_key: storage_reference\.object_key/.test(fnBody) && !/bucket: storage_reference\.bucket/.test(fnBody))
}

// ---- 5. No public recording URLs: the storage provider must not
// synthesize a fake "signed" or public URL — it must return null (a
// caller cannot accidentally treat a stringly-typed fake URL as real). ----
{
  // Matches either a one-liner (`async getSignedReadUrl() { return null },`)
  // or a multi-line method body — whichever style the file currently uses.
  const fnMatch = storage.match(/async getSignedReadUrl\(\)\s*\{[^}]*\}/)
  check('memory-storage-provider.getSignedReadUrl() returns null, never a fabricated URL string', !!fnMatch && /return null/.test(fnMatch[0]), fnMatch ? fnMatch[0] : 'method not found')
}

// ---- 6. No admin bypass: recording.service.js must not contain any
// "isAdmin"/"role === 'admin'" style short-circuit around ownership. ----
check('recording.service.js contains no admin-bypass short-circuit around ownership checks', !/isAdmin|role\s*===\s*['"]admin['"]|bypassOwnership/i.test(service))

// ---- 7. The existing generic client-userId-override guard also covers
// every new file added in this phase (belt-and-braces — this repeats a
// narrower, targeted version of that check specifically against the new
// files, so a regression here is attributable to Phase E specifically). ----
{
  const dangerous = /\{\s*userId\s*,\s*\.\.\./
  check('recording.service.js contains no client-spreadable-object-after-userId pattern', !dangerous.test(service))
  check('route.js\'s new recording routes never read a body/form "userId" field', !/form\.get\(['"]userId['"]\)|body\.userId|b\.userId/.test(route.slice(route.indexOf("'/interview/recordings/upload'"), route.indexOf("Career Roadmap"))))
}

console.log(`\n=== RESULT: ${total - findings.length}/${total} checks passed ===`)
if (findings.length) {
  console.error(`\n[FAIL] ${findings.length} recording-exposure finding(s):`)
  for (const f of findings) console.error(`  - ${f.name}${f.detail ? ': ' + f.detail : ''}`)
  process.exit(1)
}
console.log('[PASS] No recording-exposure pattern found.')
process.exit(0)
