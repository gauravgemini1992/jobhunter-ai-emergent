'use client'
// The nine interviewers as small round photographs to choose from: a labelled group of buttons in two rows (5 + 4). A press shows that
// interviewer and, when there is a recording of them, plays it (the screen decides what a press does: `onPick(id)`). It is a preview: in a real
// interview the interviewers come in turn (see services/interview/interviewer-persona.js, resolveInterviewerForNumber), so nothing here says the
// visitor can choose who interviews them.
//
// The photographs are the same faces the live video interview animates (public/interviewers/interviewer-0N-96.jpg). Until the page's scripts
// run nothing is shown (a button that does nothing is worse than no button), so a visitor without scripts never sees one.
//
// The rows are grids that share the width they are given, so the buttons narrow with their card instead of running out of it on a small phone
// (a card is only about 214 px wide inside the padding of a 320 px screen). `w-full` needs a parent with a width of its own.
import { THUMB_SIZE } from '@/packages/seo/interviewer-copy'

const FIRST_ROW = 5

export default function InterviewerPicker({ people, selected, onPick, ready, speaking = false, className = '' }) {
  if (!ready) return null
  const withSound = people.some((p) => p.clip)
  const rows = [people.slice(0, FIRST_ROW), people.slice(FIRST_ROW)]

  return (
    <div
      role="group"
      aria-label={withSound ? 'Hear an example question from each interviewer' : 'Meet each interviewer'}
      className={`mx-auto flex w-full max-w-[19.5rem] flex-col items-center gap-2 ${className}`}
      data-testid="stage-picker"
    >
      {rows.map((row, r) => (
        <div key={r} className={`grid gap-1 sm:gap-1.5 ${r === 0 ? 'w-full grid-cols-5' : 'w-[80%] grid-cols-4'}`}>
          {row.map((p) => {
            const chosen = p.id === selected
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => onPick(p.id)}
                aria-pressed={chosen}
                aria-label={p.clip ? `Hear a question from ${p.name}, ${p.manner.toLowerCase()}` : `Show ${p.name}, ${p.manner.toLowerCase()}`}
                title={`${p.name} · ${p.manner}`}
                data-testid={`pick-${p.id}`}
                data-playing={chosen && speaking ? 'true' : 'false'}
                className="group flex min-w-0 flex-col items-center gap-1 rounded-xl p-0.5 outline-none"
              >
                <span
                  className={`block aspect-square w-full max-w-[2.75rem] overflow-hidden rounded-full border bg-black/50 transition ${chosen ? 'border-primary ring-2 ring-primary/50' : 'border-white/15 group-hover:border-primary/50 group-focus-visible:border-primary group-focus-visible:ring-2 group-focus-visible:ring-primary/50'}`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element -- nine tiny files from our own folder */}
                  <img src={p.thumb} alt="" width={THUMB_SIZE} height={THUMB_SIZE} loading="lazy" decoding="async" className="h-full w-full object-cover" />
                </span>
                <span className={`whitespace-nowrap text-[10px] leading-none ${chosen ? 'text-foreground' : 'text-muted-foreground'}`}>{p.firstName}</span>
              </button>
            )
          })}
        </div>
      ))}
    </div>
  )
}
