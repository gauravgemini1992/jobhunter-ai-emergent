# Video Storyboards + Remotion Scripts + Runway/Descript Prompt Kits

_Complete production package for launch-day video assets. Real MP4 rendering happens outside this repo (Remotion CLI + Runway/Descript). This file contains **everything the editor needs to render**._

---

## 1 · 90-second Product Demo — Cinematic Cut

### Storyboard (10 shots)
| # | Length | Shot | Copy | Motion |
|---|--------|------|------|--------|
| 1 | 0:00–0:05 | Full-frame: 8 chaotic browser tabs, cursor darting | — | Fast cuts, subtle glitch |
| 2 | 0:05–0:10 | Cut to black. Gold mandala mark ignites | “Not Cooked Jobs” | Ignite + glow |
| 3 | 0:10–0:20 | 6-engine grid appears (Resume, ATS, Career, Interview, Applications, Offers) | “Six engines. One shared memory.” | Sequential fade-in |
| 4 | 0:20–0:35 | Copilot chat reveals — answers reference resume + application context | “Explainable AI end-to-end.” | Dolly-in on chat |
| 5 | 0:35–0:50 | ATS engine: JD paste → score fills to 91 | “Deterministic. Every point traces to a rule.” | Score-fill anim |
| 6 | 0:50–1:00 | Interview Studio: rehearsal loop with rubric scoring | “Rehearsal beats intuition.” | Split-screen |
| 7 | 1:00–1:10 | Offer comparison: two offers side-by-side, negotiation script | “Compare. Negotiate. Decide.” | Slide-up compare |
| 8 | 1:10–1:20 | Roadmap voting page, cursor votes | “Founding Members shape the roadmap.” | Cursor motion |
| 9 | 1:20–1:28 | Full-frame gold gradient CTA | “Free during Beta.” | Slow zoom |
| 10 | 1:28–1:30 | Wordmark centre, fade | “notcookedjobs.com” | Fade to black |

### Remotion script skeleton (`/remotion/Demo90s.jsx`)
```jsx
import { AbsoluteFill, Sequence, useCurrentFrame, useVideoConfig, interpolate } from 'remotion'

export const Demo90s = () => {
  const { fps } = useVideoConfig()
  return (
    <AbsoluteFill style={{ backgroundColor: '#050308', color: '#F5F5F7' }}>
      <Sequence from={0} durationInFrames={5 * 30}><Shot1/></Sequence>
      <Sequence from={5*30} durationInFrames={5*30}><Shot2/></Sequence>
      <Sequence from={10*30} durationInFrames={10*30}><Shot3/></Sequence>
      {/* ... shots 4–10 mirror pattern above ... */}
    </AbsoluteFill>
  )
}

const Shot1 = () => (<AbsoluteFill style={{ /* 8-tab chaos frame */ }} />)
const Shot2 = () => {
  const f = useCurrentFrame(); const o = interpolate(f, [0, 20], [0, 1])
  return <AbsoluteFill style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}><div style={{ opacity: o, fontSize: 100, backgroundImage: 'linear-gradient(135deg,#FFE4A8,#C9962F)', WebkitBackgroundClip: 'text', color: 'transparent' }}>Not Cooked Jobs</div></AbsoluteFill>
}
const Shot3 = () => (<AbsoluteFill>{/* 6-engine grid */}</AbsoluteFill>)
```

### Runway prompt kit (per shot)
- **Shot 1:** “Cinematic top-down view of a laptop screen showing 8 chaotic browser tabs, high contrast, subtle glitch, moody colour grade, 24fps.”
- **Shot 2:** “Igniting gold mandala mark on black background, particles flowing outward, cinematic bokeh, 5 seconds, 24fps.”
- **Shot 3:** “Six minimalist icons appear one by one on dark background, gold + purple glow, animated grid, cinematic depth.”
- **Shot 5:** “Score meter filling from 0 to 91 on a dark cinematic dashboard, gold gradient, subtle particle glow, close-up.”
- **Shot 7:** “Two cards sliding into frame side by side on a dark dashboard, showing job offers, cinematic zoom.”

