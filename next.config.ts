import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Ensure pdf-parse workers and Node canvas dependencies are available in Vercel functions.
  serverExternalPackages: ['pdf-parse','@napi-rs/canvas','tesseract.js','tesseract.js-core'],
  outputFileTracingIncludes: {
    '/api/crew/admin/invoice-extraction/*': ['./node_modules/tesseract.js/**/*','./node_modules/tesseract.js-core/**/*'],
    '/api/crew/admin/invoice-sync': ['./node_modules/tesseract.js/**/*','./node_modules/tesseract.js-core/**/*'],
    '/api/cron/invoice-imap': ['./node_modules/tesseract.js/**/*','./node_modules/tesseract.js-core/**/*'],
    '/api/admin/invoice-imap': ['./node_modules/tesseract.js/**/*','./node_modules/tesseract.js-core/**/*'],
  },
  images: {
    formats: ['image/avif', 'image/webp'],
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 's3-eu-west-1.amazonaws.com',
        pathname: '/rentman-production/**',
      },
      {
        protocol: 'https',
        hostname: 'redirect.rentman.net',
        pathname: '/**',
      },
    ],
  },
};

export default nextConfig;
