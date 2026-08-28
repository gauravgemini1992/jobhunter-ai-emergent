# Test Credentials — Not Cooked Jobs

# =====================================================================
# HOW AUTOMATED TESTING AGENTS SHOULD AUTHENTICATE
# =====================================================================
# The Clerk instance is in DEVELOPMENT mode. It enforces the
# "unknown device" verification challenge. Bypass it with a Clerk
# testing token — set as a COOKIE, not a query param.
#
# PLAYWRIGHT SNIPPET (do this before every navigation to a protected route):
#
#   await context.addCookies([{
#     name: '__clerk_testing_token',
#     value: process.env.CLERK_TESTING_TOKEN || '1786800000-tJP_zgXgKs4K1d066bild1KGV4QmZQpW9QdvIamh5PA',
#     domain: new URL(process.env.NEXT_PUBLIC_BASE_URL).hostname,
#     path: '/',
#     httpOnly: false,
#     secure: true,
#     sameSite: 'Lax',
#   }])
#
# Also append the token as a URL query param on the FIRST navigation:
#   `${BASE_URL}/sign-in?__clerk_testing_token=<TOKEN>`
#
# STEPS (Playwright pseudo-code):
#   1. addCookies(__clerk_testing_token)                    // bypasses device-fingerprint prompt
#   2. page.goto(`${BASE_URL}/sign-in?__clerk_testing_token=<TOKEN>`)
#   3. Fill email input → Continue.
#   4. Fill password input → Sign in.
#   5. If any OTP screen appears anyway, type "424242".
#   6. Should land on `/dashboard`.
#
# IF THE TOKEN IS EXPIRED, regenerate with:
#   curl -sS -X POST -H "Authorization: Bearer sk_test_lTDVafLFyGWJEOQIBN7mOIq9i2DLLi1OcOBdHKFoHD" \
#        https://api.clerk.com/v1/testing_tokens
# =====================================================================

CLERK_TEST_EMAIL=qa+clerk_test@notcookedjobs.dev
CLERK_TEST_PASSWORD=NotCooked!Beta2026
CLERK_TEST_OTP=424242
CLERK_TESTING_TOKEN=1786823400-9wskJEgG-TwEB7737G0Y6_3NLUJ3FY44CTj9fKzJJCM
# Token expires 2026-08-16T22:50:00 UTC (~1 hour from issue). Regenerate if expired.

CLERK_TEST_USER_ID=user_3HusZfTgsUmPPRXhB4evlDiZmDh
