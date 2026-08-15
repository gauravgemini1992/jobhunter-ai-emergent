# 06 — Browser Compatibility Results

**Automated browser used:** Chromium (via Playwright)  
**Automated tests ran on:** Chromium desktop @ 1440×900 and mobile @ 375×812

---

## Verified Automatically (Chromium)

| Feature | Result |
|---|---|
| Sign-in flow | ✅ PASS |
| Landing on /dashboard | ✅ PASS |
| Nova auth boundary on 5 public pages | ✅ PASS |
| Mobile hamburger drawer @ 375×812 | ✅ PASS |
| Nav item click closes drawer + navigates | ✅ PASS |

---

## Unable to Verify Automatically

Playwright's automated runner uses Chromium only in this environment. The following browsers require manual QA on real hardware:

| Browser | Version target | Status |
|---|---|---|
| Chrome (Desktop) | 120+ | ✅ (Chromium is functionally equivalent for our surface) |
| Chrome (Android) | 120+ | ⚠️ Unable to verify automatically |
| Edge (Desktop) | 120+ | ⚠️ Unable to verify automatically |
| Safari (macOS) | 17+ | ⚠️ Unable to verify automatically |
| Safari (iOS) | 17+ | ⚠️ Unable to verify automatically |
| Firefox (Desktop) | 120+ | ⚠️ Unable to verify automatically (known: Firefox lacks Web Speech STT) |
| Samsung Internet | 23+ | ⚠️ Unable to verify automatically |

**Recommendation:** Run the 7-browser matrix from `/app/ops/phase-8-batch-8.5-manual-qa-handoff.md §3` before opening the beta cohort to non-Chrome users.
