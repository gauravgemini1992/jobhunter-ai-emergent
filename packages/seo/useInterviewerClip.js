'use client'
// What the interviewer screens on the home page, /video-interview and /pricing share: which of the nine interviewers is shown, and the
// recorded clip of that interviewer saying their example line (public/interviewers/clips/, listed in packages/seo/interviewer-clips.js).
//
// A press on a button or on one of the nine small faces plays that interviewer's clip, with its own sound: the person on the screen and the
// voice you hear are one recording, so the mouth and the words always agree. Nothing is sent anywhere by this code, nothing is recorded, no
// microphone or camera is asked for, and sound starts only after a press. The clip is not fetched until then (preload="none" on the video; the
// picture of the face stands in for it).
//
// One <video> element is used for every interviewer and it is told what to play inside the press handler itself: Safari lets a page start
// sound only from the press that asked for it, so playing from a later render could be refused.
//
// A clip stops when the visitor presses Stop, picks another interviewer, scrolls the screen out of sight, hides the tab or leaves the page,
// and only one clip plays on a page at a time. An interviewer who has no clip (none has been made yet, or the file cannot be played) is still
// shown, with their line as text, and the page says when a clip could not be played.
//
// `people` is the nine interviewers as packages/seo/video-interviewers.js makes them. The server hands them over as data, so this file (which
// is sent to the browser) does not carry the roster of interviewers with it.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useInView } from '@/packages/seo/useInView'

// The one clip that may be playing on this page, whichever screen it belongs to: starting another stops it.
let stopThePlayingOne = null

export function useInterviewerClip({ people, initialId = 1 }) {
  const [selected, setSelected] = useState(initialId)
  const [speaking, setSpeaking] = useState(false)   // a clip is playing
  const [loading, setLoading] = useState(false)     // a press has been made and the clip has not started yet
  const [failed, setFailed] = useState(false)       // the last clip could not be played
  const [ready, setReady] = useState(false)         // the page's scripts are running, so the buttons mean something
  const videoRef = useRef(null)
  const rootRef = useRef(null)

  const hasClips = useMemo(() => people.some((p) => p.clip), [people])
  const person = people.find((p) => p.id === selected) || people[0]

  useEffect(() => { setReady(true) }, [])

  const halt = useCallback(() => {
    const el = videoRef.current
    if (el) { try { el.pause() } catch { /* nothing to stop */ } }
    setSpeaking(false)
    setLoading(false)
  }, [])

  // Show this interviewer and, when there is a clip of them, play it.
  const play = useCallback((id) => {
    const who = people.find((p) => p.id === id)
    if (!who) return
    setSelected(id)
    setFailed(false)
    const el = videoRef.current
    if (!who.clip || !el) { halt(); return }
    if (stopThePlayingOne && stopThePlayingOne !== halt) stopThePlayingOne()
    stopThePlayingOne = halt
    try { el.pause() } catch { /* not playing */ }
    if (el.getAttribute('src') !== who.clip.src) el.setAttribute('src', who.clip.src)
    else { try { el.currentTime = 0 } catch { /* not loaded yet: it starts at the beginning anyway */ } }
    setLoading(true)
    const started = el.play()
    if (started && typeof started.catch === 'function') {
      started.catch((error) => {
        if (error && error.name === 'AbortError') return // another press replaced this one
        setLoading(false)
        setSpeaking(false)
        setFailed(true)
      })
    }
  }, [people, halt])

  const toggle = useCallback(() => {
    if (speaking || loading) halt()
    else play(selected)
  }, [speaking, loading, halt, play, selected])

  // What the <video> reports. `pause` also fires when a clip reaches its end, just before `ended`; both mean it is no longer playing. A `pause`
  // that arrives after another press has already asked for the next clip (the element is no longer paused) belongs to the one it replaced.
  const handlers = useMemo(() => ({
    onPlaying: () => { setSpeaking(true); setLoading(false) },
    onWaiting: () => { setLoading(true) },
    onPause: (event) => {
      if (event?.currentTarget && event.currentTarget.paused === false) return
      setSpeaking(false)
      setLoading(false)
    },
    onEnded: () => { setSpeaking(false); setLoading(false) },
    onError: () => { setSpeaking(false); setLoading(false); setFailed(true) },
  }), [])

  // Out of sight, or the tab hidden: the clip stops.
  const inView = useInView(rootRef, { rootMargin: '240px 0px', initial: true })
  useEffect(() => { if (!inView) halt() }, [inView, halt])
  useEffect(() => {
    const onVisibility = () => { if (document.hidden) halt() }
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [halt])

  // Leaving the page: stop the sound, and let go of the one-at-a-time slot.
  useEffect(() => {
    const el = videoRef.current
    return () => {
      if (el) { try { el.pause() } catch { /* already gone */ } }
      if (stopThePlayingOne === halt) stopThePlayingOne = null
    }
  }, [halt])

  return { people, person, selected, speaking, loading, failed, ready, hasClips, videoRef, rootRef, handlers, play, stop: halt, toggle }
}
