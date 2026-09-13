'use client'
import { useEffect, useState } from 'react'
import { Brain, Loader2 } from 'lucide-react'
import { AdminSectionHeader } from '@/packages/ui/admin/primitives'
import { ConfigNumberGroup, ConfigReadOnlyList } from '@/packages/ui/admin/primitives'
import { Badge } from '@/components/ui/badge'

// P0-10 (part 1/3) — Interview Intelligence config, exposing
// services/interview/config.js's `interviewConfig` (v3.1.6). Every group
// below is read from GET /api/interview/config and, for the numeric
// groups, written back through the existing, already-admin-gated
// POST /api/admin/config — zero new backend work, per the Platform Gap
// Report (docs/audits/10-PLATFORM-GAP-REPORT.md, P0-10).
export default function InterviewConfigPage() {
  const [cfg, setCfg] = useState(null)
  const [loading, setLoading] = useState(true)

  const load = async () => {
    setLoading(true)
    try { const r = await fetch('/api/interview/config', { cache: 'no-store' }); if (r.ok) setCfg(await r.json()) } finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  if (loading) return <div className="flex items-center gap-2 text-muted-foreground py-16 justify-center"><Loader2 className="w-4 h-4 animate-spin" /> Loading interview config…</div>
  if (!cfg) return <div className="text-sm text-muted-foreground py-16 text-center">Could not load interview config.</div>

  return (
    <div className="space-y-6">
      <AdminSectionHeader
        title="Interview Config"
        subtitle="Deterministic rubric/readiness weights, thresholds and prep hours behind the Interview engine. Changes apply on the next request, no redeploy."
        icon={Brain}
        right={<Badge className="bg-purple-500/15 text-purple-300 border-purple-500/30">{cfg.version}</Badge>}
      />

      <ConfigNumberGroup
        title="Rubric weights"
        description="Deterministic per-answer evaluation weights (services/interview/rubrics.js consumes these). Should sum to 1.00."
        configKey="interview_rubric_weights"
        values={cfg.rubric_weights}
        showSum
      />

      <ConfigNumberGroup
        title="Readiness weights"
        description="How each dimension composes into the overall Readiness score. Should sum to 1.00."
        configKey="interview_readiness_weights"
        values={cfg.readiness_weights}
        showSum
      />

      <div className="grid md:grid-cols-2 gap-4">
        <ConfigNumberGroup
          title="Priority thresholds"
          description="Score below each threshold escalates a prep-plan item's priority (critical / high / medium)."
          configKey="interview_priority_thresholds"
          values={cfg.priority_thresholds}
        />
        <ConfigNumberGroup
          title="Prep hours by difficulty"
          description="Estimated prep hours shown to the candidate, per difficulty tier."
          configKey="interview_prep_hours"
          values={cfg.prep_hours}
        />
      </div>

      <ConfigNumberGroup
        title="Difficulty multipliers"
        description="Multiplies rubric scoring by session difficulty before it feeds Readiness."
        configKey="interview_difficulty_multipliers"
        values={cfg.difficulty_multipliers}
      />

      <div className="grid md:grid-cols-2 gap-4">
        <ConfigReadOnlyList
          title="Question categories"
          description={`${cfg.categories?.length || 0} categories the question bank draws from.`}
          items={cfg.categories}
          sourceHint="services/interview/config.js — QUESTION_CATEGORIES"
        />
        <ConfigReadOnlyList
          title="Difficulty tiers"
          description="Session difficulty levels."
          items={cfg.difficulties}
          sourceHint="services/interview/config.js — DIFFICULTY_LEVELS"
        />
      </div>
    </div>
  )
}
