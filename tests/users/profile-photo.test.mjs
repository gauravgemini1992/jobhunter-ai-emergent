// The rules behind the Settings profile photo picker: which files are turned away before anything is sent, what is said when Clerk
// refuses a file, and the two letters shown when a picture cannot be loaded. No database, no browser.
// Run: node --import ./scripts/lib/register-at-alias.mjs tests/users/profile-photo.test.mjs
import { suite } from './_helpers.mjs'

const photo = await import('@/packages/ui/welcome/profile-photo.js')
const { PHOTO_TYPES, PHOTO_ACCEPT, PHOTO_MAX_BYTES, PHOTO_HINT, PHOTO_MESSAGES, checkPhotoFile, photoErrorText, initialsOf } = photo

const t = suite('profile-photo')
const file = (over = {}) => ({ name: 'me.jpg', type: 'image/jpeg', size: 250_000, ...over })

// ---- the limits are Clerk's own ----

await t.test('the accepted types and the size limit are the ones Clerk itself enforces', () => {
  t.eq([...PHOTO_TYPES], ['image/png', 'image/jpeg', 'image/gif', 'image/webp'])
  t.eq(PHOTO_ACCEPT, 'image/png,image/jpeg,image/gif,image/webp')
  t.eq(PHOTO_MAX_BYTES, 10_000_000, 'ten million bytes, as Clerk counts it')
  t.ok(PHOTO_HINT.includes('JPG, PNG, GIF or WebP') && PHOTO_HINT.includes('10 MB'), 'the hint tells the person the same limits')
})

await t.test('every message is a plain sentence a person can act on', () => {
  for (const [key, text] of Object.entries(PHOTO_MESSAGES)) {
    t.ok(typeof text === 'string' && text.length > 10 && text.endsWith('.'), `${key} is a full sentence`)
    t.ok(!/clerk|error|exception|undefined|null|\bcode\b/i.test(text), `${key} has no technical words`)
  }
})

// ---- checkPhotoFile ----

await t.test('accepts each of the four picture types', () => {
  for (const type of PHOTO_TYPES) t.eq(checkPhotoFile(file({ type })), { ok: true }, type)
})

await t.test('accepts a picture of exactly the limit, and turns away one byte more', () => {
  t.eq(checkPhotoFile(file({ size: PHOTO_MAX_BYTES })), { ok: true })
  t.eq(checkPhotoFile(file({ size: PHOTO_MAX_BYTES + 1 })), { ok: false, error: PHOTO_MESSAGES.size })
})

await t.test('the type is judged without regard to capital letters or stray spaces', () => {
  t.eq(checkPhotoFile(file({ type: 'IMAGE/PNG' })), { ok: true })
  t.eq(checkPhotoFile(file({ type: ' image/webp ' })), { ok: true })
})

await t.test('turns away anything that is not one of the four types', () => {
  for (const type of ['application/pdf', 'text/plain', 'image/svg+xml', 'image/bmp', 'image/tiff', 'video/mp4', 'application/octet-stream', '']) {
    t.eq(checkPhotoFile(file({ type, name: 'x.bin' })), { ok: false, error: PHOTO_MESSAGES.type }, `"${type}"`)
  }
})

await t.test('a HEIC picture (some phones save photos this way) gets its own, more helpful message, by type or by name', () => {
  for (const type of ['image/heic', 'image/heif', 'IMAGE/HEIC', 'image/heic-sequence']) {
    t.eq(checkPhotoFile(file({ type, name: 'IMG_0001.heic' })), { ok: false, error: PHOTO_MESSAGES.heic }, type)
  }
  t.eq(checkPhotoFile(file({ type: '', name: 'IMG_0001.HEIC' })), { ok: false, error: PHOTO_MESSAGES.heic }, 'no type, named .HEIC')
  t.eq(checkPhotoFile(file({ type: '', name: 'photo.heif' })), { ok: false, error: PHOTO_MESSAGES.heic }, 'no type, named .heif')
  t.ok(PHOTO_MESSAGES.heic.includes('JPG or PNG'), 'it says what to choose instead')
})

