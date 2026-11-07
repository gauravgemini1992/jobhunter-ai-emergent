// The profile photo: which pictures can be used, and what to say when one cannot. Plain functions, no React, so they can be tested alone.
//
// The picture is kept by Clerk (our sign-in provider), not in our own database. The Settings picker hands the chosen file to Clerk
// (`user.setProfileImage`) and shows whatever Clerk now holds. The round pictures in the sidebar, the top bar and the phone menu are
// Clerk's own button, which reads the same picture, so they change by themselves after an upload.
//
// The limits below are Clerk's own (JPG, PNG, GIF or WebP, up to 10 MB). They are checked here first so that a wrong file is turned
// away at once, in plain words, before anything is sent. If Clerk still refuses a file, `photoErrorText` says why in our words.

export const PHOTO_TYPES = Object.freeze(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])
/** For the file input's `accept`. */
export const PHOTO_ACCEPT = PHOTO_TYPES.join(',')
/** Clerk refuses anything over 10 MB (ten million bytes). */
export const PHOTO_MAX_BYTES = 10 * 1000 * 1000

export const PHOTO_HINT = 'JPG, PNG, GIF or WebP, up to 10 MB. A square picture works best.'

export const PHOTO_MESSAGES = Object.freeze({
  type: 'That file is not a picture we can use. Please choose a JPG, PNG, GIF or WebP image.',
  heic: 'Pictures in the HEIC format (some phones save photos this way) cannot be used. Please choose a JPG or PNG instead.',
  size: 'That picture is larger than 10 MB. Please choose a smaller one.',
  empty: 'That file is empty. Please choose a different picture.',
  unreadable: 'We could not read that file. Please choose the picture again.',
  saveFailed: 'We could not save your photo just now. Please try again.',
  removeFailed: 'We could not remove your photo just now. Please try again.',
  saved: 'Your photo is saved.',
  removed: 'Your photo is removed.',
})

const HEIC_TYPES = ['image/heic', 'image/heif', 'image/heic-sequence', 'image/heif-sequence']

/**
 * Is this chosen file a picture Clerk will accept? Looks only at what the browser knows about the file (its type and size), so it is
 * cheap and never reads the file. Returns { ok: true } or { ok: false, error } with a message that can be shown as it is.
 */
export function checkPhotoFile(file) {
  if (!file || typeof file !== 'object') return { ok: false, error: PHOTO_MESSAGES.unreadable }
  const type = typeof file.type === 'string' ? file.type.trim().toLowerCase() : ''
  const name = typeof file.name === 'string' ? file.name : ''
  if (HEIC_TYPES.includes(type) || (!type && /\.(heic|heif)$/i.test(name))) return { ok: false, error: PHOTO_MESSAGES.heic }
  if (!PHOTO_TYPES.includes(type)) return { ok: false, error: PHOTO_MESSAGES.type }
  const size = Number(file.size)
  if (!Number.isFinite(size) || size <= 0) return { ok: false, error: PHOTO_MESSAGES.empty }
  if (size > PHOTO_MAX_BYTES) return { ok: false, error: PHOTO_MESSAGES.size }
  return { ok: true }
}

/**
 * What to tell the person when Clerk itself refuses or fails. Clerk's two "this file is wrong" answers get our matching sentence;
 * anything else (no connection, a server problem, an unknown code) gets the general one, so a raw technical message is never shown.
 */
export function photoErrorText(err, fallback = PHOTO_MESSAGES.saveFailed) {
  const first = Array.isArray(err?.errors) ? err.errors[0] : null
  const code = typeof first?.code === 'string' ? first.code : ''
  if (code === 'avatar_file_size_exceeded') return PHOTO_MESSAGES.size
  if (code === 'avatar_file_type_invalid') return PHOTO_MESSAGES.type
  return fallback
}

/**
 * One or two capital letters to stand in for a picture that cannot be shown: the first letters of the first and last words of the
 * name, or the first letter of the email when there is no name, or nothing at all.
 */
export function initialsOf(name, email) {
  const first = (word) => (Array.from(word)[0] || '').toLocaleUpperCase()
  const words = String(name ?? '').trim().split(/\s+/).filter(Boolean)
  if (words.length >= 2) return first(words[0]) + first(words[words.length - 1])
  if (words.length === 1) return first(words[0])
  const mail = String(email ?? '').trim()
  return mail ? first(mail) : ''
}
