// What a person may type into the welcome step and the Settings card: the full name, the required mobile number and the two
// ticks. Pure functions, no database. Run: node --import ./scripts/lib/register-at-alias.mjs tests/users/profile-validation.test.mjs
import { suite } from './_helpers.mjs'

const { cleanFullName, cleanPhone, readProfileInput } = await import('@/services/users/profile-validation.js')

const t = suite('profile-validation')

// ---------- the full name ----------
await t.test('a normal name is kept, with spaces tidied', () => {
  t.eq(cleanFullName('  Gaurav   Hegde '), { ok: true, value: 'Gaurav Hegde' })
  t.eq(cleanFullName('Gaurav Hegde'), { ok: true, value: 'Gaurav Hegde' }, 'a no-break space becomes a plain space')
  t.eq(cleanFullName('Gaurav\tHegde'), { ok: true, value: 'Gaurav Hegde' }, 'a tab becomes a plain space')
})

await t.test('names from many scripts and with apostrophes, hyphens and dots are accepted', () => {
  for (const n of ['Ananya Iyer', "Shaun O'Neil", 'Mary-Jane Watson', 'José Álvarez', 'Zoë Müller', 'अनन्या अय्यर', 'அனன்யா ஐயர்', '李小龙', 'Dr. A. P. J. Abdul Kalam', 'Madonna', 'Ravi K.']) {
    const r = cleanFullName(n)
    t.ok(r.ok, `${n} should be accepted, got ${JSON.stringify(r)}`)
  }
})

await t.test('a name written with combining marks is stored in one standard form', () => {
  const composed = cleanFullName('José').value
  const decomposed = cleanFullName('José').value
  t.eq(composed, decomposed)
})

await t.test('nothing, one letter, or only symbols is refused with a plain message', () => {
  for (const bad of ['', '   ', null, undefined, 'A', '.', '- -', "'''"]) {
    const r = cleanFullName(bad)
    t.eq(r.ok, false, `${JSON.stringify(bad)} should be refused`)
    t.ok(typeof r.error === 'string' && r.error.length > 10, 'a human-readable message')
  }
})

await t.test('digits, symbols, markup, links and e-mail addresses are refused', () => {
  for (const bad of ['John3', 'a@b.com', '<script>alert(1)</script>', 'Robert"); DROP TABLE users;--', '=HYPERLINK("http://x")', '+91 98765', '@gaurav', 'http://evil.example', 'www.evil.com', 'visit evil.com now', '$$$', 'Name/Other', 'Name\\Other', 'a_b', 'Name;']) {
    const r = cleanFullName(bad)
    t.eq(r.ok, false, `${JSON.stringify(bad)} should be refused`)
  }
})

await t.test('a name cannot start with a symbol, so a spreadsheet cannot read it as a formula', () => {
  for (const bad of ['-Smith', '.Smith', "'Smith", '-1+1', '=cmd']) t.eq(cleanFullName(bad).ok, false, bad)
})

await t.test('very long text is refused, 80 characters is the limit', () => {
  t.eq(cleanFullName('a'.repeat(81)).ok, false)
  t.eq(cleanFullName('Ab'.repeat(40)).ok, true)
  t.eq(cleanFullName('Ab'.repeat(41)).ok, false)
})

await t.test('something that is not text is refused without throwing', () => {
  for (const bad of [123, {}, [], ['Gaurav'], true]) t.eq(cleanFullName(bad).ok, false)
})

// ---------- the mobile number ----------
await t.test('a phone number is required: nothing at all is refused with a message that asks for it', () => {
  for (const empty of [undefined, null, '', '   ', ' \t ', '( ) - .']) {
    const r = cleanPhone(empty)
    t.eq(r.ok, false, `${JSON.stringify(empty)} should be refused`)
    t.ok(/enter your mobile number/i.test(r.error || ''), `the message asks for the number, got ${JSON.stringify(r.error)}`)
  }
})

await t.test('a value that is not text is refused without throwing', () => {
  for (const bad of [9876543210, true, {}, [], ['9876543210']]) {
    const r = cleanPhone(bad)
    t.eq(r.ok, false, `${JSON.stringify(bad)} should be refused`)
    t.ok(r.error && r.error.length > 10, 'a human-readable message')
  }
})

await t.test('an Indian mobile number is stored in the international form', () => {
  for (const [typed, stored] of [
    ['9876543210', '+919876543210'],
    ['98765 43210', '+919876543210'],
    ['98765-43210', '+919876543210'],
    ['09876543210', '+919876543210'],
    ['919876543210', '+919876543210'],
    ['+91 98765 43210', '+919876543210'],
    ['+91-98765-43210', '+919876543210'],
    ['(+91) 98765 43210', '+919876543210'],
    ['0091 98765 43210', '+919876543210'],
    ['6000000000', '+916000000000'],
  ]) t.eq(cleanPhone(typed), { ok: true, value: stored }, typed)
})

