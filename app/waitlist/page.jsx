import { WaitlistClient } from './WaitlistClient'
export const metadata = {
  title: 'Founding Member Waitlist · Not Cooked Jobs',
  description: 'Join the founding cohort of the AI Career Operating System. Free during Beta. Founding Members shape the roadmap.',
  alternates: { canonical: '/waitlist' },
  openGraph: { title: 'Founding Member Waitlist', description: 'Join the founding cohort of the AI Career OS.', url: `${process.env.NEXT_PUBLIC_BASE_URL || ''}/waitlist`, siteName: 'Not Cooked Jobs', type: 'website' },
}
export default function Page() { return <WaitlistClient /> }
