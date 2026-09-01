// Two-user tenant isolation acceptance test. First run in Round 9 (32/32
// pass); committed as a permanent regression test in Round 11.
//
// Runs the REAL application repository code (repos.resume / repos.ats /
// repos.application / repos.interview, from repositories/index.js) against
// the actual database, using two fabricated, clearly-fake userId strings
// (never real Clerk accounts — no sign-up, no sign-in, no credentials
// entered anywhere). This exercises the exact same query code every
// authenticated API route calls, so it proves (or disproves) the
// server-side ownership scoping directly, not a reimplementation of it.
//
// All documents created here are deleted at the end of this script,
// regardless of pass/fail (see the finally block).
//
// HOW TO RUN — this needs a real MONGO_URL, which most CI/sandbox
// environments will not have network access to reach (Atlas IP allowlist).
// Run it from an environment that can reach the database:
//   MONGO_URL="<the real connection string>" DB_NAME="<the real db name>" \
//     node tests/security/tenant-isolation.mjs
// Exit code 0 = all checks passed, 1 = at least one failed, 2 = harness
// error (e.g. couldn't connect at all — check MONGO_URL/network first).
// Never hardcode a MONGO_URL in this file or commit one anywhere in this
// repo — always pass it as an env var at run time.

import { repos } from '../../repositories/index.js'

const USER_A = 'isolation_test_user_A__' + Date.now()
const USER_B = 'isolation_test_user_B__' + Date.now()

const results = []
function record(name, pass, detail) {
  results.push({ name, pass, detail })
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${name}${detail ? ' — ' + detail : ''}`)
}

async function main() {
  console.log(`Test users: A=${USER_A} B=${USER_B}`)

  // ---- Create fixture data for A and B across four resource types ----
  const resumeA = await repos.resume.create({ userId: USER_A, file_name: 'isolation-test-A.pdf', job_title: 'Test Role A' })
  const resumeB = await repos.resume.create({ userId: USER_B, file_name: 'isolation-test-B.pdf', job_title: 'Test Role B' })

  const atsA = await repos.ats.create({ userId: USER_A, resumeId: resumeA.id, overall_ats_score: 11 })
  const atsB = await repos.ats.create({ userId: USER_B, resumeId: resumeB.id, overall_ats_score: 22 })

  const appA = await repos.application.create({ userId: USER_A, company: 'IsolationTestCo A', role: 'Role A', status: 'wishlist' })
  const appB = await repos.application.create({ userId: USER_B, company: 'IsolationTestCo B', role: 'Role B', status: 'wishlist' })

  const interviewA = await repos.interview.create({ userId: USER_A, target_role: 'Role A', category: 'behavioral' })
  const interviewB = await repos.interview.create({ userId: USER_B, target_role: 'Role B', category: 'behavioral' })

  try {
    // ---- 1. Each user sees ONLY their own records (list scoping) ----
    for (const [label, repo] of [['resume', repos.resume], ['ats', repos.ats], ['application', repos.application], ['interview', repos.interview]]) {
      const listA = await repo.findByUser(USER_A, { limit: 50 })
      const listB = await repo.findByUser(USER_B, { limit: 50 })
      record(`${label}: A's list contains only A's docs`, listA.every(d => d.userId === USER_A) && listA.length >= 1)
      record(`${label}: B's list contains only B's docs`, listB.every(d => d.userId === USER_B) && listB.length >= 1)
      record(`${label}: A's list does not contain B's doc`, !listA.some(d => d.userId === USER_B))
      record(`${label}: B's list does not contain A's doc`, !listB.some(d => d.userId === USER_A))
    }

    // ---- 2. Cross-user GET by id must return nothing (not the other user's doc) ----
    const crossReadChecks = [
      ['resume', repos.resume, resumeB.id, USER_A, resumeA.id, USER_B],
      ['ats', repos.ats, atsB.id, USER_A, atsA.id, USER_B],
      ['application', repos.application, appB.id, USER_A, appA.id, USER_B],
      ['interview', repos.interview, interviewB.id, USER_A, interviewA.id, USER_B],
    ]
    for (const [label, repo, bId, asA, aId, asB] of crossReadChecks) {
      const aReadsB = await repo.findById(bId, asA)
      record(`${label}: A reading B's id gets nothing (not B's doc)`, aReadsB == null, aReadsB ? `LEAKED: ${JSON.stringify(aReadsB).slice(0,120)}` : 'correctly null')
      const bReadsA = await repo.findById(aId, asB)
      record(`${label}: B reading A's id gets nothing (not A's doc)`, bReadsA == null, bReadsA ? `LEAKED: ${JSON.stringify(bReadsA).slice(0,120)}` : 'correctly null')
    }

    // ---- 3. Cross-user UPDATE must not modify the other user's doc ----
    for (const [label, repo, bId] of [['resume', repos.resume, resumeB.id], ['ats', repos.ats, atsB.id], ['application', repos.application, appB.id], ['interview', repos.interview, interviewB.id]]) {
      await repo.update(bId, USER_A, { file_name: 'HACKED_BY_A', company: 'HACKED_BY_A', target_role: 'HACKED_BY_A' })
      const stillB = await repo.findById(bId, USER_B)
      const untouched = stillB && stillB.file_name !== 'HACKED_BY_A' && stillB.company !== 'HACKED_BY_A' && stillB.target_role !== 'HACKED_BY_A'
      record(`${label}: A's update attempt on B's doc did not modify it`, untouched)
    }

    // ---- 4. Cross-user DELETE must not delete the other user's doc ----
    for (const [label, repo, bId] of [['resume', repos.resume, resumeB.id], ['ats', repos.ats, atsB.id], ['application', repos.application, appB.id], ['interview', repos.interview, interviewB.id]]) {
      const delResult = await repo.delete(bId, USER_A)
      const stillExists = await repo.findById(bId, USER_B)
      record(`${label}: A's delete attempt on B's doc reports false / leaves it intact`, delResult === false && stillExists != null)
    }

  } finally {
    // ---- Cleanup: remove every fixture document this test created ----
    for (const [repo, id, uid] of [
      [repos.resume, resumeA.id, USER_A], [repos.resume, resumeB.id, USER_B],
      [repos.ats, atsA.id, USER_A], [repos.ats, atsB.id, USER_B],
      [repos.application, appA.id, USER_A], [repos.application, appB.id, USER_B],
      [repos.interview, interviewA.id, USER_A], [repos.interview, interviewB.id, USER_B],
    ]) {
      await repo.delete(id, uid).catch(() => {})
    }
    console.log('Cleanup done — all isolation-test fixture documents removed.')
  }

  const failed = results.filter(r => !r.pass)
  console.log(`\n=== RESULT: ${results.length - failed.length}/${results.length} checks passed ===`)
  if (failed.length) {
    console.log('FAILURES:')
    for (const f of failed) console.log(`  - ${f.name}: ${f.detail || ''}`)
    process.exitCode = 1
  } else {
    process.exitCode = 0
  }
}

main().catch(e => { console.error('TEST HARNESS ERROR:', e); process.exitCode = 2 }).finally(() => process.exit())