await t.test('a number from another country is accepted when it carries its country code', () => {
  t.eq(cleanPhone('+1 415 555 2671'), { ok: true, value: '+14155552671' })
  t.eq(cleanPhone('+44 7911 123456'), { ok: true, value: '+447911123456' })
  t.eq(cleanPhone('+971 50 123 4567'), { ok: true, value: '+971501234567' })
})

await t.test('numbers that cannot be real are refused with a message that says what to do', () => {
  for (const bad of ['12345', '5876543210' /* starts with 5 */, '98765432', '+91 12345 67890' /* Indian numbers start 6-9 */, '+0 123456789', '+1', '+9876543210123456789', 'call me', '98765abcde', '+91 98765 4321' /* one digit short */, '99999999999999999']) {
    const r = cleanPhone(bad)
    t.eq(r.ok, false, `${bad} should be refused`)
    t.ok(r.error && r.error.length > 10, 'a human-readable message')
  }
})

await t.test('the stored number is always plus and 8 to 15 digits (safe for a spreadsheet and a mail-merge)', () => {
  for (const ok of ['9876543210', '+14155552671', '+447911123456']) t.ok(/^\+[1-9]\d{7,14}$/.test(cleanPhone(ok).value), ok)
})

// ---------- the whole form ----------
await t.test('a complete form reads cleanly and ignores anything it was not asked for', () => {
  const r = readProfileInput({ full_name: ' Gaurav  Hegde ', phone: '98765 43210', accept_terms: true, offers_opt_in: true, userId: 'user_attacker', tier: 'premium', is_admin: true, createdAt: '2000-01-01' })
  t.eq(r.ok, true)
  t.eq(r.value, { full_name: 'Gaurav Hegde', phone: '+919876543210', accept_terms: true, offers_opt_in: true })
})

await t.test('the offers box is off unless it is exactly true', () => {
  for (const v of [undefined, null, false, 0, 'true', 'on', 1, 'yes', {}, []]) {
    const r = readProfileInput({ full_name: 'Gaurav Hegde', phone: '9876543210', accept_terms: true, offers_opt_in: v })
    t.eq(r.value.offers_opt_in, false, JSON.stringify(v))
  }
})

await t.test('the terms tick is required, and only a real true counts', () => {
  for (const v of [undefined, null, false, 0, 'true', 'on', 1, 'yes']) {
    const r = readProfileInput({ full_name: 'Gaurav Hegde', phone: '9876543210', accept_terms: v })
    t.eq(r.ok, false, JSON.stringify(v))
    t.eq(Object.keys(r.errors), ['accept_terms'], 'only the terms line is wrong')
    t.ok(r.errors.accept_terms, 'the terms line carries the message')
  }
})

await t.test('every wrong field is reported at once, each against its own field', () => {
  const r = readProfileInput({ full_name: '', phone: '123', accept_terms: false })
  t.eq(r.ok, false)
  t.eq(Object.keys(r.errors).sort(), ['accept_terms', 'full_name', 'phone'])
})

await t.test('the mobile number is required in the whole form: a form without one is refused on the number alone', () => {
  for (const noPhone of [{}, { phone: undefined }, { phone: null }, { phone: '' }, { phone: '   ' }]) {
    const r = readProfileInput({ full_name: 'Gaurav Hegde', accept_terms: true, offers_opt_in: true, ...noPhone })
    t.eq(r.ok, false, JSON.stringify(noPhone))
    t.eq(Object.keys(r.errors), ['phone'], 'only the number is wrong')
    t.ok(/enter your mobile number/i.test(r.errors.phone), 'the message asks for the number')
  }
})

await t.test('details-only mode (the Settings card) needs no tick and never touches the consents', () => {
  const r = readProfileInput({ full_name: 'Gaurav Hegde', phone: '98765 43210', accept_terms: false, offers_opt_in: true }, { detailsOnly: true })
  t.eq(r.ok, true)
  t.eq(r.value, { full_name: 'Gaurav Hegde', phone: '+919876543210' })
})

await t.test('details-only mode also needs the number: it can never be cleared from Settings', () => {
  for (const noPhone of [{}, { phone: null }, { phone: '' }, { phone: '  ' }]) {
    const r = readProfileInput({ full_name: 'Gaurav Hegde', ...noPhone }, { detailsOnly: true })
    t.eq(r.ok, false, JSON.stringify(noPhone))
    t.eq(Object.keys(r.errors), ['phone'], 'only the number is wrong')
  }
})

await t.test('a body that is not an object is refused without throwing', () => {
  for (const bad of [null, undefined, 'x', 5, []]) t.eq(readProfileInput(bad).ok, false)
})

await t.done({ dropDb: false })
