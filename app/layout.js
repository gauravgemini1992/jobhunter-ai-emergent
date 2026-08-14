import './globals.css'
import { Inter } from 'next/font/google'
import { ClerkProvider } from '@clerk/nextjs'
import { Providers } from './providers'
import { Toaster } from 'sonner'
import { AnalyticsProviders } from '@/packages/ui/analytics/AnalyticsProviders'
import { CookieConsent } from '@/packages/ui/consent/CookieConsent'
import { WelcomeWizard } from '@/packages/ui/onboarding/WelcomeWizard'
import { OrganizationJsonLd, WebsiteJsonLd } from '@/packages/seo/JsonLd'

const inter = Inter({ subsets: ['latin'], variable: '--font-inter', display: 'swap' })

export const metadata = {
  title: {
    default: 'Not Cooked Jobs — Your AI Career OS, powered by JobHunter AI',
    template: '%s · Not Cooked Jobs',
  },
  description: 'Not Cooked Jobs is a Career Operating System powered by JobHunter AI. One dashboard for resumes, ATS, job search, applications, interview prep, roadmaps and coaching.',
  applicationName: 'Not Cooked Jobs',
  keywords: ['careers', 'jobs', 'ATS', 'resume', 'AI career coach', 'JobHunter AI', 'Career OS', 'Not Cooked Jobs'],
  authors: [{ name: 'Not Cooked Jobs' }],
  openGraph: {
    title: 'Not Cooked Jobs — Career OS powered by JobHunter AI',
    description: 'The Career Operating System that keeps your resume, ATS, applications, interviews and roadmap in sync.',
    siteName: 'Not Cooked Jobs',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Not Cooked Jobs — Career OS',
    description: 'Career Operating System powered by JobHunter AI.',
  },
  verification: {
    // Google Search Console site verification. Token is public-by-design (Google
    // displays it on the verification page for anyone with the URL). Kept as the
    // hardcoded default so production works right after deploy; can still be
    // overridden via NEXT_PUBLIC_GSC_VERIFICATION for rotation without a code change.
    google: process.env.NEXT_PUBLIC_GSC_VERIFICATION || 'tQUDeH6irKnWU5BgqNfZO0BW-u1BBebExAPjfqn9LG4',
  },
  metadataBase: process.env.NEXT_PUBLIC_BASE_URL ? new URL(process.env.NEXT_PUBLIC_BASE_URL) : undefined,
}

export default function RootLayout({ children }) {
  return (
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
      <html lang="en" className={inter.variable} suppressHydrationWarning>
        <body className="font-sans antialiased bg-background text-foreground">
          {/* Site-wide structured data — server-rendered so crawlers pick it up in initial HTML. */}
          <OrganizationJsonLd />
          <WebsiteJsonLd />
          <Providers>{children}</Providers>
          <Toaster theme="dark" position="top-right" richColors />
          <AnalyticsProviders />
          <CookieConsent />
          <WelcomeWizard />
        </body>
      </html>
    </ClerkProvider>
  )
}
