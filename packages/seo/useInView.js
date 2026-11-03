// True while an element is on the screen, or within `rootMargin` of it. Used by the interviewer screens so that a recorded clip stops playing
// (and its sound stops) once the visitor has scrolled away from it: a page full of other things should not keep talking behind the visitor.
//
// `initial` is what it says until the browser's observer has reported. It is true by default, so a component that is drawn on the server agrees
// with its first draw in the browser. A browser without IntersectionObserver (or an element that is not there) says true as soon as it is
// asked, so nothing is ever stopped there for a reason it cannot measure.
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
