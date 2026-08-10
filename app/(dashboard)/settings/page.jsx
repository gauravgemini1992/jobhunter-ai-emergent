import { EmptyState } from '@/packages/ui/feedback/EmptyState'
import { Settings } from 'lucide-react'
export default function Page() {
  return <EmptyState icon={Settings} phase={9} title="Settings" description="Profile, theme, notifications, security, billing, API keys. Ships in Phase 9." />
}
