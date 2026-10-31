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
export function UserProfile() { return null }
const USER = { id: 'user_test', firstName: 'Test', lastName: 'User', fullName: 'Test User', imageUrl: '', primaryEmailAddress: { emailAddress: 'test@example.com' }, emailAddresses: [{ emailAddress: 'test@example.com' }], publicMetadata: {} }
export function useUser() { return { isLoaded: true, isSignedIn: true, user: USER } }
export function useAuth() { return { isLoaded: true, isSignedIn: true, userId: 'user_test', getToken: async () => 'tok', signOut: async () => {} } }
