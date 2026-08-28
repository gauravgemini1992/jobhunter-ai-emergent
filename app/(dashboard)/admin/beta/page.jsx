// v3.9.0 — Beta Operations Dashboard (Mission Control).
// Admin-only. Consumes existing /api/admin/* + /api/hero-brief. Zero new backend.
import { BetaOpsClient } from './BetaOpsClient'
export const metadata = { title: 'Beta Ops · Admin · Not Cooked Jobs', robots: 'noindex, nofollow' }
export default function Page() { return <BetaOpsClient /> }
