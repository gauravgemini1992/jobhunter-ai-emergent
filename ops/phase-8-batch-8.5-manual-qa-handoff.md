# Manual QA Handoff Package
## NotCookedJobs · Phase 8 · Batch 8.5
**Date:** June 2025  
**Owner:** Founder (Manual QA)  
**Purpose:** Everything needed to execute one complete manual QA pass efficiently before opening Closed Beta.

---

## How To Use This Document
1. Work top-to-bottom.
2. For each row, execute the test, note the actual result, mark Pass / Fail.
3. Log any Fail in the "Bug Log" section at the bottom.
4. When the Bug Log is empty AND all matrices are green, you are cleared to onboard beta users.

---

## 1. Manual Test Matrix

| # | Feature | Steps | Expected Result | Actual | Pass / Fail |
|---|---|---|---|---|---|
| M-01 | Sign-up | Visit `/sign-up`, create new account. | Redirected to `/dashboard`. Session persists on refresh. | | |
| M-02 | Sign-in | Visit `/sign-in`, enter credentials. | Redirected to `/dashboard`. | | |
| M-03 | Sign-out | Click Sign Out (sidebar or mobile drawer). | Redirected to `/` (marketing). | | |
| M-04 | Auth-gate | Open `/dashboard` in a private/incognito tab (no session). | Redirected to `/sign-in`. | | |
| M-05 | Dashboard hero | Land on `/dashboard`. | "Today with Nova" renders greeting + progress + primary reco. | | |
| M-06 | Daily Briefing | Refresh the dashboard twice. | Briefing served from cache 2nd time (no LLM delay). | | |
| M-07 | Force-refresh briefing | Click Refresh button. | New briefing loads. | | |
| M-08 | Nova orb | Click floating orb bottom-right. | Drawer opens with greeting message. | | |
| M-09 | Nova chat | Type "How do I improve my ATS score?" and send. | Nova replies within ~2s with tone tag + optional action chips. | | |
| M-10 | Nova quick action | Click "Improve resume" chip. | Message auto-sends; Nova replies. | | |
| M-11 | Nova voice output | Ensure voice is unmuted; send a message. | Nova speaks the reply aloud. | | |
| M-12 | Nova voice input | Click mic; speak a question. | Live transcript shown; on stop, message sends automatically. | | |
| M-13 | Nova mute | Toggle mute. | No TTS on subsequent replies. | | |
| M-14 | Nova ESC to close | Press Escape while drawer open. | Drawer closes. | | |
| M-15 | Guided Tour (first visit) | Sign up as brand-new user OR clear `localStorage.nova.tour.dashboard-v3`. | 12-step tour begins within ~1s. Auto-navigates through pages. | | |
| M-16 | Guided Tour skip | During tour, click X. | Tour ends; localStorage flag set to `done`. | | |
| M-17 | Guided Tour pause / resume | During tour, click Pause; then Resume. | State persists across page load. | | |
| M-18 | Replay Tour | Open Nova drawer → click "Replay tour". | Tour restarts from step 1. | | |
| M-19 | Resume upload (PDF) | `/resume` → upload valid PDF. | Parsed data preview shown. | | |
| M-20 | Resume upload (DOCX) | `/resume` → upload valid DOCX. | Parsed data preview shown. | | |
| M-21 | Resume upload (invalid) | Upload a `.txt` file. | Error message; no upload accepted. | | |
| M-22 | Resume upload (large) | Upload a >5MB PDF. | Error message; no upload accepted. | | |
| M-23 | Resume Health | `/resume/health` after upload. | Score + suggestions render. | | |
| M-24 | Resume Improve | `/resume/improve` after upload. | Before/after diff view renders. | | |
| M-25 | ATS Analysis | `/ats` → paste a JD and analyze. | Score dial + keyword breakdown renders. | | |
| M-26 | Job Match | `/jobs`. | Ranked results render with score badges. | | |
| M-27 | Save company | `/companies` → save a company. | Card shows saved state. | | |
| M-28 | Applications tracker | `/applications` → add an application. | Row appears; status editable. | | |
| M-29 | Roadmap | `/roadmap`. | Steps + milestones render. | | |
| M-30 | Timeline | `/timeline`. | 9-milestone list renders with unlocked / locked chips. | | |
| M-31 | Reports | `/reports`. | Consolidated report loads. | | |
| M-32 | PDF download | Reports → Download PDF. | Downloads a valid PDF that opens in preview. | | |
| M-33 | DOCX download | Reports → Download DOCX. | Downloads a valid `.docx` that opens in Word. | | |
| M-34 | Settings | `/settings`. | Profile + preferences render + saveable. | | |
| M-35 | Interview practice (text) | `/interview` → start a session. | 5+ Q/A cycle completes with feedback. | | |
| M-36 | Interview practice (voice) | Same as M-35 with voice mode enabled. | Voice STT + TTS both function. | | |
| M-37 | Notifications toast | Trigger any action (e.g., dismiss reco). | Toast appears bottom-right; auto-dismiss. | | |
| M-38 | Global error boundary | Force an error (e.g., navigate to a non-existent dashboard route). | `error.jsx` fallback renders with retry CTA. | | |
| M-39 | Nova error boundary | Break Nova by disabling network mid-request. | NovaError fallback renders inside drawer. | | |
| M-40 | Marketing pages Nova check | Visit `/`, `/pricing`, `/how-it-works`, `/blog`. | Nova orb should NOT appear on any of these. | | |

