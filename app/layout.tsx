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
  title: 'Bongly DocScan - Fast Document Scanner & Print Studio',
  description:
    'Scan Aadhaar, Voter, PAN and Ration cards, resize PDFs/images to exact KB limits, sign PDFs, and print 300 DPI ID sheets. 100% on-device offline PWA.',
  keywords:
    'document scanner, Aadhaar scanner, voter ID scanner, PAN card scanner, ration card scanner, PDF resizer, ID print studio, CSC operator tools, offline scanner',
  generator: 'Next.js',
  manifest: '/manifest.webmanifest',
  alternates: {
    canonical: '/',
  },
  openGraph: {
    title: 'Bongly DocScan - Fast Document Scanner & Print Studio',
    description:
      'Scan Indian IDs, resize PDFs/images to exact KB limits, sign PDFs, and print 1:1 mm ID sheets. 100% on-device processing.',
    type: 'website',
    url: '/',
    siteName: 'Bongly DocScan',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Bongly DocScan - Fast Document Scanner & Print Studio',
    description:
      'Scan Indian IDs, resize PDFs/images to exact KB limits, sign PDFs, and print 300 DPI ID sheets offline.',
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'Bongly DocScan',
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
    name: 'Bongly DocScan',
    applicationCategory: 'UtilityApplication',
    operatingSystem: 'Web, Android, iOS',
    description:
      'Fast client-side document scanner for Aadhaar, Voter, PAN and Ration cards. Export clean A4 PDFs with 100% on-device processing.',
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
