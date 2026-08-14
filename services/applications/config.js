// v3.1.7 — Application Intelligence Platform CONFIG.
// Everything about the application pipeline is defined here. Adding a new
// stage / reminder rule / analytics threshold is a config-only change.
//
// Backwards compatibility: legacy `APPLICATION_STATUS` (in packages/config/constants)
// remains active. STAGE_ALIASES maps every legacy status to its v3.1.7 stage,
// and vice versa, so existing rows continue to render correctly under both
// APIs.
import { systemConfigService } from '@/services/config/system.config.service'

// ---- 13 canonical stages (spec) ----
export const APPLICATION_STAGES = [
  'saved',
  'applied',
  'recruiter_viewed',
  'screening',
  'hr_interview',
  'technical_interview',
  'assignment',
  'manager_round',
  'final_round',
  'offer',
  'accepted',
  'rejected',
  'withdrawn',
]

export const STAGE_LABELS = {
  saved:                'Saved',
  applied:              'Applied',
  recruiter_viewed:     'Recruiter Viewed',
  screening:            'Screening',
  hr_interview:         'HR Interview',
  technical_interview:  'Technical Interview',
  assignment:           'Assignment',
  manager_round:        'Manager Round',
  final_round:          'Final Round',
  offer:                'Offer',
  accepted:             'Accepted',
  rejected:             'Rejected',
  withdrawn:            'Withdrawn',
}

// ---- Legacy <-> v3.1.7 mapping (backward compat) ----
export const STAGE_ALIASES = {
  // v3.1.7 -> legacy
  saved:                'saved',
  applied:              'applied',
  recruiter_viewed:     'recruiter_contacted',
  screening:            'assessment',
  hr_interview:         'hr',
  technical_interview:  'interview_r1',
  assignment:           'assessment',
  manager_round:        'manager',
  final_round:          'interview_r2',
  offer:                'offer',
  accepted:             'accepted',
  rejected:             'rejected',
  withdrawn:            'archived',
}
export const LEGACY_TO_STAGE = {
  wishlist:             'saved',
  saved:                'saved',
  applied:              'applied',
  recruiter_contacted:  'recruiter_viewed',
  assessment:           'screening',
  interview_r1:         'technical_interview',
  interview_r2:         'final_round',
  manager:              'manager_round',
  hr:                   'hr_interview',
  offer:                'offer',
  accepted:             'accepted',
  rejected:             'rejected',
  archived:             'withdrawn',
}

export function toLegacyStatus(stage) { return STAGE_ALIASES[stage] || 'wishlist' }
export function fromLegacyStatus(status) { return LEGACY_TO_STAGE[status] || 'saved' }

// ---- Transition matrix (from -> [allowed to]) ----
export const DEFAULT_TRANSITIONS = {
  saved:                ['applied', 'withdrawn'],
  applied:              ['recruiter_viewed', 'screening', 'rejected', 'withdrawn'],
  recruiter_viewed:     ['screening', 'hr_interview', 'technical_interview', 'rejected', 'withdrawn'],
  screening:            ['hr_interview', 'technical_interview', 'assignment', 'rejected', 'withdrawn'],
  hr_interview:         ['technical_interview', 'assignment', 'manager_round', 'final_round', 'offer', 'rejected', 'withdrawn'],
  technical_interview:  ['assignment', 'manager_round', 'final_round', 'offer', 'rejected', 'withdrawn'],
  assignment:           ['manager_round', 'final_round', 'technical_interview', 'rejected', 'withdrawn'],
  manager_round:        ['final_round', 'offer', 'rejected', 'withdrawn'],
  final_round:          ['offer', 'rejected', 'withdrawn'],
  offer:                ['accepted', 'rejected', 'withdrawn'],
  accepted:             [],
  rejected:             ['saved'],
  withdrawn:            ['saved'],
}

