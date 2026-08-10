import { EmptyState } from '@/packages/ui/feedback/EmptyState'
import { Search } from 'lucide-react'
export default function Page() {
  return <EmptyState icon={Search} phase={4} title="Smart Job Search" description="AI-powered job matching with semantic search, filters, alerts and one-click apply. Ships in Phase 4." />
}
