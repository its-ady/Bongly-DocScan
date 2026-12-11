import { ImageResponse } from 'next/og'

export const alt = 'Next DocScan — Scan, Resize & Print Docs Offline'
export const size = {
  width: 1200,
  height: 630,
}
export const contentType = 'image/png'

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          background: 'linear-gradient(135deg, #f0f2ff 0%, #ffffff 62%)',
          padding: '64px 72px',
          fontFamily: 'sans-serif',
        }}
      >
        {/* Top brand badge */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
          <div
            style={{
              width: 56,
              height: 56,
              borderRadius: 16,
              background: '#091DBD',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#FFFFFF',
              fontSize: 28,
              fontWeight: 700,
            }}
          >
            N
          </div>
          <div style={{ display: 'flex', fontSize: 34, fontWeight: 700, color: '#141413' }}>
            <span style={{ color: '#091DBD' }}>N</span>
            <span>ext</span>
            <span style={{ color: '#DB7532', marginLeft: 10 }}>D</span>
            <span>oc</span>
            <span style={{ color: '#029E76' }}>S</span>
            <span>can</span>
          </div>
          <div
            style={{
              marginLeft: 'auto',
              background: 'rgba(2, 158, 118, 0.14)',
              color: '#016b50',
              fontSize: 20,
              fontWeight: 700,
              padding: '10px 22px',
              borderRadius: 999,
            }}
          >
            100% On-Device · Offline PWA
          </div>
        </div>

        {/* Main headline */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20, maxWidth: 980 }}>
          <div
            style={{
              display: 'flex',
              fontSize: 64,
              fontWeight: 700,
              lineHeight: 1.12,
              color: '#141413',
            }}
          >
            <span>Scan,&nbsp;</span>
            <span style={{ color: '#091DBD' }}>Resize &amp; Print</span>
            <span>&nbsp;Docs</span>
          </div>
          <div style={{ fontSize: 28, lineHeight: 1.45, color: '#5a5a6a' }}>
            Scan IDs &amp; Passport photos, resize PDFs to exact KB, sign &amp; print 300 DPI sheets offline.
          </div>
        </div>

        {/* Feature pills row */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          {[
            'Exact mm Print Studio',
            'PDF & Image KB Resizer',
            'Sign & Stamp PDF',
            'Passport Photo Sheet',
          ].map((label) => (
            <div
              key={label}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                background: '#FFFFFF',
                border: '2px solid #e0e4f8',
                color: '#141413',
                fontSize: 18,
                fontWeight: 600,
                padding: '12px 22px',
                borderRadius: 999,
              }}
            >
              {label}
            </div>
          ))}
        </div>
      </div>
    ),
    {
      ...size,
    },
  )
}
