import { WaitlistClient } from './WaitlistClient'
export const metadata = {
  title: 'Early Member Waitlist',
  description: 'Join the early cohort of the AI Career Operating System. Start free. Early Members shape the roadmap.',
  alternates: { canonical: '/waitlist' },
  openGraph: { title: 'Early Member Waitlist', description: 'Join the early cohort of the AI Career OS.', url: `${process.env.NEXT_PUBLIC_BASE_URL || ''}/waitlist`, siteName: 'Not Cooked Jobs', type: 'website', images: ['/og-default.png'] },
  twitter: { card: 'summary_large_image', title: 'Early Member Waitlist', description: 'Join the early cohort of the AI Career OS.', images: ['/og-default.png'] },
}
export default function Page() { return <WaitlistClient /> }
