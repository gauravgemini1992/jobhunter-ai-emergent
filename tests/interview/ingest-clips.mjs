// The tool that turns the nine finished recordings into the files of the site (scripts/interviewers/ingest-clips.mjs), run on small made-up videos
// in a copy of the repository. It needs ffmpeg and ffprobe, as the tool does. Nothing here calls Simli or any other service: the downloads are a fake.
//
// What has to hold, because the files it writes go straight onto the home page and into every visitor's phone:
//   - it accepts a set only when ALL nine recordings are ready, up to date, at an address on Simli's own host, and say the words on the pages;
//     one that is missing, failed, out of date, in another voice or face, or somewhere else is refused before anything is downloaded
//   - what comes out is a 512 by 512 H.264 video with sound, with the index at the front, under 2 MB, 3 to 20 seconds, plus its first frame as a JPEG
//   - a video that is not square is cropped to the middle, never squashed (a squashed face is not the interviewer)
//   - nothing is written until all nine have been downloaded, shrunk and checked: a failure on the fifth leaves the repository exactly as it was
//   - the list it writes passes the rules the policy test applies (fingerprint, size, line, voice, face, day), and the pages accept it
//   - it only ever asks Simli for the video with a plain GET, without a key, and the key is nowhere in the tool
//
// Plain node:  node --no-warnings --import ./scripts/lib/register-at-alias.mjs tests/interview/ingest-clips.mjs
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import sharp from 'sharp'
import { createSuite } from './internal-avatar-test-kit.mjs'
import { EXAMPLE_LINES } from '../../services/interview/interviewer-example-lines.js'
import { INTERVIEWER_CHARACTERS } from '../../services/interview/interviewer-persona.js'
import { AVATAR_VOICES } from '../../services/interview/avatar/speech-style.js'
import { SIMLI_PRESET_FACES } from '../../services/interview/avatar/character-assets.js'
import { SIDE, ingest, parseArgs, probe, refusalFor } from '../../scripts/interviewers/ingest-clips.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const SCRIPT = path.join(ROOT, 'scripts/interviewers/ingest-clips.mjs')
const t = createSuite('ingest-clips')
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ncj-ingest-test-'))
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex')
const ids = INTERVIEWER_CHARACTERS.map((c) => c.id)
const who = (id) => INTERVIEWER_CHARACTERS.find((c) => c.id === id).displayName

// --- made-up inputs ---------------------------------------------------------------------------------------------------------------------------

