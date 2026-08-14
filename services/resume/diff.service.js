// Structured text diff engine — line + token level.
// Powers before/after comparison for the Rewrite Suite.
import { diffLines, diffWordsWithSpace } from 'diff'

export function diffText(a, b, { granularity = 'line' } = {}) {
  const rawA = String(a || '')
  const rawB = String(b || '')
  const parts = granularity === 'word' ? diffWordsWithSpace(rawA, rawB) : diffLines(rawA, rawB)
  const chunks = parts.map((p, idx) => ({
    index: idx,
    kind: p.added ? 'added' : p.removed ? 'removed' : 'kept',
    value: p.value,
    count: p.count || (p.value.length),
  }))
  // Pair up adjacent (removed, added) chunks as “modified” for better UX.
  const modifiedPairs = []
  for (let i = 0; i < chunks.length - 1; i++) {
    if (chunks[i].kind === 'removed' && chunks[i + 1].kind === 'added') {
      modifiedPairs.push({ from: chunks[i].value, to: chunks[i + 1].value, at: i })
    }
  }
  const stats = {
    added_count:    chunks.filter(c => c.kind === 'added').length,
    removed_count:  chunks.filter(c => c.kind === 'removed').length,
    modified_count: modifiedPairs.length,
    total_chunks:   chunks.length,
    a_length: rawA.length,
    b_length: rawB.length,
  }
  return { granularity, chunks, modified_pairs: modifiedPairs, stats }
}

// Section-aware diff: given two full resumes with section markers, return a
// section-by-section diff. Uses the same section detector as the ATS engine.
export async function diffResumes(textA, textB) {
  const { detectSections } = await import('@/services/ats/engine/parser')
  const A = detectSections(textA), B = detectSections(textB)
  const allKeys = new Set([...Object.keys(A), ...Object.keys(B)])
  const bySection = {}
  for (const k of allKeys) bySection[k] = diffText(A[k] || '', B[k] || '', { granularity: 'line' })
  const overall = diffText(textA, textB, { granularity: 'line' })
  return { overall, by_section: bySection, section_keys: Array.from(allKeys) }
}
