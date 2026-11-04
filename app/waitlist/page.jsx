import { WaitlistClient } from './WaitlistClient'
export const metadata = {
  title: 'Founding Member Waitlist',
  description: 'Join the founding cohort of the AI Career Operating System. Start free. Founding Members shape the roadmap.',
  alternates: { canonical: '/waitlist' },
  openGraph: { title: 'Founding Member Waitlist', description: 'Join the founding cohort of the AI Career OS.', url: `${process.env.NEXT_PUBLIC_BASE_URL || ''}/waitlist`, siteName: 'Not Cooked Jobs', type: 'website', images: ['/og-default.png'] },
  twitter: { card: 'summary_large_image', title: 'Founding Member Waitlist', description: 'Join the founding cohort of the AI Career OS.', images: ['/og-default.png'] },
}
export default function Page() { return <WaitlistClient /> }
