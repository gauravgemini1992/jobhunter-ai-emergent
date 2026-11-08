// The words a person agrees to when they sign up, and the version that is recorded with their answer.
//
// This file has no imports, so the welcome form in the browser and the server read the very same text. When the answer is saved
// the server writes down the date and the wording VERSION, so later it is possible to say exactly which words that person saw.
// Because of that:
//   - Never edit a wording that has been shown to people. Add a new version to OFFERS_WORDINGS, point OFFERS_WORDING_VERSION at it,
//     and keep the old text in the list (tests/users/consent-wording.test.mjs pins the first one).
//   - TERMS_VERSION is the date the Terms of Service and Privacy Policy pages were last updated (BUSINESS.policy.updated in
//     packages/seo/business.js), written as year-month-day. When those pages change materially, change both together: the next time
//     each person comes in they are asked to agree again. The same test refuses a mismatch.

export const TERMS_VERSION = '2026-11-09'

export const TERMS_WORDING = 'I agree to the Terms of Service and the Privacy Policy.'

export const OFFERS_WORDING_VERSION = 'offers-2026-11-03'

export const OFFERS_WORDINGS = Object.freeze({
  'offers-2026-11-03': 'Yes, send me occasional offers and product news by email. This is optional, and I can turn it off at any time in Settings.',
})

export const OFFERS_WORDING = OFFERS_WORDINGS[OFFERS_WORDING_VERSION]

/** The optional offers box is never pre-ticked: a person must choose it themselves. */
export const OFFERS_DEFAULT_TICKED = false
