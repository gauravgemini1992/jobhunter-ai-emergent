#!/usr/bin/env node
// Turns the nine recordings made with the admin clip maker (/admin/interviewer-clips, docs/interviewer-clips.md) into the files the public
// pages use: public/interviewers/clips/interviewer-0N.mp4 and interviewer-0N.jpg (its first frame), and the list of them in
// packages/seo/interviewer-clips.js. Run it once all nine are made and have been watched.
//
//   node scripts/interviewers/ingest-clips.mjs status.json            download, shrink, write the files and the list
//   node scripts/interviewers/ingest-clips.mjs status.json --dry-run  do everything except write into the repository; print what would change
//   node scripts/interviewers/ingest-clips.mjs status.json --from DIR use DIR/interviewer-0N.mp4 instead of downloading (tests, or videos saved by hand)
//   node scripts/interviewers/ingest-clips.mjs status.json --repo DIR write into another copy of the repository (tests)
//
// `status.json` is the answer of GET /api/admin/interviewer-clips, saved as it is. The script only accepts it when ALL nine recordings are ready and
// up to date (made from today's line, voice and face), each at an address on Simli's own host: a set with one missing, failed or out of date is
// refused without writing anything. It never reads a key and never calls anything but a plain GET on those addresses.
//
// What it writes, per interviewer:
//   - the video, shrunk to 512 by 512 pixels, H.264 (main profile) and AAC with the index at the front, so that it starts playing before it has
//     all arrived and plays on Safari and iPhones (about 500 KB for eight seconds). What comes out is looked at again before anything is written:
//     it must be 512 by 512, H.264, have sound (a talking clip without sound is a bug, not a clip), run 3 to 20 seconds and weigh under 2 MB
//   - its first frame as a JPEG, shown before the video is played so nothing jumps when it starts
//   - an entry { file, poster, seconds, bytes, hash, line, voice, faceId, madeAt } in the list. tests/policy/policy-content.test.mjs checks every field
//     against the files, the roster and the live call, and the address of each clip carries its hash, so a clip that is made again is never shown
//     from an old copy.
// Nothing is written until all nine have been downloaded, shrunk and checked. Needs ffmpeg and ffprobe on the machine.
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import { EXAMPLE_LINES } from '../../services/interview/interviewer-example-lines.js'
import { INTERVIEWER_CHARACTERS } from '../../services/interview/interviewer-persona.js'
import { AVATAR_VOICES } from '../../services/interview/avatar/speech-style.js'
import { SIMLI_PRESET_FACES } from '../../services/interview/avatar/character-assets.js'
import { isSimliVideoUrl } from '../../services/interview/avatar/clip-maker.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
export const SIDE = 512
export const MAX_BYTES = 2_000_000
export const MIN_SECONDS = 3
export const MAX_SECONDS = 20
const MAX_DOWNLOAD_BYTES = 60_000_000
const DOWNLOAD_TIMEOUT_MS = 90_000
const MANIFEST_END = 'export const INTERVIEWER_CLIPS = '

/** Why this status cannot be used, or null when all nine recordings are ready, current and on Simli's own host. */
export function refusalFor(status) {
  const clips = Array.isArray(status?.clips) ? status.clips : null
  if (!clips) return 'The file is not the answer of the clip maker list (it has no "clips").'
  for (const character of INTERVIEWER_CHARACTERS) {
    const clip = clips.find((c) => c?.id === character.id)
    const who = character.displayName
    if (!clip) return `${who} is missing from the list.`
    if (clip.status !== 'ready') return `${who}'s recording is not ready (it is "${clip.status}").`
    if (clip.up_to_date !== true) return `${who}'s recording is out of date: make it again.`
    if (!isSimliVideoUrl(clip.mp4_url)) return `${who}'s recording is not at an address on Simli's own service.`
    if (clip.line !== EXAMPLE_LINES[character.id]) return `${who}'s recording does not say the line on the pages.`
    if (clip.voice !== AVATAR_VOICES[character.id]) return `${who}'s recording was made in the voice "${clip.voice}", not the one the live interview gives this interviewer ("${AVATAR_VOICES[character.id]}"). Take the voice override off the server and make it again.`
    if (clip.face_name !== SIMLI_PRESET_FACES[character.id]?.name) return `${who}'s recording is of the face "${clip.face_name}", not the one the live interview uses (${SIMLI_PRESET_FACES[character.id]?.name}).`
    if (!(typeof clip.seconds === 'number' && clip.seconds >= MIN_SECONDS && clip.seconds <= MAX_SECONDS)) return `${who}'s recording runs ${clip.seconds} seconds; it must run between ${MIN_SECONDS} and ${MAX_SECONDS}.`
    if (!/^\d{4}-\d{2}-\d{2}/.test(String(clip.made_at || ''))) return `${who}'s recording has no day it was made in the list.`
  }
  return null
}