---

## 2. Device Compatibility Matrix

| Device | Viewport | Sidebar | MobileNav | Nova Orb | Tour | Voice | Result |
|---|---|---|---|---|---|---|---|
| iPhone SE (1st) | 320×568 | Hidden | ✅ Visible | ✅ Safe-area | ✅ Fits | Chrome/Safari | |
| iPhone SE (2020) | 375×667 | Hidden | ✅ Visible | ✅ | ✅ | | |
| iPhone 12/13/14 | 390×844 | Hidden | ✅ Visible | ✅ | ✅ | | |
| iPhone 14/15 Pro Max | 430×932 | Hidden | ✅ Visible | ✅ | ✅ | | |
| Google Pixel 6 | 412×915 | Hidden | ✅ Visible | ✅ | ✅ | Chrome/Edge | |
| Samsung Galaxy S22 | 360×780 | Hidden | ✅ Visible | ✅ | ✅ | | |
| iPad Mini | 768×1024 | Hidden | ✅ Visible | ✅ | ✅ | | |
| iPad Air | 820×1180 | Hidden | ✅ Visible | ✅ | ✅ | | |
| iPad Pro 11" | 834×1194 | Hidden | ✅ Visible | ✅ | ✅ | | |
| iPad Pro 13" | 1024×1366 | ✅ Visible | Hidden | ✅ | ✅ | | |
| MacBook Air | 1280×832 | ✅ | Hidden | ✅ | ✅ | Chrome/Safari/Firefox | |
| MacBook Pro 14" | 1512×982 | ✅ | Hidden | ✅ | ✅ | | |
| Standard laptop | 1440×900 | ✅ | Hidden | ✅ | ✅ | | |
| Desktop | 1920×1080 | ✅ | Hidden | ✅ | ✅ | | |

---

## 3. Browser Compatibility Matrix

| Browser | Version | Auth | UI | Nova Text | Nova Voice (TTS) | Nova Voice (STT) | Downloads | Result |
|---|---|---|---|---|---|---|---|---|
| Chrome Desktop | 120+ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | |
| Chrome Android | 120+ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | |
| Edge Desktop | 120+ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | |
| Safari macOS | 17+ | ✅ | ✅ | ✅ | ⚠️ voice quality varies | ⚠️ requires gesture | ✅ | |
| Safari iOS | 17+ | ✅ | ✅ | ✅ | ⚠️ | ⚠️ | ✅ | |
| Firefox Desktop | 120+ | ✅ | ✅ | ✅ | ✅ | ❌ **Not supported** — show fallback message | ✅ | |
| Samsung Internet | 23+ | ✅ | ✅ | ✅ | ✅ | ⚠️ | ✅ | |

---

## 4. Voice Test Checklist

| # | Test | Expected | Actual | Pass / Fail |
|---|---|---|---|---|
| V-01 | Enable voice on first Nova open | `canSpeak` becomes true if browser supports Web Speech; false otherwise | | |
| V-02 | Nova speaks a reply | TTS voice reads Nova's reply aloud | | |
| V-03 | Mute Nova mid-reply | TTS stops within ~200ms | | |
| V-04 | Unmute after mute | Subsequent replies speak again | | |
| V-05 | Mic click | Live transcript region appears; captures words | | |
| V-06 | End-of-utterance handling | On silence, transcript finalises and sends message | | |
| V-07 | Route change during TTS | TTS cancels immediately | | |
| V-08 | Nova stop-speaking button | Clicking "Stop speaking" halts TTS | | |
| V-09 | Voice on `/interview` | Voice mode toggle works within interview flow | | |
| V-10 | Firefox fallback | Message: "Voice input is not supported in this browser. Text mode still works everywhere." | | |
| V-11 | iOS Safari re-arm | After first grant, subsequent mic clicks work | | |
| V-12 | Debounce back-to-back replies | No overlapping TTS if Nova replies twice in <400ms | | |

