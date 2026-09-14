#!/usr/bin/env node
// Part C — REAL-TIME AI INTERVIEWER AVATAR, requirement 8's Character 01
// setup step. A MANUAL, ONE-TIME, human/credentialed administrative tool —
// never wired into any yarn test:* script, never run automatically, and
// not something a live interview session ever calls (see
// services/interview/avatar/simli-provider.js's header comment: session
// creation is entirely separate from this offline pipeline).
//
// WHAT THIS DOES: submits ONE already-generated reference portrait to
// Simli's real "Trinity" face pipeline and prints the resulting faceId —
// the one value services/interview/avatar/character-assets.js needs
// (as SIMLI_CHARACTER_01_FACE_ID) to mark interviewer Character 01's avatar
// asset available. It does not generate the portrait itself (this repo has
// no image-generation capability) — see this file's own USAGE block below
// for where that portrait's required visual brief already lives.
//
// SOURCES FOR THE API SHAPES BELOW (fetched live from Simli's own published
// OpenAPI spec at https://api.simli.ai/openapi.yaml on 2026-09-14, not
// assumed from memory):
//   - Auth: `x-simli-api-key` header, same as simli-provider.js's realtime
//     calls.
//   - POST /faces/trinity/preprocess (multipart, field `image`; optional
//     query `retry=true` for a slower/higher-quality reframe) -> 200
//     `image/png` bytes, with a `TARGET-RATIO` response header this script
//     must pass back into the next call, and a `warnings` header (a JSON
//     array of advisory strings) this script surfaces to the operator.
//   - POST /faces/trinity (multipart, field `image` = the PREPROCESSED PNG
//     from the previous step; query `gsVersion` [default `GSA_1.0`],
//     `face_name` [default `untitled_avatar`]; header `target-ratio` = the
//     TARGET-RATIO value from preprocess) -> 200 with an EMPTY JSON body
//     `{}`. Simli's spec does NOT return the resulting faceId from this
//     call directly, and does not document face_name<->face_id as a
//     deterministic mapping either — so this script does not assume one.
//   - GET /faces/trinity/generation_status (optional query `face_id`) ->
//     `{ status, queue_position, face_id, generations: [{face_id, status,
//     queue_position}, ...] }` ("every generation still tracked for the
//     caller, oldest first").
//
// HOW THIS SCRIPT FINDS "YOUR" FACE_ID WITHOUT GUESSING AT AN UNDOCUMENTED
// NAME<->ID MAPPING: it snapshots the full generation_status list BEFORE
// submitting, submits, then polls generation_status afterward looking for
// a face_id that was NOT in the baseline snapshot. That is true regardless
// of whatever internal id-naming scheme Simli actually uses — it only
// relies on the one thing the spec actually documents (the tracked-
// generations list), never an assumption about how face_name and face_id
// relate.
//
// USAGE:
//   1. Generate a reference portrait matching INTERVIEWER_CHARACTERS[0]
//      ("Amara O.")'s existing `visual` brief in
//      services/interview/interviewer-persona.js — that brief already
//      satisfies this product's photorealism/framing/neutrality
//      requirements; this script does not restate or fork it. JPEG, PNG or
//      WEBP, under 5MB, at least 512x512 (Simli's own stated constraint).
//   2. SIMLI_API_KEY=... node scripts/avatar/create-simli-character.mjs \
//        /path/to/amara-portrait.png [--name interviewer-character-01] [--retry]
//   3. Set the printed faceId as SIMLI_CHARACTER_01_FACE_ID in your
//      environment (Render, and locally if you want to smoke-test).
import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'

const MAX_BYTES = 5 * 1024 * 1024
const CONTENT_TYPES = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' }
const POLL_INTERVAL_MS = 5000
const POLL_TIMEOUT_MS = 4 * 60 * 1000 // Trinity's own doc'd range is ~25s (fast) to ~160s (--retry); leaves real margin.

