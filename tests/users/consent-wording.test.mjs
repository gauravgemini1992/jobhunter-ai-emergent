// The words a person agrees to, and the version recorded with their answer. No database.
// Run: node --import ./scripts/lib/register-at-alias.mjs tests/users/consent-wording.test.mjs
import { suite } from './_helpers.mjs'

const wording = await import('@/services/users/consent-wording.js')
const { BUSINESS } = await import('@/packages/seo/business.js')

const t = suite('consent-wording')

const MONTHS = { January: '01', February: '02', March: '03', April: '04', May: '05', June: '06', July: '07', August: '08', September: '09', October: '10', November: '11', December: '12' }
function policyDateAsIso() {
  const m = String(BUSINESS.policy.updated).match(/^(\d{1,2}) ([A-Za-z]+) (\d{4})$/)
  if (!m || !MONTHS[m[2]]) throw new Error(`cannot read the policy date "${BUSINESS.policy.updated}"`)
  return `${m[3]}-${MONTHS[m[2]]}-${String(m[1]).padStart(2, '0')}`
}

await t.test('the terms version is the date the Terms and Privacy pages say they were last updated', () => {
  t.eq(wording.TERMS_VERSION, policyDateAsIso(), 'change both together: the page date and TERMS_VERSION')
})

await t.test('the offers wording that is current is kept in a list of every wording ever shown', () => {
  t.ok(wording.OFFERS_WORDINGS[wording.OFFERS_WORDING_VERSION], 'the current version has its text on record')
  t.eq(wording.OFFERS_WORDING, wording.OFFERS_WORDINGS[wording.OFFERS_WORDING_VERSION])
  t.ok(Object.isFrozen(wording.OFFERS_WORDINGS), 'the list cannot be changed while the app runs')
})

await t.test('the first wording is never edited: its words are pinned here, so a change must be a new version', () => {
  t.eq(wording.OFFERS_WORDINGS['offers-2026-11-03'], 'Yes, send me occasional offers and product news by email. This is optional, and I can turn it off at any time in Settings.')
})

await t.test('the offers wording says what, how, that it is optional, and how to stop', () => {
  const w = wording.OFFERS_WORDING.toLowerCase()
  for (const part of ['offers', 'product news', 'email', 'optional', 'settings', 'turn it off']) t.ok(w.includes(part), `mentions "${part}"`)
})

await t.test('the terms line names both documents it links to', () => {
  t.ok(/terms of service/i.test(wording.TERMS_WORDING) && /privacy policy/i.test(wording.TERMS_WORDING))
})

await t.test('the offers box starts off', () => {
  t.eq(wording.OFFERS_DEFAULT_TICKED, false)
})

await t.done({ dropDb: false })
