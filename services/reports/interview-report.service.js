// v4.1.0 — Interview report facade (uses the ONE unified PDF export engine).

import { renderInterviewReportPdf } from '@/services/pdf/pdf.service.jsx'

export const interviewReportService = {
  async renderPdf({ session, score }) {
    return renderInterviewReportPdf({ session, score, meta: { generatedAt: new Date().toISOString() } })
  },
}