---

## 5. Responsive Checklist

| # | Viewport | Expected | Actual | Pass / Fail |
|---|---|---|---|---|
| R-01 | 320px width | No horizontal scroll; hamburger visible; stats grid 2×2 | | |
| R-02 | 375px width | Content readable; no CTA clipping | | |
| R-03 | 390px width | Nova orb clears safe area | | |
| R-04 | 414px width | Recommendation card renders full width | | |
| R-05 | 430px width | Same as above | | |
| R-06 | 768px (tablet portrait) | Hamburger still visible; sidebar hidden | | |
| R-07 | 1024px (lg breakpoint) | Desktop sidebar appears; hamburger disappears | | |
| R-08 | 1440px | Full desktop layout with breathing room | | |
| R-09 | Landscape phone 812×375 | Nova drawer full-height; no clipping | | |
| R-10 | Landscape tablet 1024×768 | Sidebar appears; desktop layout | | |
| R-11 | Text zoom 200% | No overlap; text remains readable | | |
| R-12 | Notched iPhone in landscape | Nova orb + tour dialog respect safe-area | | |

---

## 6. Document Validation Checklist

Every exported artifact must open cleanly in ALL 4 tools and reproduce faithfully.

### 6a. PDF Resume

| # | Tool | Expected | Actual | Pass / Fail |
|---|---|---|---|---|
| P-01 | Adobe Reader | Opens cleanly; single-column; fonts embedded; no missing glyphs; margins ≥ 0.5" | | |
| P-02 | macOS Preview | Same | | |
| P-03 | Chrome PDF viewer | Same; text is selectable / copyable | | |
| P-04 | Round-trip through ATS engine | Score matches or exceeds pre-export | | |

### 6b. DOCX Resume

| # | Tool | Expected | Actual | Pass / Fail |
|---|---|---|---|---|
| D-01 | Microsoft Word | Opens with correct headings, bullets, spacing | | |
| D-02 | Google Docs (upload → open) | Bullets, headings, spacing preserved | | |
| D-03 | Apple Pages | Opens without conversion warnings | | |
| D-04 | LibreOffice Writer | Opens cleanly (bonus check) | | |

### 6c. ATS Report (PDF)

| # | Tool | Expected | Actual | Pass / Fail |
|---|---|---|---|---|
| A-01 | Adobe Reader | Score dial rendered; keyword table complete; page breaks sane | | |
| A-02 | Preview / Chrome | Same | | |

### 6d. Interview Report

| # | Tool | Expected | Actual | Pass / Fail |
|---|---|---|---|---|
| I-01 | Adobe Reader | Q/A pairs paginated; coaching notes present | | |
| I-02 | Preview / Chrome | Same | | |

### 6e. Career Report (consolidated)

| # | Tool | Expected | Actual | Pass / Fail |
|---|---|---|---|---|
| C-01 | Adobe Reader | All sections present (resume, ATS, interviews, roadmap summary) | | |
| C-02 | Preview / Chrome | Same | | |

### 6f. Cross-Cutting Output Checks

| # | Check | Expected | Actual | Pass / Fail |
|---|---|---|---|---|
| O-01 | Formatting | Consistent typography; no orphan headings | | |
| O-02 | Branding | "NotCookedJobs" watermark or footer present | | |
| O-03 | Fonts | Embed common fonts (Inter or system-safe); no fallback surprises | | |
| O-04 | Spacing | Section spacing consistent; no overlapping blocks | | |
| O-05 | Margins | ≥ 0.5" on all sides for print-safety | | |
| O-06 | Content correctness | Personalization tokens replaced (no `{name}` left literal) | | |
| O-07 | Recommendations reflected | Applied ATS/resume recommendations appear in the exported artifact | | |

---

## 7. Bug Log (fill during QA)

| Bug ID | Severity | Reproduction Steps | Expected | Actual | Owner | Status |
|---|---|---|---|---|---|---|
| BUG-001 | | | | | | |
| BUG-002 | | | | | | |
| BUG-003 | | | | | | |

---

## 8. Sign-Off

- [ ] All matrices green (or explicitly waived with rationale in Bug Log)
- [ ] Zero P0 / P1 bugs open
- [ ] Bug Log reviewed by founder
- [ ] `test_credentials.md` refreshed if Clerk token near expiry
- [ ] Ready to open Closed Beta invites

**Signed:** ______________________  **Date:** ______________________
