// Interview Intelligence Rebuild (Part C, Sept 2026) — Interviewer Persona
// model. Governing spec: the 51-section "MASTER INTERVIEW INTELLIGENCE + REAL
// AI VIDEO INTERVIEW REBUILD" directive, sections 4-9, as narrowed by the
// user's own follow-up answers (Q1: build this now, in parallel with the
// recording-verification gate, since it has no dependency on recording/
// storage. Q3: generate 9 fictional interviewer identities myself).
//
// TWO DELIBERATELY SEPARATE CONCEPTS, per the governing spec:
//
//   1. CHARACTER IDENTITY (INTERVIEWER_CHARACTERS below) — who the
//      interviewer visually/personally IS. Fixed, small (9), consistent
//      across every session that character appears in. NEVER permanently
//      tied to a job title, seniority, department, or industry — the same
//      character plays a Recruiter Screen for one candidate and a VP
//      Executive round for another. This file only holds the IDENTITY
//      metadata (visual description for later asset generation + a small,
//      stable personality flavor). It does NOT hold or reference any actual
//      image/video asset yet — see `assetRef: null` below and the Part C
//      status note at the bottom of this file for why.
//
//   2. DYNAMIC PERSONA (generateInterviewerPersona()) — what role that
//      character is PLAYING in *this* interview: apparent seniority, role
//      context, industry context, interview type/round, difficulty,
//      communication style, warmth, follow-up style, technical depth. This
//      is recomputed fresh per session from the actual candidate/role/JD
//      context (via services/interview/role-profile.js) — never fixed per
//      character. A character's own personality is a small, CONSISTENT
//      flavor/nudge on top of this (so the same character feels like "the
//      same person" across sessions), never the primary driver.
//
// FAIRNESS (governing spec section 34, and this repo's pre-existing
// FORBIDDEN_EVALUATION_SIGNALS in video-session-model.js): nothing in this
// file is ever read by the scoring/evaluation engine. Character identity and
// persona exist ONLY for the interviewer's own presentation (what they look
// like, how they sound, how they react) — never as an input to how a
// candidate's answer is judged. The 9 characters' personality traits
// (warmth/follow-up tendency/technical-depth bias) are deliberately
// scrambled across age/gender/descent below — no visual attribute predicts a
// personality trait — specifically so nothing here could read as, or
// accidentally encode, a stereotype.
//
// Zero `@/`-aliased imports, zero AI calls, pure and synchronous — matching
// services/interview/role-profile.js and adaptive-engine.js's established
// style so this is smoke-testable with plain `node`
// (scripts/smoke-test-interviewer-persona.mjs) with no bundler/Mongo/AI key
// required. Deliberately does NOT import services/interview/config.js even
// for its DIFFICULTY_LEVELS constant — that file pulls in an `@/`-aliased
// systemConfigService import, which breaks plain-`node` smoke-testability
// (the same reason role-profile.js and adaptive-engine.js never import it
// either). The literal list below is kept in sync with it by hand.
const DIFFICULTY_LEVELS = ['beginner', 'intermediate', 'advanced'] // mirrors services/interview/config.js's DIFFICULTY_LEVELS

