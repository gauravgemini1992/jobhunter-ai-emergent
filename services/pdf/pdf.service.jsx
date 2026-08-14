// React PDF renderer for JobHunter AI reports.
import React from 'react'
import { Document, Page, Text, View, StyleSheet, Font, renderToBuffer } from '@react-pdf/renderer'

const styles = StyleSheet.create({
  page: { padding: 36, fontFamily: 'Helvetica', fontSize: 10, color: '#0f0f14', backgroundColor: '#fff' },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 18, paddingBottom: 12, borderBottom: '1px solid #eee' },
  brand: { fontSize: 14, fontWeight: 700, color: '#7c3aed' },
  brandSub: { fontSize: 8, color: '#71717a', marginTop: 2 },
  title: { fontSize: 22, fontWeight: 700, marginBottom: 4 },
  subtitle: { fontSize: 10, color: '#71717a', marginBottom: 18 },
  section: { marginTop: 14 },
  h2: { fontSize: 13, fontWeight: 700, marginBottom: 6, color: '#7c3aed' },
  card: { padding: 10, backgroundColor: '#faf5ff', borderRadius: 8, marginBottom: 6 },
  score: { fontSize: 44, fontWeight: 700, color: '#7c3aed' },
  scoreLabel: { fontSize: 9, color: '#71717a', textTransform: 'uppercase', letterSpacing: 1 },
  row: { flexDirection: 'row', gap: 12, marginBottom: 4 },
  bullet: { fontSize: 9.5, marginBottom: 3 },
  chip: { padding: '3 6', backgroundColor: '#f4f4f5', borderRadius: 4, fontSize: 8.5, marginRight: 4, marginBottom: 4 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap' },
  footer: { position: 'absolute', bottom: 20, left: 36, right: 36, fontSize: 8, color: '#a1a1aa', textAlign: 'center', borderTop: '1px solid #eee', paddingTop: 6 },
})

function Chip({ children, color = '#f4f4f5' }) {
  return <View style={[styles.chip, { backgroundColor: color }]}><Text>{children}</Text></View>
}

export function AtsReportPdf({ report, resume, user }) {
  const s = report.scores || {}
  return (
    <Document>
      <Page size="A4" style={styles.page}>
        <View style={styles.header}>
          <View><Text style={styles.brand}>JobHunter AI</Text><Text style={styles.brandSub}>AI Career Operating System · ATS Report</Text></View>
          <Text style={{ fontSize: 8, color: '#71717a' }}>{new Date(report.createdAt || Date.now()).toLocaleDateString()}</Text>
        </View>
        <Text style={styles.title}>ATS Intelligence Report</Text>
        <Text style={styles.subtitle}>{resume?.file_name || 'Resume'} · target: {resume?.job_title || 'General'}</Text>
        <View style={styles.row}>
          <View style={{ ...styles.card, flex: 1 }}>
            <Text style={styles.score}>{report.overall_ats_score ?? 0}<Text style={{ fontSize: 16 }}>%</Text></Text>
            <Text style={styles.scoreLabel}>Overall ATS Score</Text>
          </View>
          <View style={{ flex: 2 }}>
            <Text style={{ fontSize: 10, lineHeight: 1.4 }}>{report.executive_summary || 'No executive summary.'}</Text>
          </View>
        </View>

        <View style={styles.section}>
          <Text style={styles.h2}>Score Breakdown</Text>
          {Object.entries(s).map(([k, v]) => {
            const num = typeof v === 'number' ? v : (v && typeof v === 'object' && typeof v.score === 'number' ? v.score : Number(v) || 0)
            return (
              <View key={k} style={styles.row}><Text style={{ width: 180, fontSize: 9.5, textTransform: 'capitalize' }}>{String(k).replace(/_/g, ' ')}</Text><Text style={{ fontSize: 9.5, fontWeight: 700 }}>{num}/100</Text></View>
            )
          })}
        </View>

        <View style={styles.section}>
          <Text style={styles.h2}>Strengths</Text>
          {(report.strengths || []).map((t, i) => <Text key={i} style={styles.bullet}>•  {t}</Text>)}
        </View>

        <View style={styles.section}>
          <Text style={styles.h2}>Weaknesses</Text>
          {(report.weaknesses || []).map((t, i) => <Text key={i} style={styles.bullet}>•  {t}</Text>)}
        </View>

        <View style={styles.section}>
          <Text style={styles.h2}>Matched Keywords</Text>
          <View style={styles.chipRow}>{(report.matched_keywords || []).map((k, i) => <Chip key={i} color="#dcfce7">{k}</Chip>)}</View>
        </View>

        <View style={styles.section} break>
          <Text style={styles.h2}>Missing Keywords</Text>
          <View style={styles.chipRow}>{(report.missing_keywords || []).map((k, i) => <Chip key={i} color="#fee2e2">{k}</Chip>)}</View>
        </View>

        <View style={styles.section}>
          <Text style={styles.h2}>Immediate Improvements</Text>
          {(report.immediate_improvements || []).map((imp, i) => {
            const title = typeof imp?.title === 'string' ? imp.title : (imp?.action || 'Improvement')
            const priority = typeof imp?.priority === 'string' ? imp.priority : ''
            const why = typeof imp?.why_matters === 'string' ? imp.why_matters : ''
            const impact = typeof imp?.impact === 'string' ? imp.impact : ''
            const fix = typeof imp?.how_to_improve === 'string' ? imp.how_to_improve : ''
            const ex = typeof imp?.example_rewrite === 'string' ? imp.example_rewrite : ''
            return (
              <View key={i} style={styles.card}>
                <Text style={{ fontWeight: 700, fontSize: 10, marginBottom: 3 }}>{title}{priority ? ` — ` : ''}{priority && <Text style={{ color: '#dc2626' }}>{priority}</Text>}</Text>
                {why && <Text style={{ fontSize: 9, marginBottom: 3, color: '#404040' }}>Why: {why}</Text>}
                {impact && <Text style={{ fontSize: 9, marginBottom: 3, color: '#404040' }}>Impact: {impact}</Text>}
                {fix && <Text style={{ fontSize: 9, marginBottom: 3, color: '#404040' }}>Fix: {fix}</Text>}
                {ex && <Text style={{ fontSize: 9, fontStyle: 'italic', backgroundColor: '#f0fdf4', padding: 4, marginTop: 3 }}>Example: {ex}</Text>}
              </View>
            )
          })}
        </View>

        <View style={styles.section}>
          <Text style={styles.h2}>Recruiter Perspective</Text>
          <Text style={{ fontSize: 10, lineHeight: 1.5 }}>{report.recruiter_perspective}</Text>
        </View>

        <Text style={styles.footer} fixed>Generated by JobHunter AI · jobhunter-ai · Confidential — for candidate use</Text>
      </Page>
    </Document>
  )
}

export async function renderAtsReportPdf(props) {
  // renderToBuffer returns a Node Buffer that's fully compatible with `new Response(...)`.
  // (renderToStream returns a Node Readable, which Web Fetch's Response constructor does NOT accept —
  //  that was the root cause of the previously broken Download PDF button.)
  return await renderToBuffer(<AtsReportPdf {...props} />)
}
