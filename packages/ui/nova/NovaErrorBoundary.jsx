'use client'
// v4.1 Phase 7 — Nova Error Boundary.
// Wrap any module that has network / third-party dependencies so a runtime
// crash inside it never nukes the whole route. Nova surfaces a recovery card.

import React from 'react'
import { NovaError } from './NovaError.jsx'

export class NovaErrorBoundary extends React.Component {
  constructor(props) {
    super(props)
    this.state = { error: null }
  }
  static getDerivedStateFromError(error) { return { error } }
  componentDidCatch(error, info) {
    // Best-effort telemetry — does not throw.
    try {
      fetch('/api/log/client-error', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          module: this.props.name || 'unknown',
          message: String(error?.message || error),
          stack: String(error?.stack || '').slice(0, 4000),
          componentStack: String(info?.componentStack || '').slice(0, 2000),
          url: typeof window !== 'undefined' ? window.location.href : '',
        }),
      }).catch(() => {})
    } catch {}
  }
  reset = () => this.setState({ error: null })
  render() {
    if (this.state.error) {
      const Fallback = this.props.fallback
      if (Fallback) return <Fallback error={this.state.error} reset={this.reset} />
      return (
        <div className="p-6">
          <NovaError error={this.state.error} onRetry={this.reset} />
        </div>
      )
    }
    return this.props.children
  }
}