// -------- 1. Character identity roster --------
//
// Visual descriptors are written as real, specific image-generation briefs
// (per the governing spec's facial-realism/lip-sync requirements: clear
// eyes, natural proportions, front/near-front angle, professional lighting,
// no occlusion) so they can be handed directly to an image-generation step
// later. `assetRef` stays null until that generation actually happens and
// produces a real, reviewed asset — this file never fabricates a URL.
//
// Personality traits (warmth 1-5, followUpTendency, technicalDepthBias) are
// the character's own small, stable flavor — see generateInterviewerPersona
// below for how lightly these nudge the session-specific persona. They are
// deliberately NOT correlated with age/gender/descent (see header note).
export const INTERVIEWER_CHARACTERS = [
  {
    id: 1,
    slug: 'interviewer-01',
    displayName: 'Amara O.',
    visual: {
      ageRange: '30-35',
      genderPresentation: 'woman',
      descent: 'Black / West African',
      hair: 'short natural curls, dark brown',
      distinguishing: 'warm brown eyes, small gold stud earrings, no glasses',
      attire: 'charcoal blazer over a cream blouse',
      framing: 'head-and-shoulders, front-facing, eye-level camera, soft studio lighting, neutral professional background',
    },
    personality: { baseWarmth: 4, baseFollowUpTendency: 'balanced', baseTechnicalDepthBias: 0, baseCommunicationStyle: 'warm and conversational — puts candidates at ease before digging in' },
    assetRef: null,
  },
  {
    id: 2,
    slug: 'interviewer-02',
    displayName: 'Rajiv M.',
    visual: {
      ageRange: '43-48',
      genderPresentation: 'man',
      descent: 'South Asian',
      hair: 'short black hair, light grey at the temples, neatly trimmed beard',
      distinguishing: 'rectangular wire-frame glasses',
      attire: 'navy suit, open-collar white shirt',
      framing: 'head-and-shoulders, front-facing, eye-level camera, soft studio lighting, neutral professional background',
    },
    personality: { baseWarmth: 3, baseFollowUpTendency: 'probing', baseTechnicalDepthBias: 1, baseCommunicationStyle: 'measured and precise — presses gently for specifics' },
    assetRef: null,
  },
  {
    id: 3,
    slug: 'interviewer-03',
    displayName: 'Yuki T.',
    visual: {
      ageRange: '27-31',
      genderPresentation: 'woman',
      descent: 'East Asian',
      hair: 'shoulder-length straight black hair, center part',
      distinguishing: 'minimal jewelry, clean matte makeup',
      attire: 'slate-grey tailored blazer',
      framing: 'head-and-shoulders, front-facing, eye-level camera, soft studio lighting, neutral professional background',
    },
    personality: { baseWarmth: 3, baseFollowUpTendency: 'gentle', baseTechnicalDepthBias: 0, baseCommunicationStyle: 'calm and structured — walks candidates through each step clearly' },
    assetRef: null,
  },
  {
    id: 4,
    slug: 'interviewer-04',
    displayName: 'Peter H.',
    visual: {
      ageRange: '50-55',
      genderPresentation: 'man',
      descent: 'White / Caucasian',
      hair: 'short, greying, receding at the temples, clean-shaven',
      distinguishing: 'light smile lines',
      attire: 'charcoal suit, no tie, top button open',
      framing: 'head-and-shoulders, front-facing, eye-level camera, soft studio lighting, neutral professional background',
    },
    personality: { baseWarmth: 4, baseFollowUpTendency: 'gentle', baseTechnicalDepthBias: -1, baseCommunicationStyle: 'relaxed and encouraging — explicitly tells candidates to take their time' },
    assetRef: null,
  },
  {
    id: 5,
    slug: 'interviewer-05',
    displayName: 'Camila R.',
    visual: {
      ageRange: '33-37',
      genderPresentation: 'woman',
      descent: 'Latina',
      hair: 'long dark wavy hair, side part',
      distinguishing: 'thin gold necklace',
      attire: 'blazer over a plain blouse, sleeves rolled once',
      framing: 'head-and-shoulders, front-facing, eye-level camera, soft studio lighting, neutral professional background',
    },
    personality: { baseWarmth: 3, baseFollowUpTendency: 'probing', baseTechnicalDepthBias: 1, baseCommunicationStyle: 'direct and efficient — gets to the point quickly, values concise answers' },
    assetRef: null,
  },
  {
    id: 6,
    slug: 'interviewer-06',
    displayName: 'Jamal B.',
    visual: {
      ageRange: '27-30',
      genderPresentation: 'man',
      descent: 'Black / African American',
      hair: 'short fade haircut, clean-shaven',
      distinguishing: 'friendly open expression, no accessories',
      attire: 'smart-casual — unstructured blazer over a crew-neck top',
      framing: 'head-and-shoulders, front-facing, eye-level camera, soft studio lighting, neutral professional background',
    },
    personality: { baseWarmth: 5, baseFollowUpTendency: 'balanced', baseTechnicalDepthBias: 0, baseCommunicationStyle: 'energetic and approachable — genuinely curious about the candidate\'s story' },
    assetRef: null,
  },
  {
    id: 7,
    slug: 'interviewer-07',
    displayName: 'Leila H.',
    visual: {
      ageRange: '40-45',
      genderPresentation: 'woman',
      descent: 'Middle Eastern / South Asian',
      hair: 'wears a dark grey hijab, professional style',
      distinguishing: 'clean, minimal makeup, no glasses',
      attire: 'tailored blazer',
      framing: 'head-and-shoulders, front-facing, eye-level camera, soft studio lighting, neutral professional background',
    },
    personality: { baseWarmth: 3, baseFollowUpTendency: 'probing', baseTechnicalDepthBias: 1, baseCommunicationStyle: 'formal and rigorous — expects a structured, evidence-backed answer' },
    assetRef: null,
  },
  {
    id: 8,
    slug: 'interviewer-08',
    displayName: 'Daniel K.',
    visual: {
      ageRange: '33-37',
      genderPresentation: 'man',
      descent: 'East Asian',
      hair: 'short modern textured cut',
      distinguishing: 'thin black-frame glasses',
      attire: 'smart-casual quarter-zip over a collared shirt',
      framing: 'head-and-shoulders, front-facing, eye-level camera, soft studio lighting, neutral professional background',
    },
    personality: { baseWarmth: 4, baseFollowUpTendency: 'gentle', baseTechnicalDepthBias: 0, baseCommunicationStyle: 'thoughtful and curious — asks "why" more than "what"' },
    assetRef: null,
  },
  {
    id: 9,
    slug: 'interviewer-09',
    displayName: 'Susan W.',
    visual: {
      ageRange: '48-53',
      genderPresentation: 'woman',
      descent: 'White / Caucasian',
      hair: 'shoulder-length, blonde blending to grey, blown out straight',
      distinguishing: 'pearl stud earrings',
      attire: 'structured blazer, statement necklace',
      framing: 'head-and-shoulders, front-facing, eye-level camera, soft studio lighting, neutral professional background',
    },
    personality: { baseWarmth: 3, baseFollowUpTendency: 'balanced', baseTechnicalDepthBias: -1, baseCommunicationStyle: 'polished and even-handed — formal, but consistently fair' },
    assetRef: null,
  },
]

