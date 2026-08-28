// DOCX export service. Generates a Word document from a resume text OR from
// an accepted resume_versions row. Returns a Buffer so the route can Response
// it with the correct Content-Type.
import { Document, Packer, Paragraph, HeadingLevel, TextRun, AlignmentType } from 'docx'

function lineToParagraph(line) {
  const trimmed = line.trim()
  if (!trimmed) return new Paragraph({ children: [new TextRun({ text: ' ' })] })
  // Heuristics: ALL CAPS or Title Case single-line → heading
  const isHeading = /^[A-Z][A-Za-z ]{2,32}$/.test(trimmed) && trimmed.length < 34 && !/[.,;:]$/.test(trimmed)
  if (isHeading) return new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun({ text: trimmed, bold: true })] })
  if (/^[\u2022\-\*]\s+/.test(trimmed)) return new Paragraph({ bullet: { level: 0 }, children: [new TextRun({ text: trimmed.replace(/^[\u2022\-\*]\s+/, '') })] })
  return new Paragraph({ children: [new TextRun({ text: trimmed })] })
}

export async function renderResumeDocx({ resumeText, headerLine = null }) {
  const children = []
  if (headerLine) children.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: headerLine, bold: true, size: 32 })] }))
  for (const line of String(resumeText || '').split('\n')) children.push(lineToParagraph(line))
  const doc = new Document({ sections: [{ properties: {}, children }] })
  return Packer.toBuffer(doc)
}

export async function renderCoverLetterDocx({ text, senderName = null, company = null, date = null }) {
  const children = []
  if (senderName) children.push(new Paragraph({ children: [new TextRun({ text: senderName, bold: true })] }))
  if (date)       children.push(new Paragraph({ children: [new TextRun({ text: date })] }))
  if (company)    children.push(new Paragraph({ children: [new TextRun({ text: company })] }))
  children.push(new Paragraph({ children: [new TextRun({ text: ' ' })] }))
  for (const line of String(text || '').split('\n')) children.push(lineToParagraph(line))
  const doc = new Document({ sections: [{ properties: {}, children }] })
  return Packer.toBuffer(doc)
}
