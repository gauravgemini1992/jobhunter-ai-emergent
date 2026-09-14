#!/usr/bin/env node
// Fake-fetch test for scripts/avatar/create-simli-character.mjs — the
// Trinity face-creation admin tool. Verifies request shaping (method, path,
// headers, query params, multipart field names) and response
// parsing/correlation against a fake fetch, exactly this repo's established
// testing convention (see e.g. scripts/smoke-test-avatar-provider.mjs) —
// zero network calls, zero SIMLI_API_KEY dependency. Does NOT test main()'s
// timed poll loop or the real Simli API itself — see that file's own header
// comment for why.
import assert from 'node:assert/strict'
import {
  parseArgs, preprocess, submitTrinity, fetchGenerationStatus, diffGenerations,
} from './create-simli-character.mjs'

let passed = 0
function ok(desc, cond) {
  if (!cond) throw new Error(`FAILED: ${desc}`)
  passed++
  console.log(`ok — ${desc}`)
}

function fakeResponse({ ok: isOk = true, status = 200, headers = {}, jsonBody, arrayBufferBody, textBody }) {
  return {
    ok: isOk,
    status,
    headers: { get: (name) => headers[name.toLowerCase()] ?? headers[name] ?? null },
    json: async () => jsonBody,
    arrayBuffer: async () => arrayBufferBody ?? new ArrayBuffer(0),
    text: async () => textBody ?? '',
  }
}

// ---- 1. parseArgs ----
{
  const a = parseArgs(['/tmp/x.png'])
  ok('parseArgs defaults name to interviewer-character-01', a.name === 'interviewer-character-01')
  ok('parseArgs defaults retry to false', a.retry === false)
  ok('parseArgs picks up the positional image path', a.imagePath === '/tmp/x.png')
}
{
  const a = parseArgs(['/tmp/y.png', '--name', 'custom-name', '--retry', '--base-url', 'https://example.test'])
  ok('parseArgs reads --name', a.name === 'custom-name')
  ok('parseArgs reads --retry', a.retry === true)
  ok('parseArgs reads --base-url', a.baseUrl === 'https://example.test')
}

// ---- 2. preprocess() request shaping + response parsing ----
{
  let capturedUrl, capturedInit
  const fetchImpl = async (url, init) => {
    capturedUrl = url; capturedInit = init
    return fakeResponse({
      headers: { 'target-ratio': '1.25', warnings: '["low resolution"]' },
      arrayBufferBody: new TextEncoder().encode('fake-png-bytes').buffer,
    })
  }
  const image = { bytes: Buffer.from('src-bytes'), contentType: 'image/png', filename: 'a.png' }
  const result = await preprocess({ baseUrl: 'https://api.simli.ai', apiKey: 'k1', image, retry: true, fetchImpl })
  ok('preprocess() POSTs to /faces/trinity/preprocess', capturedUrl.toString() === 'https://api.simli.ai/faces/trinity/preprocess?retry=true')
  ok('preprocess() uses POST', capturedInit.method === 'POST')
  ok('preprocess() sends the x-simli-api-key header', capturedInit.headers['x-simli-api-key'] === 'k1')
  ok('preprocess() sends a FormData body', capturedInit.body instanceof FormData)
  ok('preprocess() returns the TARGET-RATIO header', result.targetRatio === '1.25')
  ok('preprocess() parses the warnings header as JSON', Array.isArray(result.warnings) && result.warnings[0] === 'low resolution')
  ok('preprocess() returns the preprocessed image bytes as a Buffer', Buffer.isBuffer(result.preprocessedBytes) && result.preprocessedBytes.toString() === 'fake-png-bytes')
}
{
  let capturedUrl
  const fetchImpl = async (url) => { capturedUrl = url; return fakeResponse({ headers: {}, arrayBufferBody: new ArrayBuffer(0) }) }
  const image = { bytes: Buffer.from('x'), contentType: 'image/png', filename: 'a.png' }
  await preprocess({ baseUrl: 'https://api.simli.ai', apiKey: 'k1', image, retry: false, fetchImpl })
  ok('preprocess() omits the retry query param when not requested', capturedUrl.toString() === 'https://api.simli.ai/faces/trinity/preprocess')
}
{
  const fetchImpl = async () => fakeResponse({ ok: false, status: 400, textBody: 'bad image' })
  const image = { bytes: Buffer.from('x'), contentType: 'image/png', filename: 'a.png' }
  await assert.rejects(
    () => preprocess({ baseUrl: 'https://api.simli.ai', apiKey: 'k1', image, retry: false, fetchImpl }),
    /preprocess failed with status 400/,
  )
  ok('preprocess() surfaces a non-2xx response as a clear, coded-by-message error', true)
}

