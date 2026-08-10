import { EmptyState } from '@/packages/ui/feedback/EmptyState'
import { ListChecks } from 'lucide-react'
export default function Page() {
  return <EmptyState icon={ListChecks} phase={5} title="Applications" description="Kanban pipeline for every application — wishlist, applied, interview, offer. Ships in Phase 5." />
}