// ---- Reminder rules ----
// Each rule fires when the application MOVES INTO a stage. `hours_after` is
// the offset from the transition timestamp; the reminder is queued into the
// application_reminders collection and picked up by the scheduler hook.
export const DEFAULT_REMINDER_RULES = [
  { on_stage: 'applied',              type: 'recruiter_followup',  hours_after: 24 * 7,  message: 'Follow up with the recruiter if you have not heard back in a week.' },
  { on_stage: 'recruiter_viewed',     type: 'recruiter_followup',  hours_after: 24 * 3,  message: 'Send a value-add message to the recruiter after they viewed your profile.' },
  { on_stage: 'screening',            type: 'status_review',       hours_after: 24 * 5,  message: 'Check screening status.' },
  { on_stage: 'hr_interview',         type: 'interview_prep',      hours_after: -24,     message: 'Rehearse two behavioural stories before the HR interview.' },
  { on_stage: 'technical_interview',  type: 'interview_prep',      hours_after: -24,     message: 'Run a mock technical interview 24h before the round.' },
  { on_stage: 'assignment',           type: 'personal_reminder',   hours_after: 24 * 3,  message: 'Submit the take-home assignment before the deadline.' },
  { on_stage: 'manager_round',        type: 'interview_prep',      hours_after: -24,     message: 'Prepare 3 leadership stories tailored to the manager round.' },
  { on_stage: 'final_round',          type: 'interview_prep',      hours_after: -24,     message: 'Prepare 5 questions to ask the hiring manager in the final round.' },
  { on_stage: 'offer',                type: 'offer_review',        hours_after: 24 * 2,  message: 'Review the offer letter, negotiate if needed, and respond within the deadline.' },
]

// ---- Analytics thresholds (used to grade a user's funnel) ----
export const DEFAULT_ANALYTICS_THRESHOLDS = {
  healthy_interview_rate: 0.20,    // 20% applied -> at least one interview stage
  healthy_offer_rate:     0.05,    // 5% applied -> offer
  low_ats_score:          60,      // avg below this is flagged
  low_interview_readiness:55,      // avg below this is flagged
}

// ---- Document kinds ----
export const DOCUMENT_KINDS = [
  'resume_pdf', 'resume_docx', 'cover_letter', 'certificate', 'offer_letter', 'assignment', 'other',
]

// ---- Event catalogue for timeline ----
export const TIMELINE_EVENT_TYPES = [
  'created', 'stage_changed', 'note_added',
  'resume_linked', 'ats_linked', 'cover_letter_linked', 'roadmap_linked', 'interview_linked',
  'document_added', 'document_removed',
  'reminder_created', 'reminder_completed', 'reminder_dismissed',
  'interview_scheduled', 'interview_completed', 'offer_received', 'offer_accepted', 'offer_rejected',
  'follow_up_sent',
  'custom',
]

// ---- Reminder statuses ----
export const REMINDER_STATES = ['pending', 'sent', 'completed', 'dismissed', 'snoozed']

// ---- Runtime accessor (Mongo overrides > defaults) ----
async function _cfg(key, def) {
  const v = await systemConfigService.get(key, null)
  if (v == null) return def
  if (Array.isArray(def)) return Array.isArray(v) ? v : def
  if (typeof def === 'object') return typeof v === 'object' ? { ...def, ...v } : def
  return v
}

export const appConfig = {
  async stages() { return _cfg('application_stages', APPLICATION_STAGES) },
  async transitions() { return _cfg('application_transitions', DEFAULT_TRANSITIONS) },
  async reminderRules() { return _cfg('application_reminder_rules', DEFAULT_REMINDER_RULES) },
  async analyticsThresholds() { return _cfg('application_analytics_thresholds', DEFAULT_ANALYTICS_THRESHOLDS) },
  async documentKinds() { return _cfg('application_document_kinds', DOCUMENT_KINDS) },
  async timelineEvents() { return _cfg('application_timeline_events', TIMELINE_EVENT_TYPES) },
  async snapshot() {
    const [stages, transitions, reminderRules, analyticsThresholds, documentKinds, timelineEvents] = await Promise.all([
      this.stages(), this.transitions(), this.reminderRules(), this.analyticsThresholds(), this.documentKinds(), this.timelineEvents(),
    ])
    return {
      version: 'v3.1.7',
      stages, stage_labels: STAGE_LABELS,
      transitions, reminder_rules: reminderRules,
      analytics_thresholds: analyticsThresholds,
      document_kinds: documentKinds, timeline_events: timelineEvents,
      reminder_states: REMINDER_STATES,
      legacy_status_map: LEGACY_TO_STAGE,
    }
  },
}

export async function isTransitionAllowed(from, to) {
  if (!from) return true // first stage set is always allowed.
  if (from === to) return true
  const map = await appConfig.transitions()
  const allowed = map[from] || []
  return allowed.includes(to)
}
