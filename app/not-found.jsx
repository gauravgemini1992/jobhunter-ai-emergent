// Root not-found page — branded. Shown when a route or page returns notFound().
import Link from 'next/link'
import { Compass, Home, Search } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { GatedLink } from '@/packages/ui/nav/GatedLink'

export const metadata = {
  title: 'Page not found · Not Cooked Jobs',
  description: 'The page you\u2019re looking for doesn\u2019t exist. Head back home or search for jobs.',
  robots: { index: false, follow: false },
}

export default function NotFound() {
  return (
    <div className="min-h-screen grid-bg grid place-items-center px-6">
      <div className="max-w-md w-full text-center">
        <div className="mx-auto w-16 h-16 hexagon gradient-purple grid place-items-center purple-glow mb-6">
          <Compass className="w-6 h-6 text-white" />
        </div>
        <div className="text-6xl font-semibold gradient-text tracking-tight mb-2">404</div>
        <h1 className="text-2xl md:text-3xl font-semibold tracking-tight mb-3">
          This page isn’t on the map.
        </h1>
        <p className="text-muted-foreground text-sm mb-6">
          The link you followed may be outdated, or the page may have moved. From here you can head home, or search for a role.
        </p>
        <div className="flex items-center justify-center gap-3 flex-wrap">
          <Link href="/">
            <Button className="bg-purple-500 hover:bg-purple-600 rounded-2xl gap-2 h-11 px-6 purple-glow">
              <Home className="w-4 h-4" /> Home
            </Button>
          </Link>
          <GatedLink href="/jobs">
            <Button variant="outline" className="rounded-2xl gap-2 h-11 px-6 border-border/60">
              <Search className="w-4 h-4" /> Browse jobs
            </Button>
          </GatedLink>
        </div>
      </div>
    </div>
  )
}
