// The quick questions inside one plan card on /pricing, drawn as animated dropdowns. A server component.
//
// Every question is a <details> element, so it works without JavaScript and its answer is in the page for search engines. The look
// (the gold bar, the sweep of light, the turning arrow, the answer rising in line by line) is CSS in app/globals.css, written for the
// [open] state. <TileMotion> (packages/seo/PageChrome.jsx), rendered once on the page, adds the slide and keeps one question open per
// card; the questions of a card share data-group.
//
// A question is not a heading: the plan name is the heading of its card, and six cards with two or three more headings each would
// bury the real outline of the page. The question is the text of the button (<summary>), which a screen reader announces as a button
// that can be expanded.
//
// What to ask and what to answer is decided in tile-questions.js, from the plan catalog.
import { ChevronDown, CircleHelp, MessageCircleQuestion } from 'lucide-react'
import { PolicyBlock } from '@/packages/seo/PolicyPage'

export function TileQuestions({ group, label, items }) {
  if (!items || !items.length) return null
  return (
    <div role="group" aria-label={label} className="mt-5 border-t border-white/10 pt-5">
      <div className="mb-3 flex items-center gap-2 text-[10px] font-medium uppercase tracking-[0.28em] text-primary/80">
        <MessageCircleQuestion className="h-3.5 w-3.5" aria-hidden="true" /> Quick answers
      </div>
      <div className="space-y-2">
        {items.map((item) => (
          <details key={item.key} id={`tq-${group}-${item.key}`} data-group={group} className="tq">
            <summary className="tq-summary">
              <span aria-hidden="true" className="tq-sheen" />
              <span aria-hidden="true" className="tq-mark"><CircleHelp className="h-3.5 w-3.5" /></span>
              <span className="tq-text">{item.question}</span>
              <span aria-hidden="true" className="tq-chev"><ChevronDown className="h-3.5 w-3.5" /></span>
            </summary>
            <div className="tq-panel">
              <div className="tq-answer">
                {item.blocks.map((block, i) => <PolicyBlock key={i} block={block} />)}
              </div>
            </div>
          </details>
        ))}
      </div>
    </div>
  )
}
