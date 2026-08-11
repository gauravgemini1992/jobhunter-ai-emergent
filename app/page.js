// Server component wrapper — exports metadata (canonical) and renders the client landing UI.
// RC2.1: SEO metadata fix. UI/functionality preserved verbatim in LandingClient.jsx.
import { LandingClient } from './LandingClient'

export const metadata = {
  title: 'Not Cooked Jobs — Your AI Career OS, powered by JobHunter AI',
  description: 'Not Cooked Jobs is a Career Operating System powered by JobHunter AI. One dashboard for resumes, ATS, job search, applications, interview prep, roadmaps and coaching.',
  alternates: { canonical: '/' },
  openGraph: {
    title: 'Not Cooked Jobs — Career OS powered by JobHunter AI',
    description: 'The Career Operating System that keeps your resume, ATS, applications, interviews and roadmap in sync.',
    url: `${process.env.NEXT_PUBLIC_BASE_URL || ''}/`,
    siteName: 'Not Cooked Jobs',
    type: 'website',
  },
}

export default function LandingPage() {
  return <LandingClient />
}
