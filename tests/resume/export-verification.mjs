#!/usr/bin/env node
// Resume Intelligence / Job-Specific Optimization phase — STEP K due-diligence
// check for the report's "download verification" item.
//
// STEP D's audit (see app/api/[[...path]]/route.js's comment above
// `/resume/export/pdf`) found the PDF-export route missing entirely and
// added it, mirroring the pre-existing `/resume/export/docx` route exactly
// (including version_id support) — but no test anywhere in this repo,
// before or after that fix, ever calls either export renderer directly to
// prove a real file comes out. This closes that gap for the DOCX path.
//
// The PDF path (services/pdf/pdf.service.jsx) is deliberately NOT exercised
// here: it is a .jsx file using real JSX for @react-pdf/renderer, and this
// repo's test infrastructure (scripts/lib/at-alias-loader.mjs) only
// resolves `@/` and extensionless-relative import paths — it has no JSX
// syntax transform, and none exists anywhere else in this repo's test
// suite either (confirmed by grep: zero existing tests import any .jsx
// file). Adding a JSX-transform toolchain just for this one check is out of
// scope for a verification pass. The PDF route's ownership-scoping was
// already verified by direct code reading (see the final report), and its
// live reachability/auth-gating is verified over real HTTP against
// production separately — this file covers what plain Node can prove
// directly: that DOCX export produces a real, valid, non-trivial document
// from a real resume string, both for a master resume and for a freshly
// finalized job-specific variant (the new code path STEP F added).
//
// Runs against a fake in-Mongo-shape harness (same pattern as
// tests/applications/application-tracking.mjs) for the variant-creation
// half; renderResumeDocx() itself is a pure function with zero I/O.
//
// Run with: node --import ./scripts/lib/register-at-alias.mjs tests/resume/export-verification.mjs

let failures = 0
function assert(cond, label, detail) {
  if (!cond) { failures++; console.error(`FAIL: ${label}${detail ? `\n  ${detail}` : ''}`) }
  else console.log(`ok — ${label}`)
}

// ============== Fake Mongo harness (mirrors tests/applications/application-tracking.mjs) ==============
class FakeCollection {
  constructor(name) { this.name = name; this.docs = [] }
  async createIndex() { return 'idx' }
  _matches(doc, query) {
    return Object.entries(query).every(([k, v]) => {
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        if ('$gte' in v) return doc[k] >= v.$gte
        if ('$lte' in v) return doc[k] <= v.$lte
        if ('$in' in v) return v.$in.includes(doc[k])
      }
      return doc[k] === v
    })
  }
  async insertOne(doc) { this.docs.push(doc); return { insertedId: doc.id } }
  async findOne(query) { return this.docs.find(d => this._matches(d, query)) || null }
  async countDocuments(query = {}) { return this.docs.filter(d => this._matches(d, query)).length }
  find(query = {}) {
    let results = this.docs.filter(d => this._matches(d, query))
    const api = {
      sort(spec) { const [[k, dir]] = Object.entries(spec || {}); results = [...results].sort((a, b) => (a[k] > b[k] ? 1 : a[k] < b[k] ? -1 : 0) * (dir < 0 ? -1 : 1)); return api },
      limit(n) { if (n != null) results = results.slice(0, n); return api },
      project() { return api },
      async toArray() { return results.map(d => ({ ...d })) },
    }
    return api
  }
  async updateOne(query, update) {
    const doc = this.docs.find(d => this._matches(d, query))
    if (!doc) return { matchedCount: 0, modifiedCount: 0 }
    Object.assign(doc, update.$set || {})
    return { matchedCount: 1, modifiedCount: 1 }
  }
  async deleteOne(query) { const i = this.docs.findIndex(d => this._matches(d, query)); if (i === -1) return { deletedCount: 0 }; this.docs.splice(i, 1); return { deletedCount: 1 } }
  async deleteMany(query) { const before = this.docs.length; this.docs = this.docs.filter(d => !this._matches(d, query)); return { deletedCount: before - this.docs.length } }
}
class FakeDb {
  constructor() { this.cols = new Map() }
  collection(name) {
    if (!this.cols.has(name)) this.cols.set(name, new FakeCollection(name))
    return this.cols.get(name)
  }
}

