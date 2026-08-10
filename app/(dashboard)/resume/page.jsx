import { EmptyState } from '@/packages/ui/feedback/EmptyState'
import { FileText } from 'lucide-react'
export default function Page() {
  return <EmptyState icon={FileText} phase={2} title="Resume Intelligence" description="Upload, parse, analyze, rewrite and export your resume with AI. Ships in Phase 2." />
}
