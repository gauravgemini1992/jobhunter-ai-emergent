// The spreadsheet (CSV) file an admin downloads. Pure functions: no database, no framework.
//
// Why a careful writer: the file is built from what people typed about themselves, and it is opened in Excel or Google Sheets. A cell
// that starts with = + - or @ (or a tab or carriage return) is run as a formula there, so text such as =HYPERLINK("...") typed into a name
// box could act when an admin opens the file. The names the form accepts can never start that way (services/users/profile-validation.js),
// but an e-mail address or an older record might, so every text cell is checked here anyway: a cell like that is written with a leading
// apostrophe, which spreadsheets show as plain text. The one exception is a mobile number in the stored international form, a plus sign
// and 8 to 15 digits, in a column marked `phone: true`; the plus is the whole point of that form, and nothing else can be in it.
//
// The file starts with a byte order mark so that Excel reads names in Indian and other scripts correctly, and lines end with CRLF.

const FORMULA_START = /^[=+\-@\t\r]/
const STORED_PHONE = /^\+\d{8,15}$/
const NEEDS_QUOTES = /[",\r\n]/

/** One cell, ready to put in a line. `phone` marks a stored mobile number (see above). */
export function csvCell(value, { phone = false } = {}) {
  if (value === null || value === undefined) return ''
  let s
  if (typeof value === 'number' || typeof value === 'bigint') return String(value)
  if (typeof value === 'boolean') return value ? 'yes' : 'no'
  s = String(value)
  if (FORMULA_START.test(s) && !(phone && STORED_PHONE.test(s))) s = `'${s}`
  return NEEDS_QUOTES.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/**
 * The whole file. `columns` is `[{ key, label, phone? }]`, in the order they are written; only those keys are read from each row, so a
 * stray field on a row (an internal id, a token, anything) can never reach the file.
 */
export function toCsv(columns, rows) {
  const lines = [columns.map((c) => csvCell(c.label)).join(',')]
  for (const row of rows) lines.push(columns.map((c) => csvCell(row?.[c.key], { phone: !!c.phone })).join(','))
  return `﻿${lines.join('\r\n')}\r\n`
}