export function getCharacterById(id) {
  return INTERVIEWER_CHARACTERS.find((c) => c.id === id) || null
}

// -------- 2. Deterministic rotation --------
//
// The governing spec's exact formula, verbatim: ((interviewNumber - 1) % 9)
// + 1. `interviewNumber` is the candidate's own Nth interview overall (1 =
// their first ever interview on the platform), NOT a global counter — the
// caller (InterviewSession creation) is responsible for computing and then
// PERSISTING the result on the session; this function is pure and must be
// called at most once per session, at creation, never re-rolled on refresh/
// resume/mid-interview (the governing spec's explicit requirement).
export function resolveInterviewerForNumber(interviewNumber) {
  const n = Number.isFinite(interviewNumber) && interviewNumber >= 1 ? Math.floor(interviewNumber) : 1
  const id = ((n - 1) % INTERVIEWER_CHARACTERS.length) + 1
  return getCharacterById(id)
}

// -------- 3. Dynamic persona generation --------

const ROUND_ALIASES = {
  hr_screen: 'hr_screen', hr: 'hr_screen', recruiter_screen: 'recruiter_screen', screen: 'hr_screen',
  hiring_manager: 'hiring_manager', behavioral: 'behavioral', technical: 'technical', functional: 'functional',
  case_study: 'case_study', scenario: 'scenario', leadership: 'leadership', executive: 'executive', final_round: 'final_round', final: 'final_round',
}

function normalizeRound(round) {
  const key = String(round || '').trim().toLowerCase().replace(/[\s-]+/g, '_')
  return ROUND_ALIASES[key] || null // null = unrecognized; callers get a sensible generic default, never a throw
}

function clamp(n, min, max) { return Math.min(max, Math.max(min, n)) }

const SENIORITY_LABELS = ['', 'Entry / Intern', 'Mid-Level', 'Senior', 'Staff / Lead / Principal', 'Manager / Director / Executive']

function seniorityLevelToPersona(level) {
  const l = clamp(Math.round(level) || 2, 1, 5)
  return { level: l, label: SENIORITY_LABELS[l] }
}