### Descript prompt kit (voiceover)
Voice profile: warm, restrained, mid-30s, US neutral. 105 wpm.

Script beats:
> “A career is software. But the tools we use only see slices. We built the Career Operating System — six engines that share one memory. Explainable AI end-to-end. Deterministic where it matters. Rehearsal, not intuition. Compare, negotiate, decide. Free during Beta. Founding Members shape the roadmap. Notcookedjobs.com.”

---

## 2 · 30-second Reel / Short

### Storyboard (6 shots)
| # | Length | Shot | Copy |
|---|--------|------|------|
| 1 | 0:00–0:04 | Cold text overlay: “The first AI Career OS.” | — |
| 2 | 0:04–0:10 | 6-engine grid ignites | “Six engines. One memory.” |
| 3 | 0:10–0:16 | ATS score fills to 91 | “Deterministic ATS.” |
| 4 | 0:16–0:22 | Copilot chat replies with resume context | “Explainable AI.” |
| 5 | 0:22–0:28 | Founding Member badge lights | “Free during Beta.” |
| 6 | 0:28–0:30 | Wordmark + URL | “notcookedjobs.com” |

### Remotion script (`/remotion/Reel30s.jsx`)
```jsx
import { AbsoluteFill, Sequence } from 'remotion'
export const Reel30s = () => (
  <AbsoluteFill style={{ backgroundColor: '#050308' }}>
    <Sequence from={0} durationInFrames={4*30}><TextShot text="The first AI Career OS." /></Sequence>
    <Sequence from={4*30} durationInFrames={6*30}><EngineGrid /></Sequence>
    <Sequence from={10*30} durationInFrames={6*30}><ATSFill target={91} /></Sequence>
    <Sequence from={16*30} durationInFrames={6*30}><CopilotChat /></Sequence>
    <Sequence from={22*30} durationInFrames={6*30}><FoundingBadge /></Sequence>
    <Sequence from={28*30} durationInFrames={2*30}><Wordmark /></Sequence>
  </AbsoluteFill>
)
```

---

## 3 · Feature GIFs (looping product moments)

1. **ATS Score Fill** — 0–91 in 1.2s, gold gradient. Loop every 3s. Use for landing hero, LinkedIn embed.
2. **Copilot Arrival** — chat card slides up + suggested actions cascade. 2s loop.
3. **Offer Compare** — two cards slide in, delta highlights in gold. 2.5s.
4. **Interview Rehearsal** — timer counts 60→0, score card lands. 3s.
5. **Roadmap Vote** — upvote cursor moves, count increments +3. 2s.

All GIFs render out of Remotion at 24fps, 1080×1080 for LinkedIn/IG, 1080×1920 for Reels.

---

## 4 · Investor / Pitch deck outline (10 slides)
1. Title — The Career Operating System.
2. Problem — fragmented tooling, no shared memory.
3. Solution — six engines, one memory, explainable AI.
4. Product demo screenshots.
5. Traction — Founding Member Beta metrics.
6. Business model — free during Beta, premium tiers roadmap.
7. Market — global talent / career software TAM.
8. Moat — explainability + deterministic scoring + memory graph.
9. Team — founders + advisors.
10. Ask — raise / partnership / distribution.

---

## 5 · Brand ZIP contents (assemble in `/marketing/brand-zip/`)
- `logo/gold-mark.svg`
- `logo/wordmark.svg`
- `logo/lockup-horizontal.svg`
- `logo/lockup-vertical.svg`
- `colours/tokens.json`
- `type/instrument-serif-info.md`
- `type/inter-info.md`
- `templates/twitter-header.psd`
- `templates/linkedin-banner.psd`
- `templates/og-1200x630.psd`
- `boilerplate/press-50w.txt`
- `boilerplate/press-150w.txt`

_Assembly to be done by design once photography and final wordmark are locked._
