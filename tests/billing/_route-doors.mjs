// Reads app/api/[[...path]]/route.js as TEXT and lists every door in it: every place the one catch-all handler decides "this request is for
// route X". TEST HELPER (used by gating-coverage.test.mjs; also handy on the command line: `node tests/billing/_route-doors.mjs`).
//
// The handler matches a request in three ways, and these are the only three it uses (the coverage test fails if a fourth appears):
//   route === '/pricing/plans'                 a literal path                            key: the path
//   route.match(/^\/resume\/([^/]+)$/)         a pattern                                 key: the pattern's source text
//   route.startsWith('/admin/')                a whole area (every /admin/... door)      key: the prefix
//
// A door's CODE is everything from its line to the line before the next door's line: the handler is a long run of `if (door) { ... }` blocks,
// so that stretch is what runs for it. Two doors on one line share the stretch.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
// The real handler. (The break-it checks in gating-coverage.test.mjs do not need a second file: they pass a broken copy of this text to findDoors.)
export const ROUTE_FILE = path.resolve(here, '../../app/api/[[...path]]/route.js')

// The index of the `/` that closes the regex literal that starts at `from` (just after the opening `/`), or -1.
function regexEnd(line, from) {
  let inClass = false
  for (let i = from; i < line.length; i++) {
    const c = line[i]
    if (c === '\\') { i++; continue }
    if (inClass) { if (c === ']') inClass = false; continue }
    if (c === '[') { inClass = true; continue }
    if (c === '/') return i
  }
  return -1
}

export function findDoors(source = fs.readFileSync(ROUTE_FILE, 'utf8')) {
  const lines = source.split('\n')
  const doors = []
  const unknown = []
  lines.forEach((line, idx) => {
    const text = line.trimStart()
    if (text.startsWith('//') || text.startsWith('*')) return // a comment that mentions a route is not a door
    // Everything after a ` // ` on the same line is a comment too, but a path never contains one, so only look at code before it when the
    // marker sits after the last quote of the door (cheap and good enough: the three forms below end in a quote or a paren).
    let m
    const lit = /route === '([^']+)'/g
    while ((m = lit.exec(line))) doors.push({ kind: 'literal', key: m[1], line: idx + 1 })
    const start = /route\.startsWith\('([^']+)'\)/g
    while ((m = start.exec(line))) doors.push({ kind: 'prefix', key: m[1], line: idx + 1 })
    const mat = /route\.match\(\//g
    while ((m = mat.exec(line))) {
      const from = m.index + m[0].length
      const end = regexEnd(line, from)
      if (end < 0) { unknown.push({ line: idx + 1, text: line.trim().slice(0, 120) }); continue }
      doors.push({ kind: 'pattern', key: line.slice(from, end), line: idx + 1 })
    }
    // Any other use of `route` as a value to compare (a fourth way to match) is reported, not guessed at.
    const other = line.replace(/route === '[^']+'/g, '').replace(/route\.startsWith\('[^']+'\)/g, '').replace(/route\.match\(\/(?:\\.|\[[^\]]*\]|[^/\\])*\/[gimsuy]*\)/g, '')
    if (/\broute\s*(===|!==|==|!=)\s*[^\s]/.test(other) || /\broute\.(slice|substring|indexOf|includes|endsWith|split|replace|test)\b/.test(other) || /\.(test|includes)\(route\)/.test(other) || /switch \(route\)/.test(other)) {
      unknown.push({ line: idx + 1, text: line.trim().slice(0, 120) })
    }
  })
  // The methods named on the door's own line (`method === 'GET'`), or ANY when the line does not say (the block then sorts methods out inside).
  for (const d of doors) {
    const own = lines[d.line - 1]
    const found = [...own.matchAll(/method === '([A-Z]+)'/g)].map((x) => x[1])
    const inArray = [...own.matchAll(/\[((?:'[A-Z]+',?\s*)+)\]\.includes\(method\)/g)].flatMap((x) => [...x[1].matchAll(/'([A-Z]+)'/g)].map((y) => y[1]))
    const not = [...own.matchAll(/method !== '([A-Z]+)'/g)].map((x) => x[1])
    const all = [...new Set([...found, ...inArray])]
    d.methods = all.length ? all : not.length ? ['ANY-BUT-' + not.join('-')] : ['ANY']
    d.id = `${d.methods.join('|')} ${d.key}`
  }
  // Each door's code: from its line to just before the next door's line.
  const lineNumbers = [...new Set(doors.map((d) => d.line))].sort((a, b) => a - b)
  for (const d of doors) {
    const i = lineNumbers.indexOf(d.line)
    const endLine = i + 1 < lineNumbers.length ? lineNumbers[i + 1] - 1 : lines.length
    d.code = lines.slice(d.line - 1, endLine).join('\n')
    d.endLine = endLine
  }
  return { doors, unknown, lines }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { doors, unknown } = findDoors()
  const verbose = process.argv.includes('--code')
  for (const d of doors) console.log(`${String(d.line).padStart(5)}  ${d.kind.padEnd(7)}  ${d.id}${verbose ? '\n' + d.code.split('\n').slice(0, 3).join('\n').slice(0, 400) : ''}`)
  console.log(`\n${doors.length} doors (${doors.filter((d) => d.kind === 'literal').length} literal, ${doors.filter((d) => d.kind === 'pattern').length} pattern, ${doors.filter((d) => d.kind === 'prefix').length} prefix); ${unknown.length} unrecognised use(s) of route`)
  for (const u of unknown) console.log(`  line ${u.line}: ${u.text}`)
}