// A round-appropriate interviewer seniority. Some rounds have a fixed
// interviewer seniority regardless of candidate level (an HR/Recruiter
// screen, or a true Executive/Final round); everything else scales relative
// to the CANDIDATE's own resolved seniority (services/interview/
// role-profile.js), because a credible interviewer for that round is
// typically at or above the candidate's level.
function resolveApparentSeniority(round, candidateLevel) {
  const level = clamp(Number.isFinite(candidateLevel) ? candidateLevel : 2, 1, 5)
  switch (round) {
    case 'hr_screen':
    case 'recruiter_screen':
      return seniorityLevelToPersona(2) // a Talent Acquisition professional, not scaled to candidate seniority
    case 'executive':
    case 'final_round':
      return seniorityLevelToPersona(5)
    case 'leadership':
      return seniorityLevelToPersona(Math.max(level + 1, 4))
    case 'technical':
    case 'functional':
    case 'case_study':
    case 'scenario':
      return seniorityLevelToPersona(Math.max(level, 2)) // a credible peer-to-senior technical evaluator
    case 'hiring_manager':
    case 'behavioral':
      return seniorityLevelToPersona(level + 1)
    default:
      return seniorityLevelToPersona(level + 1) // unrecognized round: same safe default as hiring_manager
  }
}

function resolveRoleContext(roleProfile, round) {
  const family = roleProfile?.role_family?.label || 'General / Specialist'
  if (round === 'hr_screen' || round === 'recruiter_screen') return 'Talent Acquisition / People'
  if (round === 'executive' || round === 'final_round') return `${family} leadership`
  return family
}

const FOLLOW_UP_ORDER = ['gentle', 'balanced', 'probing']

function resolveFollowUpStyle(character, difficulty) {
  let idx = FOLLOW_UP_ORDER.indexOf(character.personality.baseFollowUpTendency)
  if (idx < 0) idx = 1
  if (difficulty === 'advanced') idx = Math.min(idx + 1, FOLLOW_UP_ORDER.length - 1)
  if (difficulty === 'beginner') idx = Math.max(idx - 1, 0)
  return FOLLOW_UP_ORDER[idx]
}

function resolveWarmth(character, round) {
  let w = character.personality.baseWarmth
  if (round === 'hr_screen' || round === 'recruiter_screen') w += 1
  if (round === 'executive' || round === 'final_round') w -= 1
  return clamp(w, 1, 5)
}

const TECH_DEPTH_LABELS = ['none', 'low', 'moderate', 'high', 'expert']
const TECH_DEPTH_BASE_BY_TYPE = { technical: 3, functional: 3, case_study: 2.5, scenario: 2, behavioral: 0.5, hr: 0 }

function resolveTechnicalDepth({ interviewType, roleProfile, character }) {
  const base = TECH_DEPTH_BASE_BY_TYPE[String(interviewType || '').toLowerCase()] ?? 1
  const seniorityLift = Math.max(0, (roleProfile?.seniority?.level || 2) - 3) * 0.5
  const idx = clamp(Math.round(base + seniorityLift + (character.personality.baseTechnicalDepthBias || 0)), 0, TECH_DEPTH_LABELS.length - 1)
  return TECH_DEPTH_LABELS[idx]
}

/**
 * Generate the session-specific interviewer persona: what the assigned
 * character is PLAYING in this one interview. Pure, synchronous, zero AI
 * calls — every field is deterministic given the inputs, so it can be
 * recomputed identically on refresh/resume (never re-rolled — only the
 * CHARACTER is fixed at session creation via resolveInterviewerForNumber();
 * this function may safely be called again with the same inputs at any
 * point and will return the same persona).
 *
 * @param {object} input
 * @param {number} input.interviewNumber - the candidate's Nth interview overall (>=1)
 * @param {object} [input.roleProfile] - output of role-profile.js's resolveRoleProfile()
 * @param {string} [input.interviewType] - 'technical'|'behavioral'|'hr'|'scenario'|'functional'|'case_study' (unrecognized values degrade gracefully)
 * @param {string} [input.interviewRound] - 'hr_screen'|'recruiter_screen'|'hiring_manager'|'behavioral'|'technical'|'functional'|'case_study'|'scenario'|'leadership'|'executive'|'final_round'
 * @param {string} [input.difficulty] - one of config.js's DIFFICULTY_LEVELS ('beginner'|'intermediate'|'advanced')
 */
