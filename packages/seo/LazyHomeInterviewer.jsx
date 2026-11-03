'use client'
// The centre of the video scene on the home page, as the page first has it: the first interviewer on a plain tile, with the line they would
// open with under it, and the caption (all of it in the page's own HTML, so a search engine reads it). The live scene
// (packages/seo/HomeInterviewer.jsx: moving faces, the nine portraits, the voice) is large, and nobody needs it before they reach it, so it is
// fetched only when the visitor scrolls within a screenful or so of it. Until then the home page does not wait for it.
//
// The resting scene and the live one are the same markup (packages/seo/HomeInterviewerView.jsx), so nothing changes size or moves when the live
// one takes over. If the live one cannot be loaded (a flaky connection), the resting one stays and the page carries on as it was.
import { Component, Suspense, lazy, useMemo, useRef } from 'react'
import { cn } from '@/packages/utils/cn'
import InterviewerInitials from '@/packages/seo/InterviewerInitials'
import { HOME_TILE_CLASS, HomeInterviewerView } from '@/packages/seo/HomeInterviewerView'
import { useNear } from '@/packages/seo/useInView'
import { videoInterviewers } from '@/packages/seo/video-interviewers'

const LiveHome = lazy(() => import('@/packages/seo/HomeInterviewer'))

class Guard extends Component {
  constructor(props) { super(props); this.state = { failed: false } }
  static getDerivedStateFromError() { return { failed: true } }
  // The resting scene stays, and the failure is reported: an error that a boundary catches never reaches the browser's own error handler, so
  // the error monitor (Sentry, loaded only when it is configured; packages/ui/analytics/AnalyticsProviders.jsx) would not hear of it otherwise.
  // It is tagged, so a flaky connection that could not fetch the piece (a handful a day is normal) can be told apart from a real fault.
  componentDidCatch(error) { try { window.Sentry?.captureException?.(error, { tags: { area: 'lazy-interviewer-screen', screen: 'home' } }) } catch { /* nothing more to do */ } }
  render() { return this.state.failed ? this.props.fallback : this.props.children }
}

function Resting() {
  const people = useMemo(() => videoInterviewers(), [])
  const person = people[0]
  const face = <div className={cn('overflow-hidden rounded-3xl border border-white/10', HOME_TILE_CLASS)}><InterviewerInitials name={person.name} /></div>
  return <HomeInterviewerView person={person} lines={people.map((p) => p.line)} speaking={false} ready={false} sound noVoice={false} face={face} picker={null} />
}

// The waiting boundary exists only once the visitor is near. A boundary that was already showing the resting screen would keep it, hidden,
// beside the copy it shows while the live screen downloads; this way there is exactly one resting screen on the page at every moment.
export default function LazyHomeInterviewer() {
  const rootRef = useRef(null)
  const near = useNear(rootRef)
  const resting = <Resting />
  return (
    <div ref={rootRef} className="w-full">
      <Guard fallback={resting}>
        {near ? <Suspense fallback={resting}><LiveHome /></Suspense> : resting}
      </Guard>
    </div>
  )
}