function parseArgs(argv) {
  const args = { name: 'interviewer-character-01', retry: false, baseUrl: process.env.SIMLI_BASE_URL || 'https://api.simli.ai' }
  const positional = []
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--name') { args.name = argv[++i]; continue }
    if (a === '--retry') { args.retry = true; continue }
    if (a === '--base-url') { args.baseUrl = argv[++i]; continue }
    positional.push(a)
  }
  args.imagePath = positional[0]
  return args
}

async function readImage(imagePath) {
  const resolved = path.resolve(imagePath)
  const st = await stat(resolved)
  if (!st.isFile()) throw new Error(`Not a file: ${resolved}`)
  if (st.size > MAX_BYTES) throw new Error(`Image is ${st.size} bytes — Simli requires under ${MAX_BYTES} bytes (5MB). Compress it first.`)
  const ext = path.extname(resolved).toLowerCase()
  const contentType = CONTENT_TYPES[ext]
  if (!contentType) throw new Error(`Unrecognized image extension "${ext}" — Simli accepts JPEG, PNG or WEBP.`)
  const bytes = await readFile(resolved)
  return { bytes, contentType, filename: path.basename(resolved) }
}

async function preprocess({ baseUrl, apiKey, image, retry, fetchImpl = fetch }) {
  const form = new FormData()
  form.append('image', new Blob([image.bytes], { type: image.contentType }), image.filename)
  const url = new URL('/faces/trinity/preprocess', baseUrl)
  if (retry) url.searchParams.set('retry', 'true')
  const res = await fetchImpl(url, { method: 'POST', headers: { 'x-simli-api-key': apiKey }, body: form })
  if (!res.ok) {
    const detail = await res.text().catch(() => '')
    throw new Error(`preprocess failed with status ${res.status}: ${detail || '(no body)'}`)
  }
  const targetRatio = res.headers.get('TARGET-RATIO')
  const warningsRaw = res.headers.get('warnings')
  let warnings = []
  if (warningsRaw) { try { warnings = JSON.parse(warningsRaw) } catch { warnings = [warningsRaw] } }
  const preprocessedBytes = Buffer.from(await res.arrayBuffer())
  return { preprocessedBytes, targetRatio, warnings }
}

async function submitTrinity({ baseUrl, apiKey, preprocessedBytes, targetRatio, faceName, gsVersion = 'GSA_1.0', fetchImpl = fetch }) {
  const form = new FormData()
  form.append('image', new Blob([preprocessedBytes], { type: 'image/png' }), 'preprocessed.png')
  const url = new URL('/faces/trinity', baseUrl)
  url.searchParams.set('gsVersion', gsVersion)
  url.searchParams.set('face_name', faceName)
  const headers = { 'x-simli-api-key': apiKey }
  if (targetRatio) headers['target-ratio'] = targetRatio
  const res = await fetchImpl(url, { method: 'POST', headers, body: form })
  if (!res.ok) {
    const detail = await res.text().catch(() => '')
    throw new Error(`Trinity generation request failed with status ${res.status}: ${detail || '(no body)'}`)
  }
  // Spec-documented response is an empty JSON object — nothing further to read.
}

async function fetchGenerationStatus({ baseUrl, apiKey, fetchImpl = fetch }) {
  const url = new URL('/faces/trinity/generation_status', baseUrl)
  const res = await fetchImpl(url, { headers: { 'x-simli-api-key': apiKey } })
  if (!res.ok) {
    const detail = await res.text().catch(() => '')
    throw new Error(`generation_status failed with status ${res.status}: ${detail || '(no body)'}`)
  }
  const data = await res.json()
  return Array.isArray(data?.generations) ? data.generations : []
}

// Pure, timer-free correlation logic factored out of the polling loop below
// so it's directly unit-testable: "which generations in `current` are new
// relative to `baselineIds`, and among those is one completed or failed?"
function diffGenerations(current, baselineIds) {
  const fresh = current.filter((g) => !baselineIds.has(g.face_id))
  return { fresh, completed: fresh.find((g) => g.status === 'completed') || null, failed: fresh.find((g) => g.status === 'failed') || null }
}

async function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)) }

