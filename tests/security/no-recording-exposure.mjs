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
// Phase E.2
const R2_FILE = ROOT + 'packages/storage/r2-provider.js'
const FACTORY_FILE = ROOT + 'packages/storage/provider-factory.js'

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
// Phase E.2
const r2 = readFileSync(R2_FILE, 'utf8')
const factory = readFileSync(FACTORY_FILE, 'utf8')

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
  check('toPublicRecordingView destructures storage_reference out of the raw record before spreading the rest', /const \{ storage_reference, transcript, audio_artifact, \.\.\.rest \}/.test(fnBody))
  check('toPublicRecordingView never re-includes object_key or bucket in its returned storage_reference', fnBody.includes('storage_reference ?') && !/object_key: storage_reference\.object_key/.test(fnBody) && !/bucket: storage_reference\.bucket/.test(fnBody))
  // Phase E.1 — the derived audio artifact's own storage_reference must be
  // withheld the identical way the original recording's is above (same
  // object_key/bucket exposure risk, same fix).
  check('toPublicRecordingView never re-includes the audio artifact\'s object_key or bucket', !/object_key: audio_artifact\.storage_reference\.object_key/.test(fnBody) && !/bucket: audio_artifact\.storage_reference\.bucket/.test(fnBody))
  check('toPublicRecordingView withholds the audio artifact\'s storage_reference to provider/encrypted only', /audio_artifact\.storage_reference \? \{ provider: audio_artifact\.storage_reference\.provider, encrypted: audio_artifact\.storage_reference\.encrypted \}/.test(fnBody))
}

