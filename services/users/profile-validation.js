// What a person may type about themselves: the full name, the mobile number (required) and the two ticks.
//
// Pure functions with no database and no framework, so the browser form, the server routes and the tests all share one set of rules.
// The messages are written for the person who reads them under the box, in plain words.
//
// Why the name is so strict: it is stored, shown to an operator, and exported to a spreadsheet. Only letters (any script), spaces,
// hyphens, apostrophes and dots are allowed, and the first character must be a letter. That keeps markup, links and e-mail
// addresses out, and it means a name can never start with `=`, `+`, `-` or `@`, the characters a spreadsheet reads as a formula.

const MAX_NAME_LENGTH = 80
const NAME_ALLOWED = /^[\p{L}\p{M}][\p{L}\p{M} .'’-]*$/u
const LOOKS_LIKE_A_LINK = /(?:https?:|www\.)|\b[\p{L}\d-]+\.(?:com|net|org|in|io|co|app|xyz|info|biz)\b/iu

const NAME_MISSING = 'Please enter your full name.'
const NAME_LETTERS = 'Please use letters only in your name. Spaces, hyphens, apostrophes and dots are fine.'

/** Tidy and check a full name. `{ ok: true, value }` or `{ ok: false, error }`. */
export function cleanFullName(input) {
  if (typeof input !== 'string') return { ok: false, error: NAME_MISSING }
  const s = input
    .normalize('NFC')
    .replace(/[​-‍⁠﻿]/g, '')
    .replace(/[\s ]+/gu, ' ')
    .trim()
  if (!s) return { ok: false, error: NAME_MISSING }
  if ([...s].length > MAX_NAME_LENGTH) return { ok: false, error: `Please keep your name to ${MAX_NAME_LENGTH} characters or fewer.` }
  if (s.includes('@')) return { ok: false, error: 'Please enter your name, not an email address.' }
  if (LOOKS_LIKE_A_LINK.test(s)) return { ok: false, error: 'Please enter your name, not a web address.' }
  if (!NAME_ALLOWED.test(s)) return { ok: false, error: NAME_LETTERS }
  if ((s.match(/\p{L}/gu) || []).length < 2) return { ok: false, error: NAME_MISSING }
  return { ok: true, value: s }
}

const PHONE_HELP = 'Please enter a mobile number with its country code, for example +91 98765 43210.'
const PHONE_MISSING = 'Please enter your mobile number with its country code, for example +91 98765 43210.'

/**
 * Tidy and check the mobile number, which is required: nothing typed (or only spaces) is an error, in the welcome step and in the
 * Settings card alike, so a number that has been given can never be cleared. A number that is typed is stored in the
 * international form: a plus sign and 8 to 15 digits. A bare 10-digit number, or one with a leading 0 or 91, is read as Indian.
 */
export function cleanPhone(input) {
  if (input === undefined || input === null) return { ok: false, error: PHONE_MISSING }
  if (typeof input !== 'string') return { ok: false, error: PHONE_HELP }
  const s = input.replace(/[\s .\-()]/gu, '')
  if (s === '') return { ok: false, error: PHONE_MISSING }
  if (!/^\+?\d+$/.test(s)) return { ok: false, error: 'Please use digits only in the number (spaces and dashes are fine).' }

  let digits = s
  let international = false
  if (s.startsWith('+')) { digits = s.slice(1); international = true }
  else if (s.startsWith('00')) { digits = s.slice(2); international = true }

  if (international) {
    if (digits.startsWith('91')) {
      if (!/^[6-9]\d{9}$/.test(digits.slice(2))) return { ok: false, error: 'That does not look like a valid Indian mobile number.' }
      return { ok: true, value: `+${digits}` }
    }
    if (!/^[1-9]\d{7,14}$/.test(digits)) return { ok: false, error: PHONE_HELP }
    return { ok: true, value: `+${digits}` }
  }

  if (/^[6-9]\d{9}$/.test(digits)) return { ok: true, value: `+91${digits}` }
  if (/^0[6-9]\d{9}$/.test(digits)) return { ok: true, value: `+91${digits.slice(1)}` }
  if (/^91[6-9]\d{9}$/.test(digits)) return { ok: true, value: `+${digits}` }
  return { ok: false, error: PHONE_HELP }
}

/**
 * Read the whole form. Only the named fields are looked at; anything else a client sends (a `userId`, a plan, an admin flag) is
 * ignored. `accept_terms` must be the boolean `true`, and the offers box is on only when it is exactly `true`.
 * `detailsOnly` is the Settings card: name and number, with no ticks (it never changes a consent). The number is required in both.
 */
export function readProfileInput(body, { detailsOnly = false } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, errors: { _form: 'Something went wrong. Please try again.' } }
  }
  const errors = {}
  const name = cleanFullName(body.full_name)
  if (!name.ok) errors.full_name = name.error
  const phone = cleanPhone(body.phone)
  if (!phone.ok) errors.phone = phone.error
  if (!detailsOnly && body.accept_terms !== true) {
    errors.accept_terms = 'Please tick the box to agree to the Terms of Service and Privacy Policy to continue.'
  }
  if (Object.keys(errors).length) return { ok: false, errors }
  const value = detailsOnly
    ? { full_name: name.value, phone: phone.value }
    : { full_name: name.value, phone: phone.value, accept_terms: true, offers_opt_in: body.offers_opt_in === true }
  return { ok: true, value }
}
