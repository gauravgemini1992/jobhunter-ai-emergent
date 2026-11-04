import './globals.css'
import { Inter, Instrument_Serif } from 'next/font/google'
import { ClerkProvider } from '@clerk/nextjs'
import { Providers } from './providers'
import { Toaster } from 'sonner'
import { AnalyticsProviders } from '@/packages/ui/analytics/AnalyticsProviders'
import { CookieConsent } from '@/packages/ui/consent/CookieConsent'
import { OrganizationJsonLd, WebsiteJsonLd } from '@/packages/seo/JsonLd'

const inter = Inter({ subsets: ['latin'], variable: '--font-inter', display: 'swap' })
const instrument = Instrument_Serif({ subsets: ['latin'], weight: ['400'], style: ['normal', 'italic'], variable: '--font-instrument', display: 'swap' })

// The picture shown when a page is shared (WhatsApp, LinkedIn, Facebook, X ...). A page that sets its own `openGraph` replaces this whole
// object, so such a page has to name a picture itself.
const SHARE_IMAGE = { url: '/og-default.png', width: 1200, height: 630, alt: 'Not Cooked Jobs: practise on video with an AI interviewer' }

export const metadata = {
  title: {
    default: 'Not Cooked Jobs — AI video interviews and resume checks',
    template: '%s · Not Cooked Jobs',
  },
  description: 'Practise interviews on video with a live AI interviewer, check your resume with an ATS-style score, find jobs and track every application.',
  applicationName: 'Not Cooked Jobs',
  keywords: ['AI mock interview', 'video interview practice', 'interview practice', 'ATS resume checker', 'resume checker', 'job tracker', 'careers', 'jobs', 'AI career coach', 'Not Cooked Jobs'],
  authors: [{ name: 'Not Cooked Jobs' }],
  openGraph: {
    title: 'Not Cooked Jobs — AI video interviews and resume checks',
    description: 'Practise on camera with a live AI interviewer, check your resume with an ATS-style score, find jobs and track every application in one place.',
    siteName: 'Not Cooked Jobs',
    type: 'website',
    locale: 'en_IN',
    images: [SHARE_IMAGE],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Not Cooked Jobs — AI video interviews and resume checks',
    description: 'Practise on camera with a live AI interviewer, check your resume with an ATS-style score, find jobs and track every application.',
    images: [SHARE_IMAGE.url],
  },
  // ROUND 6 SEO FIX: this `verification.google` field used to duplicate the
  // hardcoded <meta name="google-site-verification"> tag below in <head> —
  // confirmed live (two identical tags in the rendered HTML). The hardcoded
  // tag is the one that actually matters (see the comment on it: Next 15
  // streams this field's tag into <body>, not <head>, once the tree has
  // client-component descendants), so the field is removed here rather than
  // the hardcoded tag, eliminating the duplicate.
  metadataBase: process.env.NEXT_PUBLIC_BASE_URL ? new URL(process.env.NEXT_PUBLIC_BASE_URL) : undefined,
  // ROUND 6 SEO FIX: the homepage had no <link rel="canonical"> at all (only
  // per-page routes that explicitly set their own `alternates.canonical`
  // did). This is the site-wide default — resolved against `metadataBase`
  // above — so every route gets a canonical tag even if it doesn't declare
  // one itself; a page-level `alternates.canonical` still overrides this.
  // './' means "the address of the page being shown". The old '/' named the home page on every page that did not set its own
  // canonical, which told Google that those pages were copies of the home page.
  alternates: { canonical: './' },
}

export default function RootLayout({ children }) {
  // Next.js 15 + Clerk canonical pattern: <ClerkProvider> lives INSIDE <body>,
  // wrapping only {children}. Wrapping <html> forces the whole document into
  // a client boundary and Next.js streams metadata into <body> instead of
  // <head> — which breaks Google Search Console verification (must be in <head>)
  // and hurts SEO across every crawler.
  return (
    <html lang="en" className={`${inter.variable} ${instrument.variable}`} suppressHydrationWarning>
      <head>
        {/*
          Escape hatch: physically hardcode the Google Search Console verification
          meta tag into the initial HTML shell <head>. Next.js 15's `metadata`
          export streams tags into <body> when the tree contains client-component
          descendants (Clerk, Analytics, CookieConsent). GSC's
          strict fetcher requires the tag in <head> at first byte — so we hardcode
          it here to guarantee position. Merged with (not replaced by) Next's
          streamed metadata. Value is public-by-design; kept env-overridable for
          rotation.
        */}
        <meta name="google-site-verification" content={process.env.NEXT_PUBLIC_GSC_VERIFICATION || 'tQUDeH6irKnWU5BgqNfZO0BW-u1BBebExAPjfqn9LG4'} />
        {/*
          A visitor or a crawler that does not run JavaScript. Next.js draws every page behind the loading screen (app/loading.jsx) and
          moves the real page into place with a script, so without scripts the loading screen would stay and the page would stay hidden.
          With scripts off, these rules hide the loading screen and show the page. The contents of <noscript> are ignored when scripts run.
        */}
        <noscript>
          <style dangerouslySetInnerHTML={{ __html: '[data-ncj-loading]{display:none!important}div[hidden][id^="S:"]{display:block!important}' }} />
        </noscript>
      </head>
      <body className="font-sans antialiased bg-background text-foreground">
        <ClerkProvider
          appearance={{
            variables: {
              colorPrimary: '#a855f7',
              colorBackground: '#0a0a12',
              colorInputBackground: '#151520',
              colorInputText: '#ffffff',
              colorText: '#ffffff',
              colorTextSecondary: '#a1a1aa',
              borderRadius: '1rem',
            },
            elements: {
              card: 'bg-card border border-border/60 shadow-2xl',
              headerTitle: 'text-foreground',
              headerSubtitle: 'text-muted-foreground',
              socialButtonsBlockButton: 'border-border/60 hover:bg-secondary text-foreground',
              formButtonPrimary: 'bg-purple-500 hover:bg-purple-600 rounded-2xl',
              footerActionLink: 'text-purple-400 hover:text-purple-300',
            },
          }}
        >
          {/* Site-wide structured data — server-rendered so crawlers pick it up in initial HTML. */}
          <OrganizationJsonLd />
          <WebsiteJsonLd />
          <Providers>{children}</Providers>
          <Toaster position="top-right" richColors />
          <AnalyticsProviders />
          <CookieConsent />
        </ClerkProvider>
      </body>
    </html>
  )
}
