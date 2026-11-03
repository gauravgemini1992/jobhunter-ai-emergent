'use client'
// The nine interviewers as small round portraits to hear from: a labelled group of buttons in two rows (5 + 4). A press makes that interviewer ask
// their example question (the screen decides what a press does: `onPick(id)`). It is a preview: in a real interview the interviewers come in turn
// (see services/interview/interviewer-persona.js, resolveInterviewerForNumber), so nothing here says the visitor can choose who interviews them.
//
// The portraits are the product's own drawings of the nine (services/interview/avatar/internal), drawn here once the page's scripts run. Until
// then nothing is shown (a button that does nothing is worse than no button), so a visitor without scripts never sees one.
//
// The rows are grids that share the width they are given, so the buttons narrow with their card instead of running out of it on a small phone
// (a card is only about 214 px wide inside the padding of a 320 px screen). `w-full` needs a parent with a width of its own.
import { useMemo } from 'react'
import { getInternalLook } from '@/services/interview/avatar/internal/looks.js'
import { renderAvatarSvg } from '@/services/interview/avatar/internal/rig.js'

const FIRST_ROW = 5

export default function InterviewerPicker({ people, selected, onPick, ready, className = '' }) {
  const thumbs = useMemo(() => {
    if (!ready) return []
    return people.map((p) => {
      const look = getInternalLook(p.id)
      // One object per portrait, made once: React 19 writes the markup again whenever this object changes identity, and the portraits never change.
      return { ...p, html: { __html: look ? renderAvatarSvg(look, { idPrefix: `ncj-pick-${p.id}` }) : '' } }
    })
  }, [people, ready])
  if (!ready) return null
  const rows = [thumbs.slice(0, FIRST_ROW), thumbs.slice(FIRST_ROW)]

  return (
    <div
      role="group"
      aria-label="Hear an example question from each interviewer"
      className={`mx-auto flex w-full max-w-[19.5rem] flex-col items-center gap-2 ${className}`}
      data-testid="stage-picker"
    >
      {rows.map((row, r) => (
        <div key={r} className={`grid gap-1 sm:gap-1.5 ${r === 0 ? 'w-full grid-cols-5' : 'w-[80%] grid-cols-4'}`}>
          {row.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => onPick(p.id)}
              aria-pressed={p.id === selected}
              aria-label={`Hear a question from ${p.name}, ${p.manner.toLowerCase()}`}
              title={`${p.name} · ${p.manner}`}
              data-testid={`pick-${p.id}`}
              className="group flex min-w-0 flex-col items-center gap-1 rounded-xl p-0.5 outline-none"
            >
              <span
                className={`block aspect-square w-full max-w-[2.75rem] overflow-hidden rounded-full border bg-black/50 transition [&>svg]:block [&>svg]:h-full [&>svg]:w-full ${p.id === selected ? 'border-primary ring-2 ring-primary/50' : 'border-white/15 group-hover:border-primary/50 group-focus-visible:border-primary group-focus-visible:ring-2 group-focus-visible:ring-primary/50'}`}
                dangerouslySetInnerHTML={p.html}
              />
              <span className={`whitespace-nowrap text-[10px] leading-none ${p.id === selected ? 'text-foreground' : 'text-muted-foreground'}`}>{p.firstName}</span>
            </button>
          ))}
        </div>
      ))}
    </div>
  )
}
