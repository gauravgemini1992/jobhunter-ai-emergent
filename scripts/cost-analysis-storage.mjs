#!/usr/bin/env node
// Phase E.2 — Step 15: object-storage cost analysis calculator.
//
// Not a test — a plain calculator, run once to produce Section 9 of the
// Phase E.2 final report's numbers programmatically (never hand-computed
// in the chat/report text, per the "verify math programmatically"
// discipline) using Phase E.1's own REAL measured recording bitrates
// (scripts/measure-real-audio-extraction.mjs's real-browser measurement:
// ~4.584 MB/min video, ~0.920 MB/min audio) and the R2/S3/B2 pricing
// researched from current official vendor documentation during this
// phase's Step 2.
//
// ASSUMPTIONS (stated explicitly, not hidden in the arithmetic):
//   - A "typical" interview is INTERVIEW_MINUTES minutes long.
//   - Both the original video AND the derived audio artifact are
//     uploaded and retained (current implementation keeps both — the
//     audio artifact is additive, never a replacement).
//   - READS_PER_INTERVIEW read operations happen per interview per month
//     (e.g. one server-side read of the audio for transcription, one
//     human review of the video) — this is a modeling assumption, stated
//     so it can be revisited, not a measured fact.
//   - This models the cost of STORING AND SERVING ONE MONTH'S NEWLY
//     CREATED recordings for that same month — it does NOT model
//     multi-month cumulative growth, because Step 9 explicitly leaves
//     retention/deletion policy undecided; a real monthly bill would grow
//     month over month for as long as nothing is deleted.
//   - Transcription (OpenAI Whisper) cost is DELIBERATELY EXCLUDED per
//     Step 15's "keep transcription cost separate" instruction.
//   - Render's compute is NOT inside AWS/Cloudflare/Backblaze's own
//     network, so every read is modeled as real internet egress traffic
//     for every provider (no intra-cloud discount assumed).
//
// Run: node scripts/cost-analysis-storage.mjs
const INTERVIEW_MINUTES = 20
const VIDEO_MB_PER_MIN = 4.584 // Phase E.1 real-browser measurement
const AUDIO_MB_PER_MIN = 0.920 // Phase E.1 real-browser measurement
// Overridable via env for the sensitivity check the report references
// below (e.g. READS_PER_INTERVIEW=6 node scripts/cost-analysis-storage.mjs)
// — 2 is the conservative baseline (1 audio read for transcription + 1
// video read for human review); nothing in production reads this env var.
const READS_PER_INTERVIEW = Number(process.env.READS_PER_INTERVIEW) || 2
const VOLUMES = [100, 500, 1000, 5000]

const videoMB = VIDEO_MB_PER_MIN * INTERVIEW_MINUTES
const audioMB = AUDIO_MB_PER_MIN * INTERVIEW_MINUTES
const totalMBPerInterview = videoMB + audioMB
const GB = 1024 // MB per GB

function fmt(n) { return `$${n.toFixed(4)}` }