await t.test('an empty file, or one with no usable size, is turned away', () => {
  for (const size of [0, -1, NaN, undefined, null, 'big', Infinity]) {
    t.eq(checkPhotoFile(file({ size })), { ok: false, error: PHOTO_MESSAGES.empty }, String(size))
  }
})

await t.test('nothing at all, or something that is not a file, is handled without throwing', () => {
  for (const nothing of [undefined, null, 0, '', 'photo.png', true]) {
    t.eq(checkPhotoFile(nothing), { ok: false, error: PHOTO_MESSAGES.unreadable }, String(nothing))
  }
  t.eq(checkPhotoFile({}), { ok: false, error: PHOTO_MESSAGES.type })
  t.eq(checkPhotoFile({ type: 7, size: 5 }), { ok: false, error: PHOTO_MESSAGES.type })
})

await t.test('the file is only looked at, never changed or read', () => {
  const f = Object.freeze(file())
  t.eq(checkPhotoFile(f), { ok: true })
  t.eq(f, file(), 'unchanged')
})

// ---- photoErrorText ----

await t.test("Clerk's two 'this file is wrong' answers get our matching sentence", () => {
  t.eq(photoErrorText({ errors: [{ code: 'avatar_file_size_exceeded', longMessage: 'File size exceeds the maximum limit of 10MB.' }] }), PHOTO_MESSAGES.size)
  t.eq(photoErrorText({ errors: [{ code: 'avatar_file_type_invalid', message: 'File type not supported' }] }), PHOTO_MESSAGES.type)
})

await t.test('any other failure gets the general sentence, and a raw technical message is never passed on', () => {
  for (const err of [new Error('Network request failed'), { errors: [{ code: 'something_new', longMessage: 'Internal detail 1234' }] }, { errors: [] }, { errors: 'x' }, {}, null, undefined, 'boom', 42]) {
    const text = photoErrorText(err)
    t.eq(text, PHOTO_MESSAGES.saveFailed, JSON.stringify(err))
    t.ok(!/Internal detail|Network request/.test(text), 'nothing raw is shown')
  }
})

await t.test('the caller can choose the general sentence (saving and removing say different things)', () => {
  t.eq(photoErrorText(new Error('x'), PHOTO_MESSAGES.removeFailed), PHOTO_MESSAGES.removeFailed)
  t.eq(photoErrorText({ errors: [{ code: 'avatar_file_size_exceeded' }] }, PHOTO_MESSAGES.removeFailed), PHOTO_MESSAGES.size, 'a known code still wins')
})

// ---- initialsOf ----

await t.test('two letters from the first and last words of the name, in capitals', () => {
  t.eq(initialsOf('Gaurav Hegde'), 'GH')
  t.eq(initialsOf('asha rao verma'), 'AV', 'first and last, not the middle one')
  t.eq(initialsOf('  Asha    Verma  '), 'AV', 'extra spaces do not matter')
})

await t.test('one word gives one letter; no name falls back to the email; nothing gives nothing', () => {
  t.eq(initialsOf('Madonna'), 'M')
  t.eq(initialsOf('', 'asha@example.com'), 'A')
  t.eq(initialsOf(null, ' zed@example.com '), 'Z')
  t.eq(initialsOf('   ', ''), '')
  t.eq(initialsOf(undefined, undefined), '')
  t.eq(initialsOf(42, null), '4', 'a number is treated as text and does not throw')
})

await t.test('names in other scripts and with accents keep a whole letter, not half a character', () => {
  t.eq(initialsOf('élodie dupont'), 'ÉD')
  t.eq(initialsOf('😀 Smile'), '😀S', 'a character made of two code units is not split')
  t.eq(initialsOf('गौरव हेगड़े').length > 0, true)
})

await t.done({ dropDb: false })
