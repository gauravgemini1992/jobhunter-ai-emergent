import './globals.css'
import { Inter } from 'next/font/google'
import { ClerkProvider } from '@clerk/nextjs'
import { Providers } from './providers'
import { Toaster } from 'sonner'

const inter = Inter({ subsets: ['latin'], variable: '--font-inter', display: 'swap' })

export const metadata = {
  title: 'JobHunter AI — Your AI Career Operating System',
  description: 'AI-powered platform for resumes, ATS, job search, applications, interview prep, and career coaching — all in one dashboard.',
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
          <Providers>{children}</Providers>
          <Toaster theme="dark" position="top-right" richColors />
        </body>
      </html>
    </ClerkProvider>
  )
}
