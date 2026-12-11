import { Analytics } from '@vercel/analytics/next'
import type { Metadata, Viewport } from 'next'
import { Noto_Sans_Bengali, Sora } from 'next/font/google'
import './globals.css'
import { ServiceWorkerRegister } from '@/components/service-worker-register'

const sora = Sora({
  variable: '--font-sora',
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  display: 'swap',
})

const notoSansBengali = Noto_Sans_Bengali({
  variable: '--font-noto-bengali',
  subsets: ['bengali'],
  weight: ['400', '500', '600', '700'],
  display: 'swap',
})

const SITE_URL =
  process.env.NEXT_PUBLIC_APP_URL ||
  process.env.APP_URL ||
  'https://docscan.bongly.app'

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: 'Next DocScan - Scan, Resize & Print Docs Offline',
  description:
    'Scan IDs & Passport photos, resize PDFs to exact KB, sign & print 300 DPI sheets offline. 100% on-device PWA.',
  keywords:
    'Next DocScan, document scanner, Aadhaar scanner, voter ID scanner, PAN card scanner, ration card scanner, PDF resizer, ID print studio, CSC operator tools, offline scanner',
  generator: 'Next.js',
  manifest: '/manifest.webmanifest',
  alternates: {
    canonical: '/',
  },
  openGraph: {
    title: 'Next DocScan - Scan, Resize & Print Docs Offline',
    description:
      'Scan IDs & Passport photos, resize PDFs to exact KB, sign & print 300 DPI sheets offline.',
    type: 'website',
    url: '/',
    siteName: 'Next DocScan',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Next DocScan - Scan, Resize & Print Docs Offline',
    description:
      'Scan IDs & Passport photos, resize PDFs to exact KB, sign & print 300 DPI sheets offline.',
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'Next DocScan',
  },
  icons: {
    icon: '/logo.png',
    apple: '/apple-icon.png',
  },
}

export const viewport: Viewport = {
  themeColor: '#091DBD',
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  const structuredData = {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: 'Next DocScan',
    applicationCategory: 'UtilityApplication',
    operatingSystem: 'Web, Android, iOS',
    description:
      'Scan IDs & Passport photos, resize PDFs to exact KB, sign & print 300 DPI sheets offline.',
    offers: {
      '@type': 'Offer',
      price: '0',
      priceCurrency: 'INR',
    },
  }

  return (
    <html
      lang="en"
      className={`${sora.variable} ${notoSansBengali.variable} bg-background light`}
    >
      <head>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData) }}
        />
      </head>
      <body className="font-sans antialiased">
        {children}
        <ServiceWorkerRegister />
        {process.env.NODE_ENV === 'production' && <Analytics />}
      </body>
    </html>
  )
}
