// TEST ONLY: module hooks that let the real API handler (app/api/[[...path]]/route.js) run under plain `node` for the route tests:
// @clerk/nextjs/server becomes the stub next to this file, `next/server` style specifiers get their .js, and .jsx files are compiled.
import { fileURLToPath } from 'node:url'
import fs from 'node:fs'
import { createRequire } from 'node:module'

const STUB = new URL('./_clerk-server-stub.mjs', import.meta.url).href
const esbuild = createRequire(import.meta.url)('esbuild')

export async function resolve(specifier, context, nextResolve) {
  if (specifier === '@clerk/nextjs/server') return { url: STUB, shortCircuit: true }
  if (/^next\/[a-z-]+$/.test(specifier)) return nextResolve(`${specifier}.js`, context)
  return nextResolve(specifier, context)
}

export async function load(url, context, nextLoad) {
  if (url.startsWith('file:') && url.endsWith('.jsx')) {
    const src = fs.readFileSync(fileURLToPath(url), 'utf8')
    const out = await esbuild.transform(src, { loader: 'jsx', format: 'esm', jsx: 'automatic', sourcefile: fileURLToPath(url) })
    return { format: 'module', source: out.code, shortCircuit: true }
  }
  return nextLoad(url, context)
}
