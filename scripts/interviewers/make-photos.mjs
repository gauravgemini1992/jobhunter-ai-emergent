#!/usr/bin/env node
// Makes the eighteen pictures of the nine interviewers: public/interviewers/interviewer-0N-512.jpg (the picture on the
// interview screen, the whole frame of the face Simli animates) and interviewer-0N-96.jpg (the small round one in the row of
// nine, cropped round the head).
//
// Which face is which interviewer is NOT decided here: it is read from SIMLI_PRESET_FACES
// (services/interview/avatar/character-assets.js), the table the live video interview uses, so the person on the pages and the
// person in the call are the same by construction. To change someone's face, change that table, add the face's gallery
// details below, run this script, and raise INTERVIEWER_ASSET_VERSION in packages/seo/video-interviewers.js so that browsers
// fetch the new picture. tests/policy/policy-content.test.mjs checks that the table, the pictures and the roster agree.
//
// The originals are the gallery pictures on https://docs.simli.com/api-reference/preset-faces, fetched from the address the
// gallery itself uses. Nothing is sent to Simli but a plain picture request, and no key is needed.
//
//   node scripts/interviewers/make-photos.mjs              fetch the nine originals, write the eighteen pictures
//   node scripts/interviewers/make-photos.mjs --from DIR   use DIR/<face id>.jpg instead of fetching
//   node scripts/interviewers/make-photos.mjs --check      fetch and measure only, write nothing
//
// The face is cropped for the small round picture by where the head is in the original (top of the hair, chin, middle), written
// down here per face, so the nine small pictures show the head at the same size whatever the original's framing.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import { SIMLI_PRESET_FACES } from '../../services/interview/avatar/character-assets.js'
import { INTERVIEWER_CHARACTERS } from '../../services/interview/interviewer-persona.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const OUT = path.join(ROOT, 'public', 'interviewers')
const GALLERY = 'https://mintcdn.com/simli'
const BIG = 512
const SMALL = 96
// How far beyond the head (hair to chin) the small round picture reaches. A circle cuts the corners of its square, so this is
// a little generous.
const MARGIN = 1.45

// Per face, by the gallery's own name: the gallery folder its picture is in, and where the head is in the picture as fractions
// of its side (top of the hair, chin, and the middle of the face from the left).
const GALLERY_DETAILS = {
  Mei: { folder: 'C8pXSe7OQG-XmRnX', top: 0.125, chin: 0.58, cx: 0.51 },
  Victor: { folder: '8559oSRutzisF8Ox', top: 0.09, chin: 0.58, cx: 0.5 },
  Tina: { folder: '8559oSRutzisF8Ox', top: 0.19, chin: 0.59, cx: 0.5 },
  Hank: { folder: '8559oSRutzisF8Ox', top: 0.12, chin: 0.625, cx: 0.49 },
  Sara: { folder: 'C8pXSe7OQG-XmRnX', top: 0.03, chin: 0.575, cx: 0.5 },
  Jordan: { folder: 'C8pXSe7OQG-XmRnX', top: 0.125, chin: 0.625, cx: 0.5 },
  Zahra: { folder: '8559oSRutzisF8Ox', top: 0.13, chin: 0.5, cx: 0.49 },
  Daniel: { folder: '8559oSRutzisF8Ox', top: 0.18, chin: 0.64, cx: 0.5 },
  Sophie: { folder: '8559oSRutzisF8Ox', top: 0.236, chin: 0.667, cx: 0.46 },
}

/** The square, as fractions of the original, round a head. Exported for the tests. */
export function headBox({ top, chin, cx }) {
  const size = Math.min((chin - top) * MARGIN, 1)
  const cy = (top + chin) / 2
  return {
    size,
    cx: Math.min(Math.max(cx, size / 2), 1 - size / 2),
    cy: Math.min(Math.max(cy, size / 2), 1 - size / 2),
  }
}

async function original(faceId, name, from, check) {
  if (from) return fs.readFileSync(path.join(from, `${faceId}.jpg`))
  const details = GALLERY_DETAILS[name]
  const url = `${GALLERY}/${details.folder}/images/trinity2/${faceId}.jpg`
  const res = await fetch(url)
  if (!res.ok) throw new Error(`${name}: the gallery answered ${res.status} for ${url}`)
  const bytes = Buffer.from(await res.arrayBuffer())
  if (check) console.log(`${name}: fetched ${bytes.length} bytes`)
  return bytes
}

async function main() {
  const args = process.argv.slice(2)
  const from = args.includes('--from') ? path.resolve(args[args.indexOf('--from') + 1]) : null
  const check = args.includes('--check')
  if (!check) fs.mkdirSync(OUT, { recursive: true })

  for (const character of INTERVIEWER_CHARACTERS) {
    const face = SIMLI_PRESET_FACES[character.id]
    if (!face) throw new Error(`interviewer ${character.id} has no face in SIMLI_PRESET_FACES`)
    const details = GALLERY_DETAILS[face.name]
    if (!details) throw new Error(`${face.name} (interviewer ${character.id}) has no gallery details in this script: add them`)
    const bytes = await original(face.id, face.name, from, check)
    const meta = await sharp(bytes).metadata()
    if (!meta.width || meta.width !== meta.height) throw new Error(`${face.name}: the original is ${meta.width}x${meta.height}, not a square`)
    if (check) continue

    // The picture on the screen: the whole frame, as Simli animates it.
    const big = await sharp(bytes).resize(BIG, BIG, { kernel: 'lanczos3' }).jpeg({ quality: 78, progressive: true, mozjpeg: true }).toBuffer()
    // The small round one: the head, at the same size for everybody. Cropped from the original, then reduced.
    const box = headBox(details)
    const side = Math.round(box.size * meta.width)
    const left = Math.round(box.cx * meta.width - side / 2)
    const topPx = Math.round(box.cy * meta.height - side / 2)
    const small = await sharp(bytes)
      .extract({ left: Math.max(0, left), top: Math.max(0, topPx), width: side, height: side })
      .resize(SMALL, SMALL, { kernel: 'lanczos3' })
      .jpeg({ quality: 80, progressive: true, mozjpeg: true })
      .toBuffer()

    fs.writeFileSync(path.join(OUT, `${character.slug}-${BIG}.jpg`), big)
    fs.writeFileSync(path.join(OUT, `${character.slug}-${SMALL}.jpg`), small)
    console.log(`${character.slug} ${character.displayName.padEnd(10)} <- ${face.name.padEnd(7)} ${String(big.length).padStart(6)} bytes + ${String(small.length).padStart(5)} bytes`)
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => { console.error(error.message); process.exit(1) })
}
