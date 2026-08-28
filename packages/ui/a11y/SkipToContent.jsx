'use client'
// v3.9.1 — Skip-to-content link for keyboard/screen-reader users.
export function SkipToContent({ target = 'main' }) {
  return (
    <a href={`#${target}`} className="sr-only focus:not-sr-only focus:absolute focus:top-4 focus:left-4 focus:z-[200] focus:inline-flex focus:items-center focus:gap-2 focus:rounded-full focus:bg-primary focus:text-black focus:px-4 focus:py-2 focus:text-[12px] focus:font-semibold focus:uppercase focus:tracking-[0.22em] focus:shadow-2xl">
      Skip to content
    </a>
  )
}
