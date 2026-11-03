// The choice and the sound behind the interviewer screens: which of the nine interviewers is selected, what that interviewer is saying, and the
// speech itself. Used by packages/seo/InterviewerStage.jsx (on /video-interview and /pricing) and by the video scene of the home page, so the
// pages cannot drift apart.
//
// Nothing here reaches the network, and neither does the voice. The voice is one of the voices installed on the visitor's own device
// (packages/voice/browser-provider.js with localOnly: a "network" voice, such as the Google voices in Chrome or the "Online" voices in Edge,
// would send the example line to the browser maker's servers, so it is never used), picked for each interviewer by
// services/interview/avatar/internal/voice-profile.js. The mouth follows the words through the in-house speech sync (lipsync.js). Sound
// starts only after a press. No microphone, no camera, no storage, no cookie.
//
// Whatever happens to the sound, the line is on the screen as text, and the face moves for as long as the line takes:
//   - no speech engine on the device: the face moves for the estimated length of the line;
//   - an engine that never starts, or a device with no voice of its own that can say it: after START_WAIT_MS at the latest the face carries
//     on silently for the rest of the estimated length, and `noVoice` says so, so the page can tell the visitor why nothing was heard;
//   - a voice that starts and never says it has ended is stopped after twice the expected time (and at least CAP_MIN_MS);
//   - a press while another interviewer talks (or Stop): the earlier one stands down at once, also when it is still waiting for the browser's
//     voice list (the provider asks `shouldSpeak` once the list is in), so a line the visitor already stopped is never heard afterwards.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createSpeechSync } from '@/services/interview/avatar/internal/lipsync.js'
import { voiceProfileForCharacter } from '@/services/interview/avatar/internal/voice-profile.js'
import { createBrowserVoiceProvider } from '@/packages/voice/browser-provider.js'
import { estimateSpeechMs, videoInterviewers } from '@/packages/seo/video-interviewers'

// A device that has a speech engine but never starts speaking is given this long before the face carries on silently.
export const START_WAIT_MS = 4000
// A voice that has started but never reports its end is stopped after twice the expected length, and never sooner than this.
export const CAP_MIN_MS = 8000
const CAP_EXTRA_MS = 4000

// What a screen reader is told while a line plays (spokenStatus) lives with the interviewers' text, so the screens can be drawn without this file.
export { spokenStatus } from '@/packages/seo/video-interviewers'

