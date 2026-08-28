// Google Search Console — HTML file verification handler.
//
// Why a route handler and not just /public/googled30c94cc773321ef.html?
// Next.js `output: 'standalone'` (set in next.config.js) produces a build
// output that does NOT include the /public/ folder by default — deploy tooling
// must manually copy it in. On some deploys that step is missing and the
// verification file returns 404 (routed to the branded not-found page).
//
// This route handler is bulletproof: it lives in the standalone bundle,
// runs on the server, and returns exactly Google's expected text. A rewrite
// in next.config.js maps /googled30c94cc773321ef.html → this handler so the
// URL Google fetches works even if the /public/ file is missing.
export const dynamic = 'force-static'
export const revalidate = false

export async function GET() {
  return new Response(
    'google-site-verification: googled30c94cc773321ef.html\n',
    {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'public, max-age=3600',
      },
    }
  )
}
