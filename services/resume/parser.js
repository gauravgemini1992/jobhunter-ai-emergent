import { extractText, getDocumentProxy } from 'unpdf'
import mammoth from 'mammoth'

/**
 * Extract raw text from a PDF, DOC, or DOCX file.
 * @param {File|Blob} input
 * @returns {Promise<{ text: string, pages: number, format: string }>}
 */
export async function extractResumeText(input) {
  const name = (input?.name || '').toLowerCase()
  const ab = await input.arrayBuffer()

  if (name.endsWith('.pdf') || input?.type === 'application/pdf') {
    const pdf = await getDocumentProxy(new Uint8Array(ab))
    const { text, totalPages } = await extractText(pdf, { mergePages: true })
    return { text: (text || '').trim(), pages: totalPages, format: 'pdf' }
  }
  if (name.endsWith('.docx') || input?.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
    const { value } = await mammoth.extractRawText({ buffer: Buffer.from(ab) })
    return { text: (value || '').trim(), pages: 1, format: 'docx' }
  }
  if (name.endsWith('.doc') || input?.type === 'application/msword') {
    // Legacy .doc: mammoth extracts what it can
    try {
      const { value } = await mammoth.extractRawText({ buffer: Buffer.from(ab) })
      return { text: (value || '').trim(), pages: 1, format: 'doc' }
    } catch {
      const err = new Error('.doc parsing failed. Please save as .docx or PDF.')
      err.code = 'DOC_UNSUPPORTED'
      throw err
    }
  }
  throw Object.assign(new Error('Unsupported file format. Please upload PDF, DOC, or DOCX.'), { code: 'UNSUPPORTED_FORMAT' })
}
