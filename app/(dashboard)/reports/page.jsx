import { EmptyState } from '@/packages/ui/feedback/EmptyState'
import { FileBarChart2 } from 'lucide-react'
export default function Page() {
  return <EmptyState icon={FileBarChart2} phase={8} title="Reports" description="Downloadable PDF reports with charts, sharing and history. Ships in Phase 8." />
}
