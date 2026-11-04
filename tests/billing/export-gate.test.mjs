// Every download of a resume, cover letter or ATS report is a "PDF export": a plan without it (the Free plan) is refused with the plan's
// own sentence, and each download on a plan that has it counts against its monthly limit. The routes live in one big file, so this is a
// source check, like tests/security/*: for each export route, the gate must come before the work and the count after it.
//   node --import ./scripts/lib/register-at-alias.mjs tests/billing/export-gate.test.mjs
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { suite } from './_helpers.mjs'
import { SEED_PLANS } from '@/services/entitlements/plan.catalog'

const t = suite('export-gate')
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const src = fs.readFileSync(path.join(root, 'app', 'api', '[[...path]]', 'route.js'), 'utf8')

// The text of one route's handler: from the line that matches its start to the next route/handler start.
function handlerOf(startRe) {
  const m = startRe.exec(src)
  if (!m) throw new Error(`route not found: ${startRe}`)
  const rest = src.slice(m.index + m[0].length)
  const next = rest.search(/\n {4}if \(route === |\n {4}const [A-Za-z0-9]+ = route\.match\(|\n {6}if \(sub === /)
  return m[0] + (next === -1 ? rest : rest.slice(0, next))
}

const ROUTES = [
  ['resume as Word', /if \(route === '\/resume\/export\/docx' && method === 'POST'\) \{/],
  ['resume as PDF', /if \(route === '\/resume\/export\/pdf' && method === 'POST'\) \{/],
  ['cover letter as Word', /if \(route === '\/resume\/cover-letter\/export\/docx' && method === 'POST'\) \{/],
  ['ATS report as PDF', /if \(sub === 'pdf' && method === 'GET'\) \{/],
]

for (const [name, re] of ROUTES) {
  await t.test(`${name}: refused when the plan has no PDF export, counted when it has`, () => {
    const body = handlerOf(re)
    const gate = body.search(/featureGate\(userId, 'pdf_export'\)/)
    const count = body.search(/consume\(userId, 'pdf_export'/)
    const work = body.search(/render[A-Za-z]*(Pdf|Docx)\(/)
    t.ok(gate >= 0, 'no featureGate(userId, "pdf_export") in this route')
    // The decision itself, with its message, and (since Release 18) the same sentence under `error`, which is what every page reads: denialBody(gate).
    t.ok(/if \(!gate\.ok\) return cors\(NextResponse\.json\((?:gate|denialBody\(gate\)), \{ status: gate\.status \|\| 402 \}\)\)/.test(body), 'the refusal is not returned as the gate decision (with its message)')
    t.ok(count >= 0, 'a download is not counted (no consume(userId, "pdf_export"))')
    t.ok(work >= 0 && gate < work, 'the gate must run before the document is made')
    t.ok(count > work, 'the count must come after the document was made, so a failed render costs nothing')
  })
}

await t.test('the Free plan has no PDF export, so all four routes refuse it; the paid plans have it', () => {
  const free = SEED_PLANS.find((p) => p.code === 'free')
  t.ok(!free.entitlements.pdf_export.enabled, 'Free should not include PDF export')
  for (const p of SEED_PLANS.filter((x) => x.price_paise > 0)) t.ok(p.entitlements.pdf_export.enabled, `${p.name} should include PDF export`)
})

await t.done({ dropDb: false })
