#!/usr/bin/env node
// Phase 8 — Audio Interview Reliability: real-code lifecycle verification.
//
// WHY THIS EXISTS INSTEAD OF A PLAYWRIGHT E2E TEST:
// The natural way to verify a browser voice/mic bug is Playwright driving a
// real (headless) browser against a running `next dev` server. That was
// attempted first. In this sandboxed cloud environment, browser processes
// cannot reach a server bound to localhost/127.0.0.1 that this same session
// started (every attempt reproducibly failed with net::ERR_CONNECTION_RESET,
// including with --no-sandbox and other sandbox-disabling flags, while a
// file:// navigation in the exact same browser worked fine, and `curl` to
// the same URL from this shell succeeded) — this matches the environment's
// own documented constraint that a browser here "can't open ... localhost
// servers Claude starts itself." A real Playwright spec
// (tests/e2e/voice-route-cleanup.spec.js) is still checked in for use in a
// normal CI/dev environment that does not have this constraint.
//
// This script is the fallback that IS runnable here: it mounts the REAL,
// unmodified production hook (hooks/useNovaVoice.js) and the REAL
// MicButton/VoiceRouteCleanup components (packages/ui/nova/
// NovaVoiceControls.jsx) in a jsdom environment (no browser process, no
// network) with a controllable fake SpeechRecognition/getUserMedia standing
// in for the real Web Speech API. It cannot verify real speech transcription
// (no environment in CI or here can, without a physical mic and a human
// speaking — see testing/interview-phase1-validation/06-known-limitations.md,
// a pre-existing documented limitation) — it verifies the actual JS
// lifecycle bug that was found and fixed: a mic session being torn down by
// VoiceRouteCleanup moments after it started, before the user said anything.
//
// Run with: node scripts/verify-voice-lifecycle.mjs
import { JSDOM } from 'jsdom'
import * as esbuild from 'esbuild'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import os from 'node:os'
import fs from 'node:fs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, '..')

// ---- 1. jsdom environment ----
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/', pretendToBeVisual: true })
const { window } = dom
global.window = window
global.document = window.document
// Node 22 ships its own read-only global `navigator`; replace it with
// jsdom's so the production code's `navigator.mediaDevices.getUserMedia`
// check sees our fake implementation (defined below) rather than Node's
// built-in navigator, which has no mediaDevices at all.
Object.defineProperty(global, 'navigator', { value: window.navigator, configurable: true, writable: true })
global.HTMLElement = window.HTMLElement
global.Element = window.Element
global.Node = window.Node
global.MouseEvent = window.MouseEvent
global.Event = window.Event
global.SVGElement = window.SVGElement
global.Text = window.Text
global.Comment = window.Comment
global.DocumentFragment = window.DocumentFragment
global.getComputedStyle = window.getComputedStyle.bind(window)
global.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0)
global.cancelAnimationFrame = (id) => clearTimeout(id)
global.IS_REACT_ACT_ENVIRONMENT = true
// framer-motion (used by NovaVoiceControls' MicButton pulse ring) probes for
// these; jsdom doesn't implement them, so stub them minimally.
if (!window.ResizeObserver) {
  window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }
}
global.ResizeObserver = window.ResizeObserver
if (!window.matchMedia) {
  window.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} })
}
global.matchMedia = window.matchMedia

// jsdom (given a real `url` above) implements window.localStorage natively —
// no mock needed.

// ---- 2. Fake Web Speech / media APIs (window AND global, since some code
// paths reference the bare global, not just window.*) ----
window.__voiceTest = { startCount: 0, stopCount: 0 }
class FakeSpeechRecognition {
  constructor() {
    this.continuous = false; this.interimResults = false; this.lang = 'en-US'; this.maxAlternatives = 1
    this.onstart = null; this.onresult = null; this.onerror = null; this.onend = null
  }
  start() { window.__voiceTest.startCount++; setTimeout(() => { if (this.onstart) this.onstart() }, 5) }
  stop() { window.__voiceTest.stopCount++; setTimeout(() => { if (this.onend) this.onend() }, 3) }
  abort() { this.stop() }
}
window.SpeechRecognition = FakeSpeechRecognition
window.webkitSpeechRecognition = FakeSpeechRecognition
global.SpeechRecognition = FakeSpeechRecognition

window.speechSynthesis = {
  speaking: false, pending: false, paused: false,
  getVoices: () => [],
  speak(u) { setTimeout(() => { if (u.onstart) u.onstart(); if (u.onend) u.onend() }, 3) },
  cancel() {}, pause() {}, resume() {},
  addEventListener() {}, removeEventListener() {},
}
window.SpeechSynthesisUtterance = function (text) { this.text = text }
global.speechSynthesis = window.speechSynthesis
global.SpeechSynthesisUtterance = window.SpeechSynthesisUtterance

window.navigator.mediaDevices = { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) }
global.navigator.mediaDevices = window.navigator.mediaDevices

// ---- 3. Bundle the real production files (JSX + '@/' alias) with esbuild,
// react/react-dom kept external so the real installed copies are used. ----
// Written inside the repo (not os.tmpdir()) so bare-specifier imports like
// `react` resolve against this project's node_modules.
const tmpDir = path.join(repoRoot, '.tmp-test-bundles')
fs.mkdirSync(tmpDir, { recursive: true })
const outfile = path.join(tmpDir, `voice-lifecycle-harness-${Date.now()}.mjs`)
await esbuild.build({
  entryPoints: [path.join(repoRoot, 'tests/voice-lifecycle/harness.jsx')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  outfile,
  jsx: 'automatic',
  external: ['react', 'react-dom', 'react-dom/client', 'framer-motion', 'lucide-react'],
  alias: { '@': repoRoot },
  logLevel: 'warning',
})

try {
  const { run } = await import(pathToFileURL(outfile).href)
  const result = await run()
  console.log(JSON.stringify(result, null, 2))

  let failures = 0
  function assert(cond, label) {
    if (!cond) { failures++; console.error(`FAIL: ${label}`) }
    else console.log(`ok — ${label}`)
  }

  assert(result.startCountAfter === 1, 'recognition.start() was called exactly once for a single mic tap')
  assert(!result.micWasSelfStopped, 'recognition.stop() was NOT called by VoiceRouteCleanup/re-render churn right after the mic started listening (the Phase 8 VoiceRouteCleanup bug)')
  assert(result.isListeningNow, 'the UI still reflects "listening" after the mic started — it did not silently revert to idle')

  if (failures > 0) {
    console.error(`\n${failures} assertion(s) failed.`)
    process.exit(1)
  }
  console.log('\nAll voice-lifecycle verification assertions passed.')
} finally {
  fs.rm(outfile, { force: true }, () => {})
}
