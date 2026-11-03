// The two small pure pieces behind the welcome screen: the shared "who goes first" signal and the link splitter for the Terms line.
// No database. Run: node --import ./scripts/lib/register-at-alias.mjs tests/users/welcome-ui-logic.test.mjs
import { suite } from './_helpers.mjs'

const state = await import('@/packages/ui/welcome/welcome-state.js')
const { splitForLinks } = await import('@/packages/ui/welcome/wording-links.js')
const { TERMS_WORDING } = await import('@/services/users/consent-wording.js')

const t = suite('welcome-ui-logic')

const LINKS = [
  { label: 'Terms of Service', href: '/terms' },
  { label: 'Privacy Policy', href: '/privacy' },
]
const joined = (parts) => parts.map((p) => p.text).join('')

// ---- the shared signal ----

await t.test('it starts as unknown, and only the three known states are accepted', () => {
  state.resetWelcomeState()
  t.eq(state.getWelcomeState(), 'unknown')
  state.setWelcomeState('nonsense')
  state.setWelcomeState(undefined)
  state.setWelcomeState(null)
  t.eq(state.getWelcomeState(), 'unknown', 'an unknown word changes nothing')
  for (const next of ['open', 'clear']) {
    state.setWelcomeState(next)
    t.eq(state.getWelcomeState(), next)
  }
})

await t.test('listeners hear each real change once, and not a repeat of the same state', () => {
  state.resetWelcomeState()
  const heard = []
  const stop = state.subscribeWelcomeState((s) => heard.push(s))
  state.setWelcomeState('open')
  state.setWelcomeState('open')
  state.setWelcomeState('clear')
  t.eq(heard, ['open', 'clear'])
  stop()
  state.setWelcomeState('open')
  t.eq(heard, ['open', 'clear'], 'after stopping, nothing more is heard')
})

await t.test('a listener that throws does not stop the others', () => {
  state.resetWelcomeState()
  const heard = []
  state.subscribeWelcomeState(() => { throw new Error('broken listener') })
  state.subscribeWelcomeState((s) => heard.push(s))
  state.setWelcomeState('clear')
  t.eq(heard, ['clear'])
})

await t.test('the opening animation and the tour go ahead when the step is clear, wait while it is open, and give up only on silence', () => {
  const out = state.isWelcomeOutOfTheWay
  t.eq(out('clear', 0), true)
  t.eq(out('open', 0), false)
  t.eq(out('unknown', 0), false, 'just opened: wait to hear')
  t.eq(out('unknown', state.WELCOME_MAX_WAIT_MS - 1), false)
  t.eq(out('unknown', state.WELCOME_MAX_WAIT_MS), true, 'no answer at all: go ahead rather than wait forever')
  t.eq(out('open', state.WELCOME_MAX_WAIT_MS * 10), false, 'a step that is on screen is waited for, however long the person takes')
})

// ---- splitting the Terms line around its two links ----

await t.test('the recorded Terms line splits into plain text and two links, and joins back to exactly the same words', () => {
  const parts = splitForLinks(TERMS_WORDING, LINKS)
  t.eq(joined(parts), TERMS_WORDING, 'not one character added or lost')
  const links = parts.filter((p) => p.href)
  t.eq(links.map((p) => p.text), ['Terms of Service', 'Privacy Policy'])
  t.eq(links.map((p) => p.href), ['/terms', '/privacy'])
  t.eq(parts[0].text, 'I agree to the ')
  t.eq(parts.at(-1).text, '.')
})

await t.test('the order follows the sentence, whatever order the links are given in', () => {
  const parts = splitForLinks(TERMS_WORDING, [...LINKS].reverse())
  t.eq(parts.filter((p) => p.href).map((p) => p.text), ['Terms of Service', 'Privacy Policy'])
  t.eq(joined(parts), TERMS_WORDING)
})

await t.test('a phrase that is not in the sentence leaves it whole; empty and odd input is safe', () => {
  t.eq(splitForLinks('Nothing to link here.', LINKS), [{ text: 'Nothing to link here.' }])
  t.eq(splitForLinks('', LINKS), [])
  t.eq(splitForLinks(undefined, LINKS), [])
  t.eq(splitForLinks(42, LINKS), [])
  t.eq(splitForLinks('Plain.', undefined), [{ text: 'Plain.' }])
  t.eq(splitForLinks('Plain.', [null, {}, { label: '', href: '/x' }, { label: 'Plain', href: '' }]), [{ text: 'Plain.' }], 'unusable links are ignored')
})

await t.test('a phrase used twice is linked both times, and a longer phrase beats a shorter one that starts in the same place', () => {
  const twice = splitForLinks('See the Privacy Policy, and again the Privacy Policy.', LINKS)
  t.eq(twice.filter((p) => p.href).length, 2)
  t.eq(joined(twice), 'See the Privacy Policy, and again the Privacy Policy.')
  const nested = splitForLinks('Read the Privacy Policy Summary now', [
    { label: 'Privacy Policy', href: '/privacy' },
    { label: 'Privacy Policy Summary', href: '/privacy#summary' },
  ])
  t.eq(nested.filter((p) => p.href).map((p) => p.href), ['/privacy#summary'])
  t.eq(joined(nested), 'Read the Privacy Policy Summary now')
})

await t.done({ dropDb: false })
