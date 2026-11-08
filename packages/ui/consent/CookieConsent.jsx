'use client'
import { useEffect, useState } from 'react'
import { Cookie, X, Settings, Check } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog'

const LS_KEY = 'ncj_cookie_consent_v1'

export function getConsent() {
  if (typeof window === 'undefined') return null
  try { return JSON.parse(localStorage.getItem(LS_KEY) || 'null') } catch { return null }
}
export function setConsent(v) {
  const before = getConsent()
  try { localStorage.setItem(LS_KEY, JSON.stringify({ ...v, at: new Date().toISOString() })) } catch {}
  try { window.dispatchEvent(new CustomEvent('ncj:consent-updated', { detail: v })) } catch {}
  // Taking analytics back: a tool that has already started in this page cannot be unloaded, so the page starts again without it.
  if (before?.analytics && !v?.analytics) { try { setTimeout(() => window.location.reload(), 200) } catch {} }
}

// "Cookie settings" in the site footer: reopens the preferences with the saved choice, so a choice can be changed as easily as it was made.
export function openCookieSettings() {
  try { window.dispatchEvent(new CustomEvent('ncj:open-cookie-settings')) } catch {}
}

export function CookieConsent() {
  const [visible, setVisible] = useState(false)
  const [showManage, setShowManage] = useState(false)
  const [prefs, setPrefs] = useState({ essential: true, analytics: false, marketing: false })

  useEffect(() => {
    const c = getConsent()
    if (!c) setVisible(true)
    else setPrefs({ essential: true, analytics: !!c.analytics, marketing: !!c.marketing })
  }, [])

  // The footer's "Cookie settings" link asks for the preferences to be shown again.
  useEffect(() => {
    const open = () => {
      const c = getConsent()
      setPrefs({ essential: true, analytics: !!c?.analytics, marketing: !!c?.marketing })
      setVisible(false)
      setShowManage(true)
    }
    window.addEventListener('ncj:open-cookie-settings', open)
    return () => window.removeEventListener('ncj:open-cookie-settings', open)
  }, [])

  const acceptAll = () => { setConsent({ essential: true, analytics: true, marketing: true }); setVisible(false) }
  const rejectAll = () => { setConsent({ essential: true, analytics: false, marketing: false }); setVisible(false) }
  const saveManage = () => { setConsent(prefs); setVisible(false); setShowManage(false) }

  if (!visible && !showManage) return null

  return (
    <>
      {visible && (
        <div
          className="fixed bottom-4 left-4 right-4 md:left-6 md:right-auto md:max-w-md z-[100] p-4 rounded-2xl bg-background/95 backdrop-blur-xl border border-purple-500/30 shadow-2xl"
          style={{ paddingBottom: 'calc(1rem + env(safe-area-inset-bottom, 0px))' }}
        >
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-purple-500/15 grid place-items-center shrink-0"><Cookie className="w-5 h-5 text-purple-400" /></div>
            <div className="flex-1 min-w-0">
              <div className="font-semibold text-sm mb-1">We use cookies</div>
              <p className="text-xs text-muted-foreground leading-relaxed">Essential cookies keep the site running. Analytics cookies help us understand what to improve. You can change your mind any time.</p>
              {/* Two-up grid instead of flex-wrap: on narrow phones (<=375px) three
                  wrapped buttons stacked one-per-line pushed "Manage" close to the
                  bottom edge / device home-indicator area, worsened by Next's dev-only
                  route indicator sharing the same corner. Accept + Reject now pair up
                  in one row (label shortened so it fits without wrapping inside the
                  button), Manage spans full width below -- one row shorter overall. */}
              <div className="grid grid-cols-2 gap-2 mt-3">
                <Button size="sm" onClick={acceptAll} className="bg-purple-500 hover:bg-purple-600 rounded-xl h-8 text-[11px] gap-1"><Check className="w-3 h-3" /> Accept all</Button>
                <Button size="sm" variant="outline" onClick={rejectAll} className="rounded-xl h-8 text-[11px]">Reject</Button>
                <Button size="sm" variant="ghost" onClick={() => setShowManage(true)} className="rounded-xl h-8 text-[11px] gap-1 col-span-2"><Settings className="w-3 h-3" /> Manage preferences</Button>
              </div>
            </div>
            <button onClick={rejectAll} className="w-6 h-6 rounded-lg hover:bg-white/5 grid place-items-center shrink-0" aria-label="Dismiss"><X className="w-3.5 h-3.5" /></button>
          </div>
        </div>
      )}

      <Dialog open={showManage} onOpenChange={setShowManage}>
        <DialogContent className="bg-background border-border/60 sm:max-w-md">
          <DialogHeader><DialogTitle className="flex items-center gap-2"><Settings className="w-4 h-4 text-purple-400" /> Cookie preferences</DialogTitle></DialogHeader>
          <div className="space-y-3">
            {[
              { key: 'essential', label: 'Essential', body: 'Required for authentication, security and core product features. Cannot be disabled.', locked: true },
              { key: 'analytics', label: 'Analytics', body: 'Google Analytics 4 and Microsoft Clarity. Helps us understand which pages and features people use. Clarity starts only on our public pages.' },
              { key: 'marketing', label: 'Marketing', body: 'Attribution tracking to measure our ad performance. None active today — reserved for future.' },
            ].map(row => (
              <label key={row.key} className={`flex items-start gap-3 p-3 rounded-xl border border-border/40 ${row.locked ? 'opacity-70' : 'hover:bg-white/5'}`}>
                <input type="checkbox" disabled={row.locked} checked={prefs[row.key]} onChange={e => setPrefs({ ...prefs, [row.key]: e.target.checked })} className="mt-1" />
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-medium">{row.label}{row.locked && <span className="ml-2 text-[10px] text-muted-foreground">(always on)</span>}</div>
                  <div className="text-xs text-muted-foreground mt-0.5 leading-relaxed">{row.body}</div>
                </div>
              </label>
            ))}
          </div>
          <DialogFooter><Button variant="outline" onClick={() => setShowManage(false)}>Cancel</Button><Button onClick={saveManage} className="bg-purple-500 hover:bg-purple-600">Save preferences</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
