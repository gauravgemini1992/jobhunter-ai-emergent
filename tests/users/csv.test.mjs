// The spreadsheet file an admin downloads: quoting, and the one thing that matters for a file built from what people typed about
// themselves: a cell that starts with = + - or @ must never be run as a formula when the file is opened in Excel or Sheets. No database.
// Run: node --import ./scripts/lib/register-at-alias.mjs tests/users/csv.test.mjs
import { suite } from './_helpers.mjs'

const { csvCell, toCsv } = await import('@/services/users/csv.js')

const t = suite('csv')

await t.test('plain text, empty and missing values are written as they are', () => {
  t.eq(csvCell('Aarav Shah'), 'Aarav Shah')
  t.eq(csvCell(''), '')
  t.eq(csvCell(null), '')
  t.eq(csvCell(undefined), '')
})

await t.test('numbers are written as numbers and true / false as yes / no', () => {
  t.eq(csvCell(0), '0')
  t.eq(csvCell(12), '12')
  t.eq(csvCell(true), 'yes')
  t.eq(csvCell(false), 'no')
})

await t.test('a cell with a comma, a quote or a line break is quoted, and quotes inside are doubled', () => {
  t.eq(csvCell('Shah, Aarav'), '"Shah, Aarav"')
  t.eq(csvCell('say "hi"'), '"say ""hi"""')
  t.eq(csvCell('line one\nline two'), '"line one\nline two"')
  t.eq(csvCell('line one\r\nline two'), '"line one\r\nline two"')
})

await t.test('a cell that starts like a formula gets a leading apostrophe, so a spreadsheet shows it as text', () => {
  for (const evil of ['=1+1', '=HYPERLINK("http://evil.example","x")', '+SUM(A1:A9)', '-2+3', '@SUM(A1)', '\tcmd', '\rcmd']) {
    const out = csvCell(evil)
    t.ok(out.startsWith("'") || out.startsWith(`"'`), `${JSON.stringify(evil)} is neutralised, got ${JSON.stringify(out)}`)
  }
  t.eq(csvCell('=1+1'), "'=1+1")
  t.eq(csvCell('=A,B'), `"'=A,B"`, 'the apostrophe goes inside the quotes')
})

await t.test('a name, an e-mail address or a date that merely contains those characters later on is left alone', () => {
  t.eq(csvCell('a=b'), 'a=b')
  t.eq(csvCell('anna-maria@example.com'), 'anna-maria@example.com')
  t.eq(csvCell('2026-11-03T10:00:00.000Z'), '2026-11-03T10:00:00.000Z')
})

await t.test('a real number below zero is not a formula; only text is checked', () => {
  t.eq(csvCell(-5), '-5')
})

await t.test('a mobile number in international form keeps its plus sign, but only in the shape the form allows', () => {
  t.eq(csvCell('+919876543210', { phone: true }), '+919876543210')
  t.eq(csvCell('+14155552671', { phone: true }), '+14155552671')
  // anything else that starts with a plus, in a number column, is treated like any other text
  t.eq(csvCell('+91 98765 43210; =1+1', { phone: true }), "'+91 98765 43210; =1+1")
  t.eq(csvCell('+1234', { phone: true }), "'+1234", 'too short to be a stored number')
  t.eq(csvCell('+919876543210', { phone: false }), "'+919876543210", 'in any other column the plus is not special')
})

await t.test('names in other scripts and accents survive untouched', () => {
  t.eq(csvCell('अनिल कुमार'), 'अनिल कुमार')
  t.eq(csvCell('José Álvarez'), 'José Álvarez')
  t.eq(csvCell('田中 太郎'), '田中 太郎')
})

const COLUMNS = [
  { key: 'email', label: 'Email' },
  { key: 'full_name', label: 'Full name' },
  { key: 'phone', label: 'Mobile', phone: true },
  { key: 'visits', label: 'Visits' },
]

await t.test('the file has a header row, one row per person, lines end with CRLF and it starts with the marker Excel needs for non-English names', () => {
  const out = toCsv(COLUMNS, [
    { email: 'a@example.com', full_name: 'Aarav Shah', phone: '+919876543210', visits: 3 },
    { email: 'b@example.com', full_name: null, phone: null, visits: 1 },
  ])
  t.ok(out.startsWith('﻿'), 'byte order mark')
  const lines = out.slice(1).split('\r\n')
  t.eq(lines[0], 'Email,Full name,Mobile,Visits')
  t.eq(lines[1], 'a@example.com,Aarav Shah,+919876543210,3')
  t.eq(lines[2], 'b@example.com,,,1')
  t.eq(lines[3], '', 'a final line break after the last row')
  t.eq(lines.length, 4)
})

await t.test('only the listed columns are written: a stray field on a row (an id, a token, anything) never reaches the file', () => {
  const out = toCsv(COLUMNS, [{ email: 'a@example.com', full_name: 'A', phone: null, visits: 1, _id: 'mongo-internal', secret: 'do-not-export', terms: { version: 'x' } }])
  t.ok(!out.includes('mongo-internal') && !out.includes('do-not-export') && !out.includes('version'))
})

await t.test('no rows still gives a file with the header', () => {
  t.eq(toCsv(COLUMNS, []), '﻿Email,Full name,Mobile,Visits\r\n')
})

await t.test('a hostile name typed by a person ends up as text in the file', () => {
  const out = toCsv(COLUMNS, [{ email: '=cmd|\' /C calc\'!A0@example.com', full_name: '@SUM(1+1)', phone: '+919876543210', visits: 1 }])
  const row = out.slice(1).split('\r\n')[1]
  t.ok(row.startsWith("'=cmd"), row)
  t.ok(row.includes(",'@SUM(1+1),"), row)
})

await t.done({ dropDb: false })
