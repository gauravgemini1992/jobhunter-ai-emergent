import { EmptyState } from '@/packages/ui/feedback/EmptyState'
import { BarChart3 } from 'lucide-react'
export default function Page() {
  return <EmptyState icon={BarChart3} phase={8} title="Analytics" description="Career growth, resume trends, application success rate, interview success rate. Ships in Phase 8." />
}
