#!/usr/bin/env node
// Nine stand-in recordings for the interviewer screens, made INSIDE the throwaway copy of the app only (scripts/e2e/stubbed-auth-harness.sh,
// E2E_FAKE_CLIPS=1). The real recordings are made with the admin clip maker (docs/interviewer-clips.md) and do not exist yet when this runs
// in a fresh checkout; the screens' recording controls (a play button, Stop, the one-at-a-time rule, a recording that cannot be played) only
// exist when the list of recordings has entries, so the browser tests need entries to test them with.
//
//   node scripts/e2e/stubs/make-fake-clips.mjs <the throwaway copy's folder>
//
// It writes nine one-second MP4 files (with ffmpeg when it is installed, otherwise the first bytes of an MP4, which is enough for a test that
// only checks which address the page asks for), copies each interviewer's photograph as the first frame, and replaces packages/seo/
// interviewer-clips.js IN THE COPY with a list that names them. The browser tests stand in for the video player (Playwright's Chromium cannot
// decode H.264), so what is tested is the page's wiring, not the picture inside a recording.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

const work = process.argv[2]
if (!work || !fs.existsSync(path.join(work, 'packages/seo'))) { console.error('usage: make-fake-clips.mjs <the throwaway copy of the app>'); process.exit(2) }
if (!work.includes('ncj-e2e-stub')) { console.error('refusing to write stand-in recordings outside a throwaway copy made by the harness'); process.exit(2) }

const dir = path.join(work, 'public/interviewers/clips')
fs.mkdirSync(dir, { recursive: true })

const make = (file) => {
  try {
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x303060:s=128x128:d=1', '-f', 'lavfi', '-i', 'anullsrc=r=16000:cl=mono', '-t', '1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', '-movflags', '+faststart', file], { stdio: 'ignore' })
    return
  } catch { /* no ffmpeg: write the start of an MP4 instead */ }
  fs.writeFileSync(file, Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(16)]))
}

const entries = {}
for (let id = 1; id <= 9; id += 1) {
  const mp4 = path.join(dir, `interviewer-0${id}.mp4`)
  make(mp4)
  fs.copyFileSync(path.join(work, `public/interviewers/interviewer-0${id}-512.jpg`), path.join(dir, `interviewer-0${id}.jpg`))
  const bytes = fs.readFileSync(mp4)
  entries[id] = {
    file: `interviewer-0${id}.mp4`, poster: `interviewer-0${id}.jpg`, seconds: 1, bytes: bytes.length,
    hash: crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 10), line: 'stand-in', voice: 'stand-in', faceId: 'stand-in', madeAt: '2026-01-01',
  }
}
fs.writeFileSync(path.join(work, 'packages/seo/interviewer-clips.js'), `// Written by scripts/e2e/stubs/make-fake-clips.mjs: stand-in recordings, in the throwaway copy only.\nexport const INTERVIEWER_CLIPS = Object.freeze(${JSON.stringify(entries, null, 2)})\n`)
console.log(`==> nine stand-in recordings written in ${dir}`)
