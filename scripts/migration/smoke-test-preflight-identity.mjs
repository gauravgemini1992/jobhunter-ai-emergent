#!/usr/bin/env node
// Smoke test for scripts/migration/preflight-source-identity.mjs — the
// Phase 6C connection-free source-identity/destination-isolation checks.
// Every URI here is synthetic/fake; nothing in this file opens a network
// connection (checkSourceIdentityStatic() never does, by construction).

import {
  checkSourceIdentityStatic, assertNoDestinationOrAppVarsUsedAsSource,
  checkSourceIdentityLive, IDENTITY_FAILURE, EXPECTED_SOURCE_DB_NAME,
} from './preflight-source-identity.mjs'

const results = []
function record(name, pass, detail) {
  results.push({ name, pass })
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${name}${detail ? ' — ' + detail : ''}`)
}

// --- Fail-closed conditions, per the covering report's section 5 list -----

{
  const r = checkSourceIdentityStatic({ uri: '', dbName: EXPECTED_SOURCE_DB_NAME })
  record('Missing URI fails closed', !r.ok && r.reason === IDENTITY_FAILURE.MISSING_URI)
}
{
  const r = checkSourceIdentityStatic({ uri: undefined, dbName: EXPECTED_SOURCE_DB_NAME })
  record('Undefined URI fails closed', !r.ok && r.reason === IDENTITY_FAILURE.MISSING_URI)
}
{
  const r = checkSourceIdentityStatic({ uri: 'not a valid uri at all', dbName: EXPECTED_SOURCE_DB_NAME })
  record('Malformed URI fails closed', !r.ok && r.reason === IDENTITY_FAILURE.MALFORMED_URI)
}
{
  const r = checkSourceIdentityStatic({ uri: 'mongodb://localhost:27017', dbName: EXPECTED_SOURCE_DB_NAME })
  record('localhost URI fails closed', !r.ok && r.reason === IDENTITY_FAILURE.LOCALHOST_URI)
}
{
  const r = checkSourceIdentityStatic({ uri: 'mongodb://127.0.0.1:27017', dbName: EXPECTED_SOURCE_DB_NAME })
  record('127.0.0.1 URI fails closed', !r.ok && r.reason === IDENTITY_FAILURE.LOCALHOST_URI)
}
{
  const r = checkSourceIdentityStatic({ uri: 'mongodb+srv://user:pass@fake-cluster.example.invalid', dbName: '' })
  record('Missing dbName fails closed', !r.ok && r.reason === IDENTITY_FAILURE.MISSING_DB_NAME)
}
{
  const r = checkSourceIdentityStatic({ uri: 'mongodb+srv://user:pass@fake-cluster.example.invalid', dbName: 'jobhunter_ai_prod' })
  record('Destination db name (jobhunter_ai_prod) refused even as a claimed "source"', !r.ok && r.reason === IDENTITY_FAILURE.KNOWN_NON_SOURCE_DB_NAME)
}
{
  const r = checkSourceIdentityStatic({ uri: 'mongodb+srv://user:pass@fake-cluster.example.invalid', dbName: 'jobhunter_ai_preview' })
  record('Preview db name refused', !r.ok && r.reason === IDENTITY_FAILURE.KNOWN_NON_SOURCE_DB_NAME)
}
{
  const r = checkSourceIdentityStatic({ uri: 'mongodb+srv://user:pass@fake-cluster.example.invalid', dbName: 'jobhunter_ai_prod_validation' })
  record('Validation db name refused', !r.ok && r.reason === IDENTITY_FAILURE.KNOWN_NON_SOURCE_DB_NAME)
}
{
  const r = checkSourceIdentityStatic({ uri: 'mongodb+srv://user:pass@fake-emergent-cluster.example.invalid/some_other_db', dbName: EXPECTED_SOURCE_DB_NAME })
  record('Ambiguous db name (URI path vs. declared name disagree) fails closed', !r.ok && r.reason === IDENTITY_FAILURE.AMBIGUOUS_DB_NAME)
}
{
  const r = checkSourceIdentityStatic({ uri: 'mongodb+srv://user:pass@fake-emergent-cluster.example.invalid', dbName: 'monorepo-init-1-jobhunter_ai_typo' })
  record('Wrong/typo'+"'d db name fails closed", !r.ok && r.reason === IDENTITY_FAILURE.WRONG_DB_NAME)
}
{
  // The one shape that should pass: non-localhost host, matching db name,
  // no ambiguous path-db conflict. Still a completely fake, .invalid host —
  // this test never resolves or connects to it.
  const r = checkSourceIdentityStatic({ uri: 'mongodb+srv://user:pass@fake-emergent-cluster.example.invalid', dbName: EXPECTED_SOURCE_DB_NAME })
  record('Correct, unambiguous identity passes', r.ok === true)
}
{
  // Same db name supplied both ways (URI path + explicit dbName) should
  // also pass, not be treated as ambiguous, since they agree.
  const r = checkSourceIdentityStatic({ uri: `mongodb+srv://user:pass@fake-emergent-cluster.example.invalid/${EXPECTED_SOURCE_DB_NAME}`, dbName: EXPECTED_SOURCE_DB_NAME })
  record('Agreeing URI-path db name and declared db name both pass (not flagged ambiguous)', r.ok === true)
}

// --- Destination-isolation assertion (section 6) ---------------------------

{
  const r = assertNoDestinationOrAppVarsUsedAsSource({ SOURCE_MONGO_URL: 'mongodb+srv://fake', SOURCE_DB_NAME: EXPECTED_SOURCE_DB_NAME })
  record('A config using only SOURCE_MONGO_URL/SOURCE_DB_NAME passes destination-isolation check', r.ok === true)
}
{
  const r = assertNoDestinationOrAppVarsUsedAsSource({ DEST_MONGO_URL: 'mongodb+srv://fake', SOURCE_DB_NAME: EXPECTED_SOURCE_DB_NAME })
  record('A config accidentally including DEST_MONGO_URL is caught', !r.ok && r.usedForbiddenKeys.includes('DEST_MONGO_URL'))
}
{
  const r = assertNoDestinationOrAppVarsUsedAsSource({ MONGO_URL: 'mongodb+srv://fake', DB_NAME: 'x' })
  record('A config falling back to the app\'s own runtime MONGO_URL/DB_NAME is caught', !r.ok && r.usedForbiddenKeys.includes('MONGO_URL') && r.usedForbiddenKeys.includes('DB_NAME'))
}
{
  const r = assertNoDestinationOrAppVarsUsedAsSource({ RENDER_EXTERNAL_URL: 'https://fake.onrender.com' })
  record('A config including a Render platform variable is caught', !r.ok && r.usedForbiddenKeys.includes('RENDER_EXTERNAL_URL'))
}

// --- Live-check stub must refuse to run (Layer 2 is not implemented here) --

{
  let threw = false
  try { checkSourceIdentityLive() } catch (e) { threw = /NOT IMPLEMENTED/.test(e.message) }
  record('checkSourceIdentityLive() refuses to run in this preparation phase (no live connection possible)', threw)
}

const failed = results.filter(r => !r.pass)
console.log(`\n${results.length - failed.length}/${results.length} checks passed.`)
if (failed.length) {
  console.log('\nFAILURES:')
  for (const f of failed) console.log(`  - ${f.name}`)
  process.exit(1)
}
console.log('\n✅ All pre-flight identity/isolation checks behave as designed — connection-free throughout.')