process.env.MONGO_URL = 'mongodb://fake-for-export-verification-test/'
global.__jobhunter_mongo__ = { client: null, db: new FakeDb(), indexed: true }

const { repos } = await import('../../repositories/index.js')
const { versionsService } = await import('../../services/resume/versions.service.js')
const { variantService } = await import('../../services/resume/variant.service.js')
const { renderResumeDocx } = await import('../../services/exports/docx.service.js')

const DOCX_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]) // 'PK\x03\x04' — a real zip/OOXML container, not a stub

function looksLikeRealDocx(buf) {
  return Buffer.isBuffer(buf) && buf.length > 1000 && buf.subarray(0, 4).equals(DOCX_MAGIC)
}

async function run() {
  const userId = 'user_export_' + Date.now()

  // ============== 1: master resume exports to a real DOCX ==============
  const master = await repos.resume.create({
    userId, file_name: 'export-test.pdf', job_title: 'Senior Backend Engineer',
    resume_text: 'JANE DOE\nSenior Backend Engineer\n\nEXPERIENCE\n- Built distributed systems at scale\n- Led a team of 6 engineers\n\nSKILLS\nNode.js, Python, AWS',
  })
  const masterBuf = await renderResumeDocx({ resumeText: master.resume_text, headerLine: master.job_title })
  assert(looksLikeRealDocx(masterBuf), 'item 1: exporting the MASTER resume produces a real, valid OOXML/zip DOCX buffer (correct magic bytes, non-trivial size)', `len=${masterBuf?.length}`)

  // ============== 2: a freshly finalized job-specific VARIANT exports too ==============
  // This is the new code path STEP F added — proving the export route
  // (which takes only resume_text or a version_id, never assumes "master")
  // works identically for a real, independent job-specific resume.
  const version = await versionsService.record({
    userId, resumeId: master.id, kind: 'rewrite', source: 'ai', status: 'accepted',
    resume_text: 'JANE DOE\nSenior Backend Engineer\n\nEXPERIENCE\n- Built distributed systems processing 2M events/day\n- Led a team of 6 engineers shipping Kubernetes infra\n\nSKILLS\nNode.js, Python, AWS, Kubernetes',
  })
  const { variant } = await variantService.finalizeVersionAsResume({ userId, resumeId: master.id, versionId: version.id, jobTitle: 'Senior Backend Engineer' })
  const variantBuf = await renderResumeDocx({ resumeText: variant.resume_text, headerLine: variant.job_title })
  assert(looksLikeRealDocx(variantBuf), 'item 2: exporting a freshly finalized JOB-SPECIFIC VARIANT (STEP F output) produces an equally real, valid DOCX buffer', `len=${variantBuf?.length}`)

  // ============== 3: the variant's exported text is the accepted rewrite, not the original master ==============
  // Extract the DOCX's word/document.xml and confirm the improved text
  // ("2M events/day", "Kubernetes infra") made it into the actual document,
  // not the original master's text — proving this isn't just "any buffer
  // came back" but the RIGHT content came back.
  const JSZip = (await import('jszip')).default
  const zip = await JSZip.loadAsync(variantBuf)
  const xml = await zip.file('word/document.xml').async('string')
  assert(xml.includes('2M events') && xml.includes('Kubernetes infra'), 'item 3: the exported variant DOCX genuinely contains the accepted rewrite text, not the stale master text', xml.includes('2M events') ? 'Kubernetes infra missing' : '2M events missing')
  assert(!xml.includes('Built distributed systems at scale'), 'item 4: the exported variant DOCX does NOT contain the original master-only phrasing — proves it rendered the variant, not accidentally the master', 'unexpectedly found master-only text')

  // ============== 5: master resume itself is untouched by any of this ==============
  const masterAfter = await repos.resume.findById(master.id, userId)
  assert(masterAfter.resume_text.includes('Built distributed systems at scale') && !masterAfter.resume_text.includes('2M events'), 'item 5: generating + exporting a job-specific variant never mutated the master resume\'s own stored text', masterAfter.resume_text)

  if (failures > 0) {
    console.error(`\n${failures} assertion(s) failed.`)
    process.exit(1)
  }
  console.log('\nAll export-verification (STEP K due diligence) assertions passed.')
}

run().catch(e => { console.error('Test run crashed:', e); process.exit(1) })
