'use client'
// True once the welcome step is out of the way (see welcome-state.js). The guided tour starts only when this is true, so it never
// narrates, navigates or highlights behind the welcome screen. If the welcome step never answers, it goes ahead after a while.
import { useEffect, useState } from 'react'
import { getWelcomeState, subscribeWelcomeState, isWelcomeOutOfTheWay, WELCOME_MAX_WAIT_MS } from './welcome-state.js'

export function useWelcomeClear(maxWaitMs = WELCOME_MAX_WAIT_MS) {
  const [state, setState] = useState(getWelcomeState())
  const [gaveUpWaiting, setGaveUpWaiting] = useState(false)
  useEffect(() => {
    setState(getWelcomeState())
    const stop = subscribeWelcomeState(setState)
    const timer = setTimeout(() => setGaveUpWaiting(true), maxWaitMs)
    return () => { stop(); clearTimeout(timer) }
  }, [maxWaitMs])
  return isWelcomeOutOfTheWay(state, gaveUpWaiting ? maxWaitMs : 0, maxWaitMs)
}
