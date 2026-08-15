// v4.1.0 — Interview analytics hooks (reserved for v4.2).
// v1 just persists coarse counters. Real-time WPM / filler-words / silence
// duration will flow through these signatures without new endpoints.

export const interviewAnalytics = {
  onTurn({ session, turn }) {
    // no-op in v1; kept for interface stability.
    return session
  },
  onSpeechStart(_ctx) { return null },
  onSpeechEnd(_ctx)   { return null },
  summarize(session)  {
    const turns = (session?.transcript || [])
    const words = turns.reduce((a, t) => a + String(t.text || '').split(/\s+/).filter(Boolean).length, 0)
    return { turn_count: turns.length, word_count: words }
  },
}
