// Dynamic OG image generator — renders a cinematic 1200×630 preview at request time.
// Built with Next.js 15 built-in ImageResponse (satori-based). No external service.
import { ImageResponse } from 'next/og'

export const runtime = 'edge'
export const contentType = 'image/png'
export const size = { width: 1200, height: 630 }

export async function GET(request) {
  const { searchParams } = new URL(request.url)
  const title = (searchParams.get('title') || 'Not Cooked Jobs').slice(0, 120)
  const category = (searchParams.get('category') || 'Career OS').slice(0, 40)
  const tone = (searchParams.get('tone') || 'gold')
  const golden = 'linear-gradient(135deg, #FFE4A8 0%, #F5C97B 50%, #C9962F 100%)'
  const purple = 'linear-gradient(135deg, #B79CFF 0%, #A88BFA 50%, #6C4CE0 100%)'
  const accent = tone === 'purple' ? purple : golden

  return new ImageResponse(
    (
      <div style={{
        width: '100%', height: '100%', display: 'flex', flexDirection: 'column',
        backgroundColor: '#050308',
        backgroundImage: 'radial-gradient(circle at 20% 20%, rgba(245,201,123,0.20) 0%, transparent 60%), radial-gradient(circle at 85% 90%, rgba(168,139,250,0.16) 0%, transparent 60%)',
        padding: 72, color: '#F5F5F7', fontFamily: 'Inter, system-ui, sans-serif',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16, opacity: 0.82 }}>
          <div style={{ width: 40, height: 40, borderRadius: 12, background: accent }} />
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            <div style={{ fontSize: 22, fontWeight: 600 }}>Not Cooked Jobs</div>
            <div style={{ fontSize: 12, letterSpacing: 4, textTransform: 'uppercase', color: '#9A9AA5', marginTop: 2 }}>Career Operating System</div>
          </div>
        </div>
        <div style={{ marginTop: 'auto', display: 'flex', flexDirection: 'column' }}>
          <div style={{ fontSize: 14, textTransform: 'uppercase', letterSpacing: 6, color: tone === 'purple' ? '#B79CFF' : '#F5C97B' }}>{category}</div>
          <div style={{ fontSize: 60, lineHeight: 1.05, fontWeight: 500, marginTop: 24, backgroundImage: accent, backgroundClip: 'text', color: 'transparent', display: 'flex' }}>{title}</div>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 40 }}>
          <div style={{ fontSize: 14, letterSpacing: 3, textTransform: 'uppercase', color: '#7B7B86' }}>www.notcookedjobs.com</div>
          <div style={{ fontSize: 12, letterSpacing: 4, textTransform: 'uppercase', color: '#7B7B86' }}>Founding Member · Beta</div>
        </div>
      </div>
    ),
    { ...size }
  )
}