/** A short video with sound (or without), `size` pixels square unless `filter` draws something else. Different `hue` and `hz` make different files. */
function makeSource(file, { seconds = 3, hue = 0, hz = 220, sound = true, size = 768, source = null } = {}) {
  const args = ['-v', 'error', '-y', '-f', 'lavfi', '-i', source || `testsrc2=size=${size}x${size}:rate=25:duration=${seconds}`]
  if (sound) args.push('-f', 'lavfi', '-i', `sine=frequency=${hz}:duration=${seconds}`)
  args.push('-vf', `hue=h=${hue},format=yuv420p`, '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '32')
  if (sound) args.push('-c:a', 'aac', '-b:a', '96k', '-shortest')
  args.push(file)
  execFileSync('ffmpeg', args, { stdio: 'pipe' })
}

const sources = path.join(base, 'sources')
fs.mkdirSync(sources)
for (const id of ids) makeSource(path.join(sources, `interviewer-0${id}.mp4`), { hue: id * 35, hz: 180 + id * 20 })

/** A copy of what the tool writes into: just the list file (the clips folder is made by the tool). */
function makeRepo(name) {
  const repo = path.join(base, name)
  fs.mkdirSync(path.join(repo, 'packages/seo'), { recursive: true })
  fs.copyFileSync(path.join(ROOT, 'packages/seo/interviewer-clips.js'), path.join(repo, 'packages/seo/interviewer-clips.js'))
  return repo
}

/** Every file under a folder with its fingerprint: two snapshots are equal only when nothing changed. */
function snapshot(dir) {
  const out = {}
  const walk = (rel) => {
    for (const entry of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      const next = rel ? `${rel}/${entry.name}` : entry.name
      if (entry.isDirectory()) { out[`${next}/`] = 'dir'; walk(next) } else out[next] = sha(fs.readFileSync(path.join(dir, next)))
    }
  }
  walk('')
  return JSON.stringify(out)
}

const goodClip = (character) => ({
  id: character.id,
  name: character.displayName,
  first_name: character.displayName.split(/\s+/)[0],
  face_name: SIMLI_PRESET_FACES[character.id].name,
  photo: `/interviewers/${character.slug}-512.jpg`,
  line: EXAMPLE_LINES[character.id],
  voice: AVATAR_VOICES[character.id],
  status: 'ready',
  up_to_date: true,
  mp4_url: `https://api.simli.ai/static/mp4/dest${character.id}/clip-${character.id}.mp4`,
  seconds: 6.5,
  made_at: '2026-11-04T09:30:00.000Z',
  started_at: '2026-11-04T09:29:00.000Z',
  error: null,
})
const goodStatus = () => ({ ok: true, simli_configured: true, busy: false, starts_today: 9, max_starts_per_day: 27, clips: INTERVIEWER_CHARACTERS.map(goodClip) })
/** The good status with one interviewer's clip changed. */
const changed = (id, patch) => { const s = goodStatus(); s.clips = s.clips.map((c) => (c.id === id ? { ...c, ...patch } : c)); return s }
const without = (id) => { const s = goodStatus(); s.clips = s.clips.filter((c) => c.id !== id); return s }

/** The top-level boxes of an MP4, in order. */
function boxes(buf) {
  const types = []
  let i = 0
  while (i + 8 <= buf.length) {
    let size = buf.readUInt32BE(i)
    types.push(buf.subarray(i + 4, i + 8).toString('latin1'))
    if (size === 1) size = Number(buf.readBigUInt64BE(i + 8))
    if (size === 0) break
    i += size
  }
  return types
}

/** A pattern that matches a roster name literally ("Susan W." has a full stop), followed by `rest`. */
const named = (id, rest = '') => new RegExp(`${who(id).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}${rest}`)

const failsWith = async (fn, pattern, label) => {
  try { await fn(); t.ok(false, label, 'expected a failure') } catch (error) { t.ok(pattern.test(error.message), label, error.message) }
}

// --- which sets are accepted ------------------------------------------------------------------------------------------------------------------
t.section('which sets of recordings are accepted')
t.eq(refusalFor(goodStatus()), null, 'all nine ready, current, on Simli and saying the page lines: accepted')
for (const [label, status] of [['nothing', null], ['an empty object', {}], ['clips that are not a list', { clips: 'x' }]]) {
  t.ok(/no "clips"/.test(refusalFor(status) || ''), `${label} is not the clip maker list`)
}
for (const id of ids) {
  const refusal = refusalFor(without(id))
  t.ok(typeof refusal === 'string' && refusal.includes(who(id)) && /missing/.test(refusal), `without ${who(id)}'s recording the set is refused, by name`, refusal)
}
for (const state of ['making', 'failed', 'none']) {
  const refusal = refusalFor(changed(4, { status: state }))
  t.ok(typeof refusal === 'string' && refusal.includes(who(4)) && refusal.includes(`"${state}"`), `a recording that is "${state}" is refused`, refusal)
}
for (const upToDate of [false, null, undefined, 'yes']) {
  t.ok(/out of date/.test(refusalFor(changed(2, { up_to_date: upToDate })) || ''), `up_to_date ${JSON.stringify(upToDate)} is not "up to date"`)
}
for (const url of [
  'http://api.simli.ai/static/mp4/a/b.mp4', 'https://example.com/static/mp4/a/b.mp4', 'https://api.simli.ai.example.com/b.mp4',
  'https://user:secret@api.simli.ai/static/mp4/a/b.mp4', 'ftp://api.simli.ai/b.mp4', null, '', 42,
]) {
  t.ok(/not at an address on Simli's own service/.test(refusalFor(changed(7, { mp4_url: url })) || ''), `the address ${JSON.stringify(url)} is refused`)
}
t.ok(/does not say the line on the pages/.test(refusalFor(changed(3, { line: `${EXAMPLE_LINES[3]} ` })) || ''), 'a recording of another line (even by a space) is refused')
t.ok(/voice "alloy"/.test(refusalFor(changed(1, { voice: 'alloy' })) || ''), 'a recording in another voice than the live interview gives is refused, and says which')
t.ok(/face "Lina"/.test(refusalFor(changed(5, { face_name: 'Lina' })) || ''), 'a recording of another face than the live interview uses is refused, and says which')
for (const seconds of [0, 2.9, 20.1, 40, null, undefined, '7']) {
  t.ok(/must run between 3 and 20/.test(refusalFor(changed(6, { seconds })) || ''), `a recording of ${JSON.stringify(seconds)} seconds is refused`)
}
for (const madeAt of [undefined, null, '', 'yesterday', '04/11/2026']) {
  t.ok(/no day it was made/.test(refusalFor(changed(8, { made_at: madeAt })) || ''), `a made_at of ${JSON.stringify(madeAt)} is refused`)
}

// --- a full run -------------------------------------------------------------------------------------------------------------------------------
t.section('a full run on nine made-up videos')
const realManifestBefore = fs.readFileSync(path.join(ROOT, 'packages/seo/interviewer-clips.js'), 'utf8')
const realClipsBefore = fs.existsSync(path.join(ROOT, 'public/interviewers/clips')) ? fs.readdirSync(path.join(ROOT, 'public/interviewers/clips')).join() : null
const repoA = makeRepo('repo-a')
const originalManifest = fs.readFileSync(path.join(repoA, 'packages/seo/interviewer-clips.js'), 'utf8')
const lines = []
const started = Date.now()
const entries = await ingest({ status: goodStatus(), from: sources, repo: repoA, log: (line) => lines.push(line) })
console.log(`   (the full run took ${((Date.now() - started) / 1000).toFixed(1)} s)`)
t.eq(Object.keys(entries), ids.map(String), 'the list has an entry for each of the nine interviewers')
const clipsA = path.join(repoA, 'public/interviewers/clips')
t.eq(fs.readdirSync(clipsA).sort(), ids.flatMap((id) => [`interviewer-0${id}.jpg`, `interviewer-0${id}.mp4`]).sort(), 'the clips folder holds eighteen files: a video and a first frame for each, nothing else')
t.ok(lines.length === 10 && lines.slice(0, 9).every((line, i) => line.startsWith(who(ids[i])) && /bytes/.test(line)) && /^Wrote 18 files/.test(lines[9]), 'it says what it did for each of the nine, in order, and then how many files it wrote')

const posterHashes = new Set()
const videoHashes = new Set()
for (const id of ids) {
  const entry = entries[id]
  const tag = `${who(id)}`
  const mp4 = fs.readFileSync(path.join(clipsA, entry.file))
  const poster = fs.readFileSync(path.join(clipsA, entry.poster))
  const info = probe(path.join(clipsA, entry.file))
  t.ok(entry.file === `interviewer-0${id}.mp4` && entry.poster === `interviewer-0${id}.jpg`, `${tag}: the files are named after the interviewer's number`)
  t.ok(mp4.subarray(4, 8).toString('latin1') === 'ftyp', `${tag}: the video is an MP4`)
  t.ok(info.video?.codec_name === 'h264' && info.video?.profile === 'Main', `${tag}: it is H.264, main profile (plays on every phone)`, `${info.video?.codec_name} ${info.video?.profile}`)
  t.ok(info.video?.width === SIDE && info.video?.height === SIDE, `${tag}: it is ${SIDE} by ${SIDE} pixels`, `${info.video?.width}x${info.video?.height}`)
  t.ok(info.audio?.codec_name === 'aac', `${tag}: it has sound, in AAC`)
  const order = boxes(mp4)
  t.ok(order.includes('moov') && order.includes('mdat') && order.indexOf('moov') < order.indexOf('mdat'), `${tag}: the index is at the front, so it starts before it has all arrived (and Safari plays it)`, order.join(' '))
  t.ok(mp4.length === entry.bytes && mp4.length < 2_000_000, `${tag}: the size in the list is the real size, under 2 MB (${mp4.length} bytes)`)
  t.eq(entry.hash, sha(mp4).slice(0, 10), `${tag}: the fingerprint is the first ten characters of the video's SHA-256`)
  t.near(entry.seconds, 3, 0.6, `${tag}: it runs as long as the source (${entry.seconds} s)`)
  t.eq([entry.line, entry.voice, entry.faceId, entry.madeAt], [EXAMPLE_LINES[id], AVATAR_VOICES[id], SIMLI_PRESET_FACES[id].id, '2026-11-04'], `${tag}: the list names the line, voice and face of the live interview, and the day it was made`)
  const meta = await sharp(poster).metadata()
  t.ok(meta.format === 'jpeg' && meta.width === SIDE && meta.height === SIDE, `${tag}: the first frame is a ${SIDE} by ${SIDE} JPEG`, `${meta.format} ${meta.width}x${meta.height}`)
  const stats = await sharp(poster).stats()
  t.ok(stats.channels.some((channel) => channel.stdev > 8), `${tag}: the first frame is a picture, not a blank`)
  posterHashes.add(sha(poster))
  videoHashes.add(sha(mp4))
}
t.ok(posterHashes.size === 9 && videoHashes.size === 9, 'nine different videos and nine different first frames')

const manifestText = fs.readFileSync(path.join(repoA, 'packages/seo/interviewer-clips.js'), 'utf8')
t.ok(manifestText.startsWith(originalManifest.slice(0, originalManifest.indexOf('export const INTERVIEWER_CLIPS = '))), 'the explanation at the top of the list file is kept as it was')
t.ok(manifestText.endsWith('\n') && (manifestText.match(/export const INTERVIEWER_CLIPS = /g) || []).length === 1, 'the list is written once and the file ends with a new line')
const manifest = await import(`${pathToFileURL(path.join(repoA, 'packages/seo/interviewer-clips.js')).href}?run=${Date.now()}`)
t.eq(JSON.parse(JSON.stringify(manifest.INTERVIEWER_CLIPS)), JSON.parse(JSON.stringify(entries)), 'the file written holds exactly the entries the tool returned')
t.ok(Object.isFrozen(manifest.INTERVIEWER_CLIPS), 'and the list cannot be changed while the site runs')

// the same rules tests/policy/policy-content.test.mjs applies, here on the written copy
for (const id of ids) {
  const entry = manifest.INTERVIEWER_CLIPS[id]
  const mp4 = fs.readFileSync(path.join(clipsA, entry.file))
  const rules = [
    /^[a-z0-9-]+\.mp4$/.test(entry.file) && /^[a-z0-9-]+\.jpg$/.test(entry.poster),
    mp4.length === entry.bytes && mp4.length <= 2_000_000,
    entry.hash === sha(mp4).slice(0, 10),
    entry.line === EXAMPLE_LINES[id] && entry.voice === AVATAR_VOICES[id],
    typeof entry.seconds === 'number' && entry.seconds >= 3 && entry.seconds <= 20,
    /^\d{4}-\d{2}-\d{2}$/.test(entry.madeAt),
  ]
  t.ok(rules.every(Boolean), `${who(id)}: the entry passes the policy test's rules`, JSON.stringify(rules))
}

// the pages accept the list and build the right addresses from it
try {
  const { videoInterviewers } = await import('@/packages/seo/video-interviewers')
  const people = videoInterviewers(manifest.INTERVIEWER_CLIPS)
  t.ok(people.length === 9 && people.every((p) => p.clip && p.clip.src === `/interviewers/clips/interviewer-0${p.id}.mp4?v=${manifest.INTERVIEWER_CLIPS[p.id].hash}` && p.clip.poster === `/interviewers/clips/interviewer-0${p.id}.jpg?v=${manifest.INTERVIEWER_CLIPS[p.id].hash}`), 'the pages build the address of each clip from its fingerprint')
  t.ok(people.every((p) => p.line === manifest.INTERVIEWER_CLIPS[p.id].line), 'and the words on the screen are the words in the clip')
} catch (error) {
  t.ok(false, 'the pages could be loaded to try the list on them (run with --import ./scripts/lib/register-at-alias.mjs)', error.message)
}
t.ok(fs.readFileSync(path.join(ROOT, 'packages/seo/interviewer-clips.js'), 'utf8') === realManifestBefore, 'the real list in this repository was not touched')
t.ok((fs.existsSync(path.join(ROOT, 'public/interviewers/clips')) ? fs.readdirSync(path.join(ROOT, 'public/interviewers/clips')).join() : null) === realClipsBefore, 'and neither was the real clips folder')

// --- running it again ---------------------------------------------------------------------------------------------------------------------------
t.section('running it again')
fs.writeFileSync(path.join(clipsA, '.gitkeep'), '')
fs.writeFileSync(path.join(clipsA, 'old-clip.mp4'), 'left over')
const second = await ingest({ status: changed(3, { made_at: '2026-11-09T08:00:00.000Z' }), from: sources, repo: repoA, log: () => {} })
t.ok(!fs.existsSync(path.join(clipsA, 'old-clip.mp4')), 'a file that is not one of the eighteen is removed, so no leftover is shipped')
t.ok(fs.existsSync(path.join(clipsA, '.gitkeep')), 'the .gitkeep file is left alone')
t.eq(fs.readdirSync(clipsA).filter((n) => n !== '.gitkeep').length, 18, 'still eighteen files')
t.eq([second[3].madeAt, second[2].madeAt], ['2026-11-09', '2026-11-04'], 'the day it was made follows the list')
t.eq(second[3].hash, entries[3].hash, 'the same video gives the same fingerprint, so an address that has not changed keeps its cached copy')

// --- a dry run and refusals write nothing ----------------------------------------------------------------------------------------------------
t.section('a dry run, a refusal and a failure on the fifth video write nothing')
{
  const repoB = makeRepo('repo-b')
  const before = snapshot(repoB)
  const dry = await ingest({ status: goodStatus(), from: sources, repo: repoB, dryRun: true, preset: 'veryfast', log: () => {} })
  t.ok(Object.keys(dry).length === 9 && snapshot(repoB) === before, 'a dry run works through all nine and changes nothing')
}
{
  const repoC = makeRepo('repo-c')
  const before = snapshot(repoC)
  let asked = 0
  await failsWith(() => ingest({ status: changed(9, { status: 'failed' }), repo: repoC, fetchImpl: async () => { asked += 1; throw new Error('should not be asked') }, log: () => {} }), named(9, "'s recording is not ready"), 'a set with one failed recording is refused')
  t.ok(asked === 0 && snapshot(repoC) === before, 'before anything was downloaded, and nothing was written')
}
{
  const bad = path.join(base, 'sources-not-mp4')
  fs.cpSync(sources, bad, { recursive: true })
  fs.writeFileSync(path.join(bad, 'interviewer-05.mp4'), '<html>Not found</html> this is not a video at all')
  const repoD = makeRepo('repo-d')
  const before = snapshot(repoD)
  await failsWith(() => ingest({ status: goodStatus(), from: bad, repo: repoD, preset: 'veryfast', log: () => {} }), named(5, '.*not an MP4'), 'something that is not an MP4 (a web page saved by mistake) stops the run, by name')
  t.ok(snapshot(repoD) === before, 'and the four before it were not written either: the repository is exactly as it was')
}
{
  const silent = path.join(base, 'sources-silent')
  fs.cpSync(sources, silent, { recursive: true })
  makeSource(path.join(silent, 'interviewer-03.mp4'), { sound: false })
  const repoE = makeRepo('repo-e')
  const before = snapshot(repoE)
  await failsWith(() => ingest({ status: goodStatus(), from: silent, repo: repoE, preset: 'veryfast', log: () => {} }), named(3, '.*no sound'), 'a video without sound is refused: a talking clip that does not talk is a bug')
  t.ok(snapshot(repoE) === before, 'and nothing was written')
}
{
  const short = path.join(base, 'sources-short')
  fs.cpSync(sources, short, { recursive: true })
  makeSource(path.join(short, 'interviewer-02.mp4'), { seconds: 1 })
  const repoF = makeRepo('repo-f')
  const before = snapshot(repoF)
  await failsWith(() => ingest({ status: goodStatus(), from: short, repo: repoF, preset: 'veryfast', log: () => {} }), named(2, '.*runs 1 seconds.*between 3 and 20'), 'a video that runs one second is refused')
  t.ok(snapshot(repoF) === before, 'and nothing was written')
}
{
  const repoG = makeRepo('repo-g')
  const before = snapshot(repoG)
  await failsWith(() => ingest({ status: goodStatus(), from: sources, repo: repoG, maxBytes: 1000, preset: 'veryfast', log: () => {} }), named(1, '.*limit is 1000'), 'a video heavier than the limit is refused, by name')
  t.ok(snapshot(repoG) === before, 'and nothing was written')
}
{
  const empty = path.join(base, 'sources-empty')
  fs.mkdirSync(empty)
  const repoH = makeRepo('repo-h')
  await failsWith(() => ingest({ status: goodStatus(), from: empty, repo: repoH, log: () => {} }), named(1, '.*interviewer-01\\.mp4 is not in'), 'a folder without the videos is refused with a plain sentence')
}

// --- a video that is not square is cropped, not squashed -------------------------------------------------------------------------------------
t.section('a video that is not square')
{
  const wide = path.join(base, 'sources-wide')
  fs.cpSync(sources, wide, { recursive: true })
  // 1024 by 512: black at both sides and a white square, 512 wide, in the middle. Cropped to the middle it is all white; squashed it would have black at the sides.
  makeSource(path.join(wide, 'interviewer-01.mp4'), { source: 'color=c=black:s=1024x512:r=25:d=3,drawbox=x=256:y=0:w=512:h=512:color=white:t=fill', hue: 0 })
  const repoI = makeRepo('repo-i')
  await ingest({ status: goodStatus(), from: wide, repo: repoI, preset: 'veryfast', log: () => {} })
  const clip = path.join(repoI, 'public/interviewers/clips')
  const info = probe(path.join(clip, 'interviewer-01.mp4'))
  t.ok(info.video.width === SIDE && info.video.height === SIDE, 'a 1024 by 512 video comes out 512 by 512')
  const { data, info: raw } = await sharp(path.join(clip, 'interviewer-01.jpg')).raw().toBuffer({ resolveWithObject: true })
  const pixel = (x, y) => [...data.subarray((y * raw.width + x) * raw.channels, (y * raw.width + x) * raw.channels + 3)]
  t.ok(pixel(8, 256).every((v) => v >= 235) && pixel(503, 256).every((v) => v >= 235), 'the middle of the picture fills the frame: the sides were cropped away, the face was not squashed', `${pixel(8, 256)} ${pixel(503, 256)}`)
}

// --- downloading ------------------------------------------------------------------------------------------------------------------------------
t.section('downloading from Simli')
{
  const repoJ = makeRepo('repo-j')
  const calls = []
  const fakeFetch = async (url, init) => {
    calls.push({ url, init })
    const id = Number(/clip-(\d)\.mp4$/.exec(url)?.[1])
    const bytes = fs.readFileSync(path.join(sources, `interviewer-0${id}.mp4`))
    return { ok: true, status: 200, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) }
  }
  const status = goodStatus()
  const got = await ingest({ status, repo: repoJ, fetchImpl: fakeFetch, preset: 'veryfast', log: () => {} })
  t.eq(calls.map((c) => c.url), status.clips.map((c) => c.mp4_url), 'it asks for exactly the nine addresses in the list, in order, and no other')
  t.ok(calls.every((c) => new URL(c.url).hostname === 'api.simli.ai'), 'all on Simli\'s own host')
  t.ok(calls.every((c) => !c.init?.method && !c.init?.headers && !c.init?.body), 'each is a plain GET: no method, no header (so no key), no body')
  const viaFile = await ingest({ status, from: sources, repo: makeRepo('repo-j2'), dryRun: true, preset: 'veryfast', log: () => {} })
  t.eq(got[1].hash, viaFile[1].hash, 'what it makes from a download is the same as from a saved file')
  const repoK = makeRepo('repo-k')
  const before = snapshot(repoK)
  await failsWith(() => ingest({ status, repo: repoK, fetchImpl: async () => ({ ok: false, status: 404 }), log: () => {} }), named(1, ': Simli answered 404'), 'a video Simli no longer has stops the run with its answer')
  t.ok(snapshot(repoK) === before, 'and nothing was written')
}

// --- the command line -------------------------------------------------------------------------------------------------------------------------
t.section('the command line')
t.eq(parseArgs(['status.json']), { statusPath: 'status.json', from: null, repo: null, dryRun: false }, 'a status file alone')
t.eq(parseArgs(['--dry-run', 'status.json', '--from', 'videos', '--repo', 'copy']), { statusPath: 'status.json', from: path.resolve('videos'), repo: path.resolve('copy'), dryRun: true }, 'options in any order; a folder after --from is not taken for the status file')
for (const [args, pattern, label] of [
  [[], /usage/, 'no status file'], [['a.json', 'b.json'], /extra argument/, 'two status files'], [['a.json', '--from'], /--from needs a folder/, '--from without a folder'],
  [['a.json', '--from', '--dry-run'], /--from needs a folder/, '--from followed by another option'], [['a.json', '--force'], /do not know the option --force/, 'an option it does not know'],
]) {
  try { parseArgs(args); t.ok(false, `${label} is refused`) } catch (error) { t.ok(pattern.test(error.message), `${label} is refused in plain words`, error.message) }
}
{
  const statusFile = path.join(base, 'status.json')
  fs.writeFileSync(statusFile, JSON.stringify(goodStatus()))
  const repoL = makeRepo('repo-l')
  const before = snapshot(repoL)
  // as it will be run by hand: plain node, no import hook
  const dry = spawnSync(process.execPath, ['--no-warnings', SCRIPT, statusFile, '--from', sources, '--repo', repoL, '--dry-run'], { encoding: 'utf8' })
  t.ok(dry.status === 0 && /Dry run: nothing was written/.test(dry.stdout) && dry.stdout.split('\n').filter((line) => /poster \d+ bytes/.test(line)).length === 9, 'run by hand with --dry-run: nine lines and a note that nothing was written', dry.stderr)
  t.ok(snapshot(repoL) === before, 'and the repository is as it was')
  const real = spawnSync(process.execPath, ['--no-warnings', SCRIPT, statusFile, '--from', sources, '--repo', repoL], { encoding: 'utf8' })
  t.ok(real.status === 0 && /Wrote 18 files/.test(real.stdout), 'run by hand: it writes the eighteen files and the list', real.stderr)
  t.ok(fs.readFileSync(path.join(repoL, 'packages/seo/interviewer-clips.js'), 'utf8').includes('"hash"'), 'the list file has the entries')
  fs.writeFileSync(statusFile, JSON.stringify(changed(2, { up_to_date: false })))
  const refused = spawnSync(process.execPath, ['--no-warnings', SCRIPT, statusFile, '--from', sources, '--repo', makeRepo('repo-m')], { encoding: 'utf8' })
  t.ok(refused.status === 1 && named(2, "'s recording is out of date").test(refused.stderr) && !/\n\s+at /.test(refused.stderr), 'a refused set ends with a plain sentence and a failing exit code, not a stack trace')
  const noFile = spawnSync(process.execPath, ['--no-warnings', SCRIPT, path.join(base, 'nope.json')], { encoding: 'utf8' })
  t.ok(noFile.status === 1 && /could not be read/.test(noFile.stderr), 'a status file that is not there ends with a plain sentence')
}

// --- the tool holds no secret and asks for nothing but videos -------------------------------------------------------------------------------
t.section('what the tool is allowed to touch')
{
  const source = fs.readFileSync(SCRIPT, 'utf8').replace(/^\s*\/\/.*$/gm, '')
  t.ok(!/SIMLI_API_KEY|OPENAI_API_KEY|x-simli-api-key|process\.env/i.test(source), 'the tool reads no key and no setting from the environment')
  t.ok(!/method\s*:\s*['"]?(POST|PUT|PATCH|DELETE)/i.test(source) && !/headers\s*:/.test(source), 'it sends no POST and no header: it only downloads')
  t.ok(!/mongodb|mongoose|MONGO_URL|clerk/i.test(source), 'it does not touch the database or the sign-in service')
}

fs.rmSync(base, { recursive: true, force: true })
t.finish()