// ---- 4b. Phase E.1 — the new uploadAudioArtifact() method must follow the
// SAME ownership + trusted-userId discipline as every other method in this
// file (Step 6: "client userId override", "recording ownership"). ----
{
  const fnMatch = service.match(/async uploadAudioArtifact\([\s\S]*?\n  \}\n/)
  const fnBody = fnMatch ? fnMatch[0] : ''
  check('uploadAudioArtifact() exists', !!fnMatch, fnMatch ? undefined : 'method not found — check the closing-brace pattern still matches')
  check('uploadAudioArtifact() requires ownership via _requireOwnedRecording (not a direct repo read)', /_requireOwnedRecording\(/.test(fnBody))
  check('uploadAudioArtifact() never spreads a client object after userId (client-userId-override pattern)', !/\{\s*userId\s*,\s*\.\.\./.test(fnBody))
  check('uploadAudioArtifact() generates its own object key rather than reusing the recording\'s stored one', /generateObjectKey\(/.test(fnBody) && !/record\.storage_reference\.object_key/.test(fnBody))
}

// ---- 5. No public recording URLs: the storage provider must not
// synthesize a fake "signed" or public URL — it must return null (a
// caller cannot accidentally treat a stringly-typed fake URL as real). ----
{
  // Matches either a one-liner (`async getSignedReadUrl() { return null },`)
  // or a multi-line method body — whichever style the file currently uses.
  // Phase E.2: memory-storage-provider.js's getSignedReadUrl() now accepts
  // (_objectKey, _opts) — the same shape r2-provider.js's REAL signed-URL
  // implementation uses — purely so callers never branch on provider; the
  // memory provider still structurally always returns null. The regex is
  // widened to `\([^)]*\)` so it matches regardless of the parameter list.
  const fnMatch = storage.match(/async getSignedReadUrl\([^)]*\)\s*\{[^}]*\}/)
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

// ---------------------------------------------------------------------
// PHASE E.2 — Step 12: durable private object storage security checks.
// ---------------------------------------------------------------------

// ---- 8. No public object URLs / no public-read ACL: r2-provider.js must
// never set an ACL (Cloudflare R2 buckets are private by default; setting
// any ACL, especially 'public-read', would defeat that). ----
// (Matches an actual ACL assignment, e.g. `ACL: 'public-read'` — not the
// header comment's own explanatory sentence saying "this code never
// requests public-read", which legitimately contains that substring.)
check('r2-provider.js never sets an object/bucket ACL (buckets stay private by default)', !/ACL\s*:\s*['"]/.test(r2))

// ---- 9. No storage credentials in source: accessKeyId/secretAccessKey
// must always be READ from env, never assigned a literal string anywhere
// in the storage package (which would mean a real key got committed). A
// literal here looks like `accessKeyId = 'AKIA...'` / `secretAccessKey:
// "some-literal"` — as opposed to `env.R2_ACCESS_KEY_ID`, which is fine. ----
{
  const literalCredentialAssignment = /(?:accessKeyId|secretAccessKey)\s*[:=]\s*['"][^'"]+['"]/
  check('r2-provider.js never hardcodes an access key or secret (always reads from env.R2_*)', !literalCredentialAssignment.test(r2))
  check('provider-factory.js never hardcodes an access key or secret', !literalCredentialAssignment.test(factory))
  check('r2-provider.js reads its credentials from env.R2_ACCESS_KEY_ID / env.R2_SECRET_ACCESS_KEY', /env\.R2_ACCESS_KEY_ID/.test(r2) && /env\.R2_SECRET_ACCESS_KEY/.test(r2))
}

// ---- 10. No client-supplied object keys / storage references: neither the
// route file nor the service ever derives a storage object key or
// storage_reference from client-controlled input (request body, form
// field, or query string) — generateObjectKey() is only ever called with a
// server-generated recordingId + a literal 'video'/'audio' kind, never a
// client-supplied value, and the route file never reads an object-key- or
// storage-reference-shaped field off the incoming request. ----
{
  const clientSuppliedObjectKey = /form\.get\(['"]object_?[Kk]ey['"]\)|body\.object_?[Kk]ey|b\.object_?[Kk]ey|u\.searchParams\.get\(['"]object_?[Kk]ey['"]\)/
  const clientSuppliedStorageRef = /form\.get\(['"]storage_reference['"]\)|body\.storage_reference|b\.storage_reference/
  check('route.js never reads a client-supplied object key from the request', !clientSuppliedObjectKey.test(route))
  check('route.js never reads a client-supplied storage_reference from the request', !clientSuppliedStorageRef.test(route))
  // Every generateObjectKey(...) call site in the service must be of the
  // exact server-derived shape — never passed a bare identifier that could
  // have come straight from request input.
  const callSites = service.match(/generateObjectKey\(\{[^}]*\}\)/g) || []
  check('generateObjectKey() is only ever called with a server-derived {recordingId, kind} shape', callSites.length >= 2 && callSites.every((c) => /recordingId:\s*(created\.id|record\.id)/.test(c) && /kind:\s*'(video|audio)'/.test(c)), JSON.stringify(callSites))
}

// ---- 11. Ownership before retrieval: getRecordingAccess() must call
// _requireOwnedRecording BEFORE it ever calls getSignedReadUrl — textual
// order proxies call order here since the function is a single linear
// async body with no branching that could reorder these two awaits. ----
{
  const fnMatch = service.match(/async getRecordingAccess\([\s\S]*?\n  \}\n/)
  const fnBody = fnMatch ? fnMatch[0] : ''
  const ownIdx = fnBody.indexOf('_requireOwnedRecording(')
  const signIdx = fnBody.indexOf('getSignedReadUrl(')
  check('getRecordingAccess() exists', !!fnMatch, fnMatch ? undefined : 'method not found')
  check('getRecordingAccess() checks ownership (_requireOwnedRecording) BEFORE ever calling getSignedReadUrl', ownIdx !== -1 && signIdx !== -1 && ownIdx < signIdx)
  check('getRecordingAccess() never returns the raw object_key or bucket to its caller', !/return \{[^}]*object_key/.test(fnBody) && !/return \{[^}]*bucket/.test(fnBody))
}

// ---- 12. Ownership before deletion (belt-and-braces re-check specific to
// this phase's deleteRecording, which now also deletes durable R2
// objects): _requireOwnedRecording must appear before either deleteObject
// call. ----
{
  const fnMatch = service.match(/async deleteRecording\([\s\S]*?\n  \}\n/)
  const fnBody = fnMatch ? fnMatch[0] : ''
  const ownIdx = fnBody.indexOf('_requireOwnedRecording(')
  const delIdx = fnBody.indexOf('deleteObject(')
  check('deleteRecording() checks ownership (_requireOwnedRecording) BEFORE ever calling deleteObject', ownIdx !== -1 && delIdx !== -1 && ownIdx < delIdx)
}

// ---- 13. No predictable object identifiers: both storage providers must
// derive their object key's unique component from crypto.randomUUID(),
// never a sequential counter or a value built solely from Date.now(). ----
{
  const genKeyMemory = storage.match(/generateObjectKey\(\{[^}]*\}\)\s*\{[^}]*\}/)
  const genKeyR2 = r2.match(/generateObjectKey\(\{[^}]*\}\)\s*\{[^}]*\}/)
  check('memory-storage-provider.generateObjectKey() uses crypto.randomUUID(), not a predictable sequence', !!genKeyMemory && /crypto\.randomUUID\(\)/.test(genKeyMemory[0]))
  check('r2-provider.generateObjectKey() uses crypto.randomUUID(), not a predictable sequence', !!genKeyR2 && /crypto\.randomUUID\(\)/.test(genKeyR2[0]))
}

// ---- 14. No permanent signed URLs: r2-provider.js must define a hard TTL
// ceiling and actually clamp every request to it — a caller passing a huge
// expiresInSeconds must never be able to mint an effectively-permanent URL. ----
{
  check('r2-provider.js exports a hard MAX_SIGNED_URL_TTL_SECONDS ceiling', /export const MAX_SIGNED_URL_TTL_SECONDS\s*=\s*\d+/.test(r2))
  const fnMatch = r2.match(/async getSignedReadUrl\([\s\S]*?\n    \},/)
  const fnBody = fnMatch ? fnMatch[0] : ''
  // A short bounded window (rather than `[^)]*`) so a nested call like
  // `Number(expiresInSeconds)` inside the Math.min(...) argument list
  // (which contains its own closing paren) doesn't break the match.
  check('r2-provider.getSignedReadUrl() actually clamps the requested TTL to MAX_SIGNED_URL_TTL_SECONDS', /Math\.min\([\s\S]{0,80}?MAX_SIGNED_URL_TTL_SECONDS\)/.test(fnBody), fnBody || 'method not found')
}

console.log(`\n=== RESULT: ${total - findings.length}/${total} checks passed ===`)
if (findings.length) {
  console.error(`\n[FAIL] ${findings.length} recording-exposure finding(s):`)
  for (const f of findings) console.error(`  - ${f.name}${f.detail ? ': ' + f.detail : ''}`)
  process.exit(1)
}
console.log('[PASS] No recording-exposure pattern found.')
process.exit(0)
