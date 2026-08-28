// Phase 8 — Audio Interview Reliability.
//
// Minimal Playwright config to make services/voice's browser-facing bugs
// (see hooks/useNovaVoice.js, packages/voice/browser-provider.js,
// packages/ui/nova/NovaVoiceControls.jsx) actually regression-testable.
//
// Headless Chromium cannot supply real microphone audio or a genuine
// Web Speech API transcription result (documented, pre-existing,
// structural limitation — see testing/interview-phase1-validation/
// 06-known-limitations.md), so these tests do NOT attempt to verify
// transcription accuracy. What they DO verify, in a real browser executing
// the real, unmodified production hook/component code: the JS lifecycle
// bugs found in the Phase 8 audio-reliability audit (a mocked
// SpeechRecognition/getUserMedia lets the test control *when* onstart/
// onresult/onerror/onend fire and assert on the resulting DOM/state,
// exactly the class of bug that was actually broken — mic sessions being
// torn down moments after they started, not the accuracy of what was said).
import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 30000,
  fullyParallel: false,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:3000',
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        // This sandbox pins a specific pre-installed Chromium build under a
        // different revision than this @playwright/test version's default
        // download target; use it directly instead of downloading one.
        launchOptions: { executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox', '--disable-setuid-sandbox'] },
      },
    },
  ],
  // This repo already runs `yarn dev` manually during development; when no
  // server is reachable at baseURL, start one for CI. `reuseExistingServer`
  // avoids double-starting when a dev server is already up (as it is when
  // this was authored/verified).
  webServer: {
    command: 'yarn dev',
    url: process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:3000',
    reuseExistingServer: true,
    timeout: 120000,
  },
})
