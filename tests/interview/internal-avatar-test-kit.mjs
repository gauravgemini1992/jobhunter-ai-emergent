// Tiny assertion kit shared by the internal-avatar tests (plain node, no framework),
// in the same spirit as the inline helpers in scripts/smoke-test-*.mjs.
export function createSuite(name) {
  let passed = 0
  let failed = 0
  const fail = (label, detail) => { failed++; console.error(`FAIL: ${label}${detail !== undefined ? `\n  ${detail}` : ''}`) }
  const pass = label => { passed++; if (process.env.VERBOSE) console.log(`ok - ${label}`) }
  const suite = {
    name,
    ok(cond, label, detail) { cond ? pass(label) : fail(label, detail) },
    eq(actual, expected, label) {
      const a = JSON.stringify(actual); const e = JSON.stringify(expected)
      a === e ? pass(label) : fail(label, `expected ${e}\n  actual   ${a}`)
    },
    near(actual, expected, tol, label) {
      Number.isFinite(actual) && Math.abs(actual - expected) <= tol ? pass(label) : fail(label, `expected ${expected} +/- ${tol}, got ${actual}`)
    },
    inRange(actual, lo, hi, label) {
      Number.isFinite(actual) && actual >= lo && actual <= hi ? pass(label) : fail(label, `expected ${lo}..${hi}, got ${actual}`)
    },
    throws(fn, label) { try { fn(); fail(label, 'expected a throw') } catch { pass(label) } },
    async rejects(fn, label, code) {
      try { await fn(); fail(label, 'expected a rejection') }
      catch (e) { (code === undefined || e?.code === code) ? pass(label) : fail(label, `expected code ${code}, got ${e?.code}: ${e?.message}`) }
    },
    section(title) { console.log(`\n-- ${title} --`) },
    finish() {
      console.log(`\n${name}: ${passed} passed, ${failed} failed`)
      if (failed) process.exitCode = 1
      return { passed, failed }
    },
  }
  return suite
}
export const isFiniteNumber = n => typeof n === 'number' && Number.isFinite(n)