export function useInterviewerVoice({ initialId = 1 } = {}) {
  const people = useMemo(() => videoInterviewers(), [])
  const [selected, setSelected] = useState(people.some((p) => p.id === initialId) ? initialId : people[0].id)
  const [speaking, setSpeaking] = useState(false)
  const [ready, setReady] = useState(false)     // true once the page's scripts run: the buttons appear then, so nobody sees a button that does nothing
  const [sound, setSound] = useState(true)      // false when this browser has no speech engine
  const [noVoice, setNoVoice] = useState(false) // true when the last press played no voice (none on this device could say it), so the face moved in silence

  const controller = useMemo(() => createSpeechSync(), [])
  const providerRef = useRef(null)
  const soundRef = useRef(true)
  const runRef = useRef(0)         // numbers the presses: whatever started earlier sees the number has moved on and stands down
  const timerRef = useRef(0)       // the silent timer (no sound on this device), the wait for the voice to start and the cap on a voice that never ends
  // True while a line of ours is being spoken. Stopping one (Stop, scrolling away, a hidden tab) cancels the speech engine only when the line is
  // ours, because another part of the page may be using it. Pressing to hear a line does cut off whatever else is speaking: the provider cancels
  // before it speaks (it never stacks two voices), and the visitor asked to hear this one.
  const activeRef = useRef(false)
  const releaseRef = useRef(null)  // ends the wait of the press that is in flight, so a press that was stopped does not wait for ever

  const person = people.find((p) => p.id === selected) || people[0]

  const cancelEngine = useCallback(() => {
    try { providerRef.current?.cancelSpeak() } catch { /* nothing was speaking */ }
  }, [])

  const stop = useCallback(() => {
    const wasActive = activeRef.current
    activeRef.current = false
    runRef.current += 1
    clearTimeout(timerRef.current)
    const release = releaseRef.current
    releaseRef.current = null
    if (release) release()
    if (wasActive) cancelEngine()
    controller.cancel()
    setSpeaking(false)
  }, [controller, cancelEngine])

  useEffect(() => {
    const provider = createBrowserVoiceProvider()
    providerRef.current = provider
    const canSpeak = provider.capabilities().canSpeak
    soundRef.current = canSpeak
    setSound(canSpeak)
    setReady(true)
    // Chrome fills in its list of voices a moment after the page starts. Asking now means the first press does not have to wait for it.
    if (canSpeak) provider.voices().catch(() => { /* the list is asked for again at the press */ })
    // Nothing keeps talking in a tab nobody is looking at, or after the visitor has left the page.
    const onHidden = () => { if (document.hidden) stop() }
    document.addEventListener('visibilitychange', onHidden)
    return () => { document.removeEventListener('visibilitychange', onHidden); stop() }
  }, [stop])

  // One interviewer says their example line. `run` is this press; a later press (another interviewer, or Stop) makes this one stand down.
  const say = useCallback(async (id) => {
    const who = people.find((p) => p.id === id)
    if (!who) return
    const run = ++runRef.current
    const current = () => run === runRef.current
    clearTimeout(timerRef.current)
    const earlier = releaseRef.current
    releaseRef.current = null
    if (earlier) earlier()
    if (activeRef.current) cancelEngine()
    controller.cancel()
    activeRef.current = true
    setSelected(id)
    setSpeaking(true)
    setNoVoice(false)

    const finish = () => { if (current()) { activeRef.current = false; setSpeaking(false) } }
    // Without sound (no speech engine, or a voice that does not start) the face still moves for as long as the line would take, and the
    // line is on the screen: the mouth follows its own estimate from the text.
    const carryOnSilently = (afterMs) => { timerRef.current = setTimeout(finish, Math.max(1200, afterMs)) }
    if (!providerRef.current || !soundRef.current) { carryOnSilently(estimateSpeechMs(who.line)); return }

    let started = false
    let gaveUp = false
    const began = Date.now()
    let release = () => {}
    const settled = new Promise((resolve) => { release = resolve })
    releaseRef.current = release
    // The engine has not started within START_WAIT_MS (no voice, sound blocked, a slow list of voices): stop waiting for it. A line that is
    // still queued is removed, and one that has not been queued yet is dropped when the provider asks `shouldSpeak`.
    timerRef.current = setTimeout(() => {
      if (!current() || started) return
      gaveUp = true
      cancelEngine()
      release()
    }, START_WAIT_MS)

    providerRef.current.speak(who.line, {
      voiceProfile: voiceProfileForCharacter(id),
      localOnly: true,
      shouldSpeak: () => current() && !gaveUp,
      onStart: (info) => {
        if (!current() || gaveUp) return
        started = true
        clearTimeout(timerRef.current)
        controller.beginSpeech({ text: who.line, rate: info?.rate, voiceKey: info?.voiceKey })
        // A voice that has started but never says it has ended must not leave "Stop" showing for ever.
        timerRef.current = setTimeout(() => {
          if (!current()) return
          cancelEngine()
          controller.cancel()
          release()
        }, Math.max(CAP_MIN_MS, estimateSpeechMs(who.line) * 2 + CAP_EXTRA_MS))
      },
      // A line that has been replaced must not move the mouth of the one that replaced it.
      onBoundary: (event) => { if (current() && typeof event?.charIndex === 'number') controller.boundary(event.charIndex) },
      onEnd: () => { if (current()) controller.endSpeech() },
      onError: () => { if (current()) controller.cancel() },
    }).then(release, release) // refused by the browser (sound blocked, no engine): the face carries on silently below

    await settled
    if (!current()) return
    clearTimeout(timerRef.current)
    if (started) { finish(); return }
    setNoVoice(true)
    carryOnSilently(estimateSpeechMs(who.line) - (Date.now() - began))
  }, [controller, people, cancelEngine])

  const toggle = useCallback(() => { if (speaking) stop(); else say(selected) }, [speaking, stop, say, selected])

  return { people, person, selected, speaking, ready, sound, noVoice, controller, say, stop, toggle }
}
