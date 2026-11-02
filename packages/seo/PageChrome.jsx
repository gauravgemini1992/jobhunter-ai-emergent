'use client'
// Small interactive pieces shared by the public policy pages, the Pricing page, the Contact page and the site footer.
//
// Every piece only ADDS behaviour to words the server has already drawn: the Terms, the plans, the answers are all in the HTML that
// comes from the server, so a visitor without JavaScript, a search engine and a payment provider's reviewer still get the whole
// page. Nothing here hides text until it is scrolled to (a full-page screenshot, and a crawler, must see everything).
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { ArrowUp, Check, ChevronDown, Copy, ListTree } from 'lucide-react'

// ---------------------------------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------------------------------

// True while the media query matches. `serverValue` is what the server HTML assumes, so the first paint never flickers.
export function useMediaQuery(query, serverValue = false) {
  const subscribe = useCallback((notify) => {
    if (typeof window === 'undefined' || !window.matchMedia) return () => {}
    const list = window.matchMedia(query)
    list.addEventListener('change', notify)
    return () => list.removeEventListener('change', notify)
  }, [query])
  const read = () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(query).matches : serverValue)
  return useSyncExternalStore(subscribe, read, () => serverValue)
}

function prefersReducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

// Calls `fn` at most once per animation frame while the page scrolls or resizes (and once now).
function useOnScroll(fn, deps) {
  useEffect(() => {
    let frame = 0
    const run = () => { frame = 0; fn() }
    const queue = () => { if (!frame) frame = window.requestAnimationFrame(run) }
    run()
    window.addEventListener('scroll', queue, { passive: true })
    window.addEventListener('resize', queue)
    return () => {
      if (frame) window.cancelAnimationFrame(frame)
      window.removeEventListener('scroll', queue)
      window.removeEventListener('resize', queue)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
}

export function scrollToId(id) {
  const el = typeof document !== 'undefined' ? document.getElementById(id) : null
  if (!el) return false
  el.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' })
  try { window.history.replaceState(null, '', `#${id}`) } catch { /* the address bar is only a convenience */ }
  return true
}

// ---------------------------------------------------------------------------------------------------------------------
// Reading progress bar (top of the screen) and "back to top"
// ---------------------------------------------------------------------------------------------------------------------

export function ReadingProgress() {
  const bar = useRef(null)
  useOnScroll(() => {
    const doc = document.documentElement
    const max = doc.scrollHeight - window.innerHeight
    const done = max > 0 ? Math.min(1, Math.max(0, window.scrollY / max)) : 0
    if (bar.current) bar.current.style.transform = `scaleX(${done})`
  }, [])
  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-x-0 top-0 z-[60] h-[3px]">
      <div
        ref={bar}
        data-testid="reading-bar"
        className="h-full origin-left bg-gradient-to-r from-[#FFE4A8] via-[#F5C97B] to-[#A88BFA] shadow-[0_0_14px_rgba(245,201,123,0.65)]"
        style={{ transform: 'scaleX(0)' }}
      />
    </div>
  )
}

export function BackToTop({ className = '' }) {
  const [shown, setShown] = useState(false)
  useOnScroll(() => setShown(window.scrollY > 900), [])
  return (
    <button
      type="button"
      aria-label="Back to top"
      aria-hidden={!shown}
      tabIndex={shown ? 0 : -1}
      onClick={() => window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' })}
      className={`fixed bottom-5 right-4 z-50 grid h-11 w-11 place-items-center rounded-full border border-primary/35 bg-[#0b0912]/90 text-primary shadow-[0_8px_30px_rgba(0,0,0,0.5)] backdrop-blur transition duration-300 hover:border-primary/70 hover:bg-primary/15 sm:right-6 ${shown ? 'translate-y-0 opacity-100' : 'pointer-events-none translate-y-3 opacity-0'} ${className}`}
    >
      <ArrowUp className="h-4 w-4" aria-hidden="true" />
    </button>
  )
}

// A plain "back to top" button for inside the footer.
export function TopButton({ className = '', children }) {
  return (
    <button
      type="button"
      onClick={() => window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' })}
      className={className}
    >
      {children}
    </button>
  )
}

// ---------------------------------------------------------------------------------------------------------------------
// Copy to clipboard
// ---------------------------------------------------------------------------------------------------------------------

function legacyCopy(text) {
  try {
    const area = document.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', '')
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(area)
    return ok
  } catch {
    return false
  }
}

export function CopyButton({ text, label = 'Copy', ariaLabel, className = '' }) {
  const [state, setState] = useState('idle') // idle | copied | failed
  const timer = useRef(0)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const copy = async () => {
    let ok = false
    try {
      await navigator.clipboard.writeText(text)
      ok = true
    } catch {
      ok = legacyCopy(text)
    }
    setState(ok ? 'copied' : 'failed')
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setState('idle'), 2200)
  }
  return (
    <button
      type="button"
      onClick={copy}
      aria-label={ariaLabel || `${label}: ${text}`}
      className={`inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.04] px-3 py-1.5 text-[10.5px] font-medium uppercase tracking-[0.16em] text-foreground/85 transition hover:border-primary/45 hover:bg-primary/10 hover:text-primary ${state === 'copied' ? '!border-primary/60 !text-primary' : ''} ${className}`}
    >
      {state === 'copied' ? <Check className="h-3 w-3" aria-hidden="true" /> : <Copy className="h-3 w-3" aria-hidden="true" />}
      <span aria-hidden="true">{state === 'copied' ? 'Copied' : state === 'failed' ? 'Press Ctrl+C' : label}</span>
      <span className="sr-only" aria-live="polite">{state === 'copied' ? 'Copied to the clipboard' : state === 'failed' ? 'Could not copy. Select the address and copy it by hand.' : ''}</span>
    </button>
  )
}

// ---------------------------------------------------------------------------------------------------------------------
// Pointer light on cards
// ---------------------------------------------------------------------------------------------------------------------

// Wraps a group of `.spot` cards. The pointer position is written onto the card under it as --mx / --my (see globals.css).
export function Spotlight({ as: Tag = 'div', children, className = '', ...rest }) {
  const onMove = (event) => {
    const card = event.target && event.target.closest ? event.target.closest('.spot') : null
    if (!card) return
    const box = card.getBoundingClientRect()
    card.style.setProperty('--mx', `${Math.round(event.clientX - box.left)}px`)
    card.style.setProperty('--my', `${Math.round(event.clientY - box.top)}px`)
  }
  return <Tag className={className} onPointerMove={onMove} {...rest}>{children}</Tag>
}

// ---------------------------------------------------------------------------------------------------------------------
// Contents list that follows the reader
// ---------------------------------------------------------------------------------------------------------------------

// `items` is [{ id, label }]: the ids of the sections on the page. The one being read is lit and a ring shows how far through
// the document the reader is. On a wide screen the list sits in a sticky side column; on a small screen it folds up behind a button.
// The links are ordinary #links, so they work without JavaScript too.
export function ScrollSpyToc({ items, label = 'On this page' }) {
  const [active, setActive] = useState(items[0] ? items[0].id : '')
  const [done, setDone] = useState(0)
  const [open, setOpen] = useState(false)
  const listRef = useRef(null)

  useOnScroll(() => {
    const sections = items.map((item) => document.getElementById(item.id)).filter(Boolean)
    if (!sections.length) return
    const line = window.innerHeight * 0.3
    let current = sections[0].id
    for (const el of sections) {
      if (el.getBoundingClientRect().top - line <= 0) current = el.id
      else break
    }
    setActive(current)
    const first = sections[0].getBoundingClientRect().top + window.scrollY
    const last = sections[sections.length - 1].getBoundingClientRect()
    const end = last.bottom + window.scrollY
    const fraction = (window.scrollY + window.innerHeight * 0.55 - first) / Math.max(1, end - first)
    setDone(Math.min(1, Math.max(0, fraction)))
  }, [items])

  // Keep the lit entry in view inside a long list.
  useEffect(() => {
    const list = listRef.current
    if (!list) return
    const lit = list.querySelector('[aria-current="location"]')
    if (!lit || list.scrollHeight <= list.clientHeight) return
    const top = lit.offsetTop - list.clientHeight / 2 + lit.clientHeight / 2
    list.scrollTo({ top: Math.max(0, top), behavior: 'auto' })
  }, [active])

  const go = (event, id) => {
    if (!document.getElementById(id)) return
    event.preventDefault()
    scrollToId(id)
    setActive(id)
    setOpen(false)
  }

  const percent = Math.round(done * 100)
  const radius = 15
  const circumference = 2 * Math.PI * radius
  // On a wide screen the list is always open and the heading is just a heading; on a small one it is the button that folds the list.
  const wide = useMediaQuery('(min-width: 1024px)', false)
  const Heading = wide ? 'div' : 'button'
  const headingProps = wide
    ? { className: 'flex w-full items-center justify-between gap-3 text-left' }
    : { type: 'button', onClick: () => setOpen((v) => !v), 'aria-expanded': open, 'aria-controls': 'toc-list', className: 'flex w-full items-center justify-between gap-3 text-left' }

  return (
    <nav aria-label={label} className="glass spot rounded-3xl p-4 md:p-5">
      <Heading {...headingProps}>
        <span className="flex items-center gap-3">
          <span className="relative grid h-9 w-9 shrink-0 place-items-center" aria-hidden="true">
            <svg viewBox="0 0 36 36" className="absolute inset-0 -rotate-90">
              <circle cx="18" cy="18" r={radius} fill="none" strokeWidth="2.5" className="stroke-white/10" />
              <circle
                cx="18" cy="18" r={radius} fill="none" strokeWidth="2.5" strokeLinecap="round"
                stroke="#F5C97B" strokeDasharray={circumference} strokeDashoffset={circumference * (1 - done)}
                style={{ transition: 'stroke-dashoffset 0.25s ease-out', filter: 'drop-shadow(0 0 4px rgba(245,201,123,0.55))' }}
              />
            </svg>
            <ListTree className="h-3.5 w-3.5 text-primary" />
          </span>
          <span>
            <span className="block text-[10px] uppercase tracking-[0.28em] text-primary/80">{label}</span>
            <span className="mt-0.5 block text-[12px] text-muted-foreground">{items.length} sections · {percent}% read</span>
          </span>
        </span>
        <ChevronDown className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-300 lg:hidden ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
      </Heading>

      <ol
        id="toc-list"
        ref={listRef}
        className={`relative mt-4 max-h-[min(26rem,calc(100vh-14rem))] space-y-0.5 overflow-y-auto overscroll-contain pr-1 text-[13px] ${open ? 'block' : 'hidden'} lg:block`}
      >
        {items.map((item, index) => {
          const lit = item.id === active
          return (
            <li key={item.id}>
              <a
                href={`#${item.id}`}
                onClick={(event) => go(event, item.id)}
                aria-current={lit ? 'location' : undefined}
                className={`group relative flex items-start gap-3 rounded-xl px-3 py-2 !no-underline transition duration-200 ${lit ? 'bg-primary/10 !text-primary' : '!text-foreground/75 hover:bg-white/[0.04] hover:!text-foreground'}`}
              >
                <span className={`mt-0.5 w-5 shrink-0 text-[10px] tabular-nums tracking-[0.12em] ${lit ? 'text-primary' : 'text-muted-foreground/60'}`}>{String(index + 1).padStart(2, '0')}</span>
                <span className="leading-snug">{item.label}</span>
                <span aria-hidden="true" className={`absolute left-0 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-full bg-primary transition-all duration-300 ${lit ? 'opacity-100' : 'h-2 opacity-0'}`} />
              </a>
            </li>
          )
        })}
      </ol>
    </nav>
  )
}

// The same idea as a row of pills, for the Pricing page: [{ id, label }].
export function ScrollSpyPills({ items, label = 'Sections on this page' }) {
  const [active, setActive] = useState('')
  const rowRef = useRef(null)
  useOnScroll(() => {
    const line = window.innerHeight * 0.35
    let current = ''
    for (const item of items) {
      const el = document.getElementById(item.id)
      if (el && el.getBoundingClientRect().top - line <= 0) current = item.id
    }
    setActive(current)
  }, [items])
  // On a phone the pills are ONE row that scrolls sideways (two rows would take a fifth of the screen while the bar is stuck to the top).
  // Keep the lit pill in view by moving that row only, never the page.
  useEffect(() => {
    const row = rowRef.current
    if (!row || !active || row.scrollWidth <= row.clientWidth + 1) return
    const lit = row.querySelector('[aria-current="location"]')
    if (!lit) return
    const left = lit.offsetLeft - (row.clientWidth - lit.offsetWidth) / 2
    row.scrollTo({ left: Math.max(0, left), behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
  }, [active])
  return (
    <nav
      ref={rowRef}
      data-scroll-row=""
      aria-label={label}
      className="relative mx-auto flex max-w-full flex-nowrap items-center gap-2 overflow-x-auto sm:flex-wrap sm:justify-center sm:overflow-visible [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {items.map((item) => {
        const lit = item.id === active
        return (
          <a
            key={item.id}
            href={`#${item.id}`}
            onClick={(event) => { if (document.getElementById(item.id)) { event.preventDefault(); scrollToId(item.id); setActive(item.id) } }}
            aria-current={lit ? 'location' : undefined}
            className={`shrink-0 whitespace-nowrap rounded-full border px-3.5 py-1.5 text-[10.5px] font-medium uppercase tracking-[0.18em] !no-underline transition duration-200 ${lit ? 'border-primary/60 bg-primary/15 !text-primary' : 'border-white/12 bg-white/[0.03] !text-muted-foreground hover:border-primary/40 hover:!text-foreground'}`}
          >
            {item.label}
          </a>
        )
      })}
    </nav>
  )
}

// ---------------------------------------------------------------------------------------------------------------------
// Open the question a link points at, and "expand all" for the FAQ
// ---------------------------------------------------------------------------------------------------------------------

// The questions are <details> elements drawn by the server. This opens the one named in the address (/pricing#refunds), keeps
// following the address while the page is open, and offers "Open all" / "Close all".
export function FaqControls({ scope = 'faq', className = '' }) {
  useEffect(() => {
    const decode = (text) => { try { return decodeURIComponent(text) } catch { return text } }
    const detailsFor = (id) => {
      const el = id ? document.getElementById(id) : null
      return el && el.tagName === 'DETAILS' ? el : null
    }
    const openFromAddress = () => {
      const el = detailsFor(decode((window.location.hash || '').slice(1)))
      if (el && !el.open) {
        el.open = true
        window.setTimeout(() => el.scrollIntoView({ behavior: 'auto', block: 'start' }), 30)
      }
    }
    // The question a link points at: "#refunds", or "/pricing#refunds" while this page is /pricing ("" for any other link).
    const questionOf = (href) => {
      const at = href.indexOf('#')
      if (at === -1) return ''
      const path = href.slice(0, at)
      if (path && path !== window.location.pathname) return ''
      return decode(href.slice(at + 1))
    }
    // A link to a question that is already named in the address changes nothing in the address, so no "hashchange" follows: open it on the
    // click. (A link written "/pricing#refunds" moves the page without a "hashchange" either, so it is opened here too.)
    const openFromClick = (event) => {
      const link = event.target && event.target.closest ? event.target.closest('a[href*="#"]') : null
      const el = link ? detailsFor(questionOf(link.getAttribute('href') || '')) : null
      if (el) el.open = true
    }
    openFromAddress()
    window.addEventListener('hashchange', openFromAddress)
    document.addEventListener('click', openFromClick)
    return () => {
      window.removeEventListener('hashchange', openFromAddress)
      document.removeEventListener('click', openFromClick)
    }
  }, [])
  const all = (open) => document.querySelectorAll(`#${scope} details`).forEach((el) => { el.open = open })
  const btn = 'rounded-full border border-white/12 bg-white/[0.03] px-3.5 py-1.5 text-[10.5px] font-medium uppercase tracking-[0.18em] text-muted-foreground transition hover:border-primary/40 hover:text-foreground'
  return (
    <div className={`flex items-center justify-center gap-2 ${className}`}>
      <button type="button" onClick={() => all(true)} className={btn}>Open all</button>
      <button type="button" onClick={() => all(false)} className={btn}>Close all</button>
    </div>
  )
}

// ---------------------------------------------------------------------------------------------------------------------
// The quick questions inside the plan cards: a slide, and one open question per card
// ---------------------------------------------------------------------------------------------------------------------

// The questions are <details class="tq"> elements drawn by the server (app/pricing/TileQuestions.jsx), so they already open and close
// without JavaScript, with their answers in the page. This only adds the motion: the answer's panel slides open and shut, and opening one
// question closes the other questions of the same card (they share data-group). A click that arrives while a question is still moving
// turns it round from where it is. It draws nothing, and with "reduce motion" on it changes nothing but the state.
export function TileMotion() {
  useEffect(() => {
    const running = new WeakMap() // question -> the animation that is moving its panel

    const settle = (el, open) => {
      el.open = open
      if (open) el.dataset.state = 'open'
      else delete el.dataset.state
    }

    // After a question opens near the bottom of the screen, bring its answer into view (never so far that its top goes under the header).
    const keepInView = (el) => {
      const box = el.getBoundingClientRect()
      const over = box.bottom - (window.innerHeight - 16)
      const room = box.top - 112
      if (over > 0 && room > 0) window.scrollBy({ top: Math.min(over, room), behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
    }

    const move = (el, open) => {
      const panel = el.querySelector(':scope > .tq-panel')
      if (!panel || typeof panel.animate !== 'function' || prefersReducedMotion()) {
        const old = running.get(el)
        if (old) { running.delete(el); old.cancel() }
        settle(el, open)
        return
      }
      const old = running.get(el)
      const from = el.open ? panel.getBoundingClientRect().height : 0
      const fromOpacity = old ? Number(window.getComputedStyle(panel).opacity) : open ? 0 : 1
      if (old) { running.delete(el); old.cancel() }
      if (open) el.open = true // the answer has to be drawn before it can be measured
      const to = open ? panel.scrollHeight : 0
      if (Math.abs(to - from) < 1) { settle(el, open); return }
      el.dataset.state = open ? 'opening' : 'closing'
      const animation = panel.animate(
        [{ height: `${from}px`, opacity: fromOpacity }, { height: `${to}px`, opacity: open ? 1 : 0 }],
        { duration: open ? 460 : 280, easing: open ? 'cubic-bezier(0.22, 1, 0.36, 1)' : 'cubic-bezier(0.4, 0, 0.2, 1)', fill: 'forwards' },
      )
      running.set(el, animation)
      animation.onfinish = () => {
        if (running.get(el) !== animation) return
        running.delete(el)
        settle(el, open)
        animation.cancel() // let go of the held end state: the panel is back to its natural height
        if (open) keepInView(el)
      }
    }

    const onClick = (event) => {
      const summary = event.target && event.target.closest ? event.target.closest('details.tq > summary') : null
      if (!summary) return
      const el = summary.parentElement
      event.preventDefault() // the browser would flip it at once; it is opened and closed here, with the slide
      const opening = !el.open || el.dataset.state === 'closing'
      if (opening) {
        const group = el.getAttribute('data-group')
        if (group) {
          document.querySelectorAll('details.tq[data-group]').forEach((other) => {
            if (other !== el && other.getAttribute('data-group') === group && other.open && other.dataset.state !== 'closing') move(other, false)
          })
        }
      }
      move(el, opening)
    }

    document.addEventListener('click', onClick)
    return () => document.removeEventListener('click', onClick)
  }, [])
  return null
}

// ---------------------------------------------------------------------------------------------------------------------
// Comparison table: light the column under the pointer
// ---------------------------------------------------------------------------------------------------------------------

// This is the scrolling, focusable box around the table (the server draws the table inside it). Cells carry data-col="<n>".
export function CompareRegion({ children, ariaLabel, className = '' }) {
  const box = useRef(null)
  const light = (col) => {
    if (!box.current) return
    if (col) box.current.dataset.hot = col
    else delete box.current.dataset.hot
  }
  const from = (event) => {
    const cell = event.target && event.target.closest ? event.target.closest('[data-col]') : null
    light(cell ? cell.getAttribute('data-col') : '')
  }
  return (
    <div
      ref={box}
      role="region"
      tabIndex={0}
      aria-label={ariaLabel}
      onPointerOver={from}
      onPointerLeave={() => light('')}
      onFocus={from}
      className={`cmp ${className}`}
    >
      {children}
    </div>
  )
}

// ---------------------------------------------------------------------------------------------------------------------
// "Are we open now?" for the Contact page (IST, Monday to Friday)
// ---------------------------------------------------------------------------------------------------------------------

// Reads the clock in India and says whether the desk is inside its hours. Public holidays are not known to the page, so the wording
// says "inside our desk hours" and nothing more (the policy: a reply within N working days, holidays excluded).
export function DeskStatus({ fromHour = 9, toHour = 19, className = '' }) {
  const [status, setStatus] = useState(null)
  useEffect(() => {
    const read = () => {
      try {
        const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date())
        const get = (type) => (parts.find((p) => p.type === type) || {}).value || ''
        const day = get('weekday')
        const hour = Number(get('hour')) % 24
        const weekday = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].includes(day)
        setStatus(weekday && hour >= fromHour && hour < toHour ? 'open' : 'closed')
      } catch {
        setStatus(null)
      }
    }
    read()
    const timer = window.setInterval(read, 60_000)
    return () => window.clearInterval(timer)
  }, [fromHour, toHour])
  if (!status) return null
  const open = status === 'open'
  return (
    <span className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-[10.5px] font-medium uppercase tracking-[0.16em] ${open ? 'border-emerald-300/40 bg-emerald-300/10 text-emerald-200' : 'border-white/15 bg-white/[0.04] text-muted-foreground'} ${className}`}>
      <span className="relative flex h-2 w-2" aria-hidden="true">
        {open ? <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-300 opacity-60" /> : null}
        <span className={`relative inline-flex h-2 w-2 rounded-full ${open ? 'bg-emerald-300' : 'bg-muted-foreground/60'}`} />
      </span>
      {open ? 'Inside our desk hours now' : 'Outside our desk hours: we reply on the next working day'}
    </span>
  )
}
