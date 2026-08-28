# NotCookedJobs — Design System Source of Truth (Phase 11, Step 6)

Per the Phase 11 mandate (§26-27): a complete Figma representation of the
**existing** product is wanted, not a redesign. This document is the
documented fallback required by §27: **no Figma connector is connected in
this environment** (confirmed below), so no Figma file exists and none is
claimed to exist. Everything below is extracted directly from the real,
shipping source files — `tailwind.config.js`, `app/globals.css` — never
guessed or reconstructed from memory.

## Figma access status

`SearchMcpRegistry` shows a "Figma" connector is available in the Anthropic
MCP directory (`generate_diagram`, `get_design_context`, `get_screenshot`,
`create_design_system_rules`, etc.) but its `installState` is
`not_installed` / `connected: false` for this account. **No Figma file has
been created.** To produce a real Figma file, the user needs to connect the
Figma MCP connector (or provide Figma file/API access another way); until
then this markdown inventory is the source of truth, and it will be used to
generate the actual Figma file the moment that connector is available,
rather than starting over.

## Foundations — colors (from `app/globals.css`, verbatim values)

All colors are HSL CSS variables consumed via Tailwind's
`hsl(var(--token))` pattern (`tailwind.config.js`), so every token below
has both a light and a dark value already defined — this is a
**light/dark-aware system already in production**, not a dark-only theme.

| Token | Light (HSL) | Dark (HSL) | Notes |
|---|---|---|---|
| `--background` | `240 20% 98%` | `232 44% 6%` (`#0A0E1F`) | App shell |
| `--foreground` | `240 15% 12%` | `40 30% 96%` | warm off-white on dark |
| `--card` | `0 0% 100%` | `232 40% 10%` (`#131A34`) | |
| `--primary` | `40 87% 66%` | `40 87% 66%` | **Gold** `#F5C97B` — brand primary, identical both themes |
| `--secondary` | `258 90% 76%` | `258 90% 76%` | **Purple** `#A88BFA` |
| `--destructive` | `0 84% 55%` | `0 74% 60%` | |
| `--muted` / `--muted-foreground` | `240 10% 92%` / `240 6% 40%` | `232 30% 14%` / `232 20% 66%` | |
| `--border` / `--input` | `240 10% 88%` / `240 10% 92%` | `232 30% 18%` / `232 30% 14%` | |
| `--ring` | `40 87% 66%` | `40 87% 66%` | matches primary (gold focus rings) |
| `--radius` | `1.25rem` | same | base corner radius — see Radii below |
| `--chart-1..5` | gold / purple / `200 91% 60%` sky / `155 70% 55%` green / `20 80% 62%` orange | mostly identical, chart-3 shifts to `62%` | 5-color data-viz palette |
| `--sidebar*` | separate token set, mirrors background/foreground/primary/accent/border/ring | | independently themeable from the main shell |

Brand gradient text utilities (`.text-gold-gradient`, `.text-purple-gradient`,
`.text-aurora`) use fixed hex stops independent of the HSL tokens
(`#FFE4A8 → #F5C97B → #C9962F` gold; `#E9DDFF → #A88BFA → #6C4CE0` purple) —
worth reconciling into the token system if a real Figma file is built, so
gradient stops don't silently drift from the flat brand colors.

## Foundations — radius, glass, typography

- **Radius scale**: `--radius: 1.25rem` (20px) base; Tailwind derives
  `lg = var(--radius)`, `md = radius - 2px`, `sm = radius - 4px`. This is a
  notably large base radius — consistent with the product's soft,
  rounded-card visual identity already observed across `GlassCard`,
  buttons, and dialogs in every phase's UI work.
- **Glassmorphism** (`.glass`, `.glass-strong` in `globals.css`): layered
  `linear-gradient` fills (`hsl(232 40% 14%/0.6) → hsl(232 40% 8%/0.4)`),
  `backdrop-filter: blur(24px) saturate(140%)` (32px/160% for `-strong`),
  a hairline gold border at 12-18% opacity, and a 3-layer `box-shadow`
  (inset top highlight + ambient drop shadow + a subtle outer ring). This
  is the single most load-bearing visual effect in the product — every
  `GlassCard` instance across every dashboard page depends on it.
- **Fonts**: `--font-instrument` (Instrument Serif, via `.font-display`)
  for display/headline text, `--font-inter` (Inter, via `.font-sans-brand`)
  for body/UI text. Display font intentionally has tightened tracking
  (`letter-spacing: -0.02em`).
- **Breakpoints**: Tailwind defaults plus a custom `xs: 400px`, and a
  widened `2xl` container at `1400px` (vs Tailwind's stock `1536px` — a
  deliberate choice worth preserving, not a stale default).

## What this document deliberately does NOT yet cover

Per honest scope discipline (this is Step 6 of a larger audit, not a
finished deliverable): this pass covers **foundations only** (color,
radius, glass, type, breakpoints). It does **not** yet include a full
component inventory (buttons, inputs, cards, nav, tabs, badges, score
rings, dialogs, tables, loading/empty/error states, Nova/ATS/resume/
interview-specific components), a page inventory (homepage through every
dashboard route, desktop + mobile), an animation inventory (Framer Motion
usage patterns), or an asset inventory (icons, illustrations). Those are
real, sizable audits in their own right and are the explicit next step for
this workstream — tracked in the CURRENT PHASE section below — rather than
being rushed or approximated here.
