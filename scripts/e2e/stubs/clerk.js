// TEST HARNESS ONLY. A stand-in for `@clerk/nextjs` (client side) so a real page can render without signing in.
//
// It is wired in by scripts/e2e/stubbed-auth-harness.sh, and ONLY inside a throwaway copy of the app that is deleted
// afterwards. It is never imported by the real app, never referenced from the real next.config.js, and must never be
// used for anything that is deployed.
import React from 'react'

export function ClerkProvider({ children }) { return children }
export function SignedIn({ children }) { return children }
export function SignedOut() { return null }
export function UserButton() { return React.createElement('span', { 'data-testid': 'user-button' }, 'U') }
export function SignOutButton({ children }) { return children || null }
export function SignIn() { return null }
export function SignUp() { return null }

// Clerk's account box is a fixed 880px wide and 704px tall whatever room it is given (it sets those sizes in its own runtime styles, on
// elements with these class names). This stand-in is the same size with the same class names, so a page that does not make room for it
// overflows here exactly as it does for real people. (It used to draw nothing, which is how Settings looked fine in every test while the
// real page was clipped on laptop-sized windows.)
export function UserProfile() {
  return React.createElement(
    'div',
    { className: 'cl-userProfile-root', 'data-testid': 'clerk-account-box', style: { width: 880, height: 704 } },
    React.createElement('div', { className: 'cl-cardBox', style: { width: 880, height: 704, maxWidth: 1168, overflow: 'hidden' } }, 'Clerk account box (stand-in)'),
  )
}

// The signed-in person. `setProfileImage` behaves like Clerk's: it takes { file } (a File to set, or null to remove), updates the user,
// and everything that reads the user is told. A test steers it from the page:
//   window.__stubPhotoMode   'ok' (default) | 'too-big' | 'wrong-type' | 'fail'   what Clerk answers
//   window.__stubPhotoDelay  milliseconds Clerk takes to answer (default 60)
//   window.__stubPhotoCalls  every call, in order: { name, type, size } or { removed: true }
const DEFAULT_IMAGE = `data:image/svg+xml,${encodeURIComponent("<svg xmlns='http://www.w3.org/2000/svg' width='64' height='64'><rect width='64' height='64' fill='#8b5cf6'/></svg>")}`

const listeners = new Set()
const subscribe = (fn) => { listeners.add(fn); return () => { listeners.delete(fn) } }

async function setProfileImage({ file }) {
  const w = typeof window !== 'undefined' ? window : {}
  w.__stubPhotoCalls = [...(w.__stubPhotoCalls || []), file === null ? { removed: true } : { name: file.name, type: file.type, size: file.size }]
  await new Promise((resolve) => setTimeout(resolve, w.__stubPhotoDelay ?? 60))
  const mode = w.__stubPhotoMode || 'ok'
  if (mode === 'too-big') throw Object.assign(new Error('refused'), { errors: [{ code: 'avatar_file_size_exceeded' }] })
  if (mode === 'wrong-type') throw Object.assign(new Error('refused'), { errors: [{ code: 'avatar_file_type_invalid' }] })
  if (mode === 'fail') throw new Error('network down')
  if (file === null) { publish({ hasImage: false, imageUrl: DEFAULT_IMAGE }); return {} }
  const dataUrl = await new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = reject; r.readAsDataURL(file) })
  publish({ hasImage: true, imageUrl: dataUrl })
  return {}
}

let current = {
  id: 'user_test', firstName: 'Test', lastName: 'User', fullName: 'Test User', imageUrl: DEFAULT_IMAGE, hasImage: false,
  primaryEmailAddress: { emailAddress: 'test@example.com' }, emailAddresses: [{ emailAddress: 'test@example.com' }], publicMetadata: {}, setProfileImage,
}
function publish(patch) { current = { ...current, ...patch }; listeners.forEach((fn) => fn()) }

export function useUser() {
  const user = React.useSyncExternalStore(subscribe, () => current, () => current)
  return { isLoaded: true, isSignedIn: true, user }
}
// Clerk's window with the account settings. `openUserProfile` is what the Security tab calls; the stand-in only records the call
// (window.__clerkOpened, in order) so a test can see which page it asked for.
//   window.__stubNoClerkWindow = true   makes openUserProfile throw, as if Clerk's window could not be opened
export function useClerk() {
  return {
    openUserProfile(props) {
      if (typeof window !== 'undefined' && window.__stubNoClerkWindow) throw new Error('Clerk window unavailable')
      if (typeof window !== 'undefined') window.__clerkOpened = [...(window.__clerkOpened || []), props ?? {}]
    },
  }
}

export function useAuth() { return { isLoaded: true, isSignedIn: true, userId: 'user_test', getToken: async () => 'tok', signOut: async () => {} } }
