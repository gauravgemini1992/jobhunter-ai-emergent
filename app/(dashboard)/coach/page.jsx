import { EmptyState } from '@/packages/ui/feedback/EmptyState'
import { Sparkles } from 'lucide-react'
export default function Page() {
  return <EmptyState icon={Sparkles} phase={6} title="AI Career Coach" description="Chat with a context-aware career coach for resume, interview, salary and learning guidance. Ships in Phase 6." />
}
