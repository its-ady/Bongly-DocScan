/** @type {import('next').NextConfig} */
const nextConfig = {
  allowedDevOrigins: ['**.run.app', 'localhost', '127.0.0.1'],
  images: {
    unoptimized: true,
  },
  async headers() {
    return [
      {
        source: '/sw.js',
        headers: [
          {
            key: 'Cache-Control',
            value: 'no-cache, no-store, must-revalidate',
          },
        ],
      },
    ]
  },
}

export default nextConfig