async function main() {
  const apiKey = process.env.SIMLI_API_KEY
  if (!apiKey) {
    console.error('SIMLI_API_KEY is not set. This is a real, credentialed Simli account action — export it first:')
    console.error('  SIMLI_API_KEY=... node scripts/avatar/create-simli-character.mjs <image-path>')
    process.exitCode = 2
    return
  }
  const args = parseArgs(process.argv.slice(2))
  if (!args.imagePath) {
    console.error('Usage: node scripts/avatar/create-simli-character.mjs <image-path> [--name <face-name>] [--retry] [--base-url <url>]')
    process.exitCode = 2
    return
  }

  console.log(`Reading ${args.imagePath}...`)
  const image = await readImage(args.imagePath)
  console.log(`  ${image.filename} — ${image.contentType}, ${image.bytes.length} bytes.`)

  console.log('\n[1/4] Snapshotting existing Trinity generations (so a brand-new face_id can be identified unambiguously afterward)...')
  const baseline = await fetchGenerationStatus({ baseUrl: args.baseUrl, apiKey })
  const baselineIds = new Set(baseline.map((g) => g.face_id))
  console.log(`  ${baseline.length} generation(s) already on this account.`)

  console.log(`\n[2/4] Preprocessing (reframing to Trinity's spec${args.retry ? ', high-quality/--retry mode' : ''})...`)
  const { preprocessedBytes, targetRatio, warnings } = await preprocess({ baseUrl: args.baseUrl, apiKey, image, retry: args.retry })
  console.log(`  target-ratio: ${targetRatio ?? '(none returned)'}`)
  if (warnings.length) { console.log('  Simli warnings on your source image:'); for (const w of warnings) console.log(`    - ${w}`) }

  console.log(`\n[3/4] Submitting for Trinity face generation as "${args.name}"...`)
  await submitTrinity({ baseUrl: args.baseUrl, apiKey, preprocessedBytes, targetRatio, faceName: args.name })
  console.log('  Submitted. Polling for completion — this typically takes 25s (or up to ~160s with --retry)...')

  console.log('\n[4/4] Polling generation_status for a NEW face_id...')
  const deadline = Date.now() + POLL_TIMEOUT_MS
  let found = null
  while (Date.now() < deadline && !found) {
    await sleep(POLL_INTERVAL_MS)
    const current = await fetchGenerationStatus({ baseUrl: args.baseUrl, apiKey })
    const { fresh, completed, failed } = diffGenerations(current, baselineIds)
    if (completed) { found = completed; break }
    if (failed) {
      console.error(`\nTrinity generation FAILED: ${JSON.stringify(failed)}`)
      process.exitCode = 1
      return
    }
    console.log(fresh.length ? `  ...still in progress: ${JSON.stringify(fresh)}` : '  ...no new generation visible yet.')
  }

  if (!found) {
    console.error(`\nTimed out after ${POLL_TIMEOUT_MS / 1000}s waiting for a new completed generation.`)
    console.error('Nothing was necessarily wrong — Trinity generation time can vary. Check manually:')
    console.error(`  curl -H "x-simli-api-key: $SIMLI_API_KEY" "${args.baseUrl}/faces/trinity/generation_status"`)
    process.exitCode = 1
    return
  }

  console.log('\n=== DONE ===')
  console.log(`face_id: ${found.face_id}`)
  console.log('\nSet this in your environment as:')
  console.log(`  SIMLI_CHARACTER_01_FACE_ID=${found.face_id}`)
}

// Exported for scripts/avatar/smoke-test-create-simli-character.mjs — a
// fake-fetch test of the request-shaping/response-parsing/correlation logic
// above (the parts that can be verified without a real Simli account). The
// timed poll loop inside main() itself is intentionally not unit-tested —
// this is a human-supervised, one-time admin script, not a code path any
// automated production behavior depends on.
export { parseArgs, readImage, preprocess, submitTrinity, fetchGenerationStatus, diffGenerations }

const isMain = process.argv[1] && import.meta.url === `file://${process.argv[1]}`
if (isMain) {
  main().catch((e) => {
    console.error(`\nFAILED: ${e.message}`)
    process.exitCode = 1
  })
}