// ---- 3. submitTrinity() request shaping ----
{
  let capturedUrl, capturedInit
  const fetchImpl = async (url, init) => { capturedUrl = url; capturedInit = init; return fakeResponse({ jsonBody: {} }) }
  await submitTrinity({ baseUrl: 'https://api.simli.ai', apiKey: 'k2', preprocessedBytes: Buffer.from('p'), targetRatio: '1.25', faceName: 'char-01', fetchImpl })
  ok('submitTrinity() POSTs to /faces/trinity', capturedUrl.pathname === '/faces/trinity')
  ok('submitTrinity() defaults gsVersion to GSA_1.0', capturedUrl.searchParams.get('gsVersion') === 'GSA_1.0')
  ok('submitTrinity() sets face_name from the caller', capturedUrl.searchParams.get('face_name') === 'char-01')
  ok('submitTrinity() forwards target-ratio as a header', capturedInit.headers['target-ratio'] === '1.25')
  ok('submitTrinity() sends a FormData body', capturedInit.body instanceof FormData)
}
{
  let capturedInit
  const fetchImpl = async (url, init) => { capturedInit = init; return fakeResponse({ jsonBody: {} }) }
  await submitTrinity({ baseUrl: 'https://api.simli.ai', apiKey: 'k2', preprocessedBytes: Buffer.from('p'), targetRatio: undefined, faceName: 'char-01', fetchImpl })
  ok('submitTrinity() omits the target-ratio header when none was returned by preprocess', !('target-ratio' in capturedInit.headers))
}
{
  const fetchImpl = async () => fakeResponse({ ok: false, status: 500, textBody: 'boom' })
  await assert.rejects(
    () => submitTrinity({ baseUrl: 'https://api.simli.ai', apiKey: 'k2', preprocessedBytes: Buffer.from('p'), targetRatio: '1', faceName: 'x', fetchImpl }),
    /Trinity generation request failed with status 500/,
  )
  ok('submitTrinity() surfaces a non-2xx response as a clear error', true)
}

// ---- 4. fetchGenerationStatus() ----
{
  let capturedUrl, capturedInit
  const fetchImpl = async (url, init) => { capturedUrl = url; capturedInit = init; return fakeResponse({ jsonBody: { generations: [{ face_id: 'f1', status: 'completed' }] } }) }
  const gens = await fetchGenerationStatus({ baseUrl: 'https://api.simli.ai', apiKey: 'k3', fetchImpl })
  ok('fetchGenerationStatus() GETs /faces/trinity/generation_status', capturedUrl.pathname === '/faces/trinity/generation_status')
  ok('fetchGenerationStatus() sends the x-simli-api-key header', capturedInit.headers['x-simli-api-key'] === 'k3')
  ok('fetchGenerationStatus() returns the generations array', gens.length === 1 && gens[0].face_id === 'f1')
}
{
  const fetchImpl = async () => fakeResponse({ jsonBody: {} })
  const gens = await fetchGenerationStatus({ baseUrl: 'https://api.simli.ai', apiKey: 'k3', fetchImpl })
  ok('fetchGenerationStatus() defaults to an empty array when generations is missing, never throws', Array.isArray(gens) && gens.length === 0)
}

// ---- 5. diffGenerations() — the baseline-vs-current correlation logic ----
{
  const baselineIds = new Set(['old-1', 'old-2'])
  const current = [
    { face_id: 'old-1', status: 'completed' },
    { face_id: 'new-1', status: 'processing' },
  ]
  const { fresh, completed, failed } = diffGenerations(current, baselineIds)
  ok('diffGenerations() excludes ids already present in the baseline', fresh.length === 1 && fresh[0].face_id === 'new-1')
  ok('diffGenerations() reports no completed generation yet', completed === null)
  ok('diffGenerations() reports no failed generation', failed === null)
}
{
  const baselineIds = new Set(['old-1'])
  const current = [{ face_id: 'old-1', status: 'completed' }, { face_id: 'new-2', status: 'completed' }]
  const { completed } = diffGenerations(current, baselineIds)
  ok('diffGenerations() identifies a NEW completed generation, ignoring a pre-existing completed one with the same status', completed?.face_id === 'new-2')
}
{
  const baselineIds = new Set()
  const current = [{ face_id: 'new-3', status: 'failed' }]
  const { failed, completed } = diffGenerations(current, baselineIds)
  ok('diffGenerations() identifies a NEW failed generation', failed?.face_id === 'new-3')
  ok('diffGenerations() does not also report it as completed', completed === null)
}

console.log(`\nAll ${passed} create-simli-character assertions passed.`)
