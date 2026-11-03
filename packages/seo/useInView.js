// True while an element is on the screen, or within `rootMargin` of it. Used by the interviewer screens so that a face stops being redrawn
// (and a line stops being spoken) once the visitor has scrolled away from it: a page full of other things should not keep a drawing busy.
//
// `initial` is what it says until the browser's observer has reported. It is true by default, so a component that is drawn on the server agrees
// with its first draw in the browser. The live interviewer screens are never drawn on the server (they are fetched once the visitor is near,
// which is after the page is up), so they pass false: a screen that is near but not yet within `rootMargin` then does not build a moving face
// only to swap it for a still one a moment later. A browser without IntersectionObserver (or an element that is not there) says true as soon
// as it is asked, so the face moves there as it always did.
import { useEffect, useState } from 'react'

export function useInView(ref, { rootMargin = '240px 0px', initial = true } = {}) {
  const [inView, setInView] = useState(initial)
  useEffect(() => {
    const element = ref.current
    if (!element || typeof IntersectionObserver === 'undefined') { setInView(true); return undefined }
    const observer = new IntersectionObserver((entries) => {
      const latest = entries[entries.length - 1]
      if (latest) setInView(latest.isIntersecting)
    }, { rootMargin })
    observer.observe(element)
    return () => observer.disconnect()
  }, [ref, rootMargin])
  return inView
}

// True once an element has come within `rootMargin` of the screen, and true for good after that. Used to load the interviewer screens only
// when the visitor is about to reach them (they are far down the page, and the code that draws and speaks for them is large), so the rest of
// the page is not made to wait for it. A browser without IntersectionObserver loads straight away: better late than never.
export function useNear(ref, { rootMargin = '700px 0px' } = {}) {
  const [near, setNear] = useState(false)
  useEffect(() => {
    const element = ref.current
    if (!element) return undefined
    if (typeof IntersectionObserver === 'undefined') { setNear(true); return undefined }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) { setNear(true); observer.disconnect() }
    }, { rootMargin })
    observer.observe(element)
    return () => observer.disconnect()
  }, [ref, rootMargin])
  return near
}
