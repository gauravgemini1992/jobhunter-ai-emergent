// TEST HARNESS ONLY. A stand-in for `@clerk/nextjs/server` (middleware + server helpers). See clerk.js for the rules:
// used only inside the throwaway copy that scripts/e2e/stubbed-auth-harness.sh builds, never by the real app.
import { NextResponse } from 'next/server'

export async function auth() { return { userId: 'user_test', sessionId: 'sess_test', protect: async () => {} } }
// Shaped like the real thing: the primary address is named by id, and carries the provider's own confirmation.
export async function currentUser() { return { id: 'user_test', firstName: 'Test', lastName: 'User', primaryEmailAddressId: 'idn_test', emailAddresses: [{ id: 'idn_test', emailAddress: 'test@example.com', verification: { status: 'verified' } }], publicMetadata: {} } }
export function createRouteMatcher() { return () => false }
export function clerkMiddleware() { return async () => NextResponse.next() }