const run = (cmd, args, options = {}) => execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024, ...options })

// A video that is not square (Simli draws squares, but if it ever did not) is cropped to its middle, never squashed: a squashed face is not the interviewer.
function shrink(input, output, preset) {
  run('ffmpeg', [
    '-v', 'error', '-y', '-i', input,
    '-vf', `scale=${SIDE}:${SIDE}:force_original_aspect_ratio=increase:flags=lanczos,crop=${SIDE}:${SIDE},setsar=1,format=yuv420p`,
    '-c:v', 'libx264', '-profile:v', 'main', '-preset', preset, '-crf', '27', '-maxrate', '900k', '-bufsize', '1800k',
    '-c:a', 'aac', '-b:a', '64k', '-ac', '1',
    '-movflags', '+faststart', output,
  ])
}

/** What the video file really holds: { video, audio, seconds }. */
export function probe(mp4) {
  const out = JSON.parse(run('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name,profile,width,height:format=duration', '-of', 'json', mp4]).toString())
  const streams = Array.isArray(out.streams) ? out.streams : []
  return {
    video: streams.find((s) => s.codec_type === 'video') || null,
    audio: streams.find((s) => s.codec_type === 'audio') || null,
    seconds: Math.round(parseFloat(out.format?.duration) * 10) / 10,
  }
}

async function firstFrame(mp4) {
  const png = run('ffmpeg', ['-v', 'error', '-i', mp4, '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'png', '-'])
  return sharp(png).resize(SIDE, SIDE).jpeg({ quality: 78, progressive: true, mozjpeg: true }).toBuffer()
}

async function fetchRaw({ clip, who, fetchImpl }) {
  // A plain GET and nothing else: no key, no header, no body.
  const res = await fetchImpl(clip.mp4_url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) })
  if (!res.ok) throw new Error(`${who}: Simli answered ${res.status} for the video.`)
  const bytes = Buffer.from(await res.arrayBuffer())
  if (bytes.length > MAX_DOWNLOAD_BYTES) throw new Error(`${who}: the downloaded video is ${bytes.length} bytes, far more than a few seconds of video should be.`)
  return bytes
}

/**
 * @param {object} options
 * @param {object} options.status the answer of GET /api/admin/interviewer-clips
 * @param {string | null} [options.from] a folder holding interviewer-0N.mp4 instead of downloading
 * @param {string} options.repo the repository to write into
 * @param {boolean} [options.dryRun]
 * @param {(line: string) => void} [options.log]
 * @param {typeof fetch} [options.fetchImpl]
 * @param {number} [options.maxBytes] the heaviest a shrunk video may be
 * @param {string} [options.preset] how hard the encoder works for a smaller file (tests use a quick one)
 * @returns {Promise<Record<number, object>>} the entries of the list
 */