export function generateInterviewerPersona({ interviewNumber, roleProfile, interviewType, interviewRound, difficulty } = {}) {
  const character = resolveInterviewerForNumber(interviewNumber)
  const round = normalizeRound(interviewRound) || 'hiring_manager' // unrecognized round: safest generic default, never a throw
  const normalizedDifficulty = DIFFICULTY_LEVELS.includes(difficulty) ? difficulty : 'intermediate'
  const normalizedType = String(interviewType || '').trim().toLowerCase() || 'behavioral'

  return {
    character: { id: character.id, slug: character.slug, displayName: character.displayName, visual: character.visual, assetRef: character.assetRef },
    apparentSeniority: resolveApparentSeniority(round, roleProfile?.seniority?.level),
    roleContext: resolveRoleContext(roleProfile, round),
    industryContext: roleProfile?.industry?.label || 'General / Unclassified',
    interviewType: normalizedType,
    interviewRound: round,
    difficulty: normalizedDifficulty,
    communicationStyle: character.personality.baseCommunicationStyle,
    warmth: resolveWarmth(character, round),
    followUpStyle: resolveFollowUpStyle(character, normalizedDifficulty),
    technicalDepth: resolveTechnicalDepth({ interviewType: normalizedType, roleProfile, character }),
    generated_at: new Date().toISOString(),
  }
}

// -------- 4. Facial expression state --------
//
// The governing spec's explicit 12-state set, state-driven (never
// timer-based or looping — see Section 43's render-loop warning, which this
// file respects by being a pure state SELECTOR only: nothing here schedules
// anything, sets an interval, or drives animation frames. The actual
// avatar-provider integration (deferred — see status note below) is
// responsible for turning a selected expression into real facial motion
// without polling this on a timer.
export const INTERVIEWER_EXPRESSIONS = [
  'NEUTRAL_LISTENING', 'ENGAGED', 'THINKING', 'CURIOUS', 'ACKNOWLEDGING',
  'IMPRESSED', 'CONCERNED', 'SKEPTICAL', 'CLARIFYING', 'SUPPORTIVE', 'SERIOUS', 'SPEAKING',
]

// Maps a conversation-engine EVENT (never candidate appearance, never a
// score) to a suggested expression. Deliberately forgiving toward the
// candidate: a weak/vague answer never maps to a negative-reading
// expression (SKEPTICAL/CONCERNED) — those are reserved for a genuine,
// evidence-based contradiction the conversation memory has actually
// detected, never for ordinary answer quality. This mirrors the governing
// spec's "never punish 'I don't know'" and fairness requirements.
export function suggestExpression(event) {
  switch (event?.kind) {
    case 'interviewer_speaking': return 'SPEAKING'
    case 'candidate_speaking_start': return 'NEUTRAL_LISTENING'
    case 'candidate_speaking_long_pause': return 'ENGAGED'
    case 'interviewer_processing': return 'THINKING'
    case 'answer_strong': return 'IMPRESSED'
    case 'answer_weak': return 'SUPPORTIVE'
    case 'answer_vague_or_evasive': return 'CURIOUS'
    case 'answer_contradiction_detected': return 'CLARIFYING'
    case 'candidate_asked_clarification': return 'ACKNOWLEDGING'
    case 'candidate_off_topic': return 'ENGAGED'
    case 'conversation_ending': return 'ACKNOWLEDGING'
    case 'serious_topic': return 'SERIOUS'
    case 'candidate_claim_dubious': return 'SKEPTICAL'
    default: return 'NEUTRAL_LISTENING'
  }
}

// -------- Part C status note --------
// DONE here: character identity roster (9), deterministic rotation formula,
// dynamic persona generation, facial-expression state selection.
// DEFERRED, deliberately, per the user's own Q1/Q3 sequencing instructions:
//   - Actual image/video asset generation for the 9 characters (assetRef
//     stays null until that happens and is reviewed).
//   - InterviewAvatarProvider / Simli integration (Q1: "do not finalize the
//     real-time avatar integration until the recording/storage foundation is
//     verified"). This file is written so that integration can consume
//     `character` + the persona fields directly, without any change here.
