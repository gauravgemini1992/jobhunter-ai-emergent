'use client'
// The interview screen on /video-interview and /pricing, as the page first has it: the first interviewer, still, with the line they would open
// with under it, and the caption (all of it drawn by the server, so it is in the page for a visitor without scripts and for a search engine).
// The live screen (packages/seo/InterviewerStage.jsx: moving faces, the nine portraits, the voice) is large, and nobody needs it before they
// reach it, so it is fetched only when the visitor scrolls within a screenful or so of it. Until then the page does not wait for it.
//
// The still and the live screen are the same markup (packages/seo/InterviewerStageView.jsx), so nothing changes size or moves when the live
// one takes over. If the live one cannot be loaded (a flaky connection), the still stays and the page carries on as it was.
//
// `person`, `lines` and `stillHtml` come from the server page: the first interviewer, the nine example lines (they size the box the line is in,
// see InterviewerLine.jsx) and the first interviewer's drawn face as markup. Passing them in keeps the code that draws a face
// (services/interview/avatar/internal/rig.js and looks.js) out of what this page ships to the browser until it is needed.
import { Component, Suspense, lazy, useMemo, useRef } from 'react'
import { cn } from '@/packages/utils/cn'
import InterviewerInitials from '@/packages/seo/InterviewerInitials'
import { InterviewerStageView, STAGE_FACE_CLASS } from '@/packages/seo/InterviewerStageView'
import { useNear } from '@/packages/seo/useInView'

const LiveStage = lazy(() => import('@/packages/seo/InterviewerStage'))

class Guard extends Component {
  constructor(props) { super(props); this.state = { failed: false } }
  static getDerivedStateFromError() { return { failed: true } }
  // The resting screen stays, and the failure is reported: an error that a boundary catches never reaches the browser's own error handler, so
  // the error monitor (Sentry, loaded only when it is configured; packages/ui/analytics/AnalyticsProviders.jsx) would not hear of it otherwise.
  // It is tagged, so a flaky connection that could not fetch the piece (a handful a day is normal) can be told apart from a real fault.
  componentDidCatch(error) { try { window.Sentry?.captureException?.(error, { tags: { area: 'lazy-interviewer-screen', screen: 'stage' } }) } catch { /* nothing more to do */ } }
  render() { return this.state.failed ? this.props.fallback : this.props.children }
}

function Resting({ person, lines, stillHtml }) {
  const html = useMemo(() => (stillHtml ? { __html: stillHtml } : null), [stillHtml])
  const face = html ? (
    <div
      aria-hidden="true"
      data-testid="stage-face-still"
      className={cn('relative shrink-0 overflow-hidden rounded-3xl border border-white/[0.1] bg-black/60 shadow-lg [&>svg]:block [&>svg]:h-full [&>svg]:w-full', STAGE_FACE_CLASS)}
      dangerouslySetInnerHTML={html}
    />
  ) : <div className={cn('overflow-hidden rounded-3xl border border-white/10', STAGE_FACE_CLASS)}><InterviewerInitials name={person.name} /></div>
  return <InterviewerStageView person={person} lines={lines} speaking={false} ready={false} sound noVoice={false} face={face} picker={null} />
}

// The waiting boundary exists only once the visitor is near. A boundary that was already showing the resting screen would keep it, hidden,
// beside the copy it shows while the live screen downloads; this way there is exactly one resting screen on the page at every moment.
export default function LazyInterviewerStage({ person, lines = [], stillHtml = '' }) {
  const rootRef = useRef(null)
  const near = useNear(rootRef)
  const resting = <Resting person={person} lines={lines} stillHtml={stillHtml} />
  return (
    <div ref={rootRef}>
      <Guard fallback={resting}>
        {near ? <Suspense fallback={resting}><LiveStage /></Suspense> : resting}
      </Guard>
    </div>
  )
}
