import { extractText, getDocumentProxy } from 'unpdf'

/**
 * Extract raw text from a PDF File / Blob / ArrayBuffer.
 * @param {File|Blob|ArrayBuffer|Uint8Array} input
 * @returns {Promise<{ text: string, pages: number }>}
 */
export async function extractPdfText(input) {
  let buf
  if (input instanceof ArrayBuffer) buf = new Uint8Array(input)
  else if (input instanceof Uint8Array) buf = input
  else if (input?.arrayBuffer) buf = new Uint8Array(await input.arrayBuffer())
  else throw new Error('Unsupported PDF input type')

  const pdf = await getDocumentProxy(buf)
  const { text, totalPages } = await extractText(pdf, { mergePages: true })
  return { text: (text || '').trim(), pages: totalPages }
}
