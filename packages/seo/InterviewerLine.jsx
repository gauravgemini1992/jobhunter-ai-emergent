// The line an interviewer would open with, on the interviewer screens (the one on /video-interview and /pricing, and the centre of the home
// page's video scene).
//
// The nine lines are of different lengths, and a narrow screen wraps each onto its own number of rows, so a fixed height is never right at every
// width and in every font. Instead all nine are laid in the same cell of a grid and the eight that are not shown are invisible, which makes the
// box as tall as the tallest of them at the width the screen has: choosing another interviewer moves nothing below it, wherever the screen is
// held. The invisible ones are drawn from an attribute, so they are not text in the page: nothing for a screen reader, a search engine or
// Find in page to meet. The line that is shown is a plain paragraph, always on the screen as text.
//
// `lines` is the nine lines. Without it the box is just the one line, and nothing is held back.
export function InterviewerLine({ person, lines = [], className = '' }) {
  return (
    <div className={`grid ${className}`}>
      <p className="col-start-1 row-start-1 text-foreground/85" data-testid="stage-line">{person.line}</p>
      {lines.map((line) => (
        <span key={line} aria-hidden="true" data-line={line} className="invisible col-start-1 row-start-1 before:content-[attr(data-line)]" />
      ))}
    </div>
  )
}
