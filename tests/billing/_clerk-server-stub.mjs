// TEST ONLY: stands in for @clerk/nextjs/server in the in-process route tests (tests/billing/_route-harness.mjs). The signed-in person is
// whoever globalThis.__TEST_USER__ names; nobody is signed in when it is empty. Nothing here talks to Clerk.
export async function auth() { return { userId: globalThis.__TEST_USER__ || null, sessionId: globalThis.__TEST_USER__ ? 'sess_test' : null, protect: async () => {} } }
export async function currentUser() {
  const id = globalThis.__TEST_USER__
  return id ? { id, firstName: 'Test', lastName: 'User', primaryEmailAddressId: 'idn', emailAddresses: [{ id: 'idn', emailAddress: 'test@example.com', verification: { status: 'verified' } }], publicMetadata: {} } : null
}
export const clerkClient = async () => ({ users: { getUser: async () => { throw new Error('no Clerk in the route tests') } } })
export function createRouteMatcher() { return () => false }
export function clerkMiddleware() { return async () => ({}) }