function modelForVolume(n) {
  const storageGB = (n * totalMBPerInterview) / GB
  const putRequests = n * 2 // one PUT per artifact (video + audio)
  const getRequests = n * READS_PER_INTERVIEW
  const egressGB = (n * READS_PER_INTERVIEW * (totalMBPerInterview / 2)) / GB // each read pulls back one artifact, avg artifact size = totalMBPerInterview/2

  // ---- Cloudflare R2 ----
  // storage $0.015/GB-mo, Class A (writes) $4.50/million, Class B (reads)
  // $0.36/million, egress FREE (R2's headline feature), free tier:
  // 10GB storage + 1,000,000 Class A + 10,000,000 Class B per month.
  const r2BillableStorageGB = Math.max(0, storageGB - 10)
  const r2BillableClassA = Math.max(0, putRequests - 1_000_000)
  const r2BillableClassB = Math.max(0, getRequests - 10_000_000)
  const r2 = {
    storage: r2BillableStorageGB * 0.015,
    requests: (r2BillableClassA / 1_000_000) * 4.50 + (r2BillableClassB / 1_000_000) * 0.36,
    egress: 0,
  }
  r2.total = r2.storage + r2.requests + r2.egress

  // ---- AWS S3 Standard (us-east-1) ----
  // storage $0.023/GB-mo, PUT/COPY/POST/LIST $0.005/1000 req,
  // GET/SELECT $0.0004/1000 req, egress $0.09/GB after 100GB/mo free
  // (that 100GB allowance is shared account-wide across ALL S3 usage,
  // not specific to this feature — modeled here as if fully available to
  // this feature alone, which OVERSTATES how much free egress this
  // feature would actually get in a real multi-workload AWS account).
  const s3BillableEgressGB = Math.max(0, egressGB - 100)
  const s3 = {
    storage: storageGB * 0.023,
    requests: (putRequests / 1000) * 0.005 + (getRequests / 1000) * 0.0004,
    egress: s3BillableEgressGB * 0.09,
  }
  s3.total = s3.storage + s3.requests + s3.egress

  // ---- Backblaze B2 ----
  // storage ~$0.00695/GB-mo, first 10GB free. Class A/B/C API calls
  // (upload, download, list, delete) are FREE — only Class D (heavier
  // transaction types this workload never uses) is metered, modeled as
  // $0 here. Egress free up to ~3x average stored data per month, then
  // $0.01/GB overage (or fully free via a Bandwidth Alliance CDN partner
  // — not assumed here, using the base 3x-stored-data heuristic instead).
  const b2BillableStorageGB = Math.max(0, storageGB - 10)
  const b2FreeEgressAllowanceGB = storageGB * 3
  const b2BillableEgressGB = Math.max(0, egressGB - b2FreeEgressAllowanceGB)
  const b2 = {
    storage: b2BillableStorageGB * 0.00695,
    requests: 0,
    egress: b2BillableEgressGB * 0.01,
  }
  b2.total = b2.storage + b2.requests + b2.egress

  return { n, storageGB, putRequests, getRequests, egressGB, r2, s3, b2 }
}

console.log(`Assumptions: ${INTERVIEW_MINUTES}-minute interview, video ${videoMB.toFixed(1)}MB + audio ${audioMB.toFixed(1)}MB = ${totalMBPerInterview.toFixed(1)}MB/interview, ${READS_PER_INTERVIEW} reads/interview/month, transcription cost EXCLUDED (tracked separately).\n`)

const rows = VOLUMES.map(modelForVolume)
console.log('interviews/mo | storage(GB) | PUTs | GETs | egress(GB) |    R2 total |    S3 total |    B2 total')
for (const r of rows) {
  console.log(
    `${String(r.n).padStart(13)} | ${r.storageGB.toFixed(2).padStart(11)} | ${String(r.putRequests).padStart(4)} | ${String(r.getRequests).padStart(4)} | ${r.egressGB.toFixed(2).padStart(10)} | ${fmt(r.r2.total).padStart(11)} | ${fmt(r.s3.total).padStart(11)} | ${fmt(r.b2.total).padStart(11)}`,
  )
}

console.log('\nPer-provider breakdown (storage / requests / egress):')
for (const r of rows) {
  console.log(`\n  ${r.n}/mo:`)
  console.log(`    R2: storage=${fmt(r.r2.storage)} requests=${fmt(r.r2.requests)} egress=${fmt(r.r2.egress)} total=${fmt(r.r2.total)}`)
  console.log(`    S3: storage=${fmt(r.s3.storage)} requests=${fmt(r.s3.requests)} egress=${fmt(r.s3.egress)} total=${fmt(r.s3.total)}`)
  console.log(`    B2: storage=${fmt(r.b2.storage)} requests=${fmt(r.b2.requests)} egress=${fmt(r.b2.egress)} total=${fmt(r.b2.total)}`)
}

console.log('\nSensitivity note: at READS_PER_INTERVIEW=2 this single-month snapshot favors B2 on raw price because its "free egress up to 3x stored data" allowance still covers this read volume. R2\'s advantage is that its egress is unconditionally free regardless of read volume or accumulated storage — re-run with a higher READS_PER_INTERVIEW (e.g. 6, modeling recruiter+hiring-manager+candidate each reviewing a recording twice) to see B2\'s egress allowance get consumed while R2 and its zero-egress model stay flat.')
