#!/usr/bin/env node
// Builds ONE self-contained HTML file that shows all nine in-house interviewer avatars, alive, with the
// real voice pipeline: press "Speak" and the interviewer talks with a voice picked from this device's own
// free voices while the face lip-syncs. It runs the same modules as the live interview, so it doubles
// as the quickest way to look at (and listen to) a change to a portrait, an expression or a voice.
//
//   node scripts/avatar/build-internal-avatar-gallery.mjs [output.html]      (default: ./internal-avatar-gallery.html)
//   npm run build:avatar-gallery
//
// Needs `esbuild` (already a dev dependency). No network, no keys.
import * as esbuild from 'esbuild'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const out = path.resolve(process.argv[2] || 'internal-avatar-gallery.html')

const bundle = await esbuild.build({
  entryPoints: [path.join(here, 'internal-avatar-gallery.entry.js')],
  bundle: true, write: false, format: 'iife', target: 'es2020', minify: true, legalComments: 'none', logLevel: 'warning',
})
// a "</script" inside the bundle would end the tag early
const js = bundle.outputFiles[0].text.replace(/<\/script/gi, '<\\/script')

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>NotCookedJobs interviewer avatars</title>
<style>
  :root { color-scheme: dark; --bg:#0a0a12; --card:#13131f; --line:#262637; --ink:#ececf4; --mute:#9a9ab0; --accent:#a78bfa; --accent2:#7c5cf0 }
  @media (prefers-color-scheme: light) { :root { color-scheme: light; --bg:#f6f5fb; --card:#fff; --line:#dedcec; --ink:#1b1830; --mute:#5f5b78; --accent:#6d4ae0; --accent2:#5a3acb } }
  * { box-sizing: border-box }
  body { margin:0; background:var(--bg); color:var(--ink); font:15px/1.5 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif }
  header, main, footer { max-width: 1180px; margin: 0 auto; padding: 0 16px }
  header { padding-top: 28px }
  h1 { font-size: clamp(22px, 4vw, 32px); margin: 0 0 6px; letter-spacing: -.01em }
  .lede { color: var(--mute); margin: 0 0 18px; max-width: 70ch }
  .tools { display:grid; gap:10px; background:var(--card); border:1px solid var(--line); border-radius:16px; padding:14px; margin-bottom:22px }
  textarea { width:100%; background:transparent; color:var(--ink); border:1px solid var(--line); border-radius:10px; padding:10px 12px; font:inherit; resize:vertical }
  .bar { display:flex; flex-wrap:wrap; gap:10px; align-items:center }
  .bar label { display:flex; gap:6px; align-items:center; color:var(--mute); font-size:13px }
  .btn { appearance:none; border:1px solid var(--line); background:transparent; color:var(--ink); padding:8px 14px; border-radius:10px; font:inherit; cursor:pointer }
  .btn:hover:not(:disabled) { border-color:var(--accent) }
  .btn:disabled { opacity:.45; cursor:not-allowed }
  .btn.primary { background:var(--accent2); border-color:var(--accent2); color:#fff }
  .note { color:var(--mute); font-size:13px }
  .warn { background:#3a2a10; color:#ffd58a; border-radius:10px; padding:10px 12px; font-size:14px }
  #grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(250px,1fr)); gap:16px; padding-bottom:30px }
  .card { background:var(--card); border:1px solid var(--line); border-radius:20px; padding:14px; display:flex; flex-direction:column; gap:6px; transition:border-color .2s, box-shadow .2s }
  .card.speaking { border-color:var(--accent); box-shadow:0 0 0 3px color-mix(in srgb, var(--accent) 30%, transparent) }
  .face { width:100%; aspect-ratio:1; border-radius:16px; overflow:hidden; background:#000 }
  .face svg { display:block; width:100%; height:100% }
  h3 { margin:6px 0 0; font-size:18px }
  .meta { margin:0; color:var(--mute); font-size:12.5px; flex:1 } /* grows, so the buttons line up along the bottom of every row */
  .voice, .status { font-size:12.5px; color:var(--mute) }
  .status { text-transform:uppercase; letter-spacing:.12em; font-size:11px }
  .card.speaking .status { color:var(--accent) }
  .row { display:flex; gap:8px; margin-top:4px }
  select { background:var(--card); color:var(--ink); border:1px solid var(--line); border-radius:10px; padding:7px 8px; font:inherit; font-size:13px }
  footer { color:var(--mute); font-size:13px; padding-bottom:40px }
</style>
</head>
<body>
<header>
  <h1>Your nine AI interviewers</h1>
  <p class="lede">Drawn in code and animated live in your browser, speaking with free voices already on your device. No video service, no API, no cost per interview. Press <b>Speak</b> to hear one, or <b>Hear all nine</b> to compare.</p>
  <div class="tools">
    <div id="sample-slot"></div>
    <div class="bar">
      <button class="btn primary" id="hear-all" type="button">Hear all nine</button>
      <button class="btn" id="stop-all" type="button">Stop</button>
      <label><input type="checkbox" id="reduce"> Reduce motion</label>
      <span class="note" id="voice-count"></span>
    </div>
    <div class="warn" id="nospeech" hidden>This browser has no speech engine, so the voices cannot play here. The faces still animate. Chrome, Edge and Safari all include free voices.</div>
  </div>
</header>
<main><div id="grid"></div></main>
<footer>The voice you hear depends on your device: a Mac, a Windows PC and a phone each ship different free voices, and each interviewer is always given the same pick from whatever your device has. Everything on this page is the code the live interview uses.</footer>
<script>${js}</script>
</body>
</html>
`
fs.writeFileSync(out, html)
console.log(`wrote ${out} (${(html.length / 1024).toFixed(0)} KB)`)
