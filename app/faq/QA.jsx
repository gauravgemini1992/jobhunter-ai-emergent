'use client'
import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
export function QA({ items }) {
  const [open, setOpen] = useState(0)
  return (
    <div className="not-prose mt-4 space-y-2">
      {items.map((it, i) => (
        <div key={i} className="glass rounded-2xl overflow-hidden">
          <button onClick={() => setOpen(open === i ? -1 : i)} className="w-full text-left px-5 py-4 flex items-center justify-between gap-4">
            <span className="font-medium text-[14px]">{it.q}</span>
            <ChevronDown className={`h-4 w-4 text-primary transition-transform ${open === i ? 'rotate-180' : ''}`} />
          </button>
          {open === i && (
            <div className="px-5 pb-4 text-[13px] leading-relaxed text-muted-foreground">{it.a}</div>
          )}
        </div>
      ))}
    </div>
  )
}