export async function ingest({ status, from = null, repo, dryRun = false, log = console.log, fetchImpl = fetch, maxBytes = MAX_BYTES, preset = 'slow' } = {}) {
  const refusal = refusalFor(status)
  if (refusal) throw new Error(refusal)
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'ncj-clips-'))
  const clipsDir = path.join(repo, 'public/interviewers/clips')
  const entries = {}
  const files = new Map()
  try {
    for (const character of INTERVIEWER_CHARACTERS) {
      const id = character.id
      const who = character.displayName
      const clip = status.clips.find((c) => c.id === id)
      const name = `interviewer-0${id}`
      const raw = path.join(work, `raw-${id}.mp4`)
      if (from) {
        const source = path.join(from, `${name}.mp4`)
        if (!fs.existsSync(source)) throw new Error(`${who}: ${name}.mp4 is not in ${from}.`)
        fs.copyFileSync(source, raw)
      } else {
        fs.writeFileSync(raw, await fetchRaw({ clip, who, fetchImpl }))
      }
      if (fs.readFileSync(raw).subarray(4, 8).toString('latin1') !== 'ftyp') throw new Error(`${who}: what was downloaded is not an MP4.`)

      const mp4 = path.join(work, `${name}.mp4`)
      shrink(raw, mp4, preset)
      const info = probe(mp4)
      if (!info.video || info.video.codec_name !== 'h264') throw new Error(`${who}: the shrunk video is not H.264.`)
      if (info.video.width !== SIDE || info.video.height !== SIDE) throw new Error(`${who}: the shrunk video is ${info.video.width} by ${info.video.height}, not ${SIDE} by ${SIDE}.`)
      if (!info.audio) throw new Error(`${who}: the video has no sound, so it is not a talking clip.`)
      if (!(info.seconds >= MIN_SECONDS && info.seconds <= MAX_SECONDS)) throw new Error(`${who}: the video runs ${info.seconds} seconds; it must run between ${MIN_SECONDS} and ${MAX_SECONDS}.`)
      const bytes = fs.readFileSync(mp4)
      if (bytes.length > maxBytes) throw new Error(`${who}: the video is ${bytes.length} bytes after shrinking; the limit is ${maxBytes}.`)
      const poster = await firstFrame(mp4)

      entries[id] = {
        file: `${name}.mp4`,
        poster: `${name}.jpg`,
        seconds: info.seconds,
        bytes: bytes.length,
        hash: crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 10),
        line: EXAMPLE_LINES[id],
        voice: AVATAR_VOICES[id],
        faceId: SIMLI_PRESET_FACES[id].id,
        madeAt: String(clip.made_at).slice(0, 10),
      }
      files.set(entries[id].file, bytes)
      files.set(entries[id].poster, poster)
      log(`${who.padEnd(10)} ${String(bytes.length).padStart(7)} bytes  ${entries[id].seconds}s  poster ${poster.length} bytes`)
    }
    if (dryRun) { log('Dry run: nothing was written into the repository.'); return entries }

    // Everything above worked for all nine: only now is anything written.
    fs.mkdirSync(clipsDir, { recursive: true })
    for (const leftover of fs.readdirSync(clipsDir)) if (leftover !== '.gitkeep' && !files.has(leftover)) fs.rmSync(path.join(clipsDir, leftover))
    for (const [file, bytes] of files) fs.writeFileSync(path.join(clipsDir, file), bytes)

    const manifestPath = path.join(repo, 'packages/seo/interviewer-clips.js')
    const text = fs.readFileSync(manifestPath, 'utf8')
    const at = text.indexOf(MANIFEST_END)
    if (at < 0) throw new Error('packages/seo/interviewer-clips.js has no INTERVIEWER_CLIPS line to replace.')
    fs.writeFileSync(manifestPath, `${text.slice(0, at)}${MANIFEST_END}Object.freeze(${JSON.stringify(entries, null, 2)})\n`)
    log(`Wrote ${files.size} files to ${path.relative(repo, clipsDir)} and the list to packages/seo/interviewer-clips.js.`)
    return entries
  } finally {
    fs.rmSync(work, { recursive: true, force: true })
  }
}

/** The command line: { statusPath, from, repo, dryRun }. Throws a plain-words error on anything it does not understand. */
export function parseArgs(argv) {
  const out = { statusPath: null, from: null, repo: null, dryRun: false }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--dry-run') out.dryRun = true
    else if (arg === '--from' || arg === '--repo') {
      const value = argv[i + 1]
      if (!value || value.startsWith('--')) throw new Error(`${arg} needs a folder after it.`)
      out[arg.slice(2)] = path.resolve(value)
      i += 1
    } else if (arg.startsWith('--')) throw new Error(`I do not know the option ${arg}.`)
    else if (!out.statusPath) out.statusPath = arg
    else throw new Error(`Unexpected extra argument: ${arg}.`)
  }
  if (!out.statusPath) throw new Error('usage: node scripts/interviewers/ingest-clips.mjs status.json [--dry-run] [--from DIR] [--repo DIR]')
  return out
}

async function main() {
  const { statusPath, from, repo, dryRun } = parseArgs(process.argv.slice(2))
  let status
  try { status = JSON.parse(fs.readFileSync(statusPath, 'utf8')) } catch (error) { throw new Error(`${statusPath} could not be read as the saved answer of the clip maker list (${error.code || error.message}).`) }
  await ingest({ status, from, repo: repo || path.resolve(HERE, '../..'), dryRun })
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => { console.error(error.message); process.exit(1) })
}
