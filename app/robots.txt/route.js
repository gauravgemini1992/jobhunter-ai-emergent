import { NextResponse } from 'next/server'
import { buildRobotsTxt } from '@/lib/robots-txt'

export const runtime = 'nodejs'

// The rules live in lib/robots-txt.js, where a test reads them the way Google does.
export async function GET() {
  const base = (process.env.NEXT_PUBLIC_BASE_URL || '').replace(/\/$/, '')
  return new NextResponse(buildRobotsTxt(base), { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, s-maxage=86400' } })
}
